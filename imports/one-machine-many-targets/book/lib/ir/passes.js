'use strict';
// The passes between the dialects of Chapter 4.
//
//   lift(machine, block)  the specializer's residual program (sem statements) -> dialect g, in SSA, with tokens
//   raiseFlags(g)         g -> g + f: recognize the additions and subtractions whose carries the flags are
//   lower(gf)             g + f -> w: 32-bit words, with a mask only where a value could exceed its width
//
// Each returns a new block { body, ... } and keeps every operation's origin.

const S = require('../sem/core.js');
const IR = require('./ir.js');

// ------------------------------------------------------------------ lift: residual sem -> g
function lift(machine, blk, stmts) {
  const b = IR.builder(), head = [];
  const consts = new Map(), ins = new Map();
  const cnst = (w, v) => { const k = `${w}:${v}`; if (!consts.has(k)) { const o = b.op('g.const', [], { w, v }); o.w = w; head.push(o); consts.set(k, o.id); } return consts.get(k); };
  const inLoc = (name) => { if (!ins.has(name)) { const o = b.op('g.in', [], { loc: name, w: machine.locations[name] }); o.w = machine.locations[name]; head.push(o); ins.set(name, o.id); } return ins.get(name); };
  const tok = { m: 0, t: 0 }; // each chain numbers its own tokens
  const region = (ss, env, cyc, tokens) => {
    const out = [];
    const ex = (e, origin) => {
      switch (e.k) {
        case 'const': return cnst(e.w, e.v);
        case 'loc': return inLoc(e.name);
        case 'tmp': return env.get(e.name);
      }
      const args = e.a.map((x) => ex(x, origin));
      const attrs = {};
      if (e.op === 'slice') Object.assign(attrs, { lo: e.lo, n: e.n });
      if (e.op === 'zext') attrs.n = e.n;
      if (e.op === 'sext') Object.assign(attrs, { n: e.n, from: e.a[0].w });
      if (e.op === 'concat') attrs.lw = e.a[1].w;
      const o = b.op(`g.${e.op}`, args, attrs, origin); o.w = e.w; out.push(o);
      return o.id;
    };
    const locs = {};
    for (const s of ss) {
      switch (s.s) {
        case 'tick': cyc += s.n; break;
        case 'let': env.set(s.t, ex(s.e, s.origin)); break;
        case 'set': locs[s.name] = ex(s.e, s.origin); break;
        case 'load': case 'store': {
          const a = ex(s.a, s.origin), v = s.s === 'store' ? ex(s.v, s.origin) : null;
          const cls = s.a.k === 'const' ? S.effectOf(machine, s.a.v, s.s === 'load' ? 'read' : 'write').cls : 'unknown';
          const onT = cls === 'unknown' || cls === 'shared' || cls === 'device' || cls === 'remap', onM = !onT || cls === 'unknown';
          const tin = {}, tout = {};
          if (onM) { tin.m = tokens.m; tout.m = tokens.m = ++tok.m; }
          if (onT) { tin.t = tokens.t; tout.t = tokens.t = ++tok.t; }
          const attrs = { cls, tin, tout };
          if (onT || true) attrs.cycle = cyc;
          const o = b.op(`g.${s.s}`, s.s === 'store' ? [a, v] : [a], attrs, s.origin);
          o.w = s.s === 'load' ? 8 : 0; out.push(o);
          if (s.s === 'load') env.set(s.t, o.id);
          cyc++;
          break;
        }
        case 'if': {
          const c = ex(s.c, s.origin);
          const o = b.op('if', [c], { check: !!s.check }, s.origin);
          o.regions = [region(s.then, new Map(env), cyc, { ...tokens }), region(s.else, new Map(env), cyc, { ...tokens })];
          out.push(o);
          return out;
        }
      }
    }
    out.push(Object.assign(b.op('exit', [], { locs, cycles: cyc }), {}));
    return out;
  };
  const body = region(stmts, new Map(), 0, { m: 0, t: 0 });
  return { pc: blk.pc, promise: blk.promise, body: head.concat(body), next: b };
}

// ------------------------------------------------------------------ raise: g -> g + f
// Recognizes the spec's shapes of an 8-bit addition or subtraction with carry in, and replaces each flag that is
// a carry or borrow of one by a projection of a flag record. Records with the same operands are shared.
function raiseFlags(block) {
  const def = new Map();
  for (const o of IR.allOps(block.body)) def.set(o.id, o);
  const b = block.next, records = new Map();
  const D = (id) => def.get(id);
  const is = (id, op, pred = () => true) => { const o = D(id); return o && o.op === op && pred(o) ? o : null; };
  const isConst = (id, v) => !!is(id, 'g.const', (o) => o.attrs.v === v);
  // zext to n of an 8-bit (or 1-bit carry) value: returns the inner value
  // A constant operand was folded by the specializer: zext9 of a known byte is the constant itself.
  const zx = (id, n, w) => {
    const c = is(id, 'g.const', (x) => x.w === n && x.attrs.v < 2 ** w);
    if (c) return `k:${c.attrs.v}`;
    const o = is(id, 'g.zext', (x) => x.attrs.n === n); return o && D(o.args[0]).w === w ? o.args[0] : null;
  };
  const lowNibble = (id) => {
    if (typeof id === 'string') return id; // a known low nibble stands for a byte with that low nibble
    const o = is(id, 'g.slice', (x) => x.attrs.lo === 0 && x.attrs.n === 4); return o && D(o.args[0]).w === 8 ? o.args[0] : null;
  };
  // a + b [+ c] with operands zero-extended to n bits; each operand passes through `inner`
  const sum3 = (id, n, inner) => {
    const s = is(id, 'g.add'); if (!s) return null;
    const one = (x) => { const z = zx(x, n, n === 9 ? 8 : 4); if (z === null) return null; return inner ? inner(z) : z; };
    const a = one(s.args[0]), bb = one(s.args[1]);
    if (a !== null && bb !== null) return [a, bb, null];
    const s2 = is(s.args[0], 'g.add'); if (!s2) return null;
    const c = zx(s.args[1], n, 1); if (c === null) return null;
    const a2 = one(s2.args[0]), b2 = one(s2.args[1]);
    return a2 !== null && b2 !== null ? [a2, b2, c] : null;
  };
  const nib = (n) => (n === 5 ? lowNibble : null);
  const out = [];
  const materialize = (x, w, origin, into) => {
    if (typeof x !== 'string') return x;
    const o = b.op('g.const', [], { w, v: +x.slice(2) }, origin); o.w = w; into.push(o); return o.id;
  };
  const record = (kind, a, bb, c, origin, into) => {
    const key = `${kind}:${a}:${bb}:${c}`;
    if (records.has(key)) return records.get(key);
    a = materialize(a, 8, origin, into); bb = materialize(bb, 8, origin, into); c = c === null ? null : materialize(c, 1, origin, into);
    let cin = c;
    if (cin === null) { const z = b.op('g.const', [], { w: 1, v: 0 }, origin); z.w = 1; into.push(z); cin = z.id; }
    const r = b.op(`f.${kind}`, [a, bb, cin], {}, origin); r.w = 0; into.push(r);
    records.set(key, r.id);
    return r.id;
  };
  let raised = 0;
  const rewrite = (o, into) => {
    let m;
    // carry and result of a + b + c: slice(add(zext9 a, zext9 b [, zext9 c]), 8, 1) and (..., 0, 8)
    if (o.op === 'g.slice' && (m = sum3(o.args[0], 9, null)) && D(o.args[0]).w === 9) {
      if (o.attrs.lo === 8 && o.attrs.n === 1) return ['c', record('add8', m[0], m[1], m[2], o.origin, into)];
      if (o.attrs.lo === 0 && o.attrs.n === 8) return ['res', record('add8', m[0], m[1], m[2], o.origin, into)];
    }
    // half carry: slice(add(zext5 a[3:0], zext5 b[3:0] [, zext5 c]), 4, 1)
    if (o.op === 'g.slice' && o.attrs.lo === 4 && o.attrs.n === 1 && (m = sum3(o.args[0], 5, nib(5)))) return ['h', record('add8', m[0], m[1], m[2], o.origin, into)];
    // borrows: ult(zext9 a, zext9 b [+ zext9 c]) and ult(zext5 a[3:0], zext5 b[3:0] [+ zext5 c])
    if (o.op === 'g.ult') {
      for (const [n, proj] of [[9, 'c'], [5, 'h']]) {
        const a = n === 9 ? zx(o.args[0], 9, 8) : (() => { const z = zx(o.args[0], 5, 4); return z === null ? null : lowNibble(z); })();
        if (a === null) continue;
        const rhs = o.args[1], single = n === 9 ? zx(rhs, 9, 8) : (() => { const z = zx(rhs, 5, 4); return z === null ? null : lowNibble(z); })();
        if (single !== null) return [proj, record('sub8', a, single, null, o.origin, into)];
        const s = is(rhs, 'g.add');
        if (s) {
          const bb = n === 9 ? zx(s.args[0], 9, 8) : (() => { const z = zx(s.args[0], 5, 4); return z === null ? null : lowNibble(z); })();
          const c = zx(s.args[1], n, 1);
          if (bb !== null && c !== null) return [proj, record('sub8', a, bb, c, o.origin, into)];
        }
      }
    }
    // INC and DEC: the half carry of v + 1 is (v[3:0] == 15); the half borrow of v - 1 is (v[3:0] == 0)
    if (o.op === 'g.eq') {
      const v = lowNibble(o.args[0]);
      if (v !== null && isConst(o.args[1], 15)) { const one = b.op('g.const', [], { w: 8, v: 1 }, o.origin); one.w = 8; into.push(one); return ['h', record('add8', v, one.id, null, o.origin, into)]; }
      if (v !== null && isConst(o.args[1], 0)) { const one = b.op('g.const', [], { w: 8, v: 1 }, o.origin); one.w = 8; into.push(one); return ['h', record('sub8', v, one.id, null, o.origin, into)]; }
    }
    return null;
  };
  const walk = (region) => region.flatMap((o) => {
    if (o.regions) return [{ ...o, regions: o.regions.map(walk) }];
    const pre = [];
    const r = rewrite(o, pre);
    if (!r) return [o];
    raised++;
    const p = b.op(`f.${r[0]}`, [r[1]], {}, o.origin); p.w = r[0] === 'res' ? 8 : 1;
    p.id = o.id; // the projection takes over the value the pattern computed
    return [...pre, p];
  });
  const body = walk(block.body);
  return { ...block, body, raised, records: records.size };
}

// ------------------------------------------------------------------ lower: g + f -> w
function lower(block, opts = {}) {
  const b = block.next, maxbits = new Map(), sub = new Map(), recs = new Map();
  // An operation on constants is computed here and becomes a constant. It is computed by IR.run, the same meaning of
  // w that every check of this lowering uses, so folding adds no meaning of its own.
  const consts = new Map(), PURE = /^w\.(add|sub|and|or|xor|shl|shr|eq|ltu|sel)$/;
  const fold = (op, vs, attrs) => IR.evalOp(op, attrs, vs);
  const out = (into, op, args, attrs, origin, bits) => {
    if (PURE.test(op) && args.every((a) => consts.has(a))) return k(into, fold(op, args.map((a) => consts.get(a)), attrs), origin);
    const o = b.op(op, args, attrs, origin); o.w = op === 'w.ram.st8' || op === 'w.bus.wr' ? 0 : 32; o.bound = bits; into.push(o); maxbits.set(o.id, bits);
    if (op === 'w.const') consts.set(o.id, attrs.v);
    return o.id;
  };
  // every g operation lowered, with its operands' widths and their bounds here: the rule instances this block used
  const width = new Map(), used = [];
  for (const o of IR.allOps(block.body)) width.set(o.id, o.w);
  const note = (o, a) => {
    const attrs = o.op === 'g.slice' ? { lo: o.attrs.lo, n: o.attrs.n } : o.op === 'g.zext' ? { n: o.attrs.n } : o.op === 'g.sext' ? { n: o.attrs.n, from: o.attrs.from } : {};
    used.push({ op: o.op.slice(2), ws: o.args.map((x) => width.get(x)), bounds: a.map((x) => maxbits.get(x)), attrs, w: o.w });
  };
  const R = (id) => (sub.has(id) ? sub.get(id) : id);
  const bits = (id) => maxbits.get(R(id));
  const k = (into, v, origin) => out(into, 'w.const', [], { v: v >>> 0 }, origin, Math.max(1, 32 - Math.clz32(v >>> 0)));
  const maskTo = (into, id, n, origin) => (n >= 32 || bits(id) <= n ? id : out(into, 'w.and', [id, k(into, S.mask(n), origin)], {}, origin, n));
  const walk = (region) => {
    const into = [];
    for (const o of region) {
      const a = o.args.map(R), O = o.origin, at = o.attrs;
      const set = (id) => sub.set(o.id, id);
      if (/^g\.(add|sub|and|or|xor|not|eq|ult|ite|slice|concat|zext|sext)$/.test(o.op)) note(o, a);
      switch (o.op) {
        case 'if': { const c = b.op('if', [a[0]], at, O); c.regions = o.regions.map(walk); into.push(c); break; }
        case 'exit': { const locs = {}; for (const [n, v] of Object.entries(at.locs)) locs[n] = R(v); into.push(b.op('exit', [], { ...at, locs }, O)); break; }
        case 'g.const': set(k(into, at.v, O)); break;
        case 'g.in': set(out(into, 'w.get', [], { loc: at.loc }, O, at.bound ?? o.w)); break;
        case 'g.add': set(maskTo(into, out(into, 'w.add', a, {}, O, Math.max(bits(a[0]), bits(a[1])) + 1), o.w, O)); break;
        case 'g.sub': { const d = out(into, 'w.sub', a, {}, O, 32); set(opts.plant === 'sub-mask' ? d : maskTo(into, d, o.w, O)); break; } // opts.plant: a deliberate bug, for the check
        case 'g.and': set(out(into, 'w.and', a, {}, O, Math.min(bits(a[0]), bits(a[1])))); break;
        case 'g.or': set(out(into, 'w.or', a, {}, O, Math.max(bits(a[0]), bits(a[1])))); break;
        case 'g.xor': set(out(into, 'w.xor', a, {}, O, Math.max(bits(a[0]), bits(a[1])))); break;
        case 'g.not': set(out(into, 'w.xor', [a[0], k(into, S.mask(o.w), O)], {}, O, o.w)); break;
        case 'g.eq': set(out(into, 'w.eq', a, {}, O, 1)); break;
        case 'g.ult': set(out(into, 'w.ltu', a, {}, O, 1)); break;
        case 'g.ite': set(out(into, 'w.sel', a, {}, O, Math.max(bits(a[1]), bits(a[2])))); break;
        case 'g.zext': set(a[0]); break;
        case 'g.slice': {
          const sh = at.lo ? out(into, 'w.shr', [a[0]], { k: at.lo }, O, Math.max(1, bits(a[0]) - at.lo)) : a[0];
          set(maskTo(into, sh, at.n, O));
          break;
        }
        case 'g.concat': set(out(into, 'w.or', [out(into, 'w.shl', [a[0]], { k: at.lw }, O, bits(a[0]) + at.lw), a[1]], {}, O, bits(a[0]) + at.lw)); break;
        case 'g.sext': {
          const s = k(into, 2 ** (at.from - 1), O);
          set(maskTo(into, out(into, 'w.sub', [out(into, 'w.xor', [a[0], s], {}, O, at.from), s], {}, O, 32), at.n, O));
          break;
        }
        case 'f.add8': case 'f.sub8': recs.set(o.id, { kind: o.op, a, origin: O }); break;
        case 'f.res': case 'f.c': case 'f.h': {
          const r = recs.get(o.args[0]), [x, y, c] = r.a, add = r.kind === 'f.add8';
          if (o.op === 'f.h') {
            const lx = out(into, 'w.and', [x, k(into, 15, O)], {}, O, 4), ly = out(into, 'w.and', [y, k(into, 15, O)], {}, O, 4);
            if (add) set(out(into, 'w.shr', [out(into, 'w.add', [out(into, 'w.add', [lx, ly], {}, O, 5), c], {}, O, 5)], { k: 4 }, O, 1));
            else set(out(into, 'w.ltu', [lx, out(into, 'w.add', [ly, c], {}, O, 5)], {}, O, 1));
          } else if (add) {
            if (!r.sum) r.sum = out(into, 'w.add', [out(into, 'w.add', [x, y], {}, O, 9), c], {}, O, 9);
            set(o.op === 'f.res' ? maskTo(into, r.sum, 8, O) : out(into, 'w.shr', [r.sum], { k: 8 }, O, 1));
          } else {
            if (o.op === 'f.res') set(maskTo(into, out(into, 'w.sub', [out(into, 'w.sub', [x, y], {}, O, 32), c], {}, O, 32), 8, O));
            else set(out(into, 'w.ltu', [x, out(into, 'w.add', [y, c], {}, O, 9)], {}, O, 1));
          }
          break;
        }
        case 'g.load': {
          const op = at.cls === 'private' ? 'w.ram.ld8' : 'w.bus.rd';
          set(out(into, op, a, { ...at }, O, 8));
          break;
        }
        case 'g.store': out(into, at.cls === 'private' ? 'w.ram.st8' : 'w.bus.wr', a, { ...at }, O, 0); break;
        default: throw new Error(`lower: ${o.op}`);
      }
    }
    return into;
  };
  // the values every block reads first, then the body
  return { ...block, body: walk(block.body), instances: used };
}

// ------------------------------------------------------------------ the whole stack, for one block
// blk: a block from the specializer. Returns the block at every level: the residual sem statements, g, g + f, w.
function pipeline(machine, blk, opts = {}) {
  const SP = require('../sem/specialize.js');
  const sem = SP.deadCode(blk.tpl.body);
  const g = lift(machine, blk, sem);
  const f = IR.dce(raiseFlags(g));
  const w = IR.dce(lower(f, opts));
  return { sem, g, f, w };
}

module.exports = { lift, raiseFlags, lower, pipeline };
