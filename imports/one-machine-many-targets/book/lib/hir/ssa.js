'use strict';
// SSA construction: every variable (lget, lset) becomes values and block
// parameters, as LLVM's mem2reg turns stack slots into registers. The method is
// Cytron et al.'s (1991): a variable needs a parameter at the iterated
// dominance frontier of the blocks that assign it, and a walk of the dominator
// tree gives every use the value that reaches it. Parameters go only where the
// variable is live (pruned SSA), so that a variable used in one block costs
// nothing elsewhere. Variables start at 0, as the evaluator's do: the entry
// assigns each one a constant 0, which the cleanup removes where nothing reads
// it.
//
//   toSSA(f)    in place; returns the number of variables removed
const { stdlib } = require('../../vendor/irwb/irwb.js');
const flow = require('./flow.js');
const IR = require('./ir.js');

function toSSA(f) {
  if (!f.locals.length) return 0;
  removeUnreachable(f);
  const bm = IR.blockMap(f),
    labels = f.blocks.map((b) => b.label),
    entry = labels[0];
  const idx = new Map(labels.map((l, k) => [l, k]));
  const g = IR.digraph(f),
    dom = stdlib.dominators(g),
    idom = dom.idom;
  const preds = new Map(labels.map((l) => [l, []]));
  for (const b of f.blocks)
    for (const s of IR.succs(b)) preds.get(s).push(b.label);
  // dominance frontiers (Cooper, Harvey and Kennedy's walk up from each
  // predecessor of a join)
  const DF = new Map(labels.map((l) => [l, new Set()]));
  for (const b of labels) {
    if (preds.get(b).length < 2) continue;
    for (const p of preds.get(b)) {
      let r = p;
      while (r !== idom.get(b) && r !== undefined && r !== null) {
        DF.get(r).add(b);
        r = idom.get(r);
      }
    }
  }
  // liveness of the variables, for pruning: lget reads a variable, lset writes
  // it
  const L = new Map(f.locals.map((l, k) => [l, k]));
  const live = flow.liveness({
    blocks: f.blocks.map((b) => {
      const uses = new Set(),
        defs = new Set();
      for (const i of b.insts) {
        if (i.op === 'lget' && !defs.has(L.get(i.l))) uses.add(L.get(i.l));
        if (i.op === 'lset') defs.add(L.get(i.l));
      }
      return { uses, defs, succ: IR.succs(b).map((s) => idx.get(s)) };
    }),
  });
  // where each variable needs a parameter
  // label -> [[local, value]]
  const params = new Map(labels.map((l) => [l, []]));
  for (const l of f.locals) {
    const sites = new Set([
      entry,
      ...f.blocks
        .filter((b) => b.insts.some((i) => i.op === 'lset' && i.l === l))
        .map((b) => b.label),
    ]);
    const work = [...sites],
      has = new Set();
    while (work.length) {
      const b = work.pop();
      for (const d of DF.get(b)) {
        if (has.has(d) || !live.in[idx.get(d)].has(L.get(l))) continue;
        has.add(d);
        const v = f.next++;
        params.get(d).push([l, v]);
        bm.get(d).params.push(v);
        if (!sites.has(d)) {
          sites.add(d);
          work.push(d);
        }
      }
    }
  }
  // renaming along the dominator tree
  const tree = stdlib.dominatorTree(idom);
  const sub = new Map(); // a removed lget's value -> the value it stood for
  const resolve = (v) => {
    while (sub.has(v)) v = sub.get(v);
    return v;
  };
  const zero = f.next++;
  bm.get(entry).insts.unshift({ v: zero, op: 'const', a: [], k: 0 });
  const stacks = new Map(f.locals.map((l) => [l, [zero]]));
  const visit = (label) => {
    const b = bm.get(label),
      pushed = [];
    const push = (l, v) => {
      stacks.get(l).push(v);
      pushed.push(l);
    };
    for (const [l, v] of params.get(label)) push(l, v);
    b.insts = b.insts.filter((i) => {
      if (i.op === 'lget') {
        const s = stacks.get(i.l);
        sub.set(i.v, s[s.length - 1]);
        return false;
      }
      if (i.op === 'lset') {
        push(i.l, resolve(i.a[0]));
        return false;
      }
      return true;
    });
    for (const e of IR.edges(b.term))
      for (const [l] of params.get(e.label)) {
        const s = stacks.get(l);
        e.args.push(s[s.length - 1]);
      }
    for (const c of tree.get(label) || []) visit(c);
    for (const l of pushed) stacks.get(l).pop();
  };
  visit(entry);
  // every use of a removed lget reads the value it stood for
  for (const b of f.blocks) {
    for (const i of b.insts) i.a = i.a.map(resolve);
    const t = b.term;
    if (t.a) t.a = t.a.map(resolve);
    for (const e of IR.edges(t)) e.args = e.args.map(resolve);
  }
  const n = f.locals.length;
  f.locals = [];
  return n;
}

// blocks no path from the entry reaches: removed, as the evaluator would never
// run them
function removeUnreachable(f) {
  const bm = IR.blockMap(f),
    seen = new Set(),
    work = [f.blocks[0].label];
  while (work.length) {
    const l = work.pop();
    if (seen.has(l)) continue;
    seen.add(l);
    for (const s of IR.succs(bm.get(l))) work.push(s);
  }
  const before = f.blocks.length;
  f.blocks = f.blocks.filter((b) => seen.has(b.label));
  return before - f.blocks.length;
}

module.exports = { toSSA, removeUnreachable };
