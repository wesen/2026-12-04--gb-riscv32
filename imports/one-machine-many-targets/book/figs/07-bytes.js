'use strict';
// Figure 7.1: the bytes of the disc program as a run executes them and as each method of code discovery decodes
// them. Two strips cover bank 0 from 0x0150 to 0x01EF; the third covers the first eight bytes at 0x4000 in banks 1, 2
// and 3. Dark: the first byte of an instruction the run executes; light: the rest of one; red: a byte of an
// instruction decoded where the run never starts one; a red outline: a byte where the run starts an instruction that
// the method did not find.
const { rect, text, line, path, svg } = require('./svg.js');
const D = require('../lib/static/discover.js');
const DI = require('../lib/gb/disc.js');

const rom = DI.disc.rom, L = DI.disc.labels;
const toHalt = (m) => { while (m.st.MODE !== 1) m.step(); };
const ran = D.executed(rom, toHalt);
const METHODS = [
  ['the run', ran],
  ['linear sweep', D.linearSweep(rom).found],
  ['recursive descent', new Set(D.discover(rom, { values: false }).found.keys())],
  ['value sets', new Set(D.discover(rom).found.keys())],
];
const CW = 7, X0 = 118, RH = 10, GAP = 4;
const body = [];
const strip = (y, segs, notes) => {
  // segs: [bank, lo, hi, x]; notes: [bank, lo, hi, label]
  for (const [bank, lo, hi, x] of segs) {
    for (let a = lo; a < hi; a++) if ((a & 15) === 0 && bank === 0) {
      body.push(line(x + (a - lo) * CW, y - 4, x + (a - lo) * CW, y + 2, { class: 'mut' }));
      body.push(text(x + (a - lo) * CW, y - 7, '0x' + a.toString(16).toUpperCase().padStart(4, '0'), { 'font-size': 9, 'text-anchor': 'middle', class: 'mut' }));
    }
    if (bank) body.push(text(x, y - 7, `bank ${bank}, 0x4000`, { 'font-size': 9, class: 'mut' }));
  }
  for (const [bank, lo, hi, label, level = 0] of notes) {
    const seg = segs.find(([b, l, h]) => b === bank && lo >= l && hi <= h), x = seg[3] + (lo - seg[1]) * CW, w = (hi - lo) * CW;
    body.push(path(`M${x + 0.5} ${y + 2} V${y + 6} H${x + w - 0.5} V${y + 2}`, { class: 'ink', fill: 'none' }));
    if (level) body.push(line(x + w / 2, y + 6, x + w / 2, y + 17, { class: 'ink' }));
    body.push(text(x + w / 2, y + 16 + 11 * level, label, { 'font-size': 9, 'text-anchor': 'middle' }));
  }
  let yy = y + (notes.length ? 22 : 4) + (notes.some((n) => n[4]) ? 11 : 0);
  for (const [name, keys] of METHODS) {
    body.push(text(X0 - 8, yy + 8, name, { 'font-size': 10, 'text-anchor': 'end' }));
    for (const [bank, lo, hi, x] of segs) {
      const { cls, missed } = D.byteMap(rom, keys, ran, bank, lo, hi);
      cls.forEach((c, i) => {
        const o = c === 'start' ? { class: 'f-ink' } : c === 'in' ? { class: 'f-fill2' } : c === 'bad' ? { class: 'f-acc' } : { class: 'f-paper hair' };
        body.push(rect(x + i * CW + 0.5, yy, CW - 1, RH, o));
      });
      for (const pc of missed) body.push(rect(x + (pc - lo) * CW + 0.5, yy, CW - 1, RH, { class: 'acc', fill: 'none', 'stroke-width': 1.5 }));
    }
    yy += RH + GAP + 1;
  }
  return yy;
};
let y = 16;
y = strip(y, [[0, 0x150, 0x1a0, X0]], [[0, L.table, L.table + 8, 'jump table'], [0, L.case0, L.cased, 'its four cases'], [0, 0x197, 0x19a, 'call $4000']]) + 18;
y = strip(y, [[0, 0x1a0, 0x1f0, X0]], [[0, L.ovl, L.ovl + 2, 'overlap'], [0, L.inline + 3, L.inline + 6, 'inline data'], [0, L.call_hl, L.call_hl + 1, 'jp hl'], [0, L.vblank, L.hidden, 'a handler never enabled', 1], [0, L.hidden, L.hidden + 5, 'hidden']]) + 18;
y = strip(y, [[1, 0x4000, 0x4008, X0], [2, 0x4000, 0x4008, X0 + 12 * CW + 60], [3, 0x4000, 0x4008, X0 + 24 * CW + 120]], [[3, 0x4000, 0x4008, 'data, never run']]) + 4;
const lg = [['f-ink', 'an instruction the run executes starts here'], ['f-fill2', 'inside one'], ['f-acc', 'decoded where the run starts none']];
let lx = X0;
for (const [c, t] of lg) { body.push(rect(lx, y, 10, 10, { class: c })); body.push(text(lx + 14, y + 9, t, { 'font-size': 9.5 })); lx += 14 + t.length * 5.6 + 16; }
body.push(rect(X0 + 0.5, y + 16, 9, 10, { class: 'acc', fill: 'none', 'stroke-width': 1.5 }));
body.push(text(X0 + 14, y + 25, 'the run starts an instruction here that the method did not find', { 'font-size': 9.5 }));
const out = svg(y + 32, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
