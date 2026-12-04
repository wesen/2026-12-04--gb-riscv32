'use strict';
// Two analyses over Host IR functions: liveness, and the largest value each
// value can take (bounds, below).
//
// Liveness over a graph of blocks, solved by r5's dataflow solver
// (stdlib.solve) with the set lattice.
//
// It takes the same graph as stdlib.liveness: blocks of { uses, defs, succ }
// with succ as block indices, and every block counts, reachable or not.
// stdlib.liveness itself cannot be used on the largest functions here: it
// leaves solve's limit at its default of 10,000 block visits, and the static
// engine's run has thousands of blocks, more than one visit each. This wrapper
// passes a limit that grows with the graph.
const { stdlib } = require('../../vendor/irwb/irwb.js');
const IR = require('./ir.js');

function liveness(graph) {
  const blocks = graph.blocks,
    entry = graph.entry ?? 0;
  const succ = blocks.map((b) => b.succ.map(String));
  const preds = blocks.map(() => []);
  blocks.forEach((b, k) => {
    for (const s of b.succ) preds[s].push(String(k));
  });
  // blocks no path reaches are joined to the entry by an edge that carries
  // nothing, so the solver visits them too
  const seen = new Set([entry]),
    work = [entry];
  while (work.length)
    for (const s of blocks[work.pop()].succ)
      if (!seen.has(s)) {
        seen.add(s);
        work.push(s);
      }
  const fake = new Set();
  blocks.forEach((_, k) => {
    if (!seen.has(k)) {
      fake.add(String(k));
      succ[entry].push(String(k));
      preds[k].push(String(entry));
    }
  });
  const solution = stdlib.solve(
    {
      entry: String(entry),
      blocks: blocks.map((_, k) => String(k)),
      succ: (b) => succ[Number(b)],
      preds: (b) => preds[Number(b)],
    },
    {
      direction: 'backward',
      lattice: stdlib.setLattice(),
      transfer: (b, out) => {
        const k = Number(b),
          inn = new Set(blocks[k].uses);
        for (const r of out) if (!blocks[k].defs.has(r)) inn.add(r);
        return inn;
      },
      edge: fake.size
        ? (from, to, v) =>
            from === String(entry) && fake.has(to) ? new Set() : v
        : undefined,
      maxIterations: 1e4 + 64 * blocks.length,
    },
  );
  const empty = new Set();
  return {
    in: blocks.map((_, k) => solution.in.get(String(k)) ?? empty),
    out: blocks.map((_, k) => solution.out.get(String(k)) ?? empty),
  };
}

// The largest value each Host IR value can take, unsigned: a byte load is at
// most 255, an and with a constant at most the constant, a block parameter at
// most the largest of its arguments. Parameters start from nothing and grow to
// what their arguments reach; one that is still growing after a few rounds (a
// counter around a loop) is given up on. A call returns at most what `returns`
// says of its callee (returnBounds), else anything.
//
//   bounds(f, { returns? }) -> of(value) returnBounds(m) -> Map(function name
//   -> largest value it returns)
function bounds(f, { returns } = {}) {
  const defs = new Map();
  for (const bl of f.blocks)
    for (const i of bl.insts) if (i.v !== undefined) defs.set(i.v, i);
  const MAX = 0xffffffff,
    b = new Map(),
    of = (v) => (b.has(v) ? b.get(v) : MAX);
  const inst = (i) => {
    const [x, y] = i.a.map(of);
    switch (i.op) {
      case 'const':
        return i.k >>> 0;
      case 'load':
        return i.w === 8 && !i.s ? 0xff : i.w === 16 && !i.s ? 0xffff : MAX;
      case 'and':
        return Math.min(x, y);
      case 'shru': {
        const d = defs.get(i.a[1]);
        return d && d.op === 'const' ? Math.floor(x / 2 ** (d.k & 31)) : x;
      }
      case 'remu':
        // never more than x; less than y only when y cannot be 0
        return x;
      case 'eq':
      case 'ne':
      case 'ltu':
      case 'lts':
      case 'leu':
      case 'les':
        return 1;
      case 'or':
      case 'xor':
        return 2 ** Math.ceil(Math.log2(Math.max(x, y) + 1)) - 1;
      case 'select':
        return Math.max(y, of(i.a[2]));
      case 'call':
        return returns && returns.has(i.f) ? returns.get(i.f) : MAX;
      default:
        return MAX;
    }
  };
  const at = new Map(f.blocks.map((bl) => [bl.label, bl]));
  for (const bl of f.blocks) {
    for (const v of bl.params) b.set(v, 0);
    for (const i of bl.insts) if (i.v !== undefined) b.set(i.v, 0);
  }
  for (const v of f.params) b.set(v, MAX);
  for (let round = 0, changed = true; changed; round++) {
    changed = false;
    for (const bl of f.blocks) {
      for (const i of bl.insts) {
        if (i.v === undefined) continue;
        const w = inst(i);
        if (w !== b.get(i.v)) {
          b.set(i.v, w);
          changed = true;
        }
      }
      for (const e of IR.edges(bl.term)) {
        const to = at.get(e.label);
        e.args.forEach((a, k) => {
          const p = to.params[k],
            w = Math.max(b.get(p), of(a));
          if (w !== b.get(p)) {
            b.set(p, round < 4 ? w : MAX);
            changed = true;
          }
        });
      }
    }
  }
  return of;
}

function returnBounds(m) {
  const returns = new Map();
  for (let round = 0; round < 3; round++)
    for (const f of m.funcs) {
      if (!f.ret) continue;
      const of = bounds(f, { returns });
      let r = 0;
      for (const b of f.blocks)
        if (b.term.op === 'ret') r = Math.max(r, of(b.term.a[0]));
      returns.set(f.name, r);
    }
  return returns;
}

module.exports = { liveness, bounds, returnBounds };
