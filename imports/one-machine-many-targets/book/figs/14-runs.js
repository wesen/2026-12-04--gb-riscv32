'use strict';
// Figure 14.1: 9.5 ms of the tune, from its 54th frame, (lib/gb/tune.js) on the full machine with its APU (lib/gb/apu.js), recorded as it
// plays: each channel's digital output at every sample, and the left side of the mix. Red lines mark what ends a
// span in stage 3 and after (lib/apu/apu.c): the program's writes, and the frame-sequencer step that changes a
// channel; dashed lines the steps that change nothing a span reads. Ticks under the mix mark its runs.
const { rect, text, line, path, svg } = require('./svg.js');
const { tune } = require('../lib/gb/tune.js');
const { FullMachine } = require('../lib/gb/full.js');

const T0 = 3797088, T1 = T0 + 40000, FRAMES = 60;
function record() {
  const m = new FullMachine(tune.rom, { engine: 'blocks', apu: true }), a = m.apu;
  const rec = { samples: [], writes: [], steps: [] };
  const sample = a.sample.bind(a), write = a.write.bind(a), sequence = a.sequence.bind(a);
  const state = () => JSON.stringify([a.ch.map((c) => [c.on, c.vol]), a.r[3], a.r[4]]);
  a.sample = () => {
    const d = [0, 1, 2, 3].map((i) => (a.dac(i) ? a.digital(i) : null));
    sample();
    rec.samples.push({ T: a.sampleAt, d, left: a.out[a.out.length - 2] });
  };
  a.write = (addr, v, T) => { rec.writes.push(T); write(addr, v, T); };
  a.sequence = () => { const T = a.seqAt, was = state(); sequence(); rec.steps.push({ T, changes: state() !== was }); };
  for (let f = 0; f < FRAMES; f++) m.runFrames(1);
  const at = (x) => x.T >= T0 && x.T < T1;
  return { samples: rec.samples.filter(at), writes: rec.writes.filter((T) => T >= T0 && T < T1), steps: rec.steps.filter(at) };
}

const R = record();
const X0 = 70, WD = 590, X = (T) => X0 + ((T - T0) / (T1 - T0)) * WD;
const ROWS = [['channel 1', 0], ['channel 2', 1], ['channel 3', 2], ['channel 4', 3]], RH = 46, GAP = 12, TOP = 18;
const body = [];
// a row of digital outputs 0-15, a step at each sample
ROWS.forEach(([name, i], k) => {
  const y0 = TOP + k * (RH + GAP), Y = (d) => y0 + RH - (d / 15) * RH;
  body.push(text(X0 - 8, y0 + RH / 2 + 4, name, { 'text-anchor': 'end', 'font-size': 10 }));
  body.push(line(X0, y0 + RH, X0 + WD, y0 + RH, { class: 'hair' }));
  let d = '';
  R.samples.forEach((s, j) => {
    const v = s.d[i] === null ? 0 : s.d[i], x = X(s.T), x2 = j + 1 < R.samples.length ? X(R.samples[j + 1].T) : X0 + WD;
    d += `${j ? 'L' : 'M'} ${x.toFixed(1)} ${Y(v).toFixed(1)} L ${x2.toFixed(1)} ${Y(v).toFixed(1)} `;
  });
  body.push(path(d.trim(), { class: 'ink', fill: 'none', 'stroke-width': 0.8 }));
});
// the left mix, its runs marked below it
const yM = TOP + 4 * (RH + GAP), MH = 70;
const lo = Math.min(...R.samples.map((s) => s.left)), hi = Math.max(...R.samples.map((s) => s.left));
const YM = (v) => yM + MH - ((v - lo) / (hi - lo)) * MH;
body.push(text(X0 - 8, yM + MH / 2 + 4, 'left mix', { 'text-anchor': 'end', 'font-size': 10 }));
let dm = '', runs = 0;
R.samples.forEach((s, j) => {
  const x = X(s.T), x2 = j + 1 < R.samples.length ? X(R.samples[j + 1].T) : X0 + WD;
  dm += `${j ? 'L' : 'M'} ${x.toFixed(1)} ${YM(s.left).toFixed(1)} L ${x2.toFixed(1)} ${YM(s.left).toFixed(1)} `;
  if (j === 0 || s.left !== R.samples[j - 1].left) {
    runs++;
    body.push(line(x, yM + MH + 4, x, yM + MH + 9, { class: 'mut' }));
  }
});
body.push(path(dm.trim(), { class: 'ink', fill: 'none', 'stroke-width': 0.9 }));
// what ends a span, and the steps that do not
const yb = yM + MH + 10;
for (const s of R.steps) body.push(line(X(s.T), TOP - 6, X(s.T), yb, { class: s.changes ? 'acc' : 'mut dash' }));
for (const T of R.writes) body.push(line(X(T), TOP - 6, X(T), yb, { class: 'acc', 'stroke-width': 0.6 }));
// the time axis, in milliseconds from the window's start
const yAx = yb + 14;
for (let ms = 0; ms <= 9; ms++) {
  const T = T0 + ms * 4194.304;
  body.push(line(X(T), yAx - 3, X(T), yAx, { class: 'mut' }));
  body.push(text(X(T), yAx + 11, String(ms), { 'text-anchor': 'middle', 'font-size': 9.5, class: 'mut' }));
}
body.push(text(X0 + WD, yAx + 24, 'ms', { 'text-anchor': 'end', 'font-size': 9.5, class: 'mut' }));
body.push(text(X0, yAx + 24, `${R.samples.length} samples, ${runs} runs`, { 'font-size': 9.5, class: 'mut' }));
const out = svg(yAx + 30, body);
if (require.main === module) process.stdout.write(out);
else module.exports = () => out;
module.exports.record = record;
