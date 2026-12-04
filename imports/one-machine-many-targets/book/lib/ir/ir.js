'use strict';
// The book's IR, Chapter 4. A translated block is a tree of regions in SSA form. Each region is a list of
// operations ending in a terminator: `exit`, which names the value of every location it changes, or `if`, whose two
// arms are regions. A residual block never joins two paths, so SSA needs no phi nodes: a value is visible in the
// region that defines it and in every region nested after it.
//
// An operation: { id, op: 'dialect.name', args: [value ids], w, attrs, origin, regions? }. `w` is the width of its
// result in bits (0 for none). `origin` is the guest statement it implements, as Chapter 1's identity table writes
// it: the instruction's address and the statement's path ('015F:body/1').
//
// Effects are ordered by two tokens, as in §2.6: `m` through the accesses only the CPU sees, `t` through the ones
// other hardware sees, each of which carries its M-cycle in attrs.cycle. An effectful operation lists the tokens
// it takes and returns in attrs.tin / attrs.tout ({ m, t } of token numbers).
//
// A dialect is a set of operations with their signatures. `verify(block, dialects)` checks that every operation
// belongs to one of the dialects given, has the operands its signature asks for, and uses only values defined
// before it on its path.

const S = require('../sem/core.js');

// ------------------------------------------------------------------ dialects
// sig(ws, attrs) -> result width, or throws; `effect`: null, 'mem' (m chain) or 'time' (t chain, volatile)
const same = (n) => (ws) => { if (ws.length !== n || ws.some((w) => w !== ws[0])) throw new Error(`widths ${ws}`); return ws[0]; };
const bit = (n) => (ws) => { same(n)(ws); return 1; };
const DIALECTS = {
  // g: the guest's semantics, lifted: sem's operations over values, and the bus accesses with their classes
  g: {
    const: { sig: (ws, a) => a.w }, in: { sig: (ws, a) => a.w },
    add: { sig: same(2) }, sub: { sig: same(2) }, and: { sig: same(2) }, or: { sig: same(2) }, xor: { sig: same(2) },
    not: { sig: same(1) }, eq: { sig: bit(2) }, ult: { sig: bit(2) },
    ite: { sig: (ws) => { if (ws[0] !== 1 || ws[1] !== ws[2]) throw new Error('ite'); return ws[1]; } },
    slice: { sig: (ws, a) => { if (a.lo + a.n > ws[0]) throw new Error('slice'); return a.n; } },
    concat: { sig: (ws) => ws[0] + ws[1] }, zext: { sig: (ws, a) => a.n }, sext: { sig: (ws, a) => a.n },
    load: { sig: () => 8, effect: true }, store: { sig: () => 0, effect: true },
  },
  // f: flag values. A record op stands for one 8-bit addition or subtraction with carry in; projections read
  // its result, its carry (or borrow) out of bit 7 and out of bit 3. A host computes only the projections used.
  f: {
    add8: { sig: (ws) => { if (ws[0] !== 8 || ws[1] !== 8 || ws[2] !== 1) throw new Error('add8'); return 0; } },
    sub8: { sig: (ws) => { if (ws[0] !== 8 || ws[1] !== 8 || ws[2] !== 1) throw new Error('sub8'); return 0; } },
    res: { sig: () => 8 }, c: { sig: () => 1 }, h: { sig: () => 1 },
  },
  // w: host-neutral 32-bit words. Memory is the private RAM array (ram.ld8, ram.st8) or the bus, through calls
  // into the runtime that are volatile: they happen exactly once, in order, at their M-cycle.
  w: {
    const: { sig: () => 32 }, get: { sig: () => 32 },
    add: { sig: () => 32 }, sub: { sig: () => 32 }, and: { sig: () => 32 }, or: { sig: () => 32 }, xor: { sig: () => 32 },
    shl: { sig: () => 32 }, shr: { sig: () => 32 }, eq: { sig: () => 32 }, ltu: { sig: () => 32 }, sel: { sig: () => 32 },
    'ram.ld8': { sig: () => 32, effect: true }, 'ram.st8': { sig: () => 0, effect: true },
    'bus.rd': { sig: () => 32, effect: true }, 'bus.wr': { sig: () => 0, effect: true },
  },
};
const TERMINATORS = new Set(['exit', 'if']);

// ------------------------------------------------------------------ building
function builder() {
  let next = 1;
  const b = {
    op(op, args, attrs = {}, origin) {
      const o = { id: next++, op, args, attrs, origin };
      return o;
    },
    fresh() { return next++; },
  };
  return b;
}

// ------------------------------------------------------------------ walking
function* allOps(region) {
  for (const o of region) {
    yield o;
    if (o.regions) for (const r of o.regions) yield* allOps(r);
  }
}
const count = (region) => [...allOps(region)].filter((o) => !TERMINATORS.has(o.op)).length;

// ------------------------------------------------------------------ verifying
// The token chains are checked too. Along every path each effect must take the token its chain last returned, and
// return a token not used before; and the M-cycles along each chain must increase, since the CPU makes at most one
// access per M-cycle. So the order of the list, the order of the tokens and the order of the cycles must all agree,
// and a pass that moves an access without moving its tokens is caught here.
function verify(block, dialects) {
  const widths = new Map(), tokensSeen = { m: new Set([0]), t: new Set([0]) };
  const walk = (region, visible, chain) => {
    const vis = new Map(visible), cur = { m: { ...chain.m }, t: { ...chain.t } };
    region.forEach((o, i) => {
      const last = i === region.length - 1;
      if (TERMINATORS.has(o.op) !== last) throw new Error(`${o.op} ${last ? 'cannot end' : 'must end'} a region`);
      for (const a of o.args) if (!vis.has(a)) throw new Error(`${o.op} uses %${a} before it is defined`);
      if (o.op === 'exit') { for (const v of Object.values(o.attrs.locs)) if (!vis.has(v)) throw new Error(`exit uses %${v}`); return; }
      if (o.op === 'if') { o.regions.forEach((r) => walk(r, vis, cur)); return; }
      const [d, ...rest] = o.op.split('.'), name = rest.join('.');
      if (!dialects.includes(d) || !DIALECTS[d][name]) throw new Error(`${o.op} is not in ${dialects.join(', ')}`);
      const w = DIALECTS[d][name].sig(o.args.map((a) => vis.get(a)), o.attrs);
      if (o.w !== w) throw new Error(`${o.op}: width ${o.w}, signature says ${w}`);
      if (DIALECTS[d][name].effect) {
        const { tin = {}, tout = {}, cycle } = o.attrs;
        if (Object.keys(tin).join() !== Object.keys(tout).join() || !Object.keys(tin).length) throw new Error(`${o.op} %${o.id}: no token chain`);
        for (const c of Object.keys(tin)) {
          if (tin[c] !== cur[c].tok) throw new Error(`${o.op} %${o.id} takes ${c}${tin[c]}, but its chain is at ${c}${cur[c].tok}`);
          if (tokensSeen[c].has(tout[c])) throw new Error(`${o.op} %${o.id} returns ${c}${tout[c]}, already used`);
          if (!(cycle > cur[c].cycle)) throw new Error(`${o.op} %${o.id} at @${cycle} does not follow @${cur[c].cycle} on ${c}`);
          tokensSeen[c].add(tout[c]); cur[c] = { tok: tout[c], cycle };
        }
      }
      vis.set(o.id, w); widths.set(o.id, w);
    });
  };
  walk(block.body, new Map(), { m: { tok: 0, cycle: -1 }, t: { tok: 0, cycle: -1 } });
  return true;
}

// ------------------------------------------------------------------ printing
const hexc = (v) => (v > 9 ? `0x${v.toString(16).toUpperCase()}` : String(v));
function show(block, { origins = false } = {}) {
  const out = [];
  const tok = (t) => (t ? [t.m !== undefined && `m${t.m}`, t.t !== undefined && `t${t.t}`].filter(Boolean).join(', ') : '');
  const walk = (region, ind) => {
    for (const o of region) {
      const tail = origins && o.origin ? `   ; ${o.origin}` : '';
      if (o.op === 'if') {
        out.push(`${ind}if %${o.args[0]}${o.attrs.check ? '   ; class check' : ''}`);
        walk(o.regions[0], ind + '  '); out.push(`${ind}else`); walk(o.regions[1], ind + '  ');
        continue;
      }
      if (o.op === 'exit') {
        out.push(`${ind}exit ${Object.entries(o.attrs.locs).map(([k, v]) => `${k}=%${v}`).join(' ')}  (${o.attrs.cycles} M-cycles)`);
        continue;
      }
      const a = o.attrs, extra = [];
      if (a.v !== undefined) extra.push(hexc(a.v));
      if (a.loc) extra.push(a.loc);
      if (a.lo !== undefined) extra.push(`lo=${a.lo}`);
      if (a.n !== undefined && o.op !== 'g.const') extra.push(`n=${a.n}`);
      if (a.k !== undefined) extra.push(`k=${a.k}`);
      if (a.cls) extra.push(a.cls);
      if (a.cycle !== undefined) extra.push(`@${a.cycle}`);
      const rec = o.op === 'f.add8' || o.op === 'f.sub8';
      const lhs = [o.w ? `%${o.id}:${o.w}` : rec ? `%${o.id}:rec` : null, tok(a.tout) || null].filter(Boolean).join(', ');
      const rhs = `${o.op}${extra.length ? ' ' + extra.join(' ') : ''}${a.tin ? ' ' + tok(a.tin) : ''}${o.args.length ? (a.tin ? ', ' : ' ') + o.args.map((x) => `%${x}`).join(', ') : ''}`;
      out.push(`${ind}${lhs ? lhs + ' = ' : ''}${rhs}${tail}`);
    }
  };
  walk(block.body, '  ');
  return out;
}

// ------------------------------------------------------------------ interpreting
// Runs a block on state `st` with the bus `io` (read(a, cycle), write(a, v, cycle)); returns the M-cycles of the
// path taken. Works for every dialect, so a lowering can be checked by running both sides.
const mask = S.mask;
function run(block, st, io, ram) {
  const v = new Map(), rec = new Map();
  const val = (id) => { if (!v.has(id)) throw new Error(`%${id} has no value`); return v.get(id); };
  const walk = (region) => {
    for (const o of region) {
      const a = o.args.map((x) => (rec.has(x) ? null : val(x))), at = o.attrs;
      switch (o.op) {
        case 'if': return walk(o.regions[val(o.args[0]) ? 0 : 1]);
        case 'exit': { const out = {}; for (const [k, x] of Object.entries(at.locs)) out[k] = val(x); Object.assign(st, out); return at.cycles; }
        case 'g.const': case 'w.const': v.set(o.id, at.v >>> 0); break;
        case 'g.in': case 'w.get': v.set(o.id, st[at.loc]); break;
        case 'g.add': v.set(o.id, (a[0] + a[1]) & mask(o.w)); break;
        case 'g.sub': v.set(o.id, ((a[0] - a[1]) & mask(o.w)) >>> 0); break;
        case 'g.and': case 'w.and': v.set(o.id, (a[0] & a[1]) >>> 0); break;
        case 'g.or': case 'w.or': v.set(o.id, (a[0] | a[1]) >>> 0); break;
        case 'g.xor': case 'w.xor': v.set(o.id, (a[0] ^ a[1]) >>> 0); break;
        case 'g.not': v.set(o.id, (~a[0] & mask(o.w)) >>> 0); break;
        case 'g.eq': case 'w.eq': v.set(o.id, a[0] === a[1] ? 1 : 0); break;
        case 'g.ult': case 'w.ltu': v.set(o.id, a[0] < a[1] ? 1 : 0); break;
        case 'g.ite': case 'w.sel': v.set(o.id, a[0] ? a[1] : a[2]); break;
        case 'g.slice': v.set(o.id, (a[0] >>> at.lo) & mask(at.n)); break;
        case 'g.concat': v.set(o.id, ((a[0] * 2 ** at.lw) + a[1]) >>> 0); break;
        case 'g.zext': v.set(o.id, a[0]); break;
        case 'g.sext': { const s = 2 ** (at.from - 1); v.set(o.id, ((((a[0] ^ s) - s) >>> 0) & mask(at.n)) >>> 0); break; }
        case 'w.add': v.set(o.id, (a[0] + a[1]) >>> 0); break;
        case 'w.sub': v.set(o.id, (a[0] - a[1]) >>> 0); break;
        case 'w.shl': v.set(o.id, (a[0] << at.k) >>> 0); break;
        case 'w.shr': v.set(o.id, a[0] >>> at.k); break;
        case 'f.add8': case 'f.sub8': rec.set(o.id, { kind: o.op, a: a[0], b: a[1], c: a[2] }); break;
        case 'f.res': case 'f.c': case 'f.h': {
          const r = rec.get(o.args[0]);
          const add = r.kind === 'f.add8';
          const full = add ? r.a + r.b + r.c : r.a - r.b - r.c, low = add ? (r.a & 15) + (r.b & 15) + r.c : (r.a & 15) - (r.b & 15) - r.c;
          v.set(o.id, o.op === 'f.res' ? full & 0xff : o.op === 'f.c' ? (add ? full >> 8 : full < 0 ? 1 : 0) & 1 : (add ? low >> 4 : low < 0 ? 1 : 0) & 1);
          break;
        }
        case 'g.load': case 'w.bus.rd': v.set(o.id, io.read(a[0], at.cycle)); break;
        case 'g.store': case 'w.bus.wr': io.write(a[0], a[1], at.cycle); break;
        case 'w.ram.ld8': v.set(o.id, ram ? ram.read(a[0]) : io.read(a[0], at.cycle)); break;
        case 'w.ram.st8': if (ram) ram.write(a[0], a[1]); else io.write(a[0], a[1], at.cycle); break;
        default: throw new Error(`run: ${o.op}`);
      }
    }
    throw new Error('region without terminator');
  };
  return walk(block.body);
}

// One pure w operation on constant operands, computed by running it. Every fold and every evaluation of a rule in the
// book goes through here, so none of them adds a meaning of w of its own.
function evalOp(op, attrs, values) {
  const b = builder(), ks = values.map((v) => b.op('w.const', [], { v }));
  const o = b.op(op, ks.map((c) => c.id), attrs);
  const st = {};
  run({ body: [...ks, o, b.op('exit', [], { locs: { y: o.id }, cycles: 0 })] }, st);
  return st.y;
}

// ------------------------------------------------------------------ dead code
// Removes operations whose value nothing uses. Bus and memory accesses are never removed: the m and t chains
// order them, and a load from a device can act on it.
function dce(block) {
  const effect = (o) => /\.(load|store|ld8|st8|rd|wr)$/.test(o.op) || TERMINATORS.has(o.op);
  let body = block.body, removed = 0;
  for (;;) {
    const used = new Set();
    for (const o of allOps(body)) { o.args.forEach((a) => used.add(a)); if (o.op === 'exit') Object.values(o.attrs.locs).forEach((a) => used.add(a)); }
    let n = 0;
    const keep = (region) => region.filter((o) => { if (effect(o) || used.has(o.id)) return true; n++; return false; }).map((o) => (o.regions ? { ...o, regions: o.regions.map(keep) } : o));
    body = keep(body);
    removed += n;
    if (!n) return { ...block, body, removed };
  }
}

module.exports = { DIALECTS, TERMINATORS, builder, allOps, count, verify, show, run, evalOp, dce };
