'use strict';
// Figure 2.1: one frame of the PPU model as time: 154 lines of 456 dots, each dot coloured by the mode the PPU
// is in, sampled from the model itself (lib/gb/machine.js) by advancing it dot range by dot range.
const { rect, text, line, svg } = require('./svg.js');
const G = require('../lib/gb/machine.js');

// run the PPU alone and record the mode at every change point of every line
const m = { request() {}, vram: new Uint8Array(0x2000) };
const ppu = new G.PPU(m, 'dot');
const spans = []; // [line, from, to, mode]
for (let y = 0; y < G.LINES; y++) {
  let from = 0, mode = null;
  for (let x = 0; x <= G.DOTS_PER_LINE; x++) {
    if (x < G.DOTS_PER_LINE) ppu.advance(y * G.DOTS_PER_LINE + x + 1);
    const now = x < G.DOTS_PER_LINE ? ppu.mode : -1;
    if (now !== mode) { if (mode !== null) spans.push([y, from, x, mode]); from = x; mode = now; }
  }
}
const X0 = 70, WD = 520, Y0 = 34, LH = 1.6, sx = WD / G.DOTS_PER_LINE;
const CLS = { 2: 'f-fill2', 3: 'f-mut', 0: 'f-fill', 1: 'f-paper' };
const body = [];
// merge equal spans down the visible lines into one rectangle per (from, to, mode)
const groups = new Map();
for (const [y, a, b, mode] of spans) {
  const k = `${a}:${b}:${mode}:${y < G.H ? 'v' : 'b'}`;
  if (!groups.has(k)) groups.set(k, [y, y]); else groups.get(k)[1] = y;
}
for (const [k, [y0, y1]] of groups) {
  const [a, b, mode] = k.split(':').map(Number);
  body.push(rect(X0 + a * sx, Y0 + y0 * LH, (b - a) * sx, (y1 - y0 + 1) * LH, { class: CLS[mode] }));
}
body.push(rect(X0, Y0, WD, G.LINES * LH, { class: 'ink', fill: 'none', 'stroke-width': 1 }));
body.push(line(X0, Y0 + G.H * LH, X0 + WD, Y0 + G.H * LH, { class: 'acc', 'stroke-width': 1.5 }));
for (const [x, s] of [[0, '0'], [G.MODE3, '80'], [G.MODE0, '252'], [G.DOTS_PER_LINE, '456']]) {
  body.push(line(X0 + x * sx, Y0 - 4, X0 + x * sx, Y0, { class: 'ink' }));
  body.push(text(X0 + x * sx, Y0 - 8, s, { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
body.push(text(X0 + WD / 2, 12, 'dot within the line (1 dot = 1 T-cycle)', { 'text-anchor': 'middle', class: 'mut', 'font-size': 10 }));
for (const [y, s] of [[0, 'line 0'], [G.H, 'line 144'], [G.LINES, 'line 154']]) body.push(text(X0 - 6, Y0 + y * LH + 4, s, { 'text-anchor': 'end', 'font-size': 10, class: 'mut' }));
const mid = (a, b) => X0 + ((a + b) / 2) * sx;
body.push(text(mid(0, G.MODE3), Y0 + 100, 'mode 2', { 'text-anchor': 'middle', class: 'b' }));
body.push(text(mid(0, G.MODE3), Y0 + 114, 'OAM scan', { 'text-anchor': 'middle', class: 'mut', 'font-size': 10 }));
body.push(text(mid(G.MODE3, G.MODE0), Y0 + 100, 'mode 3', { 'text-anchor': 'middle', class: 'b f-paper' }));
body.push(text(mid(G.MODE3, G.MODE0), Y0 + 114, 'drawing: pixel x at dot 80 + x', { 'text-anchor': 'middle', class: 'f-paper', 'font-size': 10 }));
body.push(text(mid(G.MODE0, G.DOTS_PER_LINE), Y0 + 100, 'mode 0', { 'text-anchor': 'middle', class: 'b' }));
body.push(text(mid(G.MODE0, G.DOTS_PER_LINE), Y0 + 114, 'HBlank', { 'text-anchor': 'middle', class: 'mut', 'font-size': 10 }));
body.push(text(X0 + WD / 2, Y0 + (G.H + 5) * LH + 4, 'mode 1: VBlank, lines 144 to 153', { 'text-anchor': 'middle', class: 'b', 'font-size': 10 }));
body.push(text(X0 + WD + 8, Y0 + G.H * LH + 4, 'VBlank interrupt', { class: 'acc', 'font-size': 10 }));
const out = svg(Y0 + G.LINES * LH + 14, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
