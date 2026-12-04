'use strict';
// hir/ours/bits.js — two clean-ups of a Stage 0 module after the book's O2, before printing (GBRV-004 Track B Stage 1).
// Both are Host IR to Host IR (the book's IR has no types, and narrow types would change its IR and every pass; a known-
// bits analysis needs neither).
//
//   fold   constant add chains: add(add(x, c1), c2) -> add(x, c1 + c2), and sub(x, c) as add(x, -c). The specializer
//          writes one tick per M-cycle (`cyc += 4` per access), and the book's fold does not reassociate, so a block's
//          time was a chain of additions where gcc writes one.
//   bits   known bits: for every value, a mask of the bits that may be set (a forward analysis over the SSA values and
//          the blocks' parameters, joined by OR, to a fixpoint); an `and` with a constant that keeps every bit that may
//          be set is a copy and goes. Our lowering masks every value to its width where it is made (hir/ours/sem.js),
//          also where the operand cannot carry higher bits (a byte loaded, a flag, a 16-bit concat).
//
//   sink   a pure value used only in one successor of its block, a successor with no other predecessor, moves there
//          (repeatedly): an access's time, `cyc + k`, is computed only on the slow path that passes it on, as gcc does;
//          the book's passes have no sinking.
//
//   thread an edge into a block that only computes pure values and branches on them, whose branch the edge's constant
//          arguments decide, goes to the chosen block directly (its arguments mapped through). After a conditional
//          jump both arms set npc to a constant and met in a join that compared npc with each known successor's PC:
//          now each arm jumps to its successor. (The book's cfg pass removes the joins nothing reaches.) The new edge
//          gives the chosen block another predecessor, so the skipped block no longer dominates it or what it
//          reaches; the edge is threaded only if no block reachable from the chosen one without passing the skipped
//          block uses the skipped block's parameters or values (IR.verify checks the result).
//
//   cleanup(m, { fold = true, bits = true, sink = true, thread = true }) -> { m, stats }      (the module is changed in place; dead code remains
//                                                                 for the caller's dce)
const path = require('path');
const BOOK = path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book');
const IR = require(path.join(BOOK, 'lib/hir/ir.js'));
const P = require(path.join(BOOK, 'lib/hir/passes.js'));

const ALL = 0xffffffff;
const smear = (x) => {
  x >>>= 0;
  if (!x) return 0;
  const hb = 31 - Math.clz32(x);
  return hb >= 31 ? ALL : ((2 ** (hb + 1)) - 1) >>> 0;
};
// host functions whose result is narrow: our runtime's gb_read_slow returns uint8_t (the ABI zero-extends it)
const NARROW_CALLS = { rd_slow: 0xff };

function defsOf(f) {
  const d = new Map();
  for (const b of f.blocks) for (const i of b.insts) if (i.v !== undefined) d.set(i.v, i);
  return d;
}

function foldAdds(f, stats) {
  const defs = defsOf(f);
  const constOf = (v) => {
    const d = defs.get(v);
    return d && d.op === 'const' ? d.k >>> 0 : undefined;
  };
  // an add or sub with one constant operand, as [operand, constant to add]
  const split = (i) => {
    if (!i) return null;
    if (i.op === 'add') {
      const c0 = constOf(i.a[0]), c1 = constOf(i.a[1]);
      if (c1 !== undefined) return [i.a[0], c1];
      if (c0 !== undefined) return [i.a[1], c0];
    }
    if (i.op === 'sub') {
      const c1 = constOf(i.a[1]);
      if (c1 !== undefined) return [i.a[0], (-c1) >>> 0];
    }
    return null;
  };
  for (const b of f.blocks) {
    const out = [];
    for (const i of b.insts) {
      const s = split(i);
      if (s) {
        let [x, c] = s, n = 0;
        for (let d = split(defs.get(x)); d; d = split(defs.get(x))) {
          x = d[0];
          c = (c + d[1]) >>> 0;
          n++;
        }
        if (n) {
          const k = { op: 'const', a: [], k: c, v: f.next++ };
          out.push(k);
          defs.set(k.v, k);
          i.op = 'add';
          i.a = [x, k.v];
          stats.foldedAdds += n;
        }
      }
      out.push(i);
    }
    b.insts = out;
  }
}

function knownBits(f, stats) {
  const defs = defsOf(f);
  const m = new Map(); // value -> the bits that may be set (absent: no bit yet)
  for (const p of f.params) m.set(p, ALL);
  const get = (v) => m.get(v) ?? 0;
  const transfer = (i) => {
    const x = (k) => get(i.a[k]);
    const cst = (k) => {
      const d = defs.get(i.a[k]);
      return d && d.op === 'const' ? d.k >>> 0 : undefined;
    };
    switch (i.op) {
      case 'const':
        return i.k >>> 0;
      case 'load':
        return i.s || i.w === 32 ? ALL : i.w === 16 ? 0xffff : 0xff;
      case 'add': {
        const s = smear(x(0) | x(1));
        return s === ALL ? ALL : ((s << 1) | 1) >>> 0;
      }
      case 'and':
        return (x(0) & x(1)) >>> 0;
      case 'or':
      case 'xor':
        return (x(0) | x(1)) >>> 0;
      // shifts by the amount modulo 32, as the backends do (toC prints `x << (c & 31u)`)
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
        return NARROW_CALLS[i.f] ?? ALL;
      default:
        return ALL; // sub, mul, sext8, sext16, lget, gaddr, faddr, calli ...
    }
  };
  // to a fixpoint: masks only gain bits
  const preds = new Map(f.blocks.map((b) => [b.label, []]));
  for (const b of f.blocks) for (const e of IR.edges(b.term)) preds.get(e.label).push(e);
  for (let changed = true, round = 0; changed; round++) {
    if (round > 200) throw new Error(`bits: no fixpoint in ${f.name}`);
    changed = false;
    for (const b of f.blocks) {
      b.params.forEach((p, k) => {
        let v = 0;
        for (const e of preds.get(b.label)) v |= get(e.args[k]);
        v >>>= 0;
        if (v !== get(p) || !m.has(p)) {
          if (v !== get(p)) changed = true;
          m.set(p, v);
        }
      });
      for (const i of b.insts) {
        if (i.v === undefined) continue;
        const v = transfer(i);
        if (v !== get(i.v) || !m.has(i.v)) {
          if (v !== get(i.v)) changed = true;
          m.set(i.v, v);
        }
      }
    }
  }
  // an and with a constant that keeps every bit that may be set is its other operand
  const sub = new Map();
  for (const b of f.blocks)
    for (const i of b.insts) {
      if (i.op !== 'and') continue;
      for (const [k, o] of [[1, 0], [0, 1]]) {
        const d = defs.get(i.a[k]);
        if (d && d.op === 'const' && (get(i.a[o]) & ~d.k) >>> 0 === 0) {
          sub.set(i.v, i.a[o]);
          stats.removedAnds++;
          break;
        }
      }
    }
  P.substitute(f, sub);
}
function sinkValues(f, stats) {
  const bm = new Map(f.blocks.map((b) => [b.label, b]));
  const npred = new Map(f.blocks.map((b) => [b.label, 0]));
  for (const b of f.blocks) for (const e of IR.edges(b.term)) npred.set(e.label, npred.get(e.label) + 1);
  for (let changed = true; changed; ) {
    changed = false;
    // the blocks that use each value (an edge's argument is used in the block the edge leaves)
    const users = new Map();
    const use = (v, l) => {
      if (!users.has(v)) users.set(v, new Set());
      users.get(v).add(l);
    };
    for (const b of f.blocks) {
      for (const i of b.insts) for (const v of i.a) use(v, b.label);
      for (const v of b.term.a || []) use(v, b.label);
      for (const e of IR.edges(b.term)) for (const v of e.args) use(v, b.label);
    }
    for (const b of f.blocks) {
      const succ = new Set(IR.edges(b.term).map((e) => e.label));
      const keep = [];
      // from the end, so that a value's operands follow it into the same successor in the next round
      for (let k = b.insts.length - 1; k >= 0; k--) {
        const i = b.insts[k];
        const u = i.v !== undefined && IR.isPure(i) && i.op !== 'const' ? users.get(i.v) : null;
        const to = u && u.size === 1 ? [...u][0] : null;
        if (to && to !== b.label && succ.has(to) && npred.get(to) === 1) {
          bm.get(to).insts.unshift(i);
          for (const v of i.a) use(v, to);
          stats.sunk++;
          changed = true;
        } else keep.push(i);
      }
      b.insts = keep.reverse();
    }
  }
}

const EVAL = {
  const: (i) => i.k >>> 0,
  eq: (i, x) => (x[0] === x[1] ? 1 : 0),
  ne: (i, x) => (x[0] !== x[1] ? 1 : 0),
  ltu: (i, x) => (x[0] < x[1] ? 1 : 0),
  add: (i, x) => (x[0] + x[1]) >>> 0,
  sub: (i, x) => (x[0] - x[1]) >>> 0,
  and: (i, x) => (x[0] & x[1]) >>> 0,
  or: (i, x) => (x[0] | x[1]) >>> 0,
  xor: (i, x) => (x[0] ^ x[1]) >>> 0,
};
function threadEdges(f, stats, onThread = null) {
  const usesIn = (b) => {
    const u = new Set();
    for (const i of b.insts) for (const v of i.a) u.add(v);
    for (const v of b.term.a || []) u.add(v);
    for (const e of IR.edges(b.term)) for (const v of e.args) u.add(v);
    return u;
  };
  for (let changed = true, round = 0; changed && round < 32; round++) {
    changed = false;
    const defs = defsOf(f);
    const bm = new Map(f.blocks.map((b) => [b.label, b]));
    const uses = new Map(f.blocks.map((b) => [b.label, usesIn(b)]));
    // no block reachable from T without passing J uses a value of J
    const safe = (J, T) => {
      const D = new Set([...J.params, ...J.insts.map((i) => i.v)]);
      const seen = new Set([J.label]), work = [T.label];
      while (work.length) {
        const l = work.pop();
        if (seen.has(l)) continue;
        seen.add(l);
        for (const v of uses.get(l)) if (D.has(v)) return false;
        for (const e of IR.edges(bm.get(l).term)) if (!seen.has(e.label)) work.push(e.label);
      }
      return true;
    };
    const outsideConst = (v) => {
      const d = defs.get(v);
      return d && d.op === 'const' ? d.k >>> 0 : undefined;
    };
    for (const P of f.blocks)
      for (const E of IR.edges(P.term)) {
        const J = bm.get(E.label);
        if (J === P || J.insts.length > 8 || !J.insts.every((i) => IR.isPure(i))) continue;
        const env = new Map();
        J.params.forEach((p, k) => {
          const c = outsideConst(E.args[k]);
          if (c !== undefined) env.set(p, c);
        });
        const inJ = new Set(J.insts.map((i) => i.v));
        const known = (v) => (env.has(v) ? env.get(v) : inJ.has(v) ? undefined : outsideConst(v));
        for (const i of J.insts) {
          const x = i.a.map(known);
          if (EVAL[i.op] && x.every((y) => y !== undefined)) env.set(i.v, EVAL[i.op](i, x));
        }
        const t = J.term;
        let T = null;
        if (t.op === 'br') {
          const c = known(t.a[0]);
          if (c !== undefined) T = c ? t.then : t.else;
        } else if (t.op === 'switch') {
          const x = known(t.a[0]);
          if (x !== undefined) T = (t.cases.find(([k]) => k === x) || [0, t.dflt])[1];
        }
        if (!T || T.label === J.label || !safe(J, bm.get(T.label))) continue;
        const args = [], added = [];
        let ok = true;
        for (const a of T.args) {
          const pk = J.params.indexOf(a);
          if (pk >= 0) args.push(E.args[pk]);
          else if (!inJ.has(a)) args.push(a); // defined outside J: it dominates J, so every predecessor of J too
          else if (env.has(a)) {
            const k = { op: 'const', a: [], k: env.get(a), v: f.next++ };
            added.push(k);
            args.push(k.v);
          } else {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        P.insts.push(...added);
        for (const k of added) uses.get(P.label).add(k.v);
        for (const a of args) uses.get(P.label).add(a);
        E.label = T.label;
        E.args = args;
        stats.threaded++;
        changed = true;
        if (onThread) onThread(P, J, T);
      }
    // a skipped block whose last predecessor went elsewhere is unreachable; it may still use values of blocks that
    // no longer dominate it (IR.verify rejects that), so it goes now rather than in the book's cfg pass (GBRV-004
    // Stage 2: with chaining, the joins pass the registers on to the exits)
    const seen = new Set(), work = [f.blocks[0].label];
    while (work.length) {
      const l = work.pop();
      if (seen.has(l)) continue;
      seen.add(l);
      for (const e of IR.edges(bm.get(l).term)) work.push(e.label);
    }
    if (seen.size < f.blocks.length) f.blocks = f.blocks.filter((b) => seen.has(b.label));
  }
}

function cleanup(m, { fold = true, bits = true, sink = true, thread = true } = {}) {
  const stats = { foldedAdds: 0, removedAnds: 0, sunk: 0, threaded: 0 };
  for (const f of m.funcs) {
    if (f.host) continue;
    if (thread) threadEdges(f, stats);
    if (fold) foldAdds(f, stats);
    if (bits) knownBits(f, stats);
    if (sink) sinkValues(f, stats);
  }
  IR.verify(m);
  return { m, stats };
}

module.exports = { cleanup, threadEdges };
