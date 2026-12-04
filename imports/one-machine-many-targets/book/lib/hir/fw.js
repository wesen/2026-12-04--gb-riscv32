'use strict';
// Host IR as an IR of the r5 framework (vendor/irwb): its definition, which
// validates a module, and its adapter, which presents a module as entities and
// typed relations. Through them the framework's generic tools apply: views,
// diffs, edits, correspondences, and passes declared as transformations
// (lib/hir/passes.js).
//
//   entities
//       global:NAME, fn:NAME, NAME/LABEL (a block), NAME/%V (a value: an
//       instruction's or a parameter's), NAME/LABEL#N (an instruction with
//       no value: a store, a call for its effect, a local's write)
//   relations
//       contains (function to block, block to instruction), operand
//       (instruction to the value it reads), succ (block to block), calls
//       (instruction to function), addresses (instruction to global)
const { framework: FW } = require('../../vendor/irwb/irwb.js');
const IR = require('./ir.js');

const HostIR = FW.defineIR({
  id: 'book.hir',
  version: '1',
  description:
    'Host IR: globals in regions, functions as graphs of blocks in SSA ' +
    'form over 32-bit values',
  validate: (v) => IR.verify(v),
});

const instId = (f, b, i, n) =>
  i.v !== undefined ? `${f.name}/%${i.v}` : `${f.name}/${b.label}#${n}`;

function project(m) {
  const ents = [],
    rels = [];
  const E = (id, kind, attributes = {}) => ents.push({ id, kind, attributes });
  const R = (kind, category, from, to, order) =>
    rels.push({
      id: `${kind}:${from}->${to}${order === undefined ? '' : '#' + order}`,
      kind,
      category,
      from,
      to,
      ...(order === undefined ? {} : { order }),
    });
  for (const g of m.globals)
    E(`global:${g.name}`, 'global', { region: g.region, type: g.type, n: g.n });
  for (const f of m.funcs) {
    E(`fn:${f.name}`, 'function', { params: f.params.length, ret: f.ret });
    f.params.forEach((v) => E(`${f.name}/%${v}`, 'param'));
    const defOf = new Map(f.params.map((v) => [v, `${f.name}/%${v}`]));
    for (const b of f.blocks) {
      E(`${f.name}/${b.label}`, 'block', {
        params: b.params.length,
        term: b.term.op,
      });
      R('contains', 'containment', `fn:${f.name}`, `${f.name}/${b.label}`);
      b.params.forEach((v) => {
        E(`${f.name}/%${v}`, 'param');
        defOf.set(v, `${f.name}/%${v}`);
      });
      b.insts.forEach((i, n) => {
        if (i.v !== undefined) defOf.set(i.v, instId(f, b, i, n));
      });
    }
    for (const b of f.blocks) {
      b.insts.forEach((i, n) => {
        const id = instId(f, b, i, n);
        E(id, i.op, {
          ...(i.k !== undefined ? { k: i.k } : {}),
          ...(i.w ? { w: i.w, r: i.r } : {}),
          ...(i.o !== undefined ? { origin: i.o } : {}),
        });
        R('contains', 'containment', `${f.name}/${b.label}`, id, n);
        i.a.forEach((v, q) => R('operand', 'dependency', id, defOf.get(v), q));
        if (i.op === 'call' || i.op === 'faddr')
          R('calls', 'dependency', id, `fn:${i.f}`);
        if (i.op === 'gaddr') R('addresses', 'dependency', id, `global:${i.g}`);
      });
      for (const s of IR.succs(b))
        R('succ', 'control', `${f.name}/${b.label}`, `${f.name}/${s}`);
    }
  }
  return { ents, rels };
}
// the projection is computed once per module value: a revision is immutable
const cache = new WeakMap();
const projected = (m) => {
  if (!cache.has(m)) cache.set(m, project(m));
  return cache.get(m);
};

const adapter = FW.defineAdapter({
  id: 'adapter.book-hir',
  version: '1',
  kind: HostIR.id,
  schemaVersion: HostIR.version,
  description:
    'Globals, functions, blocks and instructions, with containment, ' +
    'operand, control and call edges',
  relationKinds: {
    contains: 'containment',
    operand: 'dependency',
    succ: 'control',
    calls: 'dependency',
    addresses: 'dependency',
  },
  entities: (m) => projected(m).ents,
  resolve: (m, id) => projected(m).ents.find((e) => e.id === id),
  relations: (m) => projected(m).rels,
  roots: (m) => m.funcs.map((f) => `fn:${f.name}`).sort(),
  describe: (m, id) => ({ label: id }),
  validate: (v) => IR.verify(v),
  serialize: (m) => JSON.stringify(m),
  deserialize: (s) => {
    const m = JSON.parse(s);
    IR.verify(m);
    return m;
  },
});

const artifact = (id, m) => FW.createIRArtifact(adapter, id, m);

module.exports = { HostIR, adapter, artifact, project };
