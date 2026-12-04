'use strict';
// Translation validation for Chapter 4's lowering, one rule instance at a time.
//
// A rule instance is one kind of sem operation at one combination of operand widths and attributes, as the
// specification uses it: `add` on two 9-bit values, `slice` of a 16-bit value at bit 8, and so on. The lowering also
// depends on how many bits each operand can actually have, which it tracks as a bound: a constant 1 has 1, an `and`
// with 15 has 4. So an instance found in a block, by `lower` itself, includes its operands' bounds. For each, the
// check builds a block holding just that operation in dialect g, with inputs below their bounds, lowers it to w,
// and compares the two, and checks that the result is below the bound the lowering claims for it:
//   - exhaustively, over every input, when the inputs have at most LIMIT bits between them;
//   - with an SMT solver (Z3, from Python), which proves the two equal for every input or gives a counterexample,
//     for every instance: alone for the wide ones, and as a second, independent check for the others.
// The raising rules of dialect f are checked the same way: each flag pattern, raised and lowered, against the
// pattern itself, over every 8-bit pair of operands and every carry in, and again with each operand a constant.

const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const S = require('../sem/core.js');
const IR = require('./ir.js');
const X = require('./passes.js');

const LIMIT = 20;

const keyOf = (op, ws, lo, n, bounds) => `${op}(${ws.join(',')})${op === 'slice' ? `@${lo}+${n}` : ''}${op === 'zext' || op === 'sext' ? `->${n}` : ''}${bounds && bounds.some((b, i) => b < ws[i]) ? `<${bounds.join(',')}>` : ''}`;
// every distinct (operation, operand widths, attributes) in a list of templates, at full width
function instances(templates) {
  const seen = new Map();
  const ex = (e) => {
    if (e.k !== 'op') return;
    e.a.forEach(ex);
    const key = keyOf(e.op, e.a.map((x) => x.w), e.lo, e.n);
    if (!seen.has(key)) seen.set(key, { key, op: e.op, ws: e.a.map((x) => x.w), lo: e.lo, n: e.n, w: e.w });
  };
  const walk = (ss) => { for (const s of ss) { for (const k of ['e', 'a', 'v', 'c']) if (s[k]) ex(s[k]); if (s.s === 'if') { walk(s.then); walk(s.else); } } };
  for (const t of templates) walk(t.body);
  return [...seen.values()].sort((a, b) => a.key.localeCompare(b.key));
}
// every distinct instance the lowering met in a set of lowered blocks, with its operands' bounds
function blockInstances(lowered) {
  const seen = new Map();
  for (const blk of lowered) for (const u of blk.instances) {
    const bounds = u.bounds.map((b, i) => Math.min(b, u.ws[i]));
    const key = keyOf(u.op, u.ws, u.attrs.lo, u.attrs.n, bounds);
    if (!seen.has(key)) seen.set(key, { key, op: u.op, ws: u.ws, lo: u.attrs.lo, n: u.attrs.n, w: u.w, bounds });
  }
  return [...seen.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// a block in dialect g computing one operation of its inputs x0, x1, x2
function oneOp(inst) {
  const b = IR.builder(), body = [];
  const ins = inst.ws.map((w, i) => { const o = b.op('g.in', [], { loc: `x${i}`, w, bound: inst.bounds ? inst.bounds[i] : w }); o.w = w; body.push(o); return o.id; });
  const attrs = {};
  if (inst.op === 'slice') Object.assign(attrs, { lo: inst.lo, n: inst.n });
  if (inst.op === 'zext') attrs.n = inst.n;
  if (inst.op === 'sext') Object.assign(attrs, { n: inst.n, from: inst.ws[0] });
  if (inst.op === 'concat') attrs.lw = inst.ws[1];
  const o = b.op(`g.${inst.op}`, ins, attrs); o.w = inst.w; body.push(o);
  body.push(b.op('exit', [], { locs: { y: o.id }, cycles: 0 }));
  return { body, next: b };
}

// run a block on inputs xs, returning y
const evalBlock = (blk, xs) => { const st = {}; xs.forEach((v, i) => { st[`x${i}`] = v; }); IR.run(blk, st, null, null); return st.y; };
// the bound the lowering claims for a block's result
const resultBound = (w) => { const ops = [...IR.allOps(w.body)], y = ops.find((o) => o.op === 'exit').attrs.locs.y; return ops.find((o) => o.id === y).bound; };

// every input below its bound (bits: the bound of each input); the result must also be below its claimed bound
function exhaustive(g, w, bits) {
  const total = bits.reduce((a, b) => a + b, 0), rb = w && resultBound(w);
  let cases = 0;
  const xs = new Array(bits.length).fill(0);
  for (let n = 0; n < 2 ** total; n++) {
    let rest = n;
    for (let i = 0; i < bits.length; i++) { xs[i] = rest % 2 ** bits[i]; rest = Math.floor(rest / 2 ** bits[i]); }
    const a = evalBlock(g, xs), b = evalBlock(w, xs);
    cases++;
    if (a !== b || (rb !== undefined && rb < 32 && b >= 2 ** rb)) return { cases, counterexample: xs.slice(), g: a, w: b };
  }
  return { cases };
}

// The two blocks as Z3 terms: g at the operations' own widths, w at 32 bits, inputs zero-extended.
function z3Terms(g, w, ws) {
  const terms = (blk, dialect) => {
    const t = new Map();
    let y = null;
    for (const o of IR.allOps(blk.body)) {
      const a = o.args.map((x) => t.get(x)), at = o.attrs;
      let e;
      switch (o.op) {
        case 'g.in': e = `x${at.loc.slice(1)}`; break;
        case 'w.get': e = `ZeroExt(${32 - ws[+at.loc.slice(1)]}, x${at.loc.slice(1)})`; break;
        case 'g.const': e = `BitVecVal(${at.v}, ${o.w})`; break;
        case 'w.const': e = `BitVecVal(${at.v}, 32)`; break;
        case 'g.add': case 'w.add': e = `(${a[0]} + ${a[1]})`; break;
        case 'g.sub': case 'w.sub': e = `(${a[0]} - ${a[1]})`; break;
        case 'g.and': case 'w.and': e = `(${a[0]} & ${a[1]})`; break;
        case 'g.or': case 'w.or': e = `(${a[0]} | ${a[1]})`; break;
        case 'g.xor': case 'w.xor': e = `(${a[0]} ^ ${a[1]})`; break;
        case 'g.not': e = `(~${a[0]})`; break;
        case 'g.eq': e = `If(${a[0]} == ${a[1]}, BitVecVal(1, 1), BitVecVal(0, 1))`; break;
        case 'g.ult': e = `If(ULT(${a[0]}, ${a[1]}), BitVecVal(1, 1), BitVecVal(0, 1))`; break;
        case 'w.eq': e = `If(${a[0]} == ${a[1]}, BitVecVal(1, 32), BitVecVal(0, 32))`; break;
        case 'w.ltu': e = `If(ULT(${a[0]}, ${a[1]}), BitVecVal(1, 32), BitVecVal(0, 32))`; break;
        case 'g.ite': e = `If(${a[0]} == BitVecVal(1, 1), ${a[1]}, ${a[2]})`; break;
        case 'w.sel': e = `If(${a[0]} != BitVecVal(0, 32), ${a[1]}, ${a[2]})`; break;
        case 'g.slice': e = `Extract(${at.lo + at.n - 1}, ${at.lo}, ${a[0]})`; break;
        case 'g.concat': e = `Concat(${a[0]}, ${a[1]})`; break;
        case 'g.zext': e = `ZeroExt(${at.n - at.from || at.n - g_w(blk, o.args[0])}, ${a[0]})`; break;
        case 'g.sext': e = `SignExt(${at.n - at.from}, ${a[0]})`; break;
        case 'w.shl': e = `(${a[0]} << ${at.k})`; break;
        case 'w.shr': e = `LShR(${a[0]}, ${at.k})`; break;
        case 'exit': y = t.get(at.locs.y); continue;
        default: throw new Error(`z3: ${o.op} in ${dialect}`);
      }
      t.set(o.id, e);
    }
    return y;
  };
  const g_w = (blk, id) => [...IR.allOps(blk.body)].find((o) => o.id === id).w;
  return { gt: terms(g, 'g'), wt: terms(w, 'w') };
}

// prove a batch of instances with Z3; returns { key: 'proved' | counterexample text }
function prove(batch) {
  if (!batch.length) return {};
  let py = 'from z3 import *\nimport json\nres = {}\n';
  for (const { key, g, w, ws, outW, bounds } of batch) {
    const { gt, wt } = z3Terms(g, w, ws), rb = resultBound(w);
    py += `s = Solver()\n${ws.map((x, i) => `x${i} = BitVec('x${i}', ${x})`).join('\n')}\n`;
    if (bounds) bounds.forEach((b, i) => { if (b < ws[i]) py += `s.add(ULT(x${i}, BitVecVal(${2 ** b}, ${ws[i]})))\n`; });
    py += `s.add(Or(ZeroExt(${32 - outW}, ${gt}) != ${wt}${rb !== undefined && rb < 32 ? `, Not(ULT(${wt}, BitVecVal(${2 ** rb}, 32)))` : ''}))\n`;
    py += `r = s.check()\nres[${JSON.stringify(key)}] = 'proved' if r == unsat else str(s.model()) if r == sat else 'unknown'\n`;
  }
  py += 'print(json.dumps(res))\n';
  const f = path.join(os.tmpdir(), `z3-${process.pid}.py`);
  fs.writeFileSync(f, py);
  try { return JSON.parse(execFileSync('python3', ['-I', f], { encoding: 'utf8' })); } finally { fs.unlinkSync(f); }
}

// validate the lowering of every instance; returns the per-instance results and totals. Instances come from the
// templates (full width) and, with opts.blocks, from the lowered blocks (with their bounds).
function validateLowering(templates, opts = {}) {
  const lowerFn = opts.lower || X.lower;
  const seen = new Set(), list = [];
  for (const inst of [...instances(templates), ...(opts.blocks ? blockInstances(opts.blocks) : [])]) if (!seen.has(inst.key)) { seen.add(inst.key); list.push(inst); }
  const results = [], all = [];
  for (const inst of list) {
    const g = oneOp(inst), w = IR.dce(lowerFn(g)), bounds = inst.bounds || inst.ws;
    const bits = bounds.reduce((a, b) => a + b, 0);
    const x = { key: inst.key, g, w, ws: inst.ws, outW: inst.w, bits, bounds: inst.bounds };
    if (bits <= LIMIT) results.push({ key: inst.key, method: 'exhaustive', bits, fromBlock: !!inst.bounds, ...exhaustive(g, w, bounds) });
    all.push(x);
  }
  if (opts.smt !== false) {
    const proofs = prove(all);
    for (const x of all) {
      if (x.bits > LIMIT) results.push({ key: x.key, method: 'smt', bits: x.bits, fromBlock: !!x.bounds, result: proofs[x.key] });
      else results.find((r) => r.key === x.key).smt = proofs[x.key]; // the second check of an enumerated instance
    }
  }
  const failed = results.filter((r) => r.counterexample || (r.method === 'smt' && r.result !== 'proved') || (r.smt && r.smt !== 'proved'));
  return { instances: list.length, results, failed, exhaustive: results.filter((r) => r.method === 'exhaustive').length,
    cases: results.reduce((n, r) => n + (r.cases || 0), 0), smt: results.filter((r) => r.method === 'smt').length };
}

// The raising rules: each flag shape of the specification, as g, against itself raised to f and lowered to w.
// Inputs: a and b (8 bits) and the carry in c (1 bit): 2^17 cases each. Each shape is checked three ways: with a and
// b as inputs, with a a constant, and with b a constant (every one of the 256), because the specializer often
// leaves a constant there and raiseFlags recognizes a constant operand by a path of its own.
function flagShapes() {
  const shapes = [];
  const mk = (name, build, uses = 'ab') => {
    for (const konst of ['', ...uses]) {
      const values = konst ? Array.from({ length: 256 }, (_, v) => v) : [null];
      const blocks = values.map((kv) => {
        const b = IR.builder(), body = [];
        const v = (w, i) => { const o = b.op('g.in', [], { loc: `x${i}`, w }); o.w = w; body.push(o); return o.id; };
        const ins = { a: v(8, 0), b: v(8, 1) }, C = v(1, 2);
        const op = (o, args, attrs, w) => { const x = b.op(`g.${o}`, args, attrs); x.w = w; body.push(x); return x.id; };
        const k = (w, val) => { const x = b.op('g.const', [], { w, v: val }); x.w = w; body.push(x); return x.id; };
        // an operand zero-extended to n bits (9: the byte; 5: its low nibble), or the constant the specializer leaves
        const ext = (which, n) => {
          if (which === konst) return k(n, n === 9 ? kv : kv & 15);
          const x = ins[which];
          return op('zext', [n === 9 ? x : op('slice', [x], { lo: 0, n: 4 }, 4)], { n }, n);
        };
        const nib = (which) => (which === konst ? k(4, kv & 15) : op('slice', [ins[which]], { lo: 0, n: 4 }, 4));
        const y = build({ A: (n) => ext('a', n), B: (n) => ext('b', n), lo4: nib, C, op, k, z: (x, n) => op('zext', [x], { n }, n) });
        body.push(b.op('exit', [], { locs: { y }, cycles: 0 }));
        return { body, next: b, konst, kv };
      });
      shapes.push({ name: konst ? `${name}, ${konst} constant` : name, blocks, konst });
    }
  };
  const add = (op, x, y, w) => op('add', [x, y], {}, w);
  mk('carry of a + b', ({ A, B, op }) => op('slice', [add(op, A(9), B(9), 9)], { lo: 8, n: 1 }, 1));
  mk('carry of a + b + c', ({ A, B, C, op, z }) => op('slice', [add(op, add(op, A(9), B(9), 9), z(C, 9), 9)], { lo: 8, n: 1 }, 1));
  mk('result of a + b', ({ A, B, op }) => op('slice', [add(op, A(9), B(9), 9)], { lo: 0, n: 8 }, 8));
  mk('result of a + b + c', ({ A, B, C, op, z }) => op('slice', [add(op, add(op, A(9), B(9), 9), z(C, 9), 9)], { lo: 0, n: 8 }, 8));
  mk('half carry of a + b', ({ A, B, op }) => op('slice', [add(op, A(5), B(5), 5)], { lo: 4, n: 1 }, 1));
  mk('half carry of a + b + c', ({ A, B, C, op, z }) => op('slice', [add(op, add(op, A(5), B(5), 5), z(C, 5), 5)], { lo: 4, n: 1 }, 1));
  mk('borrow of a - b', ({ A, B, op }) => op('ult', [A(9), B(9)], {}, 1));
  mk('borrow of a - b - c', ({ A, B, C, op, z }) => op('ult', [A(9), add(op, B(9), z(C, 9), 9)], {}, 1));
  mk('half borrow of a - b', ({ A, B, op }) => op('ult', [A(5), B(5)], {}, 1));
  mk('half borrow of a - b - c', ({ A, B, C, op, z }) => op('ult', [A(5), add(op, B(5), z(C, 5), 5)], {}, 1));
  mk('half carry of a + 1 (INC)', ({ lo4, op, k }) => op('eq', [lo4('a'), k(4, 15)], {}, 1), '');
  mk('half borrow of a - 1 (DEC)', ({ lo4, op, k }) => op('eq', [lo4('a'), k(4, 0)], {}, 1), '');
  return shapes;
}
// every shape and variant: raised (the pattern must be recognized) and lowered, against the shape itself
function validateRaising() {
  const out = [];
  for (const { name, blocks, konst } of flagShapes()) {
    let cases = 0, raised = Infinity, bad = null;
    for (const block of blocks) {
      const f = X.raiseFlags(block), w = IR.dce(X.lower(IR.dce(f)));
      raised = Math.min(raised, f.raised);
      // with an operand constant, its input is unused: run the other two over all their values
      const r = exhaustive(block, w, konst === 'a' ? [0, 8, 1] : konst === 'b' ? [8, 0, 1] : [8, 8, 1]);
      cases += r.cases;
      if (r.counterexample && !bad) bad = { kv: block.kv, ...r };
    }
    out.push({ name, raised, cases, counterexample: bad });
  }
  return out;
}

// ------------------------------------------------------------------ whole blocks
// Runs a residual program and lowered forms of it from the same states and compares what other hardware could
// see: the final state, the M-cycles, the accesses to regions that are not private with their cycles, and memory.
// Half the states put every location at 0, 1 or its maximum, where carries and wrapping happen; the other half
// are random. Memory remembers stores, so a load sees an earlier store, and RAM reached through ram.ld8 and
// ram.st8 is the same memory the bus reaches. classOf(a, dir) is the bus map's class of an address.
function rngOf(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }
function blockCheck(machine, sem, levels, { states = 200, seed = 5, classOf }) {
  const LOCS = Object.keys(machine.locations), W = machine.locations;
  const fn = S.compileStmts(sem).fn, r = rngOf(seed), fails = [];
  for (let k = 0; k < states; k++) {
    const st = {};
    for (const n of LOCS) st[n] = k % 2 ? [0, 1, 2 ** W[n] - 1][r() % 3] : r() % 2 ** W[n];
    const salt = r();
    const mk = () => {
      const mem = new Map(), t = [], init = (a) => Math.imul(a ^ salt, 2654435761) >>> 24;
      const get = (a) => (mem.has(a) ? mem.get(a) : init(a));
      return {
        t, mem,
        io: { read: (a, cy) => { if (classOf(a, 'read') !== 'private') t.push('r', a, cy); return get(a); },
          write: (a, v, cy) => { mem.set(a, v & 0xff); if (classOf(a, 'write') !== 'private') t.push('w', a, v, cy); } },
        ram: { read: get, write: (a, v) => mem.set(a, v & 0xff) },
      };
    };
    const ref = { ...st }, e0 = mk(), c0 = fn(ref, e0.io, 0, [], 0);
    const memOf = (e) => JSON.stringify([...e.mem.entries()].sort((x, y) => x[0] - y[0]));
    levels.forEach((blk, li) => {
      const s2 = { ...st }, e = mk(), cy = IR.run(blk, s2, e.io, e.ram);
      if (cy !== c0 || JSON.stringify(s2) !== JSON.stringify(ref) || e.t.join() !== e0.t.join() || memOf(e) !== memOf(e0)) fails.push({ level: li, state: st, spec: ref, got: s2 });
    });
  }
  return { states, fails };
}

module.exports = { LIMIT, blockCheck, instances, blockInstances, oneOp, exhaustive, prove, validateLowering, flagShapes, validateRaising };
