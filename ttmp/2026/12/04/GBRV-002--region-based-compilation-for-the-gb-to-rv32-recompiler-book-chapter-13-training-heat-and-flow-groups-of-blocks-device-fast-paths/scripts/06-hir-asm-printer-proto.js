#!/usr/bin/env node
'use strict';
// GBRV-002 hir-backend-survey, prototype of a P4 output stage: the book's allocated machine functions (img.mfs)
// printed as GNU assembler text with symbolic relocations, assembled and linked by riscv32-esp-elf binutils.
//
// What it proves (or refutes), on Super Mario Land's machine() regions image:
//   1. relocatable: every place the backend baked a data address into the text is a `li` (or lui + offset) of an
//      address inside the data image. Checked by compiling the same module at two data bases (0x100000, the book's,
//      and 0x7f000000) and comparing the machine functions instruction by instruction.
//   2. the printer is exact: the .S linked with data at 0x100000 reproduces the book's own image byte for byte.
//   3. the code is ilp32-conformant: the book's image plays N frames in the book's interpreter with its
//      calling-convention checks on (sp 16-aligned at calls, ra and s0-s11/gp/tp/sp preserved).
//   4. size with RVC: the same .S assembled with the C extension and linker relaxation.
//
//   node ttmp/.../GBRV-002--*/scripts/06-hir-asm-printer-proto.js --rom roms/X.gb [--frames 60] [--dir build/hirsurvey/asm]
//
// The .S references the ROM by .incbin (no cartridge bytes are printed); the outputs stay in ignored build/.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto'),
  { execFileSync } = require('child_process');
// the repository root: this script lives in ttmp/YYYY/MM/DD/TICKET/scripts/
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');
const req = (p) => require(path.join(BOOK, p));
const GM = req('lib/hir/game.js');
const D = req('lib/hir/devices.js');
const P = req('lib/hir/passes.js');
const IR = req('lib/hir/ir.js');
const ISA = req('lib/hir/rv32/isa.js');
const { compile } = req('lib/hir/rv32/index.js');
const { FullMachine } = req('lib/gb/full.js');
const RV = globalThis.typedRv32Interp;
const BIN = fs.readdirSync(path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf'))
  .filter((d) => d.startsWith('esp-14.2.0'))
  .sort()
  .map((d) => path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf', d, 'riscv32-esp-elf/bin'))[0];
const tool = (n) => path.join(BIN, `riscv32-esp-elf-${n}`);

const argv = process.argv.slice(2);
const opt = { rom: null, frames: 60, dir: path.join(REPO, 'build/hirsurvey/asm'), train: 400 };
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--rom') opt.rom = argv[++i];
  else if (argv[i] === '--frames') opt.frames = +argv[++i];
  else if (argv[i] === '--dir') opt.dir = argv[++i];
  else if (argv[i] === '--train') opt.train = +argv[++i];
  else throw new Error(`unknown option ${argv[i]}`);
}
const romPath = path.resolve(opt.rom);
const rom = new Uint8Array(fs.readFileSync(romPath));
fs.mkdirSync(opt.dir, { recursive: true });
const T0 = Date.now();
const log = (...a) => console.error(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const out = { rom: path.basename(romPath), toolchain: BIN };

// ------------------------------------------------------------------ the module (as run.js builds it)
const TRAIN = new Map([
  [100, ['start', 1]], [105, ['start', 0]], [160, ['right', 1]], [330, ['right', 0]],
  [200, ['a', 1]], [208, ['a', 0]], [260, ['a', 1]], [270, ['a', 0]],
  [300, ['start', 1]], [304, ['start', 0]], [320, ['start', 1]], [324, ['start', 0]],
]);
const tr = GM.train(rom, TRAIN, opt.train);
const blks = GM.gameBlocks(rom, tr, { basic: true });
const groups = GM.groupsOf(blks, tr, 32);
const m = P.optimize(D.machine(rom, { engine: 'regions', blocks: blks, groups }), P.O2).m;
log('module ready');

// ------------------------------------------------------------------ 1. compile at two data bases
const DATA0 = IR.DATA,
  layout0 = IR.layout;
function compileAt(base) {
  IR.DATA = base;
  IR.layout = (mm, b = base) => layout0(mm, b);
  try {
    return compile(m);
  } finally {
    IR.DATA = DATA0;
    IR.layout = layout0;
  }
}
const BASE = 0x7f000000;
let t = Date.now();
const imgA = compileAt(DATA0);
out.compileMs = Date.now() - t;
const imgB = compileAt(BASE);
log('compiled at both bases');
{
  // walk both images' machine functions in parallel: they must have the same shape, and differ only in `li` of an
  // address inside the data image, by exactly BASE - DATA0
  const dataLen = imgA.data.length;
  const inA = (k) => (k >>> 0) >= DATA0 && (k >>> 0) < DATA0 + dataLen + 4096;
  let liAddr = 0,
    liAddrHiOnly = 0,
    other = [],
    shape = 0;
  imgA.mfs.forEach((fa, fi) => {
    const fb = imgB.mfs[fi];
    if (fa.blocks.length !== fb.blocks.length) shape++;
    fa.blocks.forEach((ba, bi) => {
      const bb = fb.blocks[bi];
      if (!bb || ba.insts.length !== bb.insts.length) return void shape++;
      ba.insts.forEach((ia, k) => {
        const ib = bb.insts[k];
        if (ia.op !== ib.op) return void shape++;
        const same = JSON.stringify(ia) === JSON.stringify(ib);
        if (same) {
          if (ia.op === 'li' && inA(ia.imm)) other.push(`${fa.name}: li ${ia.imm} unchanged`);
          return;
        }
        if (ia.op === 'li' && inA(ia.imm) && ((ib.imm >>> 0) - (ia.imm >>> 0)) >>> 0 === (BASE - DATA0) >>> 0) {
          liAddr++;
          if ((ia.imm & 0xfff) === 0) liAddrHiOnly++;
        } else other.push(`${fa.name}: ${JSON.stringify(ia)} vs ${JSON.stringify(ib)}`);
      });
    });
  });
  out.relocatable = { liOfDataAddress: liAddr, of_which4KAligned: liAddrHiOnly, shapeDifferences: shape, otherDifferences: other.length, examples: other.slice(0, 5) };
  out.textIdenticalSize = imgA.text.length === imgB.text.length;
  log('relocatable?', JSON.stringify(out.relocatable));
}

// ------------------------------------------------------------------ 2. the printer
// One .S for the whole image: functions in .text.gbx, the data image in .data.gbx (4 KB aligned, so that the
// backend's shared upper halves stay valid wherever the linker puts it), every absolute address symbolic.
function printS(img, base, { rvc = false } = {}) {
  const R = ISA.NAME;
  const lay = img.layout;
  const L = [];
  L.push(`# generated by build/hirsurvey/asm-proto.js from the book's RV32 backend (machine functions after allocation)`);
  L.push(rvc ? '\t.option rvc' : '\t.option norvc');
  L.push(rvc ? '\t.option relax' : '\t.option norelax');
  const fnSym = new Map(img.mfs.map((f, i) => [f.name, f.name === 'run' ? 'gbx_run' : `gbx_f${i}`]));
  const lab = (fi, label) => `.Lf${fi}_${label.replace(/[^\w]/g, '_')}`;
  // which addresses in the data image are inside it: a `li` of one becomes a symbolic lui/addi pair
  const dataLo = base,
    dataHi = base + img.data.length + 4096;
  const sym = (k) => `gbx_data+0x${((k >>> 0) - base).toString(16)}`;
  // the tables' symbols: jump tables follow the globals, in function order (emit.js:30-36)
  const tableAt = new Map();
  let p = lay.end;
  img.mfs.forEach((mf) => mf.tables.forEach((tb) => (tableAt.set(tb.id, p), (p += 4 * tb.labels.length))));
  const tsym = (id) => `gbx_data+0x${(tableAt.get(id) - base).toString(16)}`;
  let hostCall = 0;
  const hostNames = new Set(img.imports.map((f) => f.name));
  L.push('\t.section .text.gbx,"ax",@progbits', '\t.balign 4', '\t.globl gbx_run');
  img.mfs.forEach((mf, fi) => {
    L.push(`# ${mf.name}`, `${fnSym.get(mf.name)}:`);
    mf.blocks.forEach((b, bk) => {
      const next = mf.blocks[bk + 1];
      L.push(`${lab(fi, b.label)}:`);
      // the book's address of this block, so that each call and branch takes the form the book's relaxation chose
      // (emit.js:67-103): read back from the book's own encoded word at that address
      let at = img.labels.get(`${mf.name}:${b.label}`);
      b.insts.forEach((mi, n) => {
        const last = n === b.insts.length - 1;
        const r = (x) => R[x];
        const word = () => img.text.readUInt32LE(at);
        const sz = (() => {
          if (mi.op === 'li') return ISA.fits12(mi.imm) ? 1 : ISA.split(mi.imm).lo ? 2 : 1;
          if (mi.op === 'la') return 2;
          if (mi.op === 'j') return last && next && mi.target === next.label ? 0 : 1;
          if (mi.op === 'call') return (word() & 0x7f) === 0x6f ? 1 : 2;
          if (mi.op === 'bcc') {
            const w = word(),
              imm = (((w >> 31) & 1) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 0x3f) << 5) | (((w >> 8) & 0xf) << 1);
            const sImm = (imm << 19) >> 19;
            return at + sImm === img.labels.get(`${mf.name}:${mi.target}`) ? 1 : 2;
          }
          return 1;
        })();
        const here = at;
        at += 4 * sz;
        if (mi.op === 'call' && !rvc) {
          const f = mi.sym.fn;
          if (hostNames.has(f)) L.push(`gbx_hostcall_${hostCall++}_${f}:`);
          L.push(sz === 1 ? `\tjal ra, ${fnSym.get(f)}` : `\tcall ${fnSym.get(f)}`);
          return;
        }
        if (mi.op === 'bcc' && sz === 2 && !rvc) {
          L.push(`\t${ISA.INVERT[mi.cc]} ${r(mi.rs1)}, ${r(mi.rs2)}, 1f`, `\tj ${lab(fi, mi.target)}`, '1:');
          return;
        }
        void here;
        switch (mi.op) {
          case 'li': {
            const k = mi.imm | 0;
            if ((k >>> 0) >= dataLo && (k >>> 0) < dataHi) {
              L.push(`\tlui ${r(mi.rd)}, %hi(${sym(k)})`);
              if (k & 0xfff) L.push(`\taddi ${r(mi.rd)}, ${r(mi.rd)}, %lo(${sym(k)})`);
            } else if (ISA.fits12(k)) L.push(`\taddi ${r(mi.rd)}, zero, ${k}`);
            else {
              const { hi, lo } = ISA.split(k);
              L.push(`\tlui ${r(mi.rd)}, 0x${hi.toString(16)}`);
              if (lo) L.push(`\taddi ${r(mi.rd)}, ${r(mi.rd)}, ${lo}`);
            }
            return;
          }
          case 'la':
            L.push(`\tlui ${r(mi.rd)}, %hi(${fnSym.get(mi.sym.fn)})`, `\taddi ${r(mi.rd)}, ${r(mi.rd)}, %lo(${fnSym.get(mi.sym.fn)})`);
            return;
          case 'lahi':
            L.push(`\tlui ${r(mi.rd)}, %hi(${tsym(mi.sym.table)})`);
            return;
          case 'mv':
            L.push(`\taddi ${r(mi.rd)}, ${r(mi.rs1)}, 0`);
            return;
          case 'call': {
            // a host function's call gets a symbol of its own, where the interpreter (or a P4 veneer) takes over
            const f = mi.sym.fn;
            if (hostNames.has(f)) L.push(`gbx_hostcall_${hostCall++}_${f}:`);
            L.push(rvc ? `\tcall ${fnSym.get(f)}` : `\tjal ra, ${fnSym.get(f)}`);
            return;
          }
          case 'callr':
            L.push(`\tjalr ra, 0(${r(mi.rs1)})`);
            return;
          case 'jr':
            L.push(`\tjalr zero, 0(${r(mi.rs1)})`);
            return;
          case 'j':
            if (last && next && mi.target === next.label) return;
            L.push(`\tj ${lab(fi, mi.target)}`);
            return;
          case 'bcc':
            // exact mode: a short branch in the book's form, which gas does not relax (gas expands branches at
            // exactly +4092/-4096 bytes, the book keeps them short: emit.js:87)
            // .insn b is relaxed by gas too, so a branch within 8 bytes of the limit is printed as the book's own
            // (PC-relative, so position-independent) encoded word
            if (!rvc) {
              const off = img.labels.get(`${mf.name}:${mi.target}`) - here;
              if (off <= -4088 || off >= 4088) L.push(`\t.word 0x${img.text.readUInt32LE(here).toString(16)}  # ${mi.cc} ${r(mi.rs1)}, ${r(mi.rs2)}, ${off}`);
              else L.push(`\t${mi.cc} ${r(mi.rs1)}, ${r(mi.rs2)}, ${lab(fi, mi.target)}`);
            }
            else L.push(`\t${mi.cc} ${r(mi.rs1)}, ${r(mi.rs2)}, ${lab(fi, mi.target)}`);
            return;
          case 'ebreak':
            L.push('\tebreak');
            return;
        }
        if (ISA.RTYPE[mi.op]) return void L.push(`\t${mi.op} ${r(mi.rd)}, ${r(mi.rs1)}, ${r(mi.rs2)}`);
        if (ISA.ITYPE[mi.op] !== undefined) return void L.push(`\t${mi.op} ${r(mi.rd)}, ${r(mi.rs1)}, ${mi.imm | 0}`);
        if (ISA.SHIFTI[mi.op]) return void L.push(`\t${mi.op} ${r(mi.rd)}, ${r(mi.rs1)}, ${mi.imm & 31}`);
        if (ISA.LOAD[mi.op] !== undefined) {
          const off = mi.sym ? `%lo(${tsym(mi.sym.table)}+${mi.imm | 0})` : `${mi.imm | 0}`;
          return void L.push(`\t${mi.op} ${r(mi.rd)}, ${off}(${r(mi.rs1)})`);
        }
        if (ISA.STORE[mi.op] !== undefined) return void L.push(`\t${mi.op} ${r(mi.rs2)}, ${mi.imm | 0}(${r(mi.rs1)})`);
        if (mi.op === 'jalr') return void L.push(`\tjalr ${r(mi.rd)}, ${mi.imm | 0}(${r(mi.rs1)})`);
        if (mi.op === 'lui') return void L.push(`\tlui ${r(mi.rd)}, 0x${(mi.imm & 0xfffff).toString(16)}`);
        throw new Error(`printer: ${mi.op}`);
      });
    });
  });
  // the data: raw bytes, except the words that hold a text address (handler and region tables, jump tables), which
  // become .word relocations; the ROM's bytes are an .incbin of the cartridge file, not printed
  const words = new Map(); // offset -> symbol expression
  for (const g of m.globals)
    for (const [k, fn] of g.refs || []) words.set(lay.at.get(g.name) - base + 4 * k, fnSym.get(fn));
  img.mfs.forEach((mf) => {
    const fi = img.mfs.indexOf(mf);
    mf.tables.forEach((tb) => tb.labels.forEach((l, k) => words.set(tableAt.get(tb.id) - base + 4 * k, lab(fi, l))));
  });
  const romAt = lay.at.get('ROM') - base;
  L.push('\t.section .data.gbx,"aw",@progbits', '\t.balign 4096', '\t.globl gbx_data', 'gbx_data:');
  for (const g of m.globals) L.push(`\t.globl gbx_g_${g.name}`, `\t.set gbx_g_${g.name}, gbx_data+0x${(lay.at.get(g.name) - base).toString(16)}`);
  const d = img.data;
  let i = 0;
  const flushBytes = (from, to) => {
    // runs of zeros as .zero, the rest as .byte lines of 32
    let k = from;
    while (k < to) {
      let z = k;
      while (z < to && d[z] === 0) z++;
      if (z - k >= 16) {
        L.push(`\t.zero ${z - k}`);
        k = z;
        continue;
      }
      const e = Math.min(to, k + 32);
      L.push(`\t.byte ${Array.from(d.subarray(k, e)).join(',')}`);
      k = e;
    }
  };
  const marks = [...words.keys()].sort((a, b) => a - b);
  let mi = 0;
  while (i < d.length) {
    if (i === romAt) {
      L.push(`\t.incbin "${romPath}"`);
      i += rom.length;
      continue;
    }
    if (mi < marks.length && marks[mi] === i) {
      L.push(`\t.word ${words.get(i)}`);
      i += 4;
      mi++;
      continue;
    }
    let stop = d.length;
    if (mi < marks.length) stop = Math.min(stop, marks[mi]);
    if (i < romAt) stop = Math.min(stop, romAt);
    flushBytes(i, stop);
    i = stop;
  }
  return { text: L.join('\n') + '\n', hostCalls: hostCall };
}

function build(name, img, base, { rvc = false, dataAt }) {
  const s = printS(img, base, { rvc });
  const S = path.join(opt.dir, `${name}.S`),
    o = path.join(opt.dir, `${name}.o`),
    elf = path.join(opt.dir, `${name}.elf`),
    ld = path.join(opt.dir, `${name}.ld`);
  fs.writeFileSync(S, s.text);
  fs.writeFileSync(ld, `ENTRY(gbx_run)\nSECTIONS {\n  . = 0;\n  .text : { *(.text.gbx) }\n  . = 0x${dataAt.toString(16)};\n  .data : { *(.data.gbx) }\n}\n`);
  const t0 = Date.now();
  execFileSync(tool('as'), [rvc ? '-march=rv32imc' : '-march=rv32im', '-mabi=ilp32', '-o', o, S], { maxBuffer: 1 << 26 });
  const asMs = Date.now() - t0;
  execFileSync(tool('ld'), ['--no-check-sections', '-T', ld, ...(rvc ? [] : ['--no-relax']), '-o', elf, o], { maxBuffer: 1 << 26 });
  execFileSync(tool('objcopy'), ['-O', 'binary', '--only-section=.text', elf, `${elf}.text.bin`]);
  execFileSync(tool('objcopy'), ['-O', 'binary', '--only-section=.data', elf, `${elf}.data.bin`]);
  const text = fs.readFileSync(`${elf}.text.bin`),
    data = fs.readFileSync(`${elf}.data.bin`);
  const relocs = execFileSync(tool('readelf'), ['-r', '-W', o], { maxBuffer: 1 << 28 }).toString().split('\n');
  const kinds = {};
  for (const l of relocs) {
    const mm = /\bR_RISCV_\w+/.exec(l);
    if (mm) kinds[mm[0]] = (kinds[mm[0]] || 0) + 1;
  }
  const syms = {};
  for (const l of execFileSync(tool('nm'), [elf], { maxBuffer: 1 << 28 }).toString().split('\n')) {
    const mm = /^([0-9a-f]+) \w (\S+)$/.exec(l);
    if (mm) syms[mm[2]] = parseInt(mm[1], 16);
  }
  return { sBytes: s.text.length, sLines: s.text.split('\n').length, asMs, text, data, relocs: kinds, syms, hostCalls: s.hostCalls };
}

const b1 = build('sml-norvc-at-100000', imgB, BASE, { dataAt: DATA0 });
const sameText = Buffer.compare(b1.text, imgA.text) === 0,
  sameData = Buffer.compare(b1.data.subarray(0, imgA.data.length), imgA.data) === 0;
out.printer = {
  sLines: b1.sLines,
  sMB: +(b1.sBytes / 1048576).toFixed(1),
  assembleMs: b1.asMs,
  relocations: b1.relocs,
  textBytes: b1.text.length,
  bookTextBytes: imgA.text.length,
  textIdenticalToBookImage: sameText,
  dataIdenticalToBookImage: sameData,
};
if (!sameText) {
  // the first differing word, for the diary
  for (let k = 0; k < Math.min(b1.text.length, imgA.text.length); k += 4)
    if (b1.text.readUInt32LE(k) !== imgA.text.readUInt32LE(k)) {
      out.printer.firstDiff = { at: k, gas: b1.text.readUInt32LE(k).toString(16), book: imgA.text.readUInt32LE(k).toString(16) };
      break;
    }
}
log('printer', JSON.stringify(out.printer));
const b2 = build('sml-rvc', imgB, BASE, { rvc: true, dataAt: DATA0 });
out.rvc = { textBytes: b2.text.length, ratio: +(b2.text.length / imgA.text.length).toFixed(3), relocations: b2.relocs };
log('rvc', JSON.stringify(out.rvc));

// ------------------------------------------------------------------ 3. ilp32 conformance: checks on
{
  const run0 = RV.run;
  let checkedRuns = 0;
  RV.run = (prog, entry, args, mem, o) => (checkedRuns++, run0(prog, entry, args, mem, { ...o, checks: true }));
  const h = D.machineHost(rom, imgA, {}),
    full = new FullMachine(rom, { engine: 'step' });
  let ok = 0,
    err = null;
  try {
    for (let f = 0; f < opt.frames; f++) {
      h.runFrames(1);
      while (full.t < 4 * h.mcycles) full.step();
      full.catchUp(full.t);
      if (crypto.createHash('md5').update(full.frame).digest('hex') !== crypto.createHash('md5').update(h.frame).digest('hex')) throw new Error(`frame ${f} differs`);
      ok++;
    }
  } catch (e) {
    err = e.message;
  }
  RV.run = run0;
  out.abiChecks = { frames: opt.frames, framesOk: ok, runsWithChecks: checkedRuns, error: err };
  log('abi checks', JSON.stringify(out.abiChecks));
}
out.totalMs = Date.now() - T0;
fs.writeFileSync(path.join(opt.dir, 'asm-proto.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
