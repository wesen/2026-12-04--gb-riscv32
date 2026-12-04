'use strict';
// Figure 3.2: host instructions per guest M-cycle for each engine and program, on RV32IM, counted by the
// RV32 interpreter of §P.5 (tools/host/tiers.js writes checks/out/tiers.json). Each bar is split into the instructions spent
// choosing what to run next (the dispatch loop, light) and running it (dark).
const { rect, text, line, svg } = require('./svg.js');
const fs = require('fs'), path = require('path');
const R = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'checks', 'out', 'tiers.json'), 'utf8'));

const ENG = [['eval', 'evaluator'], ['templates', 'compiled templates'], ['predecoded', 'predecoded'], ['blocks', 'specialized blocks']];
const PROGS = Object.keys(R);
const X0 = 170, WD = 450, MAXLOG = 3, sx = WD / MAXLOG, X = (v) => X0 + Math.log10(Math.max(v, 1)) * sx;
const body = [];
for (let k = 0; k <= MAXLOG; k++) {
  body.push(line(X0 + k * sx, 20, X0 + k * sx, 24 + ENG.length * 66, { class: 'hair' }));
  body.push(text(X0 + k * sx, 14, String(10 ** k), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
ENG.forEach(([e, label], i) => {
  const y = 28 + i * 66;
  body.push(text(10, y + 26, label, { class: 'b' }));
  PROGS.forEach((p, j) => {
    const r = R[p].engines[e], m = R[p].mcycles, loop = r.loop / m, all = r.hostInstructions / m;
    const yy = y + j * 18;
    // the loop's share drawn on a log axis: the boundary sits where the loop's count alone would end
    body.push(rect(X0, yy, X(all) - X0, 13, { class: 'f-ink' }));
    body.push(rect(X0, yy, X(loop) - X0, 13, { class: 'f-fill2' }));
    body.push(text(X(all) + 6, yy + 10, `${all.toFixed(1)}  ${p}`, { 'font-size': 10 }));
  });
});
const ly = 28 + ENG.length * 66 + 4;
body.push(rect(X0, ly, 12, 10, { class: 'f-fill2' })); body.push(text(X0 + 16, ly + 9, 'the dispatch loop alone', { 'font-size': 10 }));
body.push(rect(X0 + 160, ly, 12, 10, { class: 'f-ink' })); body.push(text(X0 + 176, ly + 9, 'everything', { 'font-size': 10 }));
body.push(text(10, ly + 9, 'RV32 instructions per M-cycle', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
