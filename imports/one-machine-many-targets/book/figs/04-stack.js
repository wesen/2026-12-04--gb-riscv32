'use strict';
// Figure 4.1: the dialect stack, with what each level holds for the 129 blocks of the book's six programs and the
// check that holds each pass to the level above it. Counts from lib/ir/corpus.js and lib/ir/passes.js; the
// validation totals from lib/ir/validate.js; the RV32 costs from checks/out/tiers.json.
const { rect, text, line, path, svg } = require('./svg.js');
const fs = require('fs'), pathm = require('path');
const P = require('../lib/sm83/spec.js'), M = require('../lib/sm83/step.js');
const IR = require('../lib/ir/ir.js'), X = require('../lib/ir/passes.js'), V = require('../lib/ir/validate.js');
const { corpus } = require('../lib/ir/corpus.js');

const cnt = (ss) => ss.reduce((n, s) => n + (s.s === 'tick' ? 0 : 1) + (s.s === 'if' ? cnt(s.then) + cnt(s.else) - 1 : 0), 0);
const tot = { sem: 0, g: 0, f: 0, w: 0, raised: 0, records: 0 };
const c = corpus();
for (const { blk } of c) {
  const p = X.pipeline(P.machine, blk);
  tot.sem += cnt(p.sem); tot.g += IR.count(p.g.body); tot.f += IR.count(p.f.body); tot.w += IR.count(p.w.body);
  const r = X.raiseFlags(p.g); tot.raised += r.raised; tot.records += r.records;
}
const SP = require('../lib/sem/specialize.js');
const lowered = c.map(({ blk }) => X.lower(IR.dce(X.raiseFlags(X.lift(P.machine, blk, SP.deadCode(blk.tpl.body))))));
const val = V.validateLowering([...P.templates.values(), ...M.templates.values()], { blocks: lowered });
const shapes = new Set(V.flagShapes().map((x) => x.name.replace(/, [ab] constant$/, ''))).size;
const T = JSON.parse(fs.readFileSync(pathm.join(__dirname, '..', 'checks', 'out', 'tiers.json'), 'utf8'));
const irCost = Object.values(T).map((x) => x.engines.ir.perMcycle);
const levels = [
  ['sem templates', 'the specification: 511 instructions and 3 machine-step templates', ''],
  ['residual sem', `${c.length} blocks from six programs`, `${tot.sem.toLocaleString('en-US')} statements`],
  ['g', 'lifted: SSA values, accesses on the m and t chains', `${tot.g.toLocaleString('en-US')} operations`],
  ['g + f', `flag values: ${tot.raised} flags become projections of ${tot.records} records`, `${tot.f.toLocaleString('en-US')} operations`],
  ['w', '32-bit words; RAM by array, the bus by volatile calls', `${tot.w.toLocaleString('en-US')} operations`],
  ['C', 'one function per block; every M-cycle a constant', 'clang -O2'],
  ['RV32IM', 'host instructions per guest M-cycle', `${Math.min(...irCost)} to ${Math.max(...irCost)}`],
];
const passes = [
  ['specialize (Chapter 3)', 'timed traces equal to stepping'],
  ['lift', 'differential: every block, 200 states each'],
  ['raise flags', `${shapes} shapes, also with a constant operand: exhaustive`],
  ['lower', `${val.instances} rule instances: ${val.exhaustive} exhaustive, all ${val.instances} by Z3`],
  ['emit', '49 blocks: results and total cycles equal on RV32'],
  ['clang', ''],
];
const body = [], X0 = 150, BW = 300, BH = 30, GAP = 26;
levels.forEach(([name, what, n], i) => {
  const y = 10 + i * (BH + GAP);
  body.push(rect(X0, y, BW, BH, { class: i === 2 || i === 3 || i === 4 ? 'f-fill2 ink' : 'f-paper ink', 'stroke-width': 1 }));
  body.push(text(X0 + 10, y + 13, name, { class: 'b' }));
  body.push(text(X0 + 10, y + 25, what, { 'font-size': 9.5, class: 'mut' }));
  if (n) body.push(text(X0 + BW + 12, y + 19, n, { 'font-size': 10.5 }));
  if (i < passes.length) {
    const ya = y + BH, yb = ya + GAP;
    body.push(line(X0 + 20, ya, X0 + 20, yb - 4, { class: 'ink' }));
    body.push(path(`M${X0 + 16} ${yb - 6}l4 6l4 -6z`, { class: 'f-ink' }));
    body.push(text(X0 - 8, ya + 16, passes[i][0], { 'text-anchor': 'end', 'font-size': 10, class: 'b' }));
    if (passes[i][1]) body.push(text(X0 + 30, ya + 16, passes[i][1], { 'font-size': 9.5, class: 'acc' }));
  }
});
const out = svg(10 + levels.length * (BH + GAP) - GAP + 6, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.totals = { ...tot, blocks: c.length, instances: val.instances, exhaustive: val.exhaustive, smt: val.smt, cases: val.cases };
