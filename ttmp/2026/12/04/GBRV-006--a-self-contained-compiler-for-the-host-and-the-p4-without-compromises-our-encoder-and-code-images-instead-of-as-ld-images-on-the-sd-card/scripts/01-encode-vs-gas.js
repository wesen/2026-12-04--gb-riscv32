'use strict';
// 01-encode-vs-gas.js — GBRV-006 phase 1: is hir/p4/encode.js exactly GNU as + ld, with compressed instructions and
// linker relaxation on? GBRV-004 scripts/52's approach, extended. For each selected region of a game:
//   (1) compile it with the device's path (hir/p4/compile.js) and encode it with hir/p4/encode.js at BASE, the calls
//       of the slow paths going to fixed addresses of gb_read_slow / gb_write_slow;
//   (2) print the same allocated module with hir/ours/asm.js (rvc: true = `.option rvc` + `.option relax`, the
//       default the P4 firmware's ours engine is built with; --norvc: `.option norvc` + `.option norelax`), assemble
//       it with riscv32-esp-elf-as -march=rv32imafc_zicsr_zifencei, link it with ld at BASE (relaxing; --no-relax
//       with --norvc), text then `. = ALIGN(4)` then the jump tables, the two symbols defined at the given addresses,
//       and objcopy the result to a flat binary;
// and compare the two byte for byte. --group N links N consecutive regions' objects into one image (one ld call) and
// compares it with encodeModules() of the same N modules: section alignment between functions, and calls and
// branches across a larger image. Host only (node, the ESP-IDF toolchain).
//
//   node 01-encode-vs-gas.js ROM RECORDS LAYOUT.json [--sel all|N|N-M|N,M,...] [--base HEX] [--rd HEX] [--wr HEX]
//                            [--norvc] [--group N] [--out DIR] [--tag NAME]
//     defaults: --base 4a000000 --rd 480946fa --wr 48094a00 (GBRV-004's addresses: the runtime 32 MiB away, so no call
//     is relaxed); put --rd/--wr near BASE to exercise jal / c.jal relaxation.
// Prints one line per region (or group) and a summary line; exit 1 on any difference. Files of a differing region
// (or group) stay in OUT (default build/gbrv006/gas/<tag>): rK.S, rK.o, gK.elf, gK.bin (as/ld), gK.enc (ours).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { encodeModules } = require(path.join(root, 'hir/p4/encode.js'));
const { toAsmOurs } = require(path.join(root, 'hir/ours/asm.js'));

const argv = process.argv.slice(2);
const [romPath, recPath, layPath] = argv;
const opt = { sel: 'all', base: '4a000000', rd: '480946fa', wr: '48094a00', norvc: false, group: '1', out: null, tag: null };
for (let i = 3; i < argv.length; i++) {
  const a = argv[i].replace(/^--/, '');
  if (a === 'norvc') opt.norvc = true;
  else opt[a] = argv[++i];
}
const rom = new Uint8Array(fs.readFileSync(romPath));
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const L = JSON.parse(fs.readFileSync(layPath, 'utf8'));
const syms = { gb_read_slow: parseInt(opt.rd, 16), gb_write_slow: parseInt(opt.wr, 16) };
const base = parseInt(opt.base, 16);
const rvc = !opt.norvc;
const group = +opt.group;
const n = rec.regions.length;
let list;
if (opt.sel === 'all') list = [...Array(n).keys()];
else if (/^\d+-\d+$/.test(opt.sel)) {
  const [a, b] = opt.sel.split('-').map(Number);
  list = [...Array(Math.min(b, n - 1) - a + 1).keys()].map((i) => a + i);
} else list = opt.sel.split(',').map(Number);

const TC = path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
const tool = (t) => path.join(TC, `riscv32-esp-elf-${t}`);
const tag = opt.tag || `${rec.name}-${rvc ? 'rvc' : 'norvc'}-${opt.rd}-${opt.wr}-g${group}`;
const out = path.resolve(opt.out || path.join(root, 'build/gbrv006/gas', tag));
fs.mkdirSync(out, { recursive: true });
const lds = path.join(out, 'link.ld');
fs.writeFileSync(
  lds,
  `SECTIONS {\n  . = 0x${base.toString(16)};\n  .text : { *(.text .text.*) . = ALIGN(4); *(.rodata .rodata.*) }\n  /DISCARD/ : { *(.riscv.attributes) *(.comment) }\n}\n` +
    `gb_read_slow = 0x${syms.gb_read_slow.toString(16)};\ngb_write_slow = 0x${syms.gb_write_slow.toString(16)};\n`,
);
const f = (x) => path.join(out, x);
let bad = 0,
  groups = 0,
  bytesOurs = 0,
  c16 = 0,
  insts = 0;
const calls = { far: 0, jal: 0, cjal: 0 };
const t0 = Date.now();
for (let g = 0; g < list.length; g += group) {
  const ks = list.slice(g, g + group);
  const mods = [];
  const objs = [];
  for (const k of ks) {
    const r = compileRegion(rom, rec.regions[k], k, { L, tag: `${rec.name}_p4`, verify: false });
    mods.push({ m: r.m, mfs: r.mfs });
    const { S } = toAsmOurs(r.m, { file: `${rec.name}_p4${k}`, rvc });
    fs.writeFileSync(f(`r${k}.S`), S);
    execFileSync(tool('as'), ['-march=rv32imafc_zicsr_zifencei', '-mabi=ilp32f', '-o', f(`r${k}.o`), f(`r${k}.S`)]);
    objs.push(f(`r${k}.o`));
  }
  const e = encodeModules(mods, { base, syms, rvc });
  const id = `g${ks[0]}`;
  execFileSync(tool('ld'), [...(rvc ? [] : ['--no-relax']), '-T', lds, '-o', f(`${id}.elf`), ...objs]);
  execFileSync(tool('objcopy'), ['-O', 'binary', '-j', '.text', f(`${id}.elf`), f(`${id}.bin`)]);
  const gas = new Uint8Array(fs.readFileSync(f(`${id}.bin`)));
  let first = -1;
  const len = Math.max(gas.length, e.bytes.length);
  for (let i = 0; i < len; i++)
    if (gas[i] !== e.bytes[i]) {
      first = i;
      break;
    }
  const same = first < 0 && gas.length === e.bytes.length;
  groups++;
  bytesOurs += e.size;
  c16 += e.c16;
  insts += e.insts;
  for (const c of Object.keys(calls)) calls[c] += e.calls[c];
  const what = ks.length > 1 ? `r${ks[0]}-r${ks[ks.length - 1]}` : `r${ks[0]}`;
  const cl = e.calls.jal || e.calls.cjal ? ` calls far/jal/c.jal ${e.calls.far}/${e.calls.jal}/${e.calls.cjal}` : '';
  console.log(`${what}: ${e.insts} instructions (${e.c16} compressed), ${e.size} bytes (as/ld ${gas.length})${cl} ${same ? 'identical' : `DIFFER at +0x${first.toString(16)}`}`);
  if (!same) {
    bad++;
    fs.writeFileSync(f(`${id}.enc`), e.bytes);
  } else {
    for (const k of ks) for (const x of ['S', 'o']) fs.rmSync(f(`r${k}.${x}`), { force: true });
    for (const x of ['elf', 'bin']) fs.rmSync(f(`${id}.${x}`), { force: true });
  }
}
console.log(
  `${rec.name} ${rvc ? 'rvc+relax' : 'norvc'} base ${opt.base} rd ${opt.rd} wr ${opt.wr}: ${list.length} regions in ${groups} links, ${bad} differ; ` +
    `${bytesOurs} bytes, ${insts} instructions, ${c16} compressed; calls far/jal/c.jal ${calls.far}/${calls.jal}/${calls.cjal}; ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);
process.exit(bad ? 1 : 0);
