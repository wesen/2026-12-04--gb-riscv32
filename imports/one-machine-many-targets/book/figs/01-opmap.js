'use strict';
// Figure 1.2: M-cycles per opcode, for the 255 one-byte opcodes and the 256 CB-prefixed ones, from the timing pass
// over spec.js. A conditional instruction shows taken/not taken in red; illegal opcodes are filled; CB is the prefix.
const { rect, text, line, svg } = require('./svg.js');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');

const CELL = 38, X0 = 46, GAP = 54;
const body = [];
function grid(y0, prefix, title) {
  body.push(text(X0, y0 - 22, title, { class: 'lbl mut' }));
  for (let i = 0; i < 16; i++) {
    body.push(text(X0 + i * CELL + CELL / 2, y0 - 6, `x${i.toString(16).toUpperCase()}`, { 'text-anchor': 'middle', class: 'mut', 'font-size': 9.5 }));
    body.push(text(X0 - 8, y0 + i * CELL + CELL / 2 + 3.5, `${i.toString(16).toUpperCase()}x`, { 'text-anchor': 'end', class: 'mut', 'font-size': 9.5 }));
  }
  // the grid as 34 lines, not 256 rectangles
  for (let i = 0; i <= 16; i++) {
    body.push(line(X0 + i * CELL, y0, X0 + i * CELL, y0 + 16 * CELL, { class: 'hair', 'stroke-width': 0.6 }));
    body.push(line(X0, y0 + i * CELL, X0 + 16 * CELL, y0 + i * CELL, { class: 'hair', 'stroke-width': 0.6 }));
  }
  for (let op = 0; op < 256; op++) {
    const x = X0 + (op & 15) * CELL, y = y0 + (op >> 4) * CELL;
    const tpl = P.templates.get(`${prefix}:${P.hex2(op)}`);
    if (!tpl) { body.push(rect(x, y, CELL, CELL, { class: 'f-fill hair', 'stroke-width': 0.5 })); body.push(text(x + CELL / 2, y + CELL / 2 + 3.5, 'CB', { 'text-anchor': 'middle', class: 'b' })); continue; }
    if (tpl.mnemonic.startsWith('illegal')) { body.push(rect(x, y, CELL, CELL, { class: 'f-fill2 hair', 'stroke-width': 0.5 })); continue; }
    const cycles = [...new Set(S.timing(tpl).map((p) => p.cycles))].sort((a, b) => b - a);
    const cond = cycles.length > 1;
    body.push(text(x + CELL / 2, y + CELL / 2 + 4, cycles.join('/'), cond ? { 'text-anchor': 'middle', class: 'acc', 'font-size': 10.5 } : { 'text-anchor': 'middle' }));
  }
}
grid(40, 'op', 'One-byte opcodes');
grid(40 + 16 * CELL + GAP, 'cb', 'CB-prefixed opcodes');
const out = svg(40 + 32 * CELL + GAP + 10, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
