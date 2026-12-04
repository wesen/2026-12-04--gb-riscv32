'use strict';
// Rule synthesis, Chapter 5: rules found by search instead of written by hand.
//
// harvest(blocks) collects the small expressions (up to three operations) that occur in a set of w blocks, with each
// leaf that is not a constant turned into a variable of the width its value can have: 1, 8 or 16 bits. For each such
// expression, synthesize() enumerates every smaller expression over the same variables and constants, smallest
// first, and keeps the cheapest one that computes the same value on every input in the variables' ranges. The search
// is bottom-up and keeps one expression per behaviour on a set of sample inputs, so that it never builds two
// expressions that the samples cannot tell apart (observational equivalence; Udupa et al. 2013). A candidate that
// matches on the samples is then checked on every input, which with at most 20 bits of variables is a proof.
//
// A synthesized rule rewrites the expression to its cheaper equal, guarded by its variables' widths. The idea is
// Souper's (Sasnauskas et al. 2017), applied to this IR; Ruler (Nandi et al. 2021) synthesizes whole rule sets the
// same way.

const IR = require('./ir.js');
const E = require('./egraph.js');
const { bitsOf } = require('./rewrite.js');

const VARS = ['?x', '?y', '?z', '?u'];
const BIN = ['add', 'sub', 'and', 'or', 'xor', 'ltu', 'eq'];

// ------------------------------------------------------------------ evaluating a term on concrete inputs
function evalTerm(t, env) {
  if (typeof t === 'string') return env[t];
  if (t[0] === 'const') return t[1] >>> 0;
  const a = evalTerm(t[1], env);
  switch (t[0]) {
    case 'shl': return (a << t[2]) >>> 0;
    case 'shr': return a >>> t[2];
  }
  const b = evalTerm(t[2], env);
  switch (t[0]) {
    case 'add': return (a + b) >>> 0; case 'sub': return (a - b) >>> 0;
    case 'and': return (a & b) >>> 0; case 'or': return (a | b) >>> 0; case 'xor': return (a ^ b) >>> 0;
    case 'ltu': return a < b ? 1 : 0; case 'eq': return a === b ? 1 : 0;
    case 'sel': return a ? b : evalTerm(t[3], env);
  }
  throw new Error(`evalTerm ${t[0]}`);
}
const size = (t) => (typeof t === 'string' || t[0] === 'const' ? 0 : 1 + size(t[1]) + (t[0] === 'shl' || t[0] === 'shr' ? 0 : size(t[2])));
// the RV32 cost model of egraph.js, applied to a term as a tree
function cost(t, model = E.RV32) {
  if (typeof t === 'string') return 0;
  if (t[0] === 'const') return model.node({ op: 'w.const', a: t[1], args: [] }, []);
  const kids = t[0] === 'shl' || t[0] === 'shr' ? [t[1]] : t.slice(1);
  const ks = kids.map((k) => (Array.isArray(k) && k[0] === 'const' ? k[1] >>> 0 : undefined));
  const n = { op: `w.${t[0]}`, a: t[0] === 'shl' || t[0] === 'shr' ? t[2] : undefined, args: kids };
  return model.node(n, ks) + kids.reduce((s, k, i) => s + (model.free(n, i, ks[i]) ? 0 : cost(k, model)), 0);
}

// ------------------------------------------------------------------ harvesting
// Every pure operation's tree, cut at 1, 2 and 3 operations; leaves that are not constants become variables.
function harvest(blocks, { maxOps = 3, maxBits = 20 } = {}) {
  const pats = new Map();
  for (const w of blocks) {
    const def = new Map(), bits = new Map();
    for (const o of IR.allOps(w.body)) { def.set(o.id, o); if (o.op.startsWith('w.')) bits.set(o.id, bitsOf(o.op, o.attrs, o.args.map((a) => bits.get(a)))); }
    for (const o of IR.allOps(w.body)) {
      if (!E.PURE.has(o.op) || o.op === 'w.const' || o.op === 'w.get') continue;
      for (let lim = 1; lim <= maxOps; lim++) {
        let n = 0;
        const vars = new Map();
        const t = (id) => {
          const d = def.get(id);
          if (d && d.op === 'w.const') return ['const', d.attrs.v >>> 0];
          if (!d || !E.PURE.has(d.op) || d.op === 'w.get' || n >= lim) {
            if (!vars.has(id)) { const b = bits.get(id); vars.set(id, { name: VARS[vars.size], w: b <= 1 ? 1 : b <= 8 ? 8 : b <= 16 ? 16 : 32 }); }
            return vars.get(id).name;
          }
          n++;
          const op = d.op.slice(2);
          return op === 'shl' || op === 'shr' ? [op, t(d.args[0]), d.attrs.k] : [op, ...d.args.map(t)];
        };
        const term = t(o.id);
        if (n < lim || vars.size > VARS.length) continue;
        const widths = [...vars.values()].map((v) => v.w);
        if (widths.reduce((s, x) => s + x, 0) > maxBits) continue;
        const key = JSON.stringify([term, widths]);
        const p = pats.get(key) || { term, widths, count: 0 };
        p.count++;
        pats.set(key, p);
      }
    }
  }
  return [...pats.values()].sort((a, b) => b.count - a.count);
}

// ------------------------------------------------------------------ search
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }
function samples(widths, n = 40, seed = 7) {
  const r = rng(seed), out = [];
  const edge = (w) => [0, 1, 2 ** w - 1, 2 ** (w - 1), 2 ** (w - 1) - 1, 15, 16].filter((v) => v < 2 ** w);
  for (let i = 0; i < n; i++) out.push(widths.map((w, j) => (i < 8 ? edge(w)[(i + j) % edge(w).length] : r() % 2 ** w)));
  return out;
}
function* allInputs(widths) {
  const n = widths.reduce((s, w) => s + w, 0);
  for (let v = 0; v < 2 ** n; v++) {
    let x = v;
    yield widths.map((w) => { const a = x % 2 ** w; x = Math.floor(x / 2 ** w); return a; });
  }
}
const envOf = (vals) => Object.fromEntries(vals.map((v, i) => [VARS[i], v]));
const consts = (t, out = new Set()) => { if (Array.isArray(t)) { if (t[0] === 'const') out.add(t[1] >>> 0); else t.slice(1).forEach((k) => consts(k, out)); } return out; };
const shifts = (t, out = new Set()) => { if (Array.isArray(t) && t[0] !== 'const') { if (t[0] === 'shl' || t[0] === 'shr') out.add(`${t[0]}:${t[2]}`); t.slice(1).forEach((k) => shifts(k, out)); } return out; };

// The cheapest term equal to `term` on all inputs in range, or null if none is cheaper.
function synthesize({ term, widths }, { maxSize = 2 } = {}) {
  const S = samples(widths), envs = S.map(envOf);
  const sig = (t) => envs.map((e) => evalTerm(t, e)).join(',');
  const target = sig(term), c0 = cost(term);
  const leaves = [...widths.map((_, i) => VARS[i]), ...[...new Set([0, 1, ...consts(term)])].map((v) => ['const', v])];
  const sh = [...shifts(term)].map((s) => s.split(':')).map(([op, k]) => [op, +k]);
  const seen = new Map(), bySize = [[]];
  let best = null;
  const offer = (t, s) => {
    const g = sig(t);
    if (g === target) {
      const c = cost(t);
      if (c < c0 && (!best || c < best.cost)) {
        const env = (vals) => envOf(vals);
        let ok = true;
        for (const vals of allInputs(widths)) { const e = env(vals); if (evalTerm(t, e) !== evalTerm(term, e)) { ok = false; break; } }
        if (ok) best = { term: t, cost: c };
      }
    }
    if (!seen.has(g) || cost(t) < cost(seen.get(g))) { if (!seen.has(g)) bySize[s].push(t); seen.set(g, t); }
  };
  for (const l of leaves) offer(l, 0);
  for (let s = 1; s <= maxSize && s < size(term); s++) {
    bySize[s] = [];
    for (const [op, k] of sh) for (const a of bySize[s - 1]) offer([op, a, k], s);
    for (let s1 = 0; s1 < s; s1++) {
      const s2 = s - 1 - s1;
      for (const op of BIN) for (const a of bySize[s1]) for (const b of bySize[s2]) offer([op, a, b], s);
    }
  }
  return best ? { from: term, to: best.term, widths, cost: [c0, best.cost], cases: 2 ** widths.reduce((s, w) => s + w, 0) } : null;
}

// rules for the e-graph, in rewrite.js's format: the found term replaces the harvested one, for inputs in range
function toRule(found, i) {
  const k = found.widths.length;
  const guard = (e) => found.widths.every((w, j) => e.bits(VARS[j]) <= w);
  return { name: `syn-${i}`, lhs: found.from, rhs: found.to, guard, synthesized: true, widths: found.widths, cases: found.cases, vars: k };
}
function synthRules(blocks, opts = {}) {
  const pats = harvest(blocks, opts), rules = [];
  for (const p of pats) {
    const f = synthesize(p, opts);
    if (f) rules.push({ ...toRule(f, rules.length), count: p.count, cost: f.cost });
  }
  return { harvested: pats.length, rules };
}

// The synthesized rules the book uses are kept in synth-rules.js, written by tools/synth-rules.js from the corpus
// of Chapter 4 as the hand-written rules leave it; checks/05-rewriting.js synthesizes them again and compares.
// Each carries a proof in rewrite.js's form, so Z3 proves it for all inputs in range, as it proves the hand-written ones.
function loadRules(data = require('./synth-rules.js')) {
  const below = (v, w) => `ULT(${v.slice(1)}, BitVecVal(${2 ** w}, 32))`;
  return data.map((r) => ({ ...r, guard: (e) => r.widths.every((w, j) => e.bits(VARS[j]) <= w),
    proof: () => [{ consts: {}, pre: r.widths.length ? `And(${r.widths.map((w, j) => below(VARS[j], w)).join(', ')}, True)` : 'True' }] }));
}

module.exports = { harvest, synthesize, synthRules, loadRules, evalTerm, cost, size, VARS };
