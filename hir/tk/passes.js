'use strict';
// hir/tk/passes.js — GBRV-011: the book's HIR passes (imports/.../lib/hir/passes.js) as toolkit passes over the HIR of
// hir/tk/hir.js. Each port must decide exactly as the book's pass does: ttmp/.../GBRV-011.../scripts/03-pass-check.js
// runs both on every region of the three games, at every place the pipeline runs the pass, and compares the modules.
//
//   PORTED      { name: toolkit pass } for the passes ported so far, under the book's names (P.PASSES)
const { tk } = require('../../imports/irwb-toolkit/src/index.js');
const BIR = require('../../imports/one-machine-many-targets/book/lib/hir/ir.js');

/** every edge into each block, as [terminator, edge index], in block order */
function edgesInto(fn) {
  const into = new Map(fn.blocks.map((b) => [b, []]));
  for (const b of fn.blocks) {
    const t = b.terminator;
    if (t) t.edges.forEach((e, k) => into.get(e.block).push([t, k]));
  }
  return into;
}

// ------------------------------------------------------------------ dce
// A value is live if something that must stay reads it: an instruction that is not removable, or a terminator's own
// operand (a branch condition, a switch value, a returned value). Liveness flows from a value to its operands, and from
// a block parameter to the argument every edge into its block passes it. What is not live goes: removable values, and
// block parameters with the arguments every edge passes them. An unused load other than from io changes nothing, so it
// is removable as a pure value is.
const removable = (v) => v.pure || (v.kind === 'load' && v.attrs.r !== 'io');

const dceFunctions = tk
  .pass('dce')
  .about('remove values and block parameters nothing live needs')
  .run((fn) => {
    const into = edgesInto(fn);
    const live = new Set();
    const work = [];
    const need = (v) => {
      if (!live.has(v)) {
        live.add(v);
        work.push(v);
      }
    };
    for (const b of fn.blocks)
      for (const v of b.values()) {
        if (v.kind === 'arg') continue;
        if (v.op.terminator) v.own.forEach(need);
        else if (!removable(v)) v.args.forEach(need);
      }
    while (work.length) {
      const v = work.pop();
      if (v.kind === 'arg') {
        const k = v.block.params.indexOf(v);
        for (const [t, e] of into.get(v.block)) need(t.edges[e].args[k]);
      } else if (v.kind !== 'param') v.args.forEach(need);
    }
    const dead = [];
    for (const b of fn.blocks)
      for (const v of b.values()) if (v.kind !== 'arg' && !v.op.terminator && removable(v) && !live.has(v)) dead.push(v);
    // a dead parameter goes, with the argument every edge passes it (the entry block has none)
    for (const b of fn.blocks) {
      const keep = b.params.map((p) => live.has(p));
      if (keep.every(Boolean)) continue;
      for (const [t, k] of into.get(b)) t.setEdge(k, b.to(...t.edges[k].args.filter((_, j) => keep[j])));
      dead.push(...b.params.filter((_, j) => !keep[j]));
    }
    fn.eraseAll(dead);
  });

// the functions nothing calls any more, and the handler tables nothing reads (only in a module with an entry `run`;
// the region modules have none, so on our games this changes nothing)
const unused = tk.pass('unused').module((m) => {
  if (!m.fns.some((f) => f.name === 'run')) return;
  const used = new Set(['run']);
  const read = new Set();
  for (const f of m.fns)
    for (const v of f.values()) {
      if (v.kind === 'call' || v.kind === 'faddr') used.add(v.attrs.f);
      if (v.kind === 'gaddr') read.add(v.attrs.g);
    }
  for (const g of m.meta.globals) if (read.has(g.name)) for (const [, x] of g.refs || []) used.add(x);
  m.meta.globals = m.meta.globals.filter((g) => read.has(g.name) || !(g.refs && g.refs.length));
  for (const f of m.fns) if (!used.has(f.name)) m.remove(f.name);
});

const dce = tk.seq(dceFunctions, unused);

// ------------------------------------------------------------------ shared analyses
/** the block graph with each successor once (the book's digraph) */
const graphOf = (fn) => ({ nodes: fn.blocks, entry: fn.entry, succ: (b) => [...new Set(b.succs)] });

/** each use of a value in `sub` reads the value it maps to, followed to the end of a chain; the old values stay for dce */
function substitute(sub) {
  const r = (v) => {
    while (sub.has(v)) v = sub.get(v);
    return v;
  };
  for (const v of sub.keys()) v.replaceUses(r(v));
}

const defOp = (v, kind) => v.kind === kind;

/** the global an address is based on: { g, exact } for gaddr G or (add (gaddr G) x), else null */
function baseOf(v) {
  if (defOp(v, 'gaddr')) return { g: v.attrs.g, exact: true };
  if (defOp(v, 'add'))
    for (const x of v.args) if (defOp(x, 'gaddr')) return { g: x.attrs.g, exact: false };
  return null;
}

/** the functions whose address is taken: by faddr, or as a handler in a table */
function takenOf(m) {
  const taken = new Set();
  for (const f of m.fns) for (const v of f.values('faddr')) taken.add(v.attrs.f);
  for (const g of m.meta.globals) for (const [, x] of g.refs || []) taken.add(x);
  return taken;
}

/** what each function may read and write (the globals; any: anything), with what its callees do, to a fixpoint */
function modref(m) {
  const S = new Map();
  const taken = takenOf(m);
  for (const f of m.fns) {
    const s = { reads: new Set(), writes: new Set(), any: false, calls: new Set(), indirect: false };
    for (const v of f.values()) {
      if (v.kind === 'load' || v.kind === 'store') {
        const base = baseOf(v.args[0]);
        if (!base) s.any = true;
        else (v.kind === 'load' ? s.reads : s.writes).add(base.g);
      }
      if (v.kind === 'call') s.calls.add(v.attrs.f);
      if (v.kind === 'calli') s.indirect = true;
    }
    S.set(f.name, s);
  }
  for (const s of S.values()) if (s.indirect) for (const x of taken) s.calls.add(x);
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of S.values())
      for (const c of s.calls) {
        const t = S.get(c);
        if (!t) continue;
        const before = s.reads.size + s.writes.size + (s.any ? 1 : 0);
        t.reads.forEach((g) => s.reads.add(g));
        t.writes.forEach((g) => s.writes.add(g));
        s.any = s.any || t.any;
        if (s.reads.size + s.writes.size + (s.any ? 1 : 0) !== before) changed = true;
      }
  }
  return S;
}

// ------------------------------------------------------------------ gvn
// A pure value is keyed by its op, its attributes and its operands (sorted by number for a commutative op); walking
// the dominator tree with a scoped table, a key already seen in a dominating block makes the later value read the
// earlier. Loads from rom (nothing writes it) are keyed the same way. Then forwardLoads numbers the other loads.
const COMM = new Set(Object.entries(BIR.OPS).filter(([, d]) => d.comm).map(([k]) => k));

function gvnFunction(f, ctx) {
  const dom = tk.std.dominators(graphOf(f));
  const children = new Map([...dom.idom.keys()].map((b) => [b, []]));
  for (const [c, p] of dom.idom) if (c !== p) children.get(p).push(c);
  const sub = new Map();
  const table = new Map();
  const r = (v) => {
    while (sub.has(v)) v = sub.get(v);
    return v;
  };
  const keyOf = (v) => {
    const a = v.args.map((x) => r(x).id);
    if (COMM.has(v.kind)) a.sort((p, q) => p - q);
    return `${v.kind}|${v.attrs.k ?? ''}|${v.attrs.g ?? ''}|${v.attrs.f ?? ''}|${a.join(',')}`;
  };
  const visit = (b) => {
    const added = [];
    for (const v of b.values()) {
      if (v.kind === 'arg' || v.op.terminator) continue;
      if (!v.pure && !(v.kind === 'load' && v.attrs.r === 'rom')) continue;
      const k =
        v.kind === 'load'
          ? `load|${v.attrs.r}|${r(v.args[0]).id}|${v.attrs.off || 0}|${v.attrs.w}|${v.attrs.s ? 1 : 0}`
          : keyOf(v);
      if (table.has(k)) sub.set(v, table.get(k));
      else {
        table.set(k, v);
        added.push(k);
      }
    }
    for (const c of children.get(b) || []) visit(c);
    for (const k of added) table.delete(k);
  };
  visit(f.entry);
  substitute(sub);
  forwardLoads(f, dom, ctx);
}

// Loads from any region but rom and io, numbered by a forward dataflow over the blocks. The state maps each field
// (region, base, offset, width, signedness; the base is the global when the address is its gaddr) to the value the next
// load of it would give. A load records its value, or reads the one recorded; a store forgets its region and, when 32
// bits wide, records its value; a call forgets what its callee may write. At a join a field is known if every
// predecessor knows a value the join can name: the same value, defined where it dominates the join, or the argument
// every edge passes to one of the join's parameters (the lowest-numbered such name wins).
function forwardLoads(f, dom, { S, gl, taken }) {
  const order = dom.rpo;
  const into = edgesInto(f);
  const reaches = (v, b) => {
    const h = v.block; // a function parameter has none: it reaches everywhere
    return !h || (h !== b && dom.dominates(h, b));
  };
  const base = (v) => (v.kind === 'gaddr' ? `g:${v.attrs.g}` : `v${v.id}`);
  const keyOf = (v, w = v.attrs.w, sg = v.attrs.s) => `${v.attrs.r}|${base(v.args[0])}|${v.attrs.off || 0}|${w}|${sg ? 1 : 0}`;
  const callee = (v) => {
    if (v.kind === 'call') return S.get(v.attrs.f) || { any: true, writes: new Set() };
    const out = { any: false, writes: new Set() };
    for (const [name, t] of S)
      if (taken.has(name)) {
        t.writes.forEach((x) => out.writes.add(x));
        out.any = out.any || t.any;
      }
    return out;
  };
  const transfer = (b, state, sub) => {
    for (const v of b.values()) {
      if (v.kind === 'load' && v.attrs.r !== 'io' && v.attrs.r !== 'rom') {
        const k = keyOf(v);
        if (sub && state.has(k) && state.get(k) !== v) sub.set(v, state.get(k));
        else if (!state.has(k)) state.set(k, v);
        continue;
      }
      if (v.kind === 'store') {
        for (const k of [...state.keys()]) if (k.startsWith(`${v.attrs.r}|`)) state.delete(k);
        if (v.attrs.w === 32 && v.attrs.r !== 'io') state.set(keyOf(v, 32, false), v.args[1]);
        continue;
      }
      if (v.kind === 'call' || v.kind === 'calli') {
        const w = callee(v);
        for (const k of [...state.keys()]) {
          const [region, bs] = k.split('|');
          const hit =
            w.any || (bs.startsWith('g:') ? w.writes.has(bs.slice(2)) : [...w.writes].some((x) => gl.get(x) && gl.get(x).region === region));
          if (hit) state.delete(k);
        }
      }
    }
    return state;
  };
  const OUT = new Map();
  const inOf = (b) => {
    if (b === f.entry) return new Map();
    let acc = null;
    for (const [t, e] of into.get(b)) {
      const o = OUT.get(t.block);
      if (!o) continue;
      const args = t.edges[e].args;
      const mine = new Map();
      for (const [k, v] of o) {
        const c = new Set();
        if (reaches(v, b)) c.add(v);
        args.forEach((a, j) => {
          if (a === v) c.add(b.params[j]);
        });
        if (c.size) mine.set(k, c);
      }
      if (!acc) {
        acc = mine;
        continue;
      }
      for (const k of [...acc.keys()]) {
        const keep = mine.has(k) ? [...acc.get(k)].filter((v) => mine.get(k).has(v)) : [];
        if (keep.length) acc.set(k, new Set(keep));
        else acc.delete(k);
      }
    }
    const state = new Map();
    for (const [k, c] of acc || []) state.set(k, [...c].sort((x, y) => x.id - y.id)[0]);
    return state;
  };
  const same = (a, b) => a && b && a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  for (let round = 0, changed = true; changed && round < 50; round++) {
    changed = false;
    for (const b of order) {
      const out = transfer(b, inOf(b), null);
      if (!same(out, OUT.get(b))) {
        OUT.set(b, out);
        changed = true;
      }
    }
  }
  const sub = new Map();
  for (const b of order) transfer(b, inOf(b), sub);
  substitute(sub);
}

const gvn = tk
  .pass('gvn')
  .about('global value numbering over the dominator tree, then load forwarding')
  .module((m) => {
    const ctx = { S: modref(m), gl: new Map(m.meta.globals.map((g) => [g.name, g])), taken: takenOf(m) };
    for (const f of m.fns) gvnFunction(f, ctx);
  });

const PORTED = { dce, gvn };

module.exports = { PORTED, edgesInto, removable, graphOf, substitute, baseOf, takenOf, modref };
