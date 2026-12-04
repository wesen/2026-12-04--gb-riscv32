'use strict';
// The full machine (lib/gb/full.js) runs the book's programs exactly as the book's machine does: the same CPU state,
// M-cycles, memories and pictures, with each engine.   node tools/wb/full-check.js
const path = require('path'), root = path.join(__dirname, '..', '..');
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));
const { bench } = require(path.join(root, 'lib/gb/bench.js'));
const { programs } = require(path.join(root, 'lib/gb/programs.js'));
const SMC = require(path.join(root, 'lib/gb/smc.js')), COLD = require(path.join(root, 'lib/gb/cold.js')), DISC = require(path.join(root, 'lib/gb/disc.js'));
const roms = { ...Object.fromEntries(Object.entries(bench).map(([k, v]) => [k, v.rom])), ...Object.fromEntries(Object.entries(programs).map(([k, v]) => [k, v.rom])), smc: SMC.smc.rom, cold: COLD.cold.rom, disc: DISC.disc.rom };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
let n = 0;
for (const [name, rom] of Object.entries(roms)) for (const engine of ['step', 'blocks']) for (const render of ['dot', 'frame']) {
  const a = new Machine(rom, { engine, render }), b = new FullMachine(rom, { engine, render });
  // to HALT, or three frames for the programs that keep drawing
  const go = (m) => { let k = 0; while (m.st.MODE !== 1 && m.ppu.frames < 3 && k++ < 3e6) m.step(); };
  go(a); go(b);
  const ok = JSON.stringify(a.st) === JSON.stringify(b.st) && a.stats.mcycles === b.stats.mcycles && same(a.wram, b.wram) && same(a.vram, b.vram) && same(a.frame, b.frame) && a.ppu.frames === b.ppu.frames;
  if (!ok) throw new Error(`${name} ${engine} ${render}: the full machine differs`);
  n++;
}
console.log(`${n} runs of ${Object.keys(roms).length} programs: the full machine agrees with the book's`);
