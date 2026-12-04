'use strict';
// Figure 2.5: how often the devices are brought up to date in one frame of each program, under three schedules,
// on a logarithmic scale. Lockstep advances them every M-cycle; the other two counts come from runs of the
// machine (lib/gb/measure.js), in the fourth frame.
const { rect, text, line, svg } = require('./svg.js');
const { perFrame } = require('../lib/gb/measure.js');

const PROGS = ['still', 'wave', 'split'];
const rows = PROGS.map((p) => { const a = perFrame(p), b = perFrame(p, { sched: 'step' }); return { p, lock: a.lockstep, step: b.catchups, look: a.catchups }; });
const X0 = 170, WD = 440, MAXLOG = 5, sx = WD / MAXLOG, X = (v) => X0 + Math.log10(Math.max(v, 1)) * sx;
const body = [];
for (let k = 0; k <= MAXLOG; k++) {
  body.push(line(X0 + k * sx, 22, X0 + k * sx, 22 + rows.length * 64, { class: 'hair' }));
  body.push(text(X0 + k * sx, 16, (10 ** k).toLocaleString('en-US'), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
const SCHED = [['lock', 'lockstep: every M-cycle', 'f-fill2'], ['step', 'after every CPU step', 'f-mut'], ['look', 'sync points and lookahead', 'f-acc']];
rows.forEach((r, i) => {
  const y = 28 + i * 64;
  body.push(text(10, y + 26, r.p, { class: 'b' }));
  SCHED.forEach(([k, , cls], j) => {
    body.push(rect(X0, y + j * 18, X(r[k]) - X0, 14, { class: cls }));
    body.push(text(X(r[k]) + 6, y + j * 18 + 11, r[k].toLocaleString('en-US'), { 'font-size': 10, class: k === 'look' ? 'acc' : '' }));
  });
});
const ly = 28 + rows.length * 64 + 8;
SCHED.forEach(([, label, cls], j) => { body.push(rect(X0 + j * 150, ly, 12, 10, { class: cls })); body.push(text(X0 + j * 150 + 16, ly + 9, label, { 'font-size': 10 })); });
body.push(text(10, ly + 9, 'catch-ups per frame', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.rows = rows;
