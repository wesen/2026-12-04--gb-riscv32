'use strict';
// Figure 3.3: when the specializer runs, for the banks program, by guest time. The interpreter never runs it. The
// JIT runs it the first time execution reaches a specialization point under its mapping (from the machine's event
// log, lib/gb/machine.js with engine 'blocks'). A static recompiler runs it on every block before the program
// starts; here those are the blocks the JIT found, since finding them without running is Chapter 7's subject.
const { rect, text, line, path, svg } = require('./svg.js');
const { Machine } = require('../lib/gb/machine.js');
const { bench } = require('../lib/gb/bench.js');

const m = new Machine(bench.banks.rom, { engine: 'blocks', log: true });
while (m.st.MODE !== 1) m.step();
const specs = m.log.filter((e) => e[0] === 'spec');
const END = m.t;
const X0 = 150, WD = 480, X = (T) => X0 + (T / END) * WD;
const body = [];
const rows = [['interpreter', 'never'], ['JIT', 'at first execution'], ['static recompiler', 'before the program runs']];
rows.forEach(([t, s], i) => {
  const y = 26 + i * 44;
  body.push(text(10, y + 6, t, { class: 'b' }));
  body.push(text(10, y + 20, s, { class: 'mut', 'font-size': 10 }));
  body.push(line(X0, y + 10, X0 + WD, y + 10, { class: 'hair' }));
});
// JIT: one tick per specialization, red for those that depend on a bank (a memory promise)
for (const [, T, , bank] of specs) body.push(line(X(T), 26 + 44 - 2, X(T), 26 + 44 + 18, { class: bank ? 'acc' : 'ink', 'stroke-width': 1.2 }));
// static: all of them at time 0, stacked
specs.forEach(([, , , bank], k) => body.push(rect(X0 - 2 + (k % 10) * 5, 26 + 88 - 6 + Math.floor(k / 10) * 6, 4, 4, { class: bank ? 'f-acc' : 'f-ink' })));
body.push(text(X0 + 60, 26 + 88 + 6, `${specs.length} blocks, all before the first instruction`, { 'font-size': 10 }));
for (const f of [0, 0.25, 0.5, 0.75, 1]) {
  body.push(line(X(f * END), 150, X(f * END), 154, { class: 'mut' }));
  body.push(text(X(f * END), 166, Math.round((f * END) / 4).toLocaleString('en-US'), { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
}
body.push(text(X0 + WD / 2, 182, 'guest time, M-cycles', { 'text-anchor': 'middle', 'font-size': 10, class: 'mut' }));
body.push(text(X0, 200, `red: depends on the ROM bank mapped at 0x4000 (${specs.filter((e) => e[3]).length} of ${specs.length})`, { class: 'acc', 'font-size': 10 }));
const out = svg(208, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
module.exports.specs = specs.map((e) => ({ t: e[1], pc: e[2], bank: e[3] }));
