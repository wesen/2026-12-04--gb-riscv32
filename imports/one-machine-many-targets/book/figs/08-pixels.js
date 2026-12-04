'use strict';
// Figure 8.2: the fourth frame of wave computed pixel by pixel from the timed trace (lib/targets/pixels.js), drawn as
// runs of equal shade, and on the right the value of SCX that each line reads, from the trace.
const { rect, text, line, path, svg } = require('./svg.js');
const X = require('../lib/targets/pixels.js');
const { Machine } = require('../lib/gb/machine.js');
const { programs } = require('../lib/gb/programs.js');

const m = new Machine(programs.wave.rom, { trace: true });
m.runFrames(4);
const k = X.frameStarts(m.trace).length - 1, f = X.frame(m.trace, k), T0 = f.T0;
const S = 2, X0 = 10, Y0 = 16, SH = ['f-paper', 'f-fill2', 'f-mut', 'f-ink'], body = [];
body.push(text(X0, 11, 'computed from the trace, pixel by pixel', { 'font-size': 10, class: 'mut' }));
// one path per shade, a rectangle for each run of equal pixels in a line
const runs = [[], [], [], []];
for (let y = 0; y < X.H; y++) {
  for (let x = 0; x < X.W;) {
    const v = f.pixels[y * X.W + x];
    let e = x;
    while (e < X.W && f.pixels[y * X.W + e] === v) e++;
    runs[v].push(`M${X0 + x * S} ${Y0 + y * S}h${(e - x) * S}v${S}h${-(e - x) * S}z`);
    x = e;
  }
}
for (let v = 1; v < 4; v++) if (runs[v].length) body.push(path(runs[v].join(''), { class: SH[v] }));
body.push(rect(X0, Y0, X.W * S, X.H * S, { class: 'ink', fill: 'none' }));
// SCX at each line's first pixel
const PX = X0 + X.W * S + 40, PW = 260, scx = Array.from({ length: X.H }, (_, y) => X.at(f.log.scx, T0 + y * X.DOTS_PER_LINE + X.MODE3, X.INIT.scx));
const max = 16, xv = (v) => PX + (v / max) * PW;
body.push(text(PX, 11, 'SCX read by each line', { 'font-size': 10, class: 'mut' }));
for (let v = 0; v <= max; v += 4) { body.push(line(xv(v), Y0, xv(v), Y0 + X.H * S, { class: 'hair' })); body.push(text(xv(v), Y0 + X.H * S + 12, String(v), { 'font-size': 9.5, 'text-anchor': 'middle', class: 'mut' })); }
body.push(path('M' + scx.map((v, y) => `${xv(v).toFixed(1)} ${(Y0 + y * S + 1).toFixed(1)}`).join(' L'), { class: 'acc', fill: 'none', 'stroke-width': 1.5 }));
for (const yl of [0, 48, 96, 143]) body.push(text(PX - 6, Y0 + yl * S + 4, String(yl), { 'font-size': 9.5, 'text-anchor': 'end', class: 'mut' }));
const out = svg(Y0 + X.H * S + 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
