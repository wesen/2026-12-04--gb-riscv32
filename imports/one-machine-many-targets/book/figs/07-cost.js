'use strict';
// Figure 7.3: host instructions per M-cycle on RV32IM for the static recompiler's emitted programs
// (checks/out/static.json, written by tools/host/static.js): a table, direct jumps, direct jumps with the registers the
// analysis knows, and those with each block's code from Chapters 4 and 5; beside Chapter 3's block engine, whose blocks a run found
// (checks/out/tiers.json), and Chapter 6's JIT translating every block at its first run (checks/out/jit.json).
const { rect, text, line, svg } = require('./svg.js');
const fs = require('fs'), path = require('path');
const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'checks', 'out', f), 'utf8'));
const T = load('tiers.json'), J = load('jit.json').programs, S = load('static.json');
const PROGS = ['sieve', 'crc', 'banks', 'cold'];
const ROWS = [
  ['blocks a run found, a table (Ch. 3)', (p) => (T[p] ? T[p].engines.blocks.perMcycle : null)],
  ['blocks discovery found, a table', (p) => S[p].first.linkages.table.perMcycle],
  ['one function, direct jumps', (p) => S[p].first.linkages.goto.perMcycle],
  ['and the registers it knows', (p) => S[p].known.linkages.goto.perMcycle],
  ['and Ch. 4 and 5\'s code', (p) => S[p].known.linkages.opt.perMcycle],
  ['JIT, tier 2 (Ch. 6)', (p) => J[p].runs[1].hostInstructions / J[p].mcycles],
];
const X0 = 210, WD = 400, MAX = 20, sx = WD / MAX, X = (v) => X0 + v * sx, ROW = 70;
const body = [];
for (let k = 0; k <= MAX; k += 4) {
  body.push(line(X(k), 18, X(k), 22 + ROWS.length * ROW, { class: 'hair' }));
  body.push(text(X(k), 13, String(k), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
ROWS.forEach(([label, f], i) => {
  const y = 24 + i * ROW;
  body.push(text(10, y + 29, label, { 'font-size': 10.5, class: i >= 2 && i <= 4 ? 'b' : undefined }));
  PROGS.forEach((p, j) => {
    const v = f(p), yy = y + j * 15;
    if (v === null) { body.push(text(X0 + 4, yy + 9, `not measured  ${p}`, { 'font-size': 9.5, class: 'mut' })); return; }
    body.push(rect(X0, yy, v * sx, 11, { class: i === 3 ? 'f-acc' : i === 2 || i === 4 ? 'f-ink' : 'f-fill2' }));
    body.push(text(X(v) + 5, yy + 9, `${v.toFixed(2)}  ${p}`, { 'font-size': 9.5 }));
  });
});
const ly = 24 + ROWS.length * ROW;
body.push(text(10, ly + 9, 'RV32 instructions per M-cycle', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 16, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
