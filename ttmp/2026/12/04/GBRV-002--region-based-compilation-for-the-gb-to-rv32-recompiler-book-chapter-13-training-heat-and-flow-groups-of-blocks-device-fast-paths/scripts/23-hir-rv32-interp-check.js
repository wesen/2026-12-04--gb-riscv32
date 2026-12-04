#!/usr/bin/env node
'use strict';
// 23-hir-rv32-interp-check.js — run GBRV-002 Phase B's *printed RV32* (hir/asm.js, through our selection fork
// hir/rv32/) in the book's RV32 interpreter, before any board. The interpreter executes RV32IM only, so the image
// is printed without RVC and without relaxation, assembled and linked by riscv32-esp-elf binutils (text at 0, the
// writable section at 0x100000, the read-only one after it), and run as the book's lib/hir/host.js runs hosted()
// images: the book's FullMachine keeps the devices, its WRAM and HRAM are views of the image's RAM, dev_rd/dev_wr
// are taken over at each `call`'s jalr (found from the object's R_RISCV_CALL_PLT relocations), and where the image
// runs nothing (no block at PC: our image returns instead of stepping) the machine steps one instruction. Every
// frame is compared with a second FullMachine at the same M-cycle (picture, frame count), as tools/hir/machine.js
// does. The interpreter's calling-convention checks are on (sp aligned, ra and callee-saved registers preserved).
//
//   node scripts/23-hir-rv32-interp-check.js --rom ROM --name GAME [--frames 300] [--keys 100:start:5]
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto'),
  { execFileSync } = require('child_process');
const REPO = path.resolve(__dirname, '../../../../../..');
const BOOK = path.join(REPO, 'imports/one-machine-many-targets/book');
const { buildModule } = require(path.join(REPO, 'hir/module.js'));
const { toAsm } = require(path.join(REPO, 'hir/asm.js'));
const { FullMachine } = require(path.join(BOOK, 'lib/gb/full.js'));
require(path.join(BOOK, 'lib/hir/host.js')); // loads the interpreter
const RV = globalThis.typedRv32Interp;
const BIN = process.env.RV32_BIN || path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
const tool = (n) => path.join(BIN, `riscv32-esp-elf-${n}`);

const argv = process.argv.slice(2);
const opt = { frames: 300, keys: '' };
for (let i = 0; i < argv.length; i++) opt[argv[i].slice(2)] = argv[++i];
const name = opt.name;
const rom = new Uint8Array(fs.readFileSync(opt.rom));
const dir = path.join(REPO, 'build/hir/rv32check', name);
fs.mkdirSync(dir, { recursive: true });
const keys = new Map();
for (const part of (opt.keys || '').split(',').filter(Boolean)) {
  const [f, k, n] = part.split(':');
  keys.set(+f, [k, 1]);
  keys.set(+f + +n, [k, 0]);
}
const log = (...a) => console.error(`[23 ${name}]`, ...a);

// ------------------------------------------------------------------ build: print, assemble, link
const profDir = path.join(REPO, 'build/games', name, 'prof');
const profiles = fs.readdirSync(profDir).filter((f) => f.endsWith('.txt')).map((f) => path.join(profDir, f));
const { m } = buildModule(rom, { profiles });
let text, rodata, relocations, sym, lay, roAt;
const P = `gbx_${name}`;
// params: an array, as the book's emit() makes it (the interpreter passes a0.. for params.length arguments)
const imports = [
  { name: 'dev_rd', params: [0, 1] },
  { name: 'dev_wr', params: [0, 1, 2] },
];
if (opt.book) {
  // --book 1: the same module through the book's own backend and encoder (baked addresses), for comparison
  const IR = require(path.join(BOOK, 'lib/hir/ir.js'));
  const img = require(path.join(BOOK, 'lib/hir/rv32/index.js')).compile(m);
  text = img.text;
  rodata = img.data;
  roAt = IR.DATA;
  sym = {};
  for (const g of ['st', 'T', 'horizon', 'bank', 'ints', 'RAM']) sym[`${P}_${g}`] = img.syms[g];
  sym[`${P}_run`] = img.funcs.run;
  relocations = img.relocations.map((x) => ({ offset: x.offset, index: img.imports[x.index].name === 'dev_rd' ? 0 : 1 }));
  lay = { roBase: IR.DATA };
} else {
  const r = toAsm(m, { name, crc: 0, romPath: path.resolve(opt.rom), rvc: false });
  fs.writeFileSync(path.join(dir, `${name}.S`), r.S);
  fs.writeFileSync(path.join(dir, 'stub.S'), '\t.option norvc\n\t.text\n\t.globl gbx_dev_rd, gbx_dev_wr\ngbx_dev_rd:\n\tebreak\ngbx_dev_wr:\n\tebreak\n');
  lay = r.layout;
  fs.writeFileSync(
    path.join(dir, 'link.ld'),
    `ENTRY(${P}_run)\nSECTIONS {\n  . = 0;\n  .text : { *(.text.${P}) *(.text) }\n  . = 0x${lay.stateBase.toString(16)};\n` +
      `  .bss (NOLOAD) : { *(.bss.${P}) }\n  . = 0x${lay.roBase.toString(16)};\n  .rodata : { *(.rodata.${P}) *(.rodata.${P}.jt) }\n}\n`,
  );
  const o = path.join(dir, `${name}.o`),
    so = path.join(dir, 'stub.o'),
    elf = path.join(dir, `${name}.elf`);
  execFileSync(tool('as'), ['-march=rv32im', '-mabi=ilp32', '-o', o, path.join(dir, `${name}.S`)]);
  execFileSync(tool('as'), ['-march=rv32im', '-mabi=ilp32', '-o', so, path.join(dir, 'stub.S')]);
  execFileSync(tool('ld'), ['--no-relax', '--no-check-sections', '-T', path.join(dir, 'link.ld'), '-o', elf, o, so]);
  execFileSync(tool('objcopy'), ['-O', 'binary', '--only-section=.text', elf, `${elf}.text`]);
  execFileSync(tool('objcopy'), ['-O', 'binary', '--only-section=.rodata', elf, `${elf}.rodata`]);
  text = fs.readFileSync(`${elf}.text`);
  rodata = fs.readFileSync(`${elf}.rodata`);
  sym = {};
  for (const l of execFileSync(tool('nm'), [elf], { maxBuffer: 1 << 28 }).toString().split('\n')) {
    const mm = /^([0-9a-f]+) \w (\S+)$/.exec(l);
    if (mm) sym[mm[2]] = parseInt(mm[1], 16);
  }
  // the host calls: each R_RISCV_CALL_PLT against gbx_dev_rd/wr is an auipc at offset X; the jalr at X + 4 jumps
  relocations = [];
  for (const l of execFileSync(tool('readelf'), ['-r', '-W', o], { maxBuffer: 1 << 28 }).toString().split('\n')) {
    const mm = /^([0-9a-f]+)\s+\S+\s+R_RISCV_CALL_PLT\s+\S+\s+(gbx_dev_rd|gbx_dev_wr)/.exec(l);
    if (mm) relocations.push({ offset: parseInt(mm[1], 16) + 4, index: mm[2] === 'gbx_dev_rd' ? 0 : 1 });
  }
  log(`text ${text.length} B, rodata ${rodata.length} B, host call sites ${relocations.length}`);
  for (const g of ['st', 'T', 'horizon', 'bank', 'ints', 'RAM']) if (sym[`${P}_${g}`] === undefined) throw new Error(`no symbol ${P}_${g}`);


  roAt = lay.roBase;
}
// ------------------------------------------------------------------ run: lib/hir/host.js, adapted
const OFF = require(path.join(BOOK, 'lib/hir/runtime.js')).OFF;
const NAMES = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'FZ', 'FN', 'FH', 'FC', 'IME', 'EIP', 'MODE', 'HBUG'];
const size = (roAt + rodata.length + 0x20000 + 15) & ~15;
const mem = new Uint8Array(size);
mem.set(rodata, roAt);
const dv = new DataView(mem.buffer);
const at = (g) => sym[`${P}_${g}`];
const RAM = at('RAM'),
  ST = at('st'),
  INTS = at('ints');
const mach = new FullMachine(rom, { engine: 'step' });
mach.wram = mem.subarray(RAM + 0x4000, RAM + 0x6000);
mach.hram = mem.subarray(RAM + 0x7f80, RAM + 0x7fff);
const hz = () => (mach.horizon === Infinity ? 0xffffffff : Math.min(0xffffffff, Math.floor(mach.horizon / 4) + 1));
const toImage = () => {
  for (const n of NAMES) mem[ST + OFF[n]] = mach.st[n];
  dv.setUint16(ST + OFF.SP, mach.st.SP, true);
  dv.setUint16(ST + OFF.PC, mach.st.PC, true);
  mem[INTS] = mach.st.IE;
  mem[INTS + 1] = mach.st.IF;
  dv.setUint32(at('T'), mach.t / 4, true);
  dv.setUint32(at('horizon'), hz(), true);
  dv.setUint32(at('bank'), mach.bank, true);
};
const fromImage = () => {
  for (const n of NAMES) mach.st[n] = mem[ST + OFF[n]];
  mach.st.SP = dv.getUint16(ST + OFF.SP, true);
  mach.st.PC = dv.getUint16(ST + OFF.PC, true);
  mach.t = 4 * dv.getUint32(at('T'), true);
};
let frames0 = 0;
const after = () => {
  mem[INTS] = mach.st.IE;
  mem[INTS + 1] = mach.st.IF;
  dv.setUint32(at('horizon'), mach.ppu.frames !== frames0 ? 0 : hz(), true);
  dv.setUint32(at('bank'), mach.bank, true);
};
const trail = []; // the last device accesses, for a diagnosis when a slice does not return
const handlers = {
  dev_rd(a, t) {
    mach.t = 4 * (t >>> 0);
    const v = mach.io.read(a >>> 0, 0);
    trail.push(`rd ${(a >>> 0).toString(16)}=${v.toString(16)} t=${t >>> 0}`);
    if (trail.length > 8) trail.shift();
    after();
    return v;
  },
  dev_wr(a, v, t) {
    trail.push(`wr ${(a >>> 0).toString(16)}=${(v & 0xff).toString(16)} t=${t >>> 0}`);
    if (trail.length > 8) trail.shift();
    mach.t = 4 * (t >>> 0);
    mach.io.write(a >>> 0, v & 0xff, 0);
    after();
    return 0;
  },
};
const program = { image: new Uint8Array(text), entries: { run: at('run') }, relocations };
const st = { steps: 0, slices: 0, empty: 0, hostSteps: 0 };
function step() {
  const s = mach.st,
    pend = s.IE & s.IF & 0x1f;
  if (s.MODE !== 0 || s.HBUG || (s.IME && pend) || 4 * Math.floor(mach.t / 4) > mach.horizon) {
    mach.step();
    st.hostSteps++;
    return;
  }
  toImage();
  frames0 = mach.ppu.frames;
  const t0 = mach.t;
  let res;
  try {
    res = RV.run(program, 'run', [], mem, { memory: mem, imports, handlers, limit: +(opt.limit || 2e9), checks: true });
  } catch (e) {
    const s = {};
    for (const n of [...NAMES, 'IE', 'IF']) s[n] = mem[ST + OFF[n]];
    s.SP = dv.getUint16(ST + OFF.SP, true).toString(16);
    s.PC = dv.getUint16(ST + OFF.PC, true).toString(16);
    console.error(JSON.stringify({ error: e.message, st: s, ints: [mem[INTS], mem[INTS + 1]], T: dv.getUint32(at('T'), true),
      horizon: dv.getUint32(at('horizon'), true), machHorizon: mach.horizon, machT: mach.t, lcdc: mach.ppu.lcdc, frames: mach.ppu.frames, trail }));
    throw e;
  }
  if (res.trap || res.fault) throw new Error(`image stopped: ${JSON.stringify(res).slice(0, 300)}`);
  st.steps += res.steps;
  st.slices++;
  fromImage();
  if (mach.t === t0) {
    // the image ran nothing: our image returns where it has no block, and the machine steps instead
    st.empty++;
    mach.step();
    st.hostSteps++;
    return;
  }
  if (mach.t > mach.horizon) {
    mach.catchUp(mach.t);
    mach.horizon = mach.nextEvent();
  }
}
const ref = new FullMachine(rom, { engine: 'step' });
const md5 = (fr) => crypto.createHash('md5').update(fr).digest('hex');
let ok = 0,
  bad = null;
const t1 = Date.now();
for (let f = 0; f < +opt.frames && !bad; f++) {
  const target = mach.ppu.frames + 1;
  while (mach.ppu.frames < target) step();
  while (ref.t < mach.t) ref.step();
  ref.catchUp(ref.t);
  if (ref.t !== mach.t || ref.ppu.frames !== mach.ppu.frames || md5(ref.frame) !== md5(mach.frame))
    bad = { frame: f, t: [mach.t, ref.t], frames: [mach.ppu.frames, ref.ppu.frames], picture: md5(ref.frame) === md5(mach.frame) };
  else ok++;
  const k = keys.get(f);
  if (k) (mach.press(k[0], !!k[1]), ref.press(k[0], !!k[1]));
}
const out = { name, frames: +opt.frames, identical: ok, firstMismatch: bad, ...st, rv32PerFrame: Math.round(st.steps / Math.max(1, ok)), runMs: Date.now() - t1, textBytes: text.length, hostCallSites: relocations.length };
console.log(JSON.stringify(out));
process.exit(bad ? 1 : 0);
