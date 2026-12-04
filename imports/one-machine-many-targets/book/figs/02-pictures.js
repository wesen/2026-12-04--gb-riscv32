'use strict';
// Figure 2.2: the picture each of the chapter's three programs leaves after four frames, cycle-exact, computed
// by running it (lib/gb/machine.js). Drawn at half resolution: every second pixel of every second line.
const { rect, text, path, svg, r } = require('./svg.js');
const { Machine, W, H } = require('../lib/gb/machine.js');
const { programs } = require('../lib/gb/programs.js');

const SHADE = ['f-paper', 'f-fill2', 'f-mut', 'f-ink'];
// one path per shade, one rectangle per run of equal pixels in a sampled row
function picture(frame, x0, y0, scale) {
  // the most frequent shade is the background; the others are drawn over it
  const count = [0, 0, 0, 0];
  for (const v of frame) count[v]++;
  const bg = count.indexOf(Math.max(...count));
  const d = [[], [], [], []];
  for (let y = 0; y < H; y += 2) {
    let x = 0;
    while (x < W) {
      const v = frame[y * W + x];
      let e = x + 2;
      while (e < W && frame[y * W + e] === v) e += 2;
      if (v !== bg) d[v].push(`M${r(x0 + x * scale)} ${r(y0 + y * scale)}h${r((e - x) * scale)}v${r(2 * scale)}h${r(-(e - x) * scale)}z`);
      x = e;
    }
  }
  return [rect(x0, y0, W * scale, H * scale, { class: SHADE[bg] }),
    ...d.map((segs, v) => (segs.length ? path(segs.join(''), { class: SHADE[v] }) : '')).filter(Boolean),
    rect(x0, y0, W * scale, H * scale, { class: 'ink', fill: 'none', 'stroke-width': 1 })];
}
const body = [];
const S = 1, GAP = 50, X0 = (680 - 3 * W * S - 2 * GAP) / 2;
const notes = { still: 'writes SCY in VBlank only', wave: 'writes SCX in every HBlank', split: 'writes BGP in mid-line' };
['still', 'wave', 'split'].forEach((name, i) => {
  const m = new Machine(programs[name].rom, {});
  m.runFrames(4);
  const x0 = X0 + i * (W * S + GAP);
  body.push(text(x0, 14, name, { class: 'b' }));
  body.push(text(x0, 28, notes[name], { class: 'mut', 'font-size': 10 }));
  body.push(...picture(m.frame, x0, 38, S));
});
const out = svg(38 + H * S + 6, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
