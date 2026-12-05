// std/graph.js — graph algorithms over any view { nodes, entry, succ } (a function's blocks, a call graph, anything).
// Ported from the workbench's stdlib (src/stdlib/graph/: orders, dominators, loops, scc), same algorithms and
// conventions: Cooper-Harvey-Kennedy dominators (the entry is its own immediate dominator), natural loops grouped by
// header with the single-outside-predecessor preheader rule.

import { TkError, describe } from '../diag.js';

/** a function, or a view; a view's entry defaults to its first node */
export function asGraph(x, opts = {}) {
  if (x && x.graph && x.blocks) x = x.graph;
  if (!x || !Array.isArray(x.nodes) || typeof x.succ !== 'function')
    throw new TypeError(`expected a function or a graph view { nodes, succ, entry? }, got ${describe(x)}`);
  return { nodes: x.nodes, succ: x.succ, entry: opts.root ?? x.entry ?? x.nodes[0] };
}

/** postorder, reverse postorder and the retreating edges of a depth-first walk from the entry */
export function depthFirst(view) {
  const g = asGraph(view);
  const post = [];
  const retreating = [];
  const state = new Map(); // 1 on the stack, 2 done
  if (g.entry === undefined) return { postorder: [], rpo: [], retreating };
  const stack = [[g.entry, 0, g.succ(g.entry)]];
  state.set(g.entry, 1);
  while (stack.length) {
    const top = stack[stack.length - 1];
    const [n, i, succ] = top;
    if (i < succ.length) {
      top[1]++;
      const s = succ[i];
      const st = state.get(s);
      if (st === 1) retreating.push({ from: n, to: s });
      else if (!st) {
        state.set(s, 1);
        stack.push([s, 0, g.succ(s)]);
      }
    } else {
      stack.pop();
      state.set(n, 2);
      post.push(n);
    }
  }
  return { postorder: post, rpo: [...post].reverse(), retreating };
}

function predecessors(g, within) {
  const preds = new Map(g.nodes.map(n => [n, []]));
  for (const n of g.nodes) for (const s of g.succ(n)) if (!within || within.has(s)) preds.get(s)?.push(n);
  return preds;
}

/** immediate dominators; dominates(a, b); the tree as children lists */
export function dominators(view, opts = {}) {
  const g = asGraph(view, opts);
  const { rpo } = depthFirst(g);
  const index = new Map(rpo.map((n, i) => [n, i]));
  const preds = predecessors(g);
  const entry = rpo[0];
  const idom = new Map(entry === undefined ? [] : [[entry, entry]]);
  const meet = (a, b) => {
    while (a !== b) {
      while (index.get(a) > index.get(b)) a = idom.get(a);
      while (index.get(b) > index.get(a)) b = idom.get(b);
    }
    return a;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of rpo) {
      if (n === entry) continue;
      let pick = null;
      for (const p of preds.get(n)) if (idom.has(p)) pick = pick === null ? p : meet(p, pick);
      if (pick !== null && idom.get(n) !== pick) {
        idom.set(n, pick);
        changed = true;
      }
    }
  }
  const dominates = (a, b) => {
    for (let x = b; x !== undefined; ) {
      if (x === a) return true;
      const p = idom.get(x);
      if (p === x) return false;
      x = p;
    }
    return false;
  };
  const children = n => [...idom].filter(([c, p]) => p === n && c !== n).map(([c]) => c);
  return { idom, rpo, dominates, children, idomOf: n => (idom.get(n) === n ? null : (idom.get(n) ?? null)) };
}
dominators.on = 'cfg';

/** strongly connected components (Tarjan), each SCC after every SCC it reaches: callees before callers */
export function scc(view) {
  const g = asGraph(view);
  const index = new Map();
  const low = new Map();
  const on = new Set();
  const stack = [];
  const out = [];
  let next = 0;
  for (const root of g.nodes) {
    if (index.has(root)) continue;
    const work = [[root, 0, g.succ(root)]];
    index.set(root, next);
    low.set(root, next++);
    stack.push(root);
    on.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const [n, i, succ] = top;
      if (i < succ.length) {
        top[1]++;
        const s = succ[i];
        if (!index.has(s)) {
          index.set(s, next);
          low.set(s, next++);
          stack.push(s);
          on.add(s);
          work.push([s, 0, g.succ(s)]);
        } else if (on.has(s)) low.set(n, Math.min(low.get(n), index.get(s)));
      } else {
        work.pop();
        if (work.length) {
          const p = work[work.length - 1][0];
          low.set(p, Math.min(low.get(p), low.get(n)));
        }
        if (low.get(n) === index.get(n)) {
          const comp = [];
          let x;
          do {
            x = stack.pop();
            on.delete(x);
            comp.push(x);
          } while (x !== n);
          out.push(comp.reverse());
        }
      }
    }
  }
  return out;
}

/** natural loops, one per header (all its latches), innermost first; for a function, loops know its values */
export function loops(view) {
  const isFn = !!(view && view.blocks);
  const g = asGraph(view);
  const { dominates } = dominators(g);
  const preds = predecessors(g);
  const latches = new Map();
  for (const b of g.nodes)
    for (const s of g.succ(b))
      if (dominates(s, b)) {
        const l = latches.get(s) ?? [];
        if (!l.includes(b)) l.push(b);
        latches.set(s, l);
      }
  const all = [];
  for (const [header, group] of latches) {
    const body = new Set([header]);
    const work = [...group];
    while (work.length) {
      const x = work.pop();
      if (body.has(x)) continue;
      body.add(x);
      work.push(...preds.get(x));
    }
    const outside = preds.get(header).filter(q => !body.has(q));
    const preheader = outside.length === 1 && g.succ(outside[0]).length === 1 ? outside[0] : null;
    const exits = new Set();
    for (const x of body) for (const y of g.succ(x)) if (!body.has(y)) exits.add(y);
    all.push({
      header,
      latches: group,
      body: [...body],
      exits: [...exits],
      preheader,
      /** a block of the loop, or a value defined in one */
      contains: x => body.has(x && typeof x === 'object' && 'kind' in x ? x.block : x),
      values: () => {
        if (!isFn) throw new TkError('loop.values() needs the loops of a function, not of a view');
        return [...body].flatMap(b => b.values());
      },
    });
  }
  all.sort((a, b) => a.body.length - b.body.length);
  for (const l of all)
    l.depth =
      all.filter(o => o.body.length > l.body.length && l.body.every(b => o.body.includes(b))).length + 1;
  return {
    all,
    innermostFirst: () => [...all],
    of: block => all.find(l => l.body.includes(block)) ?? null,
    depthOf: block => all.filter(l => l.body.includes(block)).length,
  };
}
loops.on = 'cfg';
