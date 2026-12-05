// std/dataflow.js — a worklist solver for monotone dataflow problems over any graph view, in either direction. Ported
// from the workbench's stdlib (src/stdlib/flow/solve.ts) without its round-robin schedule; the lattice is the
// caller's: { bottom(), join(a, b), equal(a, b) } (tk.lattice.sets is one), plus an optional widen at loop heads.

import { TkError } from '../diag.js';
import { asGraph, depthFirst } from './graph.js';

export function dataflow(
  view,
  { dir = 'forward', bottom, join, equal, transfer, boundary, widen, max = 100_000 },
) {
  for (const [k, f] of Object.entries({ bottom, join, equal, transfer }))
    if (typeof f !== 'function')
      throw new TypeError(`dataflow: '${k}' is a function (spread a lattice such as tk.lattice.sets)`);
  const g = asGraph(view);
  const fwd = dir === 'forward';
  if (!fwd && dir !== 'backward')
    throw new TypeError(`dataflow: dir is 'forward' or 'backward', got '${dir}'`);
  const { postorder, retreating } = depthFirst(g);
  const heads = new Set(retreating.map(e => e.to));
  const preds = new Map(g.nodes.map(n => [n, []]));
  for (const n of g.nodes) for (const s of g.succ(n)) preds.get(s)?.push(n);
  const IN = new Map();
  const OUT = new Map();
  for (const n of g.nodes) {
    IN.set(n, bottom());
    OUT.set(n, bottom());
  }
  const order = fwd ? [...postorder].reverse() : postorder;
  const reach = new Set(postorder);
  const work = [...order];
  const queued = new Set(work);
  let iterations = 0;
  while (work.length) {
    if (++iterations > max)
      throw new TkError(
        `dataflow: no fixpoint after ${max} visits (is transfer monotone? does the lattice need widen?)`,
      );
    const n = work.shift();
    queued.delete(n);
    const sources = (fwd ? preds.get(n) : g.succ(n)).filter(x => reach.has(x));
    let x = fwd
      ? n === g.entry
        ? (boundary ?? bottom())
        : bottom()
      : sources.length
        ? bottom()
        : (boundary ?? bottom());
    for (const s of sources) x = join(x, fwd ? OUT.get(s) : IN.get(s));
    const before = fwd ? IN.get(n) : OUT.get(n);
    if (widen && heads.has(n)) x = widen(before, x, n);
    if (fwd) IN.set(n, x);
    else OUT.set(n, x);
    const y = transfer(n, x);
    const old = fwd ? OUT.get(n) : IN.get(n);
    if (!equal(old, y)) {
      if (fwd) OUT.set(n, y);
      else IN.set(n, y);
      for (const t of fwd ? g.succ(n) : preds.get(n))
        if (reach.has(t) && !queued.has(t)) {
          work.push(t);
          queued.add(t);
        }
    }
  }
  return { in: n => IN.get(n), out: n => OUT.get(n), iterations };
}
