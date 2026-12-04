'use strict';
// 52-encode-vs-gas.js — GBRV-004 Stage 3: is hir/p4/encode.js an assembler and linker? For each selected region of a
// game, compile it with the device's path (hir/p4/compile.js), then
//   (1) encode it with hir/p4/encode.js at BASE, calls going to fixed addresses of gb_read_slow / gb_write_slow;
//   (2) print the same allocated module as text with hir/ours/asm.js (rvc: false, i.e. .option norvc and norelax),
//       assemble it with riscv32-esp-elf-as, link it with ld at BASE (text, then the jump tables) with the two symbols
//       defined at the same addresses, and objcopy the result to a flat binary;
// and compare the two byte for byte. Host only (node, the ESP-IDF toolchain).
//
//   node 52-encode-vs-gas.js ROM RECORDS LAYOUT.json [SEL] [BASE]      SEL: all | N | N-M | N,M,...
// Writes build/p4/gas/rK.{S,o,elf,bin,enc}; prints one line per region and a summary; exit 1 on any difference.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = process.cwd();
const { compileRegion } = require(path.join(root, 'hir/p4/compile.js'));
const { encodeModule } = require(path.join(root, 'hir/p4/encode.js'));
const { toAsmOurs } = require(path.join(root, 'hir/ours/asm.js'));

const [romPath, recPath, layPath, sel = 'all', baseHex = '4a000000'] = process.argv.slice(2);
const rom = new Uint8Array(fs.readFileSync(romPath));
const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
const L = JSON.parse(fs.readFileSync(layPath, 'utf8'));
const syms = { gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 };
const base = parseInt(baseHex, 16);
const n = rec.regions.length;
let list;
if (sel === 'all') list = [...Array(n).keys()];
else if (/^\d+-\d+$/.test(sel)) {
  const [a, b] = sel.split('-').map(Number);
  list = [...Array(b - a + 1).keys()].map((i) => a + i);
} else list = sel.split(',').map(Number);

const TC = path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
const tool = (t) => path.join(TC, `riscv32-esp-elf-${t}`);
const out = path.join(root, 'build/p4/gas');
fs.mkdirSync(out, { recursive: true });
const lds = path.join(out, 'link.ld');
fs.writeFileSync(
  lds,
  `SECTIONS {\n  . = 0x${base.toString(16)};\n  .text : { *(.text .text.*) . = ALIGN(4); *(.rodata .rodata.*) }\n  /DISCARD/ : { *(.riscv.attributes) *(.comment) }\n}\n` +
    `gb_read_slow = 0x${syms.gb_read_slow.toString(16)};\ngb_write_slow = 0x${syms.gb_write_slow.toString(16)};\n`,
);
let bad = 0;
for (const k of list) {
  const tag = `${rec.name}_p4`;
  const r = compileRegion(rom, rec.regions[k], k, { L, tag });
  // rvc: false since GBRV-006 phase 1 made rvc + relaxation the encoder's default (GBRV-006 scripts/01 checks that)
  const e = encodeModule(r.m, r.mfs, { base, syms, rvc: false });
  const { S } = toAsmOurs(r.m, { file: `${tag}${k}`, rvc: false });
  const f = (x) => path.join(out, `r${k}.${x}`);
  fs.writeFileSync(f('S'), S);
  fs.writeFileSync(f('enc'), e.bytes);
  execFileSync(tool('as'), ['-march=rv32imafc_zicsr_zifencei', '-mabi=ilp32f', '-o', f('o'), f('S')]);
  execFileSync(tool('ld'), ['--no-relax', '-T', lds, '-o', f('elf'), f('o')]);
  execFileSync(tool('objcopy'), ['-O', 'binary', '-j', '.text', f('elf'), f('bin')]);
  const gas = new Uint8Array(fs.readFileSync(f('bin')));
  let first = -1;
  const len = Math.max(gas.length, e.bytes.length);
  for (let i = 0; i < len; i++)
    if (gas[i] !== e.bytes[i]) {
      first = i;
      break;
    }
  const same = first < 0 && gas.length === e.bytes.length;
  if (!same) bad++;
  console.log(`r${k}: ${e.insts} instructions, ${e.size} bytes (gas ${gas.length}) ${same ? 'identical' : `DIFFER at +0x${first.toString(16)}`}`);
}
console.log(`${list.length} regions, ${bad} differ`);
process.exit(bad ? 1 : 0);
