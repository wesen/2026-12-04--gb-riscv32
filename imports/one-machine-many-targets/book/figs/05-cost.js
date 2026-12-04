'use strict';
// Figure 5.2: host instructions per guest M-cycle on RV32IM for the block engines of Chapters 3 to 5, from
// checks/out/tiers.json (tools/host/tiers.js). Grey bars compile C with clang; red bars are the book's own selector.
const { rect, text, line, svg } = require('./svg.js');
const fs = require('fs'), path = require('path');
const R = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'checks', 'out', 'tiers.json'), 'utf8'));
const ENG = [
  ['blocks', 'residual sem as C (Ch. 3)'], ['ir', 'w as C (Ch. 4)'], ['ir-eg', 'w, saturated, as C'], ['ir-live', 'w, dead flags removed, as C'],
  ['ir-opt', 'w, both, as C'], ['ir-opt-call', 'w, both, as C calling the bus'], ['ir-sel-raw', 'w, dead flags removed, own selector'], ['ir-sel', 'w, both, own selector'],
];
const PROGS = ['sieve', 'crc', 'banks'];
const X0 = 230, WD = 380, MAX = 14, sx = WD / MAX, X = (v) => X0 + v * sx, ROW = 46;
const body = [];
for (let k = 0; k <= MAX; k += 2) {
  body.push(line(X(k), 18, X(k), 22 + ENG.length * ROW, { class: 'hair' }));
  body.push(text(X(k), 13, String(k), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
ENG.forEach(([e, label], i) => {
  const y = 24 + i * ROW;
  body.push(text(10, y + 22, label, { 'font-size': 10.5 }));
  PROGS.forEach((p, j) => {
    const v = R[p].engines[e].perMcycle, yy = y + j * 13;
    body.push(rect(X0, yy, X(v) - X0, 10, { class: e.startsWith('ir-sel') ? 'f-acc' : 'f-mut' }));
    body.push(text(X(v) + 5, yy + 9, `${v.toFixed(2)}  ${p}`, { 'font-size': 9.5 }));
  });
});
const ly = 24 + ENG.length * ROW + 2;
body.push(text(X0, ly + 10, 'RV32 instructions per M-cycle', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
