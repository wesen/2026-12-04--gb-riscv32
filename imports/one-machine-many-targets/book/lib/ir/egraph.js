'use strict';
// An e-graph over dialect w, Chapter 5.
//
// An e-graph holds many equivalent programs at once. Its nodes are operations whose operands are e-classes, and an
// e-class is a set of nodes known to compute the same value. Adding a node that already exists returns its class
// (hash-consing); merging two classes records an equality, and `rebuild` restores the invariant that equal operands
// make equal nodes (congruence). Equality saturation applies every rule everywhere, merging each match with its
// right side, until nothing changes or a limit is reached; extraction then picks one node per class, the cheapest
// under a host's cost model (Willsey et al., "egg", POPL 2021).
//
// Each class carries two facts, kept up to date as classes merge: an upper bound on its value's significant bits,
// and its value when it is a constant. A node whose operands are all constants is folded when it is added, by IR.evalOp.
//
//   const eg = fromBlock(block)         the pure operations of a w block, with its effects and exits as roots
//   saturate(eg, rules, { iters, nodes })
//   extract(eg, cost)                   best node per class, with shared values counted once
//   toBlock(eg, block, choice)          the block again, each value computed by its chosen node

const IR = require('./ir.js');
const { RULES, constOf, bitsOf } = require('./rewrite.js');

const PURE = new Set(['w.const', 'w.get', 'w.add', 'w.sub', 'w.and', 'w.or', 'w.xor', 'w.shl', 'w.shr', 'w.eq', 'w.ltu', 'w.sel']);

class EGraph {
  constructor() { this.uf = []; this.cls = new Map(); this.memo = new Map(); this.unions = 0; }
  find(a) { while (this.uf[a] !== a) { this.uf[a] = this.uf[this.uf[a]]; a = this.uf[a]; } return a; }
  key(n) { return `${n.op}|${n.a ?? ''}|${n.args.map((x) => this.find(x)).join(',')}`; }
  get size() { let n = 0; for (const c of this.cls.values()) n += c.nodes.length; return n; }
  // n: { op, a (attribute: constant value, shift amount, location, or leaf id), args: [class ids], origin }
  add(n) {
    n = { ...n, args: n.args.map((x) => this.find(x)) };
    const k = this.key(n);
    if (this.memo.has(k)) return this.find(this.memo.get(k));
    const id = this.uf.length;
    this.uf.push(id);
    const c = { id, nodes: [n], bits: this.nodeBits(n), k: n.op === 'w.const' ? n.a : undefined };
    this.cls.set(id, c);
    this.memo.set(k, id);
    // constant folding: an operation on constants is equal to a constant
    if (c.k === undefined && n.op !== 'w.get' && PURE.has(n.op)) {
      const ks = n.args.map((x) => this.cls.get(this.find(x)).k);
      if (ks.length && ks.every((v) => v !== undefined)) {
        const v = IR.evalOp(n.op, { k: n.a }, ks);
        return this.union(id, this.add({ op: 'w.const', a: v, args: [], origin: n.origin }));
      }
    }
    return id;
  }
  nodeBits(n) {
    if (n.op === 'leaf') return 8;
    const attrs = n.op === 'w.const' ? { v: n.a } : n.op === 'w.get' ? { loc: n.a } : { k: n.a };
    return bitsOf(n.op, attrs, n.args.map((x) => this.cls.get(this.find(x)).bits));
  }
  union(a, b) {
    a = this.find(a); b = this.find(b);
    if (a === b) return a;
    const A = this.cls.get(a), B = this.cls.get(b);
    const [big, small] = A.nodes.length >= B.nodes.length ? [A, B] : [B, A];
    this.uf[small.id] = big.id;
    big.nodes.push(...small.nodes);
    big.bits = Math.min(big.bits, small.bits);
    if (big.k === undefined) big.k = small.k;
    this.cls.delete(small.id);
    this.unions++;
    return big.id;
  }
  // congruence closure: re-key every node under the current classes; two equal keys in different classes merge
  rebuild() {
    for (;;) {
      let merged = 0;
      this.memo = new Map();
      for (const c of [...this.cls.values()]) {
        if (!this.cls.has(c.id)) continue;
        const seen = new Set();
        c.nodes = c.nodes.filter((n) => { n.args = n.args.map((x) => this.find(x)); const k = this.key(n); if (seen.has(k)) return false; seen.add(k); return true; });
        for (const n of c.nodes) {
          const k = this.key(n), other = this.memo.get(k);
          if (other !== undefined && this.find(other) !== this.find(c.id)) { this.union(other, c.id); merged++; } else this.memo.set(k, this.find(c.id));
        }
      }
      // the bit bounds can only shrink as classes merge; run them to a fixpoint
      let changed = true;
      while (changed) {
        changed = false;
        for (const c of this.cls.values()) for (const n of c.nodes) { const b = this.nodeBits(n); if (b < c.bits) { c.bits = b; changed = true; } }
      }
      if (!merged) return;
    }
  }
  // all ways pattern `pat` matches class `id`, as bindings
  match(pat, id, env = {}) {
    id = this.find(id);
    if (typeof pat === 'string') {
      if (pat in env) return this.find(env[pat]) === id ? [env] : [];
      return [{ ...env, [pat]: id }];
    }
    const c = this.cls.get(id);
    if (pat[0] === 'const') {
      if (c.k === undefined) return [];
      const want = pat[1];
      if (typeof want === 'number') return c.k === want ? [env] : [];
      if (want in env) return env[want] === c.k ? [env] : [];
      return [{ ...env, [want]: c.k }];
    }
    const out = [];
    for (const n of c.nodes) {
      if (n.op !== `w.${pat[0]}`) continue;
      let envs = [env];
      if (pat[0] === 'shl' || pat[0] === 'shr') {
        const k = pat[2];
        if (typeof k === 'number') { if (n.a !== k) continue; } else if (k in env) { if (env[k] !== n.a) continue; } else envs = [{ ...env, [k]: n.a }];
        for (const e of envs) out.push(...this.match(pat[1], n.args[0], e));
        continue;
      }
      if (pat.length - 1 !== n.args.length) continue;
      for (let i = 1; i < pat.length; i++) envs = envs.flatMap((e) => this.match(pat[i], n.args[i - 1], e));
      out.push(...envs);
    }
    return out;
  }
  build(pat, env, origin) {
    if (typeof pat === 'string') return env[pat];
    if (pat[0] === 'const') return this.add({ op: 'w.const', a: constOf(pat[1], env), args: [], origin });
    if (pat[0] === 'shl' || pat[0] === 'shr') return this.add({ op: `w.${pat[0]}`, a: typeof pat[2] === 'number' ? pat[2] : env[pat[2]], args: [this.build(pat[1], env, origin)], origin });
    return this.add({ op: `w.${pat[0]}`, args: pat.slice(1).map((p) => this.build(p, env, origin)), origin });
  }
}

// both directions of every two-way rule
function directed(rules) {
  return rules.flatMap((r) => (r.both ? [r, { ...r, name: `${r.name}<`, lhs: r.rhs, rhs: r.lhs }] : [r]));
}

// ------------------------------------------------------------------ from a block
function fromBlock(block) {
  const eg = new EGraph(), of = new Map(), roots = new Set();
  const walk = (region) => {
    for (const o of region) {
      if (o.op === 'if') { roots.add(of.get(o.args[0])); o.regions.forEach(walk); continue; }
      if (o.op === 'exit') { for (const v of Object.values(o.attrs.locs)) roots.add(of.get(v)); continue; }
      if (PURE.has(o.op)) {
        const a = o.op === 'w.const' ? o.attrs.v : o.op === 'w.get' ? o.attrs.loc : o.attrs.k;
        of.set(o.id, eg.add({ op: o.op, a, args: o.args.map((x) => of.get(x)), origin: o.origin }));
        continue;
      }
      o.args.forEach((x) => roots.add(of.get(x)));
      if (o.op === 'w.ram.ld8' || o.op === 'w.bus.rd') of.set(o.id, eg.add({ op: 'leaf', a: o.id, args: [], origin: o.origin }));
    }
  };
  walk(block.body);
  eg.roots = roots; eg.of = of;
  return eg;
}

// ------------------------------------------------------------------ equality saturation
function saturate(eg, rules = RULES, { iters = 8, nodes = 4000 } = {}) {
  const rs = directed(rules), applied = {};
  let i = 0, saturated = false;
  for (; i < iters; i++) {
    const before = eg.unions, size0 = eg.size;
    const todo = [];
    for (const rule of rs) {
      for (const id of [...eg.cls.keys()]) {
        for (const env0 of eg.match(rule.lhs, id)) {
          const env = { ...env0, bits: (v) => eg.cls.get(eg.find(env0[v])).bits };
          if (rule.guard && !rule.guard(env)) continue;
          todo.push([rule, id, env]);
        }
      }
    }
    for (const [rule, id, env] of todo) {
      const origin = eg.cls.get(eg.find(id)).nodes.find((n) => n.origin)?.origin;
      const u0 = eg.unions;
      eg.union(id, eg.build(rule.rhs, env, origin));
      if (eg.unions > u0) applied[rule.name] = (applied[rule.name] || 0) + 1;
    }
    eg.rebuild();
    if (eg.unions === before && eg.size === size0) { saturated = true; break; }
    if (eg.size > nodes) break;
  }
  return { iterations: i + (saturated ? 1 : 0), saturated, applied, size: eg.size, classes: eg.cls.size };
}

// ------------------------------------------------------------------ cost models
// A cost model gives the host instructions a node costs, given which operand classes are constants. An operand that
// is a constant small enough for the instruction's immediate field costs nothing.
const fits12 = (v) => (v | 0) >= -2048 && (v | 0) <= 2047;
const RV32 = {
  name: 'rv32',
  node(n, ks) {
    switch (n.op) {
      case 'leaf': case 'w.get': return 0;
      case 'w.const': return n.a === 0 ? 0 : fits12(n.a) || (n.a & 0xfff) === 0 ? 1 : 2;
      case 'w.eq': return ks[0] === 0 || ks[1] === 0 ? 1 : 2;
      case 'w.sel': return 3;
      default: return 1;
    }
  },
  // is operand i of n free (folded into an immediate, or the zero register)?
  free(n, i, k) {
    if (k === 0) return true;
    if (k === undefined) return false;
    if (n.op === 'w.eq') return i === 1 && fits12(-k); // xori / addi then seqz
    return i === 1 && fits12(k) && ['w.add', 'w.and', 'w.or', 'w.xor', 'w.ltu'].includes(n.op);
  },
};
const WASM = {
  name: 'wasm',
  // a constant is pushed again at every use, so it is charged to the operation that uses it
  node(n, ks) {
    const pushes = ks.filter((k, i) => k !== undefined && !WASM.free(n, i, k)).length;
    switch (n.op) {
      case 'leaf': case 'w.get': case 'w.const': return 0;
      case 'w.shl': case 'w.shr': return 2 + pushes; // i32.const k, i32.shl
      default: return 1 + pushes;
    }
  },
  // a zero compared against is not pushed: i32.eqz, or, for 0 < x as a branch's test, x itself
  free(n, i, k) { return k === 0 && (n.op === 'w.eq' || (n.op === 'w.ltu' && i === 0)); },
};

// ------------------------------------------------------------------ extraction
// Tree costs first: a class costs its cheapest node plus its operands. That counts a shared operand once per use,
// so a second pass improves the choice by local search on the block's true total, in which each chosen node is
// counted once: it tries every other node of every chosen class, and keeps a change that lowers the total.
function extract(eg, cost = RV32) {
  const ids = [...eg.cls.keys()];
  const ksOf = (n) => n.args.map((x) => eg.cls.get(eg.find(x)).k);
  // a constant class is always written as its constant; no node may use its own class
  const allowed = (id, n) => (eg.cls.get(id).k === undefined || n.op === 'w.const') && !n.args.some((x) => eg.find(x) === id);
  const best = new Map(), c = new Map();
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of ids) {
      for (const n of eg.cls.get(id).nodes) {
        if (!allowed(id, n)) continue;
        const ks = ksOf(n);
        let s = cost.node(n, ks);
        for (let i = 0; i < n.args.length && s < Infinity; i++) {
          if (cost.free(n, i, ks[i])) continue;
          const a = eg.find(n.args[i]);
          s += c.has(a) ? c.get(a) : Infinity;
        }
        if (s < (c.has(id) ? c.get(id) : Infinity)) { c.set(id, s); best.set(id, n); changed = true; }
      }
    }
  }
  // the classes the roots reach through a choice, or null if the choice has a cycle
  const chosen = (b) => {
    const seen = new Set(), on = new Set();
    let cyclic = false;
    const go = (id) => {
      id = eg.find(id);
      if (on.has(id)) { cyclic = true; return; }
      if (seen.has(id) || cyclic) return;
      seen.add(id); on.add(id);
      const n = b.get(id), ks = ksOf(n);
      n.args.forEach((x, i) => { if (!cost.free(n, i, ks[i])) go(x); });
      on.delete(id);
    };
    for (const r of eg.roots) go(r);
    return cyclic ? null : seen;
  };
  const total = (b) => { const set = chosen(b); return set ? [...set].reduce((s, id) => s + cost.node(b.get(id), ksOf(b.get(id))), 0) : Infinity; };
  if (!chosen(best)) throw new Error('extract: the cheapest choice has a cycle');
  const tree = total(best);
  let score = tree, moves = 0;
  for (let pass = 0, improved = true; improved && pass < 8; pass++) {
    improved = false;
    for (const id of [...chosen(best)]) {
      for (const n of eg.cls.get(id).nodes) {
        if (n === best.get(id) || !allowed(id, n) || n.args.some((x) => !best.has(eg.find(x)))) continue;
        const old = best.get(id);
        best.set(id, n);
        const sc = total(best);
        if (sc < score) { score = sc; improved = true; moves++; } else best.set(id, old);
      }
    }
  }
  return { best, cost: score, treeCost: tree, moves };
}

// ------------------------------------------------------------------ back to a block
// Walks the original block. Effects, branches and exits stay where they were; every value they use is computed by
// its class's chosen node, at the first place it is needed: in the region of the use, or an enclosing one.
function toBlock(eg, block, best) {
  const b = block.next, newOf = new Map();
  const region = (ops, scopes) => {
    const out = [], here = new Map(), sc = [...scopes, here];
    const mat = (cls) => {
      cls = eg.find(cls);
      for (let i = sc.length - 1; i >= 0; i--) if (sc[i].has(cls)) return sc[i].get(cls);
      const n = best.get(cls);
      let id;
      if (n.op === 'leaf') {
        if (!newOf.has(n.a)) throw new Error(`value %${n.a} is not available here`);
        id = newOf.get(n.a);
      } else {
        const args = n.args.map(mat);
        const attrs = n.op === 'w.const' ? { v: n.a } : n.op === 'w.get' ? { loc: n.a } : n.op === 'w.shl' || n.op === 'w.shr' ? { k: n.a } : {};
        const o = b.op(n.op, args, attrs, n.op === 'w.const' || n.op === 'w.get' ? undefined : n.origin); o.w = 32; out.push(o);
        id = o.id;
      }
      here.set(cls, id);
      return id;
    };
    for (const o of ops) {
      if (PURE.has(o.op)) continue;
      if (o.op === 'if') { const c = mat(eg.of.get(o.args[0])); const x = b.op('if', [c], o.attrs, o.origin); x.regions = o.regions.map((r) => region(r, sc)); out.push(x); continue; }
      if (o.op === 'exit') { const locs = {}; for (const [k, v] of Object.entries(o.attrs.locs)) locs[k] = mat(eg.of.get(v)); out.push(b.op('exit', [], { ...o.attrs, locs }, o.origin)); continue; }
      const x = b.op(o.op, o.args.map((a) => mat(eg.of.get(a))), o.attrs, o.origin); x.w = o.w; out.push(x);
      if (o.op === 'w.ram.ld8' || o.op === 'w.bus.rd') newOf.set(o.id, x.id);
    }
    return out;
  };
  return { ...block, body: region(block.body, []) };
}

// the whole pass: saturate, extract for a host, rebuild
function optimize(block, { rules = RULES, cost = RV32, iters = 8, nodes = 4000 } = {}) {
  const eg = fromBlock(block);
  const sat = saturate(eg, rules, { iters, nodes });
  const ex = extract(eg, cost);
  const out = IR.dce(toBlock(eg, block, ex.best));
  return { block: out, sat, cost: ex.cost, treeCost: ex.treeCost };
}

module.exports = { EGraph, fromBlock, saturate, extract, toBlock, optimize, directed, RV32, WASM, PURE };
