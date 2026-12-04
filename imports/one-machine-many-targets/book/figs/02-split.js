'use strict';
// Figure 2.4: line 48 and line 96 of the split program at the three accuracy levels, pixels 64 to 127, from runs
// of lib/gb/machine.js. Each cell is one pixel; the red mark is the first pixel drawn with the new palette.
const { rect, text, line, svg } = require('./svg.js');
const { Machine, W } = require('../lib/gb/machine.js');
const { programs } = require('../lib/gb/programs.js');

const LEVELS = [['cycle-exact', {}], ['instruction-exact', { access: 'instruction' }], ['frame-exact', { render: 'frame' }]];
const frames = LEVELS.map(([, o]) => { const m = new Machine(programs.split.rom, o); m.runFrames(4); return m.frame; });
// the first pixel of line y drawn with the other palette: the inverted one uses shades 0 and 2, the normal 1 and 3
const firstSwitch = (f, y, inverted) => { for (let x = 0; x < W; x++) if ((f[y * W + x] % 2 === 0) === inverted) return x; return null; };
const SHADE = ['f-paper', 'f-fill2', 'f-mut', 'f-ink'];
const P0 = 64, P1 = 128, CW = 6.2, X0 = 150, RH = 16;
const body = [];
const panels = [[48, true, 'line 48: BGP := 0x1B by LDH [n8], A, its store at M-cycle 2, counted from 0'], [96, false, 'line 96: BGP := 0xE4 by LD [n16], A, its store at M-cycle 3, counted from 0']];
let y = 16;
const found = {};
for (const [ln, inv, title] of panels) {
  body.push(text(10, y, title, { class: 'b' }));
  y += 10;
  for (let x = P0; x <= P1; x += 8) {
    body.push(line(X0 + (x - P0) * CW, y, X0 + (x - P0) * CW, y + 4, { class: 'mut' }));
    body.push(text(X0 + (x - P0) * CW, y + 13, String(x), { 'text-anchor': 'middle', 'font-size': 9, class: 'mut' }));
  }
  y += 18;
  LEVELS.forEach(([name], i) => {
    const f = frames[i];
    body.push(text(10, y + 12, name, { 'font-size': 10 }));
    for (let x = P0; x < P1;) {
      let e = x + 1;
      while (e < P1 && f[ln * W + e] === f[ln * W + x]) e++;
      body.push(rect(X0 + (x - P0) * CW, y, (e - x) * CW, RH, { class: SHADE[f[ln * W + x]] }));
      x = e;
    }
    body.push(rect(X0, y, (P1 - P0) * CW, RH, { class: 'hair', fill: 'none' }));
    const sw = firstSwitch(f, ln, inv);
    found[`${ln}:${name}`] = sw;
    if (sw !== null && sw >= P0 && sw < P1) {
      body.push(line(X0 + (sw - P0) * CW, y - 3, X0 + (sw - P0) * CW, y + RH + 3, { class: 'acc', 'stroke-width': 2 }));
      body.push(text(X0 + (P1 - P0) * CW + 8, y + 12, `pixel ${sw}`, { class: 'acc', 'font-size': 10 }));
    } else body.push(text(X0 + (P1 - P0) * CW + 8, y + 12, 'no change in this line', { class: 'mut', 'font-size': 10 }));
    y += RH + 6;
  });
  y += 16;
}
const out = svg(y - 8, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.found = found;
