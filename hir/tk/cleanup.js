'use strict';
// hir/tk/cleanup.js — GBRV-011 phase 3: hir/ours/bits.js (our clean-ups after the book's O2) as a toolkit pass over
// hir/tk/hir.js's HIR. Per function (host functions excepted): thread, fold (constant add chains), bits (known bits:
// an and that keeps every bit that may be set goes), sink. Each decides exactly as bits.js does; see that file for what
// each is for. As in hir/tk/passes.js, values are made in the order bits.js numbers them (f.next++), and a value bits.js
// changes in place is replaced by one with its number, in its place.
//
//   cleanup                       the toolkit pass (all four)
//   cleanupWith({ thread, fold, bits, sink })   the same with some left out
const { tk } = require('../../imports/irwb-toolkit/src/index.js');
const { edgesInto, substitute, removeUnreachable } = require('./passes.js');

const ALL = 0xffffffff;
const smear = (x) => {
  x >>>= 0;
  if (!x) return 0;
  const hb = 31 - Math.clz32(x);
  return hb >= 31 ? ALL : (2 ** (hb + 1) - 1) >>> 0;
};
// host functions whose result is narrow: our runtime's gb_read_slow returns uint8_t (the ABI zero-extends it)
const NARROW_CALLS = { rd_slow: 0xff };
const isInst = (v) => v.kind !== 'arg' && !v.op.terminator;
const insts = (b) => b.values().filter(isInst);
const whereOf = (v) => (v.loc ? v.loc.where : null);
const termUses = (t) => [...t.own, ...t.edges.flatMap((e) => e.args)];
const constOf = (v) => (v.kind === 'const' ? v.attrs.k >>> 0 : undefined);

// ------------------------------------------------------------------ fold: constant add chains
function foldAdds(f, stats) {
  // an add or sub with one constant operand, as [operand, constant to add]
  const split = (v) => {
    if (v.kind === 'add') {
      const c0 = constOf(v.args[0]);
      const c1 = constOf(v.args[1]);
      if (c1 !== undefined) return [v.args[0], c1];
      if (c0 !== undefined) return [v.args[1], c0];
    }
    if (v.kind === 'sub') {
      const c1 = constOf(v.args[1]);
      if (c1 !== undefined) return [v.args[0], -c1 >>> 0];
    }
    return null;
  };
  for (const b of f.blocks)
    for (const v of insts(b)) {
      const s = split(v);
      if (!s) continue;
      let [x, c] = s;
      let n = 0;
      for (let d = split(x); d; d = split(x)) {
        x = d[0];
        c = (c + d[1]) >>> 0;
        n++;
      }
      if (!n) continue;
      // the constant goes just before the value, which becomes an add of it (with its number, in its place)
      const k = f.builder(v).loc(null).const(c);
      v.replaceWith((bb) => bb.loc(whereOf(v)).id(v.id).add(x, k));
      stats.foldedAdds += n;
    }
}

// ------------------------------------------------------------------ bits: known bits
function knownBits(f, stats) {
  const m = new Map(); // value -> the bits that may be set (absent: no bit yet)
  for (const p of f.params) m.set(p, ALL);
  const get = (v) => m.get(v) ?? 0;
  const transfer = (v) => {
    const x = (k) => get(v.args[k]);
    const cst = (k) => constOf(v.args[k]);
    const a = v.attrs;
    switch (v.kind) {
      case 'const':
        return a.k >>> 0;
      case 'load':
        return a.s || a.w === 32 ? ALL : a.w === 16 ? 0xffff : 0xff;
      case 'add': {
        const s = smear(x(0) | x(1));
        return s === ALL ? ALL : ((s << 1) | 1) >>> 0;
      }
      case 'and':
        return (x(0) & x(1)) >>> 0;
      case 'or':
      case 'xor':
        return (x(0) | x(1)) >>> 0;
      case 'shl': {
        const c = cst(1);
        return c === undefined ? ALL : (x(0) << (c & 31)) >>> 0;
      }
      case 'shru': {
        const c = cst(1);
        return c === undefined ? smear(x(0)) : x(0) >>> (c & 31);
      }
      case 'shrs': {
        const c = cst(1);
        if (x(0) & 0x80000000) return ALL;
        return c === undefined ? smear(x(0)) : x(0) >>> (c & 31);
      }
      case 'divu':
      case 'remu':
        return smear(x(0));
      case 'eq':
      case 'ne':
      case 'ltu':
      case 'lts':
      case 'leu':
      case 'les':
        return 1;
      case 'select':
        return (x(1) | x(2)) >>> 0;
      case 'call':
        return NARROW_CALLS[a.f] ?? ALL;
      default:
        return ALL; // sub, mul, sext8, sext16, lget, gaddr, faddr, calli ...
    }
  };
  // to a fixpoint: masks only gain bits. Nothing changes the function meanwhile, so each block's parameters, its
  // values and the arguments of the edges into it are read once
  const into = edgesInto(f);
  const blocks = f.blocks.map((b) => ({
    params: b.params,
    insts: insts(b),
    args: into.get(b).map(([t, e]) => t.edges[e].args),
  }));
  for (let changed = true, round = 0; changed; round++) {
    if (round > 200) throw new Error(`bits: no fixpoint in ${f.name}`);
    changed = false;
    for (const b of blocks) {
      b.params.forEach((p, k) => {
        let v = 0;
        for (const args of b.args) v |= get(args[k]);
        v >>>= 0;
        if (v !== get(p) || !m.has(p)) {
          if (v !== get(p)) changed = true;
          m.set(p, v);
        }
      });
      for (const i of b.insts) {
        if (!i.hasResult) continue;
        const v = transfer(i);
        if (v !== get(i) || !m.has(i)) {
          if (v !== get(i)) changed = true;
          m.set(i, v);
        }
      }
    }
  }
  // an and with a constant that keeps every bit that may be set is its other operand
  const sub = new Map();
  for (const b of f.blocks)
    for (const i of insts(b)) {
      if (i.kind !== 'and') continue;
      for (const [k, o] of [
        [1, 0],
        [0, 1],
      ]) {
        const d = i.args[k];
        if (d.kind === 'const' && (get(i.args[o]) & ~d.attrs.k) >>> 0 === 0) {
          sub.set(i, i.args[o]);
          stats.removedAnds++;
          break;
        }
      }
    }
  substitute(sub);
}

// ------------------------------------------------------------------ sink
// A pure value (not a constant) used only in one successor of its block, a successor with no other predecessor, moves
// to the top of that successor; repeatedly. The users of a value are recounted each round; within a round a moved
// value's operands count as used in its new block too (and still in the old: they may move only in the next round).
function sinkValues(f, stats) {
  const npred = new Map(f.blocks.map((b) => [b, 0]));
  for (const b of f.blocks) for (const e of b.terminator.edges) npred.set(e.block, npred.get(e.block) + 1);
  for (let changed = true; changed; ) {
    changed = false;
    // the blocks that use each value (an edge's argument is used in the block the edge leaves)
    const users = new Map();
    const use = (v, b) => {
      if (!users.has(v)) users.set(v, new Set());
      users.get(v).add(b);
    };
    for (const b of f.blocks) {
      for (const i of insts(b)) for (const v of i.args) use(v, b);
      for (const v of termUses(b.terminator)) use(v, b);
    }
    for (const b of f.blocks) {
      const succ = new Set(b.terminator.edges.map((e) => e.block));
      // from the end, so that a value's operands follow it into the same successor in the next round
      const vs = insts(b);
      for (let k = vs.length - 1; k >= 0; k--) {
        const i = vs[k];
        const u = i.hasResult && i.pure && i.kind !== 'const' ? users.get(i) : null;
        const to = u && u.size === 1 ? [...u][0] : null;
        if (to && to !== b && succ.has(to) && npred.get(to) === 1) {
          i.moveTo(to, { before: to.values().find((v) => v.kind !== 'arg') });
          for (const v of i.args) use(v, to);
          stats.sunk++;
          changed = true;
        }
      }
    }
  }
}

// ------------------------------------------------------------------ thread
// An edge into a block J that only computes pure values (at most 8) and branches on them, whose branch the edge's
// constant arguments decide, goes to the chosen block T directly, with T's arguments mapped through J (a constant J
// computes becomes a new constant at the end of the edge's block). Only if no block reachable from T without passing J
// uses a value of J. Rounds until nothing changes (at most 32); after each, the blocks no longer reached go. What is a
// constant "outside J" is decided by the values at the start of the round: constants made during it are not.
const EVAL = {
  const: (v) => v.attrs.k >>> 0,
  eq: (v, x) => (x[0] === x[1] ? 1 : 0),
  ne: (v, x) => (x[0] !== x[1] ? 1 : 0),
  ltu: (v, x) => (x[0] < x[1] ? 1 : 0),
  add: (v, x) => (x[0] + x[1]) >>> 0,
  sub: (v, x) => (x[0] - x[1]) >>> 0,
  and: (v, x) => (x[0] & x[1]) >>> 0,
  or: (v, x) => (x[0] | x[1]) >>> 0,
  xor: (v, x) => (x[0] ^ x[1]) >>> 0,
};
function threadEdges(f, stats) {
  const usesIn = (b) => {
    const u = new Set();
    for (const i of insts(b)) for (const v of i.args) u.add(v);
    for (const v of termUses(b.terminator)) u.add(v);
    return u;
  };
  for (let changed = true, round = 0; changed && round < 32; round++) {
    changed = false;
    const consts = new Map(); // the constants at the start of the round
    for (const v of f.values('const')) consts.set(v, v.attrs.k >>> 0);
    const uses = new Map(f.blocks.map((b) => [b, usesIn(b)]));
    // no block reachable from T without passing J uses a value of J
    const safe = (J, T) => {
      const D = new Set(J.values().filter((v) => !v.op.terminator));
      const seen = new Set([J]);
      const work = [T];
      while (work.length) {
        const l = work.pop();
        if (seen.has(l)) continue;
        seen.add(l);
        for (const v of uses.get(l)) if (D.has(v)) return false;
        for (const e of l.terminator.edges) if (!seen.has(e.block)) work.push(e.block);
      }
      return true;
    };
    const outsideConst = (v) => consts.get(v);
    for (const P of f.blocks) {
      const pt = P.terminator;
      for (let ek = 0; ek < pt.edges.length; ek++) {
        const E = pt.edges[ek];
        const J = E.block;
        const jv = insts(J);
        if (J === P || jv.length > 8 || !jv.every((i) => i.pure)) continue;
        const env = new Map();
        J.params.forEach((p, k) => {
          const c = outsideConst(E.args[k]);
          if (c !== undefined) env.set(p, c);
        });
        const inJ = new Set(jv);
        const known = (v) => (env.has(v) ? env.get(v) : inJ.has(v) ? undefined : outsideConst(v));
        for (const i of jv) {
          const x = i.args.map(known);
          if (EVAL[i.kind] && x.every((y) => y !== undefined)) env.set(i, EVAL[i.kind](i, x));
        }
        const t = J.terminator;
        let T = null;
        if (t.kind === 'br') {
          const c = known(t.own[0]);
          if (c !== undefined) T = c ? t.edges[0] : t.edges[1];
        } else if (t.kind === 'switch') {
          const x = known(t.own[0]);
          if (x !== undefined) {
            const i = t.attrs.cases.findIndex((k) => k === x);
            T = t.edges[i >= 0 ? i : t.edges.length - 1];
          }
        }
        if (!T || T.block === J || !safe(J, T.block)) continue;
        const args = [];
        const added = []; // [number, constant]: numbered now, made only if the edge is threaded
        let ok = true;
        for (const a of T.args) {
          const pk = J.params.indexOf(a);
          if (pk >= 0) args.push(E.args[pk]);
          else if (!inJ.has(a)) args.push(a); // defined outside J: it dominates J, so every predecessor of J too
          else if (env.has(a)) {
            const n = f.nextId++;
            added.push([n, env.get(a)]);
            args.push(n);
          } else {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const made = new Map();
        for (const [n, k] of added) made.set(n, f.builder(pt).loc(null).id(n).const(k));
        const real = args.map((a) => (typeof a === 'number' ? made.get(a) : a));
        for (const k of made.values()) uses.get(P).add(k);
        for (const a of real) uses.get(P).add(a);
        pt.setEdge(ek, T.block.to(...real));
        stats.threaded++;
        changed = true;
      }
    }
    // a skipped block whose last predecessor went elsewhere is unreachable; it goes now
    removeUnreachable(f);
  }
}

function cleanupFunctions(m, { fold = true, bits = true, sink = true, thread = true } = {}) {
  const stats = { foldedAdds: 0, removedAnds: 0, sunk: 0, threaded: 0 };
  for (const f of m.fns) {
    if (f.meta.host) continue;
    if (thread) threadEdges(f, stats);
    if (fold) foldAdds(f, stats);
    if (bits) knownBits(f, stats);
    if (sink) sinkValues(f, stats);
  }
  return stats;
}
const cleanupWith = (opts) =>
  tk
    .pass('cleanup')
    .about('our clean-ups after O2: thread, fold add chains, known bits, sink')
    .module((m) => {
      cleanupFunctions(m, opts);
    });
const cleanup = cleanupWith({});

module.exports = { cleanup, cleanupWith, cleanupFunctions };
