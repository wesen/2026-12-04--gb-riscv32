#!/usr/bin/env node
'use strict';
// GBRV-002 hir-backend-survey: can the book's toC() (lib/hir/c.js) print the same O2 module the RV32 backend
// compiles, so that gcc can compile it (for x86 on the host, and for the P4 with riscv32-esp-elf-gcc)? Writes the C
// into build/hirsurvey/toc/ (ignored; it contains the ROM as an array) and reports sizes and compile times.
//
//   node ttmp/.../GBRV-002--*/scripts/07-hir-toc-check.js --rom roms/X.gb [--mode hosted|machine]
const fs = require('fs'),
  path = require('path'),
  { execFileSync } = require('child_process');
// the repository root: this script lives in ttmp/YYYY/MM/DD/TICKET/scripts/
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');
const req = (p) => require(path.join(BOOK, p));
const GM = req('lib/hir/game.js');
const D = req('lib/hir/devices.js');
const { hosted } = req('lib/hir/hosted.js');
const P = req('lib/hir/passes.js');
const { toC } = req('lib/hir/c.js');
const argv = process.argv.slice(2);
const opt = { mode: 'hosted' };
for (let i = 0; i < argv.length; i++) opt[argv[i].slice(2)] = argv[++i];
const rom = new Uint8Array(fs.readFileSync(opt.rom));
const TRAIN = new Map([
  [100, ['start', 1]], [105, ['start', 0]], [160, ['right', 1]], [330, ['right', 0]],
  [200, ['a', 1]], [208, ['a', 0]], [260, ['a', 1]], [270, ['a', 0]],
  [300, ['start', 1]], [304, ['start', 0]], [320, ['start', 1]], [324, ['start', 0]],
]);
const tr = GM.train(rom, TRAIN, 400);
const blks = GM.gameBlocks(rom, tr, { basic: true });
const groups = GM.groupsOf(blks, tr, 32);
const m0 = opt.mode === 'machine' ? D.machine(rom, { engine: 'regions', blocks: blks, groups }) : hosted(rom, { engine: 'regions', blocks: blks, groups });
const m = P.optimize(m0, P.O2).m;
const out = { mode: opt.mode };
let t = Date.now();
const c = toC(m);
out.toCms = Date.now() - t;
out.cBytes = c.length;
out.hostFuncs = m.funcs.filter((f) => f.host).map((f) => f.name);
const dir = path.join(REPO, 'build/hirsurvey/toc');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${opt.mode}.c`);
fs.writeFileSync(file, c);
const BIN = path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
for (const [name, cc, flags] of [
  ['x86', 'gcc', ['-O2', '-c', '-w']],
  ['rv32-esp', path.join(BIN, 'riscv32-esp-elf-gcc'), ['-O2', '-c', '-w', '-march=rv32imafc_zicsr_zifencei', '-mabi=ilp32f', '-ffreestanding']],
]) {
  const o = path.join(dir, `${opt.mode}.${name}.o`);
  t = Date.now();
  try {
    execFileSync(cc, [...flags, file, '-o', o], { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
    const size = execFileSync(name === 'x86' ? 'size' : path.join(BIN, 'riscv32-esp-elf-size'), [o]).toString().split('\n')[1].trim().split(/\s+/);
    out[name] = { ms: Date.now() - t, text: +size[0], data: +size[1], bss: +size[2] };
  } catch (e) {
    out[name] = { ms: Date.now() - t, error: (e.stderr || '').toString().split('\n').slice(0, 6).join('\n') };
  }
  console.error(name, JSON.stringify(out[name]));
}
console.log(JSON.stringify(out, null, 1));
