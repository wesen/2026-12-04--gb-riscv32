'use strict';
// The blocks of the book's six programs, as the machine's block engine specializes them: Chapter 4's corpus.
const { Machine } = require('../gb/machine.js');
const { programs } = require('../gb/programs.js');
const { bench } = require('../gb/bench.js');

let memo = null;
function corpus() {
  if (memo) return memo;
  memo = [];
  for (const [name, rom, run] of [
    ...Object.entries(bench).map(([k, v]) => [k, v.rom, (m) => { while (m.st.MODE !== 1) m.step(); }]),
    ...Object.entries(programs).map(([k, v]) => [k, v.rom, (m) => m.runFrames(4)]),
  ]) {
    const m = new Machine(rom, { engine: 'blocks' });
    run(m);
    for (const [key, blk] of [...m.blocks.entries()].sort((a, b) => (a[1] ? a[1].pc : 0) - (b[1] ? b[1].pc : 0))) if (blk) memo.push({ program: name, key, blk });
  }
  return memo;
}
module.exports = { corpus };
