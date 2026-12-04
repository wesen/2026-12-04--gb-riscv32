'use strict';
// Figure 5.1: the e-graph of one instruction, INC A, after saturation with the book's rules (lib/ir/egraph.js).
// Each box is an e-class: the operations listed in it all compute the same value. An operand names a class, by the
// name in its box; a constant is written as its value. Red marks the operation extraction chose under the RV32
// cost model.
const { rect, text, line, svg } = require('./svg.js');
const P = require('../lib/sm83/spec.js');
const X = require('../lib/ir/passes.js');
const E = require('../lib/ir/egraph.js');
const SP = require('../lib/sem/specialize.js');
const { ALL_RULES } = require('../lib/ir/opt.js');

function incA() {
  const blk = SP.specializeBlock(P.machine, { bank: 1, read: (a) => (a === 0x200 ? 0x3c : 0) }, 0x200, { maxInstrs: 1 });
  const w = X.pipeline(P.machine, blk).w;
  const eg = E.fromBlock(w), sat = E.saturate(eg, ALL_RULES), ex = E.extract(eg, E.RV32);
  return { w, eg, sat, ex };
}
const { w, eg, sat, ex } = incA();
// the classes the two flags reach, named
const exit = [...require('../lib/ir/ir.js').allOps(w.body)].find((o) => o.op === 'exit');
const root = (loc) => eg.find(eg.of.get(exit.attrs.locs[loc]));
const reach = new Set(), go = (id) => { id = eg.find(id); if (reach.has(id)) return; reach.add(id); for (const n of eg.cls.get(id).nodes) n.args.forEach(go); };
go(root('FZ')); go(root('FH'));
const depth = new Map(), dep = (id) => { id = eg.find(id); if (depth.has(id)) return depth.get(id); depth.set(id, 0); const c = eg.cls.get(id); const d = c.k !== undefined || c.nodes[0].op === 'w.get' ? 0 : 1 + Math.max(...c.nodes.flatMap((n) => n.args.filter((a) => eg.find(a) !== id).map(dep))); depth.set(id, d); return d; };
// names in the order a walk from FZ and then FH first meets each class
const name = new Map(), order = new Map();
let li = 0;
const visit = (id) => {
  id = eg.find(id);
  if (order.has(id)) return;
  order.set(id, order.size);
  const c = eg.cls.get(id);
  name.set(id, id === root('FZ') ? 'FZ' : id === root('FH') ? 'FH' : c.k !== undefined ? String(c.k) : c.nodes[0].op === 'w.get' ? c.nodes[0].a : 'pqrstuvw'[li++]);
  for (const n of c.nodes) n.args.forEach(visit);
};
visit(root('FZ')); visit(root('FH'));
const isConst = (id) => eg.cls.get(id).k !== undefined;
const nodeText = (n) => {
  const op = n.op.slice(2), a = n.args.map((x) => name.get(eg.find(x)));
  return op === 'shr' || op === 'shl' ? `${op}(${a[0]}, ${n.a})` : op === 'get' ? `get ${n.a}` : op === 'const' ? String(n.a) : `${op}(${a.join(', ')})`;
};
// layout: one row per depth, roots at the top
const rows = new Map();
for (const id of [...reach].filter((x) => !isConst(x))) { const d = dep(id); if (!rows.has(d)) rows.set(d, []); rows.get(d).push(id); }
const maxd = Math.max(...rows.keys());
const body = [], pos = new Map(), CW = 8.4, LH = 18;
let y = 10;
for (let d = maxd; d >= 0; d--) {
  const ids = rows.get(d).sort((a, b) => (isConst(a) - isConst(b)) || (isConst(a) ? eg.cls.get(a).k - eg.cls.get(b).k : order.get(a) - order.get(b)));
  const boxes = ids.map((id) => {
    const c = eg.cls.get(id), lines = c.k !== undefined ? [String(c.k)] : c.nodes.map(nodeText);
    const wd = Math.max(56, 20 + CW * Math.max(...lines.map((l) => l.length), name.get(id).length + 2));
    return { id, lines, wd, ht: 26 + LH * (c.k !== undefined ? 0 : lines.length) };
  });
  const total = boxes.reduce((s, b) => s + b.wd, 0) + 60 * (boxes.length - 1);
  let x = (680 - total) / 2;
  const rowH = Math.max(...boxes.map((b) => b.ht));
  for (const b of boxes) { pos.set(b.id, { x, y, ...b }); x += b.wd + 60; }
  y += rowH + 40;
}
// edges first, from a class to each class its operations use; a constant is named in the operation instead
for (const id of [...reach].filter((x) => !isConst(x))) {
  const p = pos.get(id), kids = new Set(eg.cls.get(id).nodes.flatMap((n) => n.args.map((a) => eg.find(a))).filter((k) => k !== id && !isConst(k)));
  for (const k of kids) { const q = pos.get(k); body.push(line(p.x + p.wd / 2, p.y + p.ht, q.x + q.wd / 2, q.y, { class: 'hair' })); }
}
for (const id of [...reach].filter((x) => !isConst(x))) {
  const p = pos.get(id), c = eg.cls.get(id), best = ex.best.get(id);
  body.push(rect(p.x, p.y, p.wd, p.ht, { class: 'f-paper ink', rx: 4 }));
  body.push(text(p.x + 9, p.y + 17, name.get(id), { class: 'b', 'font-size': 13 }));
  c.nodes.forEach((n, i) => body.push(text(p.x + 9, p.y + 36 + i * LH, nodeText(n), { 'font-family': 'monospace', 'font-size': 13, class: n === best ? 'f-acc' : undefined })));
}
const out = svg(y - 20, body);
module.exports = Object.assign(() => out, { sat, classes: reach.size, nodes: [...reach].reduce((s, id) => s + eg.cls.get(id).nodes.length, 0) });
if (require.main === module) process.stdout.write(out);
