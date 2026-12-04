'use strict';
// Rewrite rules over dialect w, Chapter 5.
//
// A rule is { name, lhs, rhs, guard, both, proof }. Patterns are S-expressions over w's operations:
//   ['and', '?x', ['const', '#c']]   a w.and whose second operand is a constant; binds ?x to the first operand
//   ['shr', '?x', '#k']              a shift; its amount is an attribute, bound to #k
//   ['const', ['&', '#a', '#b']]     on a right side: a constant computed from bound constants
// `guard(env)` decides whether a match may be rewritten. It may read the bound constants and env.bits('?x'), an
// upper bound on the significant bits of ?x's value. A rule with `both` holds in both directions; the greedy
// rewriter uses it left to right only, the e-graph in both directions.
//
// Every rule is proved by Z3 before any pass uses it (proveRules). `proof()` lists the instances to prove: each
// fixes some constants to numbers, leaves the others symbolic, and states as a Z3 precondition what the guard
// promises about the variables. A guard that admits a constant must admit it only where some instance covers it.

const IR = require('./ir.js');

const ones = (k) => (k >= 32 ? 0xffffffff : 2 ** k - 1);
const kOfMask = (c) => { for (let k = 1; k <= 31; k++) if (c === ones(k)) return k; return 0; };
const below = (v, k) => (k >= 32 ? 'True' : `ULT(${v}, BitVecVal(${2 ** k}, 32))`);
const ks = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const C = (x) => ['const', x];

const RULES = [
  // masks that keep every bit a value can have
  { name: 'and-mask', lhs: ['and', '?x', C('#c')], rhs: '?x', guard: (e) => kOfMask(e['#c']) > 0 && e.bits('?x') <= kOfMask(e['#c']),
    proof: () => ks(1, 31).map((k) => ({ consts: { '#c': ones(k) }, pre: below('x', k) })) },
  { name: 'and-and', lhs: ['and', ['and', '?x', C('#a')], C('#b')], rhs: ['and', '?x', C(['&', '#a', '#b'])], proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'shr-and', lhs: ['shr', ['and', '?x', C('#c')], '#k'], rhs: ['and', ['shr', '?x', '#k'], C(['>>', '#c', '#k'])],
    proof: () => ks(0, 31).map((k) => ({ consts: { '#k': k }, pre: 'True' })) },
  // register pairs: the halves of (h << k) | l, and the low half of a sum through a pair
  { name: 'pair-high', lhs: ['shr', ['or', ['shl', '?h', '#k'], '?l'], '#k'], rhs: '?h', guard: (e) => e.bits('?l') <= e['#k'] && e.bits('?h') + e['#k'] <= 32,
    proof: () => ks(1, 31).map((k) => ({ consts: { '#k': k }, pre: `And(${below('l', k)}, ${below('h', 32 - k)})` })) },
  { name: 'pair-low', lhs: ['and', ['or', ['shl', '?h', '#k'], '?l'], C('#c')], rhs: '?l', guard: (e) => e['#k'] >= 1 && e['#k'] <= 31 && e['#c'] === ones(e['#k']) && e.bits('?l') <= e['#k'],
    proof: () => ks(1, 31).map((k) => ({ consts: { '#k': k, '#c': ones(k) }, pre: below('l', k) })) },
  { name: 'low-of-sum', lhs: ['and', ['add', ['or', ['shl', '?h', '#k'], '?l'], '?y'], C('#c')], rhs: ['and', ['add', '?l', '?y'], C('#c')],
    guard: (e) => e['#k'] >= 1 && e['#k'] <= 31 && e['#c'] === ones(e['#k']), proof: () => ks(1, 31).map((k) => ({ consts: { '#k': k, '#c': ones(k) }, pre: 'True' })) },
  // identities
  { name: 'xor-self', lhs: ['xor', '?x', '?x'], rhs: C(0), proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'sub-self', lhs: ['sub', '?x', '?x'], rhs: C(0), proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'and-self', lhs: ['and', '?x', '?x'], rhs: '?x', proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'or-self', lhs: ['or', '?x', '?x'], rhs: '?x', proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'or-zero', lhs: ['or', '?x', C(0)], rhs: '?x', proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'xor-zero', lhs: ['xor', '?x', C(0)], rhs: '?x', proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'add-zero', lhs: ['add', '?x', C(0)], rhs: '?x', proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'add-add', lhs: ['add', ['add', '?x', C('#a')], C('#b')], rhs: ['add', '?x', C(['+', '#a', '#b'])], proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'eq-one-bool', lhs: ['eq', '?b', C(1)], rhs: '?b', guard: (e) => e.bits('?b') <= 1, proof: () => [{ consts: {}, pre: below('b', 1) }] },
  { name: 'sel-bool', lhs: ['sel', '?b', C(1), C(0)], rhs: '?b', guard: (e) => e.bits('?b') <= 1, proof: () => [{ consts: {}, pre: below('b', 1) }] },
  // generalizations of rules that synthesis found (§5.3): each was found at a few constants, and holds at all of them
  { name: 'ltu-zero', lhs: ['ltu', '?x', C(0)], rhs: C(0), proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'snez', lhs: ['eq', ['eq', '?x', C(0)], C(0)], rhs: ['ltu', C(0), '?x'], proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'cp-zero', lhs: ['eq', ['and', ['sub', '?x', C('#k')], C(255)], C(0)], rhs: ['eq', '?x', C('#k')], guard: (e) => e.bits('?x') <= 8 && e['#k'] <= 255,
    proof: () => [{ consts: {}, pre: 'And(ULT(x, BitVecVal(256, 32)), ULE(k, BitVecVal(255, 32)))' }] },
  { name: 'mask-in-add', lhs: ['and', ['add', ['and', '?x', C('#c')], '?y'], C('#c')], rhs: ['and', ['add', '?x', '?y'], C('#c')], guard: (e) => kOfMask(e['#c']) > 0,
    proof: () => ks(1, 31).map((k) => ({ consts: { '#c': ones(k) }, pre: 'True' })) },
  { name: 'mask-in-sub', lhs: ['and', ['sub', ['and', '?x', C('#c')], '?y'], C('#c')], rhs: ['and', ['sub', '?x', '?y'], C('#c')], guard: (e) => kOfMask(e['#c']) > 0,
    proof: () => ks(1, 31).map((k) => ({ consts: { '#c': ones(k) }, pre: 'True' })) },
  { name: 'xor-xor', lhs: ['xor', ['xor', '?x', C('#a')], C('#b')], rhs: ['xor', '?x', C(['^', '#a', '#b'])], proof: () => [{ consts: {}, pre: 'True' }] },
  // range tests, as a bus handler's class check writes them: a <= x < b is one unsigned comparison
  { name: 'range', lhs: ['and', ['xor', ['ltu', '?x', C('#a')], C(1)], ['ltu', '?x', C('#b')]], rhs: ['ltu', ['sub', '?x', C('#a')], C(['-', '#b', '#a'])],
    guard: (e) => e['#a'] <= e['#b'], proof: () => [{ consts: {}, pre: 'ULE(a, b)' }] },
  { name: 'at-top', lhs: ['xor', ['ltu', '?x', C('#c')], C(1)], rhs: ['eq', '?x', C('#c')], guard: (e) => kOfMask(e['#c']) > 0 && e.bits('?x') <= kOfMask(e['#c']),
    proof: () => ks(1, 31).map((k) => ({ consts: { '#c': ones(k) }, pre: below('x', k) })) },
  // two ways to write the same test; which is cheaper depends on the host and on what else the block computes
  { name: 'ltu-one', lhs: ['ltu', '?x', C(1)], rhs: ['eq', '?x', C(0)], both: true, proof: () => [{ consts: {}, pre: 'True' }] },
  { name: 'not-bool', lhs: ['eq', '?b', C(0)], rhs: ['xor', '?b', C(1)], guard: (e) => e.bits('?b') <= 1, both: true, proof: () => [{ consts: {}, pre: below('b', 1) }] },
  { name: 'half-inc', lhs: ['shr', ['add', ['and', '?x', C(15)], C(1)], 4], rhs: ['eq', ['and', '?x', C(15)], C(15)], both: true,
    proof: () => [{ consts: {}, pre: 'True' }] },
  // commutativity, for the e-graph only: a greedy rewriter applying it would never stop
  ...['add', 'and', 'or', 'xor', 'eq'].map((op) => ({ name: `${op}-comm`, lhs: [op, '?x', '?y'], rhs: [op, '?y', '?x'], egraphOnly: true, proof: () => [{ consts: {}, pre: 'True' }] })),
];

// ------------------------------------------------------------------ constants on right sides
// computed by IR.evalOp, as every fold is
const CONST_OPS = { '&': 'w.and', '^': 'w.xor', '+': 'w.add', '-': 'w.sub' };
function constOf(c, env) {
  if (typeof c === 'number') return c >>> 0;
  if (typeof c === 'string') return env[c];
  const [f, a, b] = c, x = constOf(a, env), y = constOf(b, env);
  return f === '>>' ? IR.evalOp('w.shr', { k: y }, [x]) : IR.evalOp(CONST_OPS[f], {}, [x, y]);
}
// a pattern's value, given its constants and its variables' values
function evalPat(pat, env, vals) {
  if (typeof pat === 'string') return vals[pat];
  if (pat[0] === 'const') return constOf(pat[1], env);
  if (pat[0] === 'shl' || pat[0] === 'shr') return IR.evalOp(`w.${pat[0]}`, { k: typeof pat[2] === 'number' ? pat[2] : env[pat[2]] }, [evalPat(pat[1], env, vals)]);
  return IR.evalOp(`w.${pat[0]}`, {}, pat.slice(1).map((p) => evalPat(p, env, vals)));
}

// ------------------------------------------------------------------ proving
// Each instance becomes one Z3 query: is there an input satisfying the precondition on which the sides differ?
function z3Of(pat, env) {
  if (typeof pat === 'string') return pat.slice(1);
  if (pat[0] === 'const') {
    const c = pat[1];
    if (typeof c === 'number') return `BitVecVal(${c}, 32)`;
    if (typeof c === 'string') return env[c] !== undefined ? `BitVecVal(${env[c]}, 32)` : c.slice(1);
    const [f, a, b] = c, x = z3Of(['const', a], env), y = z3Of(['const', b], env);
    return f === '&' ? `(${x} & ${y})` : f === '^' ? `(${x} ^ ${y})` : f === '+' ? `(${x} + ${y})` : f === '-' ? `(${x} - ${y})` : `LShR(${x}, ${y})`;
  }
  const a = (i) => z3Of(pat[i], env);
  const k = () => (typeof pat[2] === 'number' ? pat[2] : env[pat[2]]);
  switch (pat[0]) {
    case 'add': return `(${a(1)} + ${a(2)})`; case 'sub': return `(${a(1)} - ${a(2)})`;
    case 'and': return `(${a(1)} & ${a(2)})`; case 'or': return `(${a(1)} | ${a(2)})`; case 'xor': return `(${a(1)} ^ ${a(2)})`;
    case 'shl': return `(${a(1)} << ${k()})`; case 'shr': return `LShR(${a(1)}, ${k()})`;
    case 'eq': return `If(${a(1)} == ${a(2)}, BitVecVal(1, 32), BitVecVal(0, 32))`;
    case 'ltu': return `If(ULT(${a(1)}, ${a(2)}), BitVecVal(1, 32), BitVecVal(0, 32))`;
    case 'sel': return `If(${a(1)} != 0, ${a(2)}, ${a(3)})`;
  }
  throw new Error(`z3Of ${pat[0]}`);
}
// the variables of a pattern that stand for values: ?x, and #c inside a constant (shift amounts are attributes)
const constNames = (c, out) => { if (typeof c === 'string') out.add(c); else if (Array.isArray(c)) { constNames(c[1], out); constNames(c[2], out); } return out; };
const valueNames = (pat, out = new Set()) => {
  if (typeof pat === 'string') { if (pat[0] === '?') out.add(pat); return out; }
  if (pat[0] === 'const') return constNames(pat[1], out);
  (pat[0] === 'shl' || pat[0] === 'shr' ? [pat[1]] : pat.slice(1)).forEach((p) => valueNames(p, out));
  return out;
};
// Z3 runs in Python, outside the browser: the modules it needs are loaded only here
function z3Run(py) {
  const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
  const f = path.join(os.tmpdir(), `rules-${process.pid}-${Date.now()}.py`);
  fs.writeFileSync(f, py);
  try { return JSON.parse(execFileSync('python3', ['-I', f], { encoding: 'utf8', maxBuffer: 1 << 26 })); } finally { fs.unlinkSync(f); }
}
// rules: [{ name, lhs, rhs, proof }]. Returns { name: { instances, proved, counterexample } }.
function proveRules(rules = RULES) {
  let py = 'from z3 import *\nimport json\nres = {}\n';
  const meta = [];
  for (const rule of rules) {
    const vs = [...new Set([...valueNames(rule.lhs), ...valueNames(rule.rhs)])];
    rule.proof().forEach((inst, n) => {
      const key = `${rule.name}#${n}`;
      const decl = vs.filter((v) => inst.consts[v] === undefined).map((v) => `${v.slice(1)} = BitVec('${v.slice(1)}', 32)`);
      py += `s = Solver()\n${decl.join('\n')}\ns.add(${inst.pre})\ns.add(${z3Of(rule.lhs, inst.consts)} != ${z3Of(rule.rhs, inst.consts)})\n`;
      py += `res[${JSON.stringify(key)}] = 'proved' if s.check() == unsat else str(s.model())\n`;
      meta.push({ rule: rule.name, key, inst });
    });
  }
  py += 'print(json.dumps(res))\n';
  const res = z3Run(py), out = {};
  for (const m of meta) {
    const r = out[m.rule] || (out[m.rule] = { instances: 0, proved: 0, counterexample: null });
    r.instances++;
    if (res[m.key] === 'proved') r.proved++; else if (!r.counterexample) r.counterexample = { consts: m.inst.consts, model: res[m.key] };
  }
  return out;
}

// The guard is what the optimizer runs; the precondition is what Z3 proves. Nothing makes them the same statement, so
// this tests the guard itself: on sampled constants and bounds it admits, the two sides must be equal for values
// within the bounds (the largest, zero, and random ones). It cannot prove a guard, but it finds a careless one.
function testGuards(rules = RULES, { samples = 4000, seed = 7 } = {}) {
  let s = seed >>> 0 || 1;
  const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };
  const out = {};
  for (const rule of rules.filter((x) => x.guard)) {
    const vars = [...valueNames(rule.lhs)].filter((v) => v[0] === '?');
    const cnames = [...new Set([...constNamesOf(rule.lhs), ...constNamesOf(rule.rhs)])];
    // candidate constants: those the proof's instances fix, small numbers, masks, and random words
    const insts = rule.proof ? rule.proof() : [], fixed = insts.flatMap((i) => Object.values(i.consts));
    const pool = [...fixed, ...ks(0, 40), ...ks(1, 32).map(ones), 255, 0x8000, 0xa000, 0xc000];
    const res = out[rule.name] = { admitted: 0, tried: 0, failures: [] };
    for (let n = 0; n < samples; n++) {
      const env = {}, bits = {};
      // half the time, the constants of one of the proof's instances; else each drawn on its own
      const inst = insts.length && r() % 2 ? insts[r() % insts.length].consts : {};
      for (const c of cnames) env[c] = c in inst ? inst[c] : r() % 4 === 0 ? r() >>> 0 : pool[r() % pool.length] >>> 0;
      for (const v of vars) bits[v] = 1 + (r() % 32);
      env.bits = (v) => bits[v];
      res.tried++;
      if (!rule.guard(env)) continue;
      res.admitted++;
      for (let k = 0; k < 4; k++) {
        const vals = {};
        for (const v of vars) { const top = ones(bits[v]); vals[v] = k === 0 ? top : k === 1 ? 0 : (r() >>> 0) & top; }
        const a = evalPat(rule.lhs, env, vals), b = evalPat(rule.rhs, env, vals);
        if (a !== b && res.failures.length < 3) res.failures.push({ consts: Object.fromEntries(cnames.map((c) => [c, env[c]])), bits: { ...bits }, vals, lhs: a, rhs: b });
      }
    }
  }
  return out;
}
const constNamesOf = (pat, out = new Set()) => {
  if (typeof pat === 'number') return out;
  if (typeof pat === 'string') { if (pat[0] === '#') out.add(pat); return out; }
  if (pat[0] === 'const') return constNames(pat[1], out);
  pat.slice(1).forEach((p) => constNamesOf(p, out));
  return out;
};

// The bound analysis every guard reads, proved: each case of bitsOf below, as one Z3 query over symbolic bounds.
// a and b are the operands' bounds (1 to 32), k a shift amount; the claim is that the result is below 2^bound.
function proveBits() {
  const cases = {
    add: 'Min32(Max(a, b) + 1)', and: 'Min(a, b)', or: 'Max(a, b)', xor: 'Max(a, b)',
    shl: 'Min32(a + k)', shr: 'If(UGT(a, k), a - k, BitVecVal(1, 64))', sel: 'Max(a, b)',
  };
  const expr = { add: 'x + y', and: 'x & y', or: 'x | y', xor: 'x ^ y', shl: 'x << k32', shr: 'LShR(x, k32)', sel: 'If(c != 0, x, y)' };
  let py = `from z3 import *
import json
def Max(p, q): return If(UGT(p, q), p, q)
def Min(p, q): return If(ULT(p, q), p, q)
def Min32(p): return Min(p, BitVecVal(32, 64))
res = {}
`;
  for (const [op, bound] of Object.entries(cases)) {
    py += `x, y, c, k32 = BitVecs('x y c k32', 32)
a, b, k = BitVecs('a b k', 64)
s = Solver()
s.add(UGE(a, 1), ULE(a, 32), UGE(b, 1), ULE(b, 32), ULE(k, 31), k32 == Extract(31, 0, k))
s.add(ULT(ZeroExt(32, x), BitVecVal(1, 64) << a), ULT(ZeroExt(32, y), BitVecVal(1, 64) << b))
s.add(UGE(ZeroExt(32, ${expr[op]}), BitVecVal(1, 64) << (${bound})))
res[${JSON.stringify(op)}] = 'proved' if s.check() == unsat else str(s.model())
`;
  }
  py += 'print(json.dumps(res))\n';
  return z3Run(py);
}

// ------------------------------------------------------------------ matching against a block, for the greedy rewriter
function match(pat, id, def, env = {}) {
  if (typeof pat === 'string') {
    if (pat in env) return env[pat] === id ? env : null;
    return { ...env, [pat]: id };
  }
  const o = def.get(id);
  if (!o) return null;
  if (pat[0] === 'const') {
    if (o.op !== 'w.const') return null;
    const c = pat[1];
    if (typeof c === 'number') return o.attrs.v === c ? env : null;
    if (c in env) return env[c] === o.attrs.v ? env : null;
    return { ...env, [c]: o.attrs.v };
  }
  if (o.op !== `w.${pat[0]}`) return null;
  let e = env;
  if (pat[0] === 'shl' || pat[0] === 'shr') {
    const k = pat[2];
    if (typeof k === 'number') { if (o.attrs.k !== k) return null; } else if (k in e) { if (e[k] !== o.attrs.k) return null; } else e = { ...e, [k]: o.attrs.k };
    return match(pat[1], o.args[0], def, e);
  }
  if (pat.length - 1 !== o.args.length) return null;
  for (let i = 1; i < pat.length && e; i++) e = match(pat[i], o.args[i - 1], def, e);
  return e;
}

// An upper bound on the significant bits of a w value, from its operation and its operands' bounds.
function bitsOf(op, attrs, argBits, argConst = []) {
  const b = (i) => argBits[i] ?? 32;
  switch (op) {
    case 'w.const': return Math.max(1, 32 - Math.clz32(attrs.v));
    case 'w.get': return ['SP', 'PC'].includes(attrs.loc) ? 16 : ['FZ', 'FN', 'FH', 'FC', 'IME', 'EIP', 'HBUG'].includes(attrs.loc) ? 1 : attrs.loc === 'MODE' ? 2 : 8;
    case 'w.ram.ld8': case 'w.bus.rd': return 8;
    case 'w.add': return Math.min(32, Math.max(b(0), b(1)) + 1);
    case 'w.and': return Math.min(b(0), b(1));
    case 'w.or': case 'w.xor': return Math.max(b(0), b(1));
    case 'w.shl': return Math.min(32, b(0) + attrs.k);
    case 'w.shr': return Math.max(1, b(0) - attrs.k);
    case 'w.eq': case 'w.ltu': return 1;
    case 'w.sel': return Math.max(b(1), b(2));
    default: return 32;
  }
}

// ------------------------------------------------------------------ greedy term rewriting
// Rewrites every pure operation whose tree matches a rule's left side, in the order the rules are listed, until no
// rule applies. Rules marked both are used left to right only; commutativity is left out.
function rewriteBlock(block, rules = RULES.filter((r) => !r.egraphOnly), { maxRounds = 20 } = {}) {
  const next = block.next, applied = {};
  let body = block.body, rounds = 0;
  for (;;) {
    const def = new Map(), bits = new Map(), subst = new Map();
    const R = (id) => (subst.has(id) ? R(subst.get(id)) : id);
    let changed = 0;
    const note = (o) => { def.set(o.id, o); bits.set(o.id, bitsOf(o.op, o.attrs, o.args.map((a) => bits.get(a)))); };
    const walk = (region) => region.flatMap((o0) => {
      if (o0.regions) return [{ ...o0, args: o0.args.map(R), regions: o0.regions.map(walk) }];
      if (o0.op === 'exit') { const locs = {}; for (const [k, v] of Object.entries(o0.attrs.locs)) locs[k] = R(v); return [{ ...o0, attrs: { ...o0.attrs, locs } }]; }
      const o = { ...o0, args: o0.args.map(R) };
      note(o);
      if (/\.(ld8|st8|rd|wr)$/.test(o.op) || o.op === 'w.const' || o.op === 'w.get') return [o];
      for (const rule of rules) {
        const env0 = match(rule.lhs, o.id, def);
        if (!env0) continue;
        const env = { ...env0, bits: (v) => bits.get(env0[v]) ?? 32 };
        if (rule.guard && !rule.guard(env)) continue;
        const out = [];
        const build = (pat) => {
          if (typeof pat === 'string') return env[pat];
          if (pat[0] === 'const') { const c = next.op('w.const', [], { v: constOf(pat[1], env) }, o.origin); c.w = 32; out.push(c); note(c); return c.id; }
          const sh = pat[0] === 'shl' || pat[0] === 'shr';
          const args = (sh ? [pat[1]] : pat.slice(1)).map(build);
          const n = next.op(`w.${pat[0]}`, args, sh ? { k: typeof pat[2] === 'number' ? pat[2] : env[pat[2]] } : {}, o.origin); n.w = 32; out.push(n); note(n);
          return n.id;
        };
        subst.set(o.id, build(rule.rhs));
        applied[rule.name] = (applied[rule.name] || 0) + 1; changed++;
        return [o, ...out];
      }
      return [o];
    });
    body = IR.dce({ body: walk(body) }).body;
    rounds++;
    if (!changed || rounds >= maxRounds) break;
  }
  return { ...IR.dce({ ...block, body }), applied, rounds };
}

module.exports = { evalPat, testGuards, proveBits, RULES, proveRules, z3Run, z3Of, match, bitsOf, constOf, rewriteBlock, ones, kOfMask };
