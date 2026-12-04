'use strict';
// Figure 7.2: the value-set analysis on the jump table of disc. Each line is one instruction of the round, from
// `round` to `jp hl`, with the value sets the analysis holds, after it, for the registers it writes. "any" is a
// set that has grown past K values. The sets are those at the fixpoint, after every round has been joined.
const { text, line, svg, rect } = require('./svg.js');
const D = require('../lib/static/discover.js');
const DI = require('../lib/gb/disc.js');
const S = require('../lib/sem/core.js');

const rom = DI.disc.rom, L = DI.disc.labels;
const res = D.discover(rom);
const read = D.readROM(rom);
// the instruction with its operands written in
const asm = (d, pc) => {
  const b = d.bytes, n16 = b[1] | (b[2] << 8);
  return d.tpl.mnemonic.replace('n16', '$' + n16.toString(16).toUpperCase().padStart(4, '0'))
    .replace('n8', '$' + (b[1] || 0).toString(16).toUpperCase().padStart(2, '0'))
    .replace('e8', '$' + ((pc + 2 + ((b[1] << 24) >> 24)) & 0xffff).toString(16).toUpperCase().padStart(4, '0'));
};
const show = (v, w) => (v === D.TOP ? 'any' : `{${[...v].sort((a, b) => a - b).map((x) => (w > 8 ? '$' + x.toString(16).toUpperCase().padStart(4, '0') : x > 9 ? '$' + x.toString(16).toUpperCase() : String(x))).join(', ')}}`);
const REG8 = ['A', 'B', 'C', 'D', 'E', 'H', 'L'];
const rows = [];
let pc = L.round;
for (;;) {
  const k = D.keyOf(0, pc), d = D.decodeAt(read, 0, pc), next = pc + d.len;
  const w = S.writeSet(d.tpl).filter((l) => REG8.includes(l) || l === 'SP');
  if (d.tpl.mnemonic === 'JP HL') {
    const st = res.states.get(k), hl = [...st.L].map((l) => ([...st.H][0] << 8) | l);
    rows.push([pc, asm(d, pc), `to ${show(new Set(hl), 16)}`]);
    break;
  }
  const after = res.states.get(D.keyOf(0, next));
  // a register pair shown as one value when its halves are both written
  const shown = [];
  const pair = (h, l) => w.includes(h) && w.includes(l) && after[h] !== D.TOP && after[l] !== D.TOP && after[h].size === 1;
  if (pair('H', 'L')) shown.push(`HL ${show(new Set([...after.L].map((x) => ([...after.H][0] << 8) | x)), 16)}`);
  for (const l of w) if (!((l === 'H' || l === 'L') && pair('H', 'L'))) shown.push(`${l} ${show(after[l], l === 'SP' ? 16 : 8)}`);
  rows.push([pc, asm(d, pc), shown.join('   ')]);
  pc = next;
}
const body = [];
body.push(text(10, 12, 'address', { class: 'mut', 'font-size': 9.5 }));
body.push(text(70, 12, 'instruction', { class: 'mut', 'font-size': 9.5 }));
body.push(text(230, 12, 'value sets after it, at the fixpoint', { class: 'mut', 'font-size': 9.5 }));
body.push(line(10, 18, 670, 18, { class: 'hair' }));
rows.forEach(([a, ins, v], i) => {
  const y = 34 + i * 18, last = i === rows.length - 1;
  if (last) body.push(rect(6, y - 13, 664, 18, { class: 'f-fill' }));
  body.push(text(10, y, '0x' + a.toString(16).toUpperCase().padStart(4, '0'), { 'font-size': 10.5, class: 'mut' }));
  body.push(text(70, y, ins, { 'font-size': 10.5 }));
  body.push(text(230, y, v, { 'font-size': 10.5, class: last ? 'b' : undefined }));
});
const out = svg(34 + rows.length * 18, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.rows = rows;
