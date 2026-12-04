'use strict';
// 02-encode-sweep.js — GBRV-006 phase 1: hir/p4/encode.js against GNU as + ld on machine code the three games may not
// contain. The real printer (hir/ours/asm.js toAsmOurs) prints synthetic machine functions: its allocator
// (hir/rv32/index.js allocateModule) is replaced in require.cache by one that returns the function under test, so the
// text is exactly what asm.js would print for that allocation. Two parts:
//   sweep   every address-independent instruction our backend emits, over edge registers (zero, ra, sp, s0, s1, a0,
//           a5, a6, t6) and edge immediates (the bounds of every compressed form), one function per op
//   fuzz    random functions: blocks of random filler (2- and 4-byte instructions), each ending in a conditional
//           branch (beq/bne against zero on x8-x15 or not, other conditions), a jump, a call of a slow path or a
//           return, targets anywhere; sizes chosen to cross the c.beqz (256 B), c.j (2 KiB) and branch (4 KiB)
//           reaches, so gas's branch relaxation iterates; with rvc, gb_read_slow is placed within c.jal reach before
//           the code and gb_write_slow just within jal reach, so ld's call relaxation iterates too
// Each function is linked alone at BASE (relaxing with rvc, --no-relax with --norvc) and compared byte for byte.
//
//   node 02-encode-sweep.js [--fuzz N] [--seed S] [--norvc] [--base HEX]     exit 1 on any difference
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = process.cwd();
const ISA = require(path.join(root, 'imports/one-machine-many-targets/book/lib/hir/rv32/isa.js'));

let current = null;
const idx = require.resolve(path.join(root, 'hir/rv32/index.js'));
require.cache[idx] = { id: idx, filename: idx, loaded: true, exports: { allocateModule: () => current() } };
const { toAsmOurs } = require(path.join(root, 'hir/ours/asm.js'));
const { encodeModule } = require(path.join(root, 'hir/p4/encode.js'));

const argv = process.argv.slice(2);
const opt = { fuzz: '200', seed: '1', norvc: false, base: '4a000000' };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i].replace(/^--/, '');
  if (a === 'norvc') opt.norvc = true;
  else opt[a] = argv[++i];
}
const rvc = !opt.norvc;
const base = parseInt(opt.base, 16);
const TC = path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
const tool = (t) => path.join(TC, `riscv32-esp-elf-${t}`);
const out = path.join(root, 'build/gbrv006/sweep', rvc ? 'rvc' : 'norvc');
fs.mkdirSync(out, { recursive: true });
const f = (x) => path.join(out, x);

let fnum = 0;
const HOSTS = [
  { name: 'rd_slow', host: true },
  { name: 'wr_slow', host: true },
];
function check(name, blocks, syms) {
  const mf = { blocks, tables: [] };
  const m = { globals: [], funcs: [{ name: `gbrv_t_r${++fnum}` }, ...HOSTS] };
  const mfs = [mf, { blocks: [], tables: [] }, { blocks: [], tables: [] }];
  current = () => JSON.parse(JSON.stringify(mfs)); // the printer may rewrite its copy (tail calls)
  const { S } = toAsmOurs(m, { file: `t${fnum}`, rvc });
  const e = encodeModule(m, mfs, { base, syms, rvc });
  fs.writeFileSync(f('t.S'), S);
  fs.writeFileSync(
    f('link.ld'),
    `SECTIONS {\n  . = 0x${base.toString(16)};\n  .text : { *(.text .text.*) . = ALIGN(4); *(.rodata .rodata.*) }\n  /DISCARD/ : { *(.riscv.attributes) *(.comment) }\n}\n` +
      `gb_read_slow = 0x${(syms.gb_read_slow >>> 0).toString(16)};\ngb_write_slow = 0x${(syms.gb_write_slow >>> 0).toString(16)};\n`,
  );
  execFileSync(tool('as'), ['-march=rv32imafc_zicsr_zifencei', '-mabi=ilp32f', '-o', f('t.o'), f('t.S')]);
  execFileSync(tool('ld'), [...(rvc ? [] : ['--no-relax']), '-T', f('link.ld'), '-o', f('t.elf'), f('t.o')]);
  execFileSync(tool('objcopy'), ['-O', 'binary', '-j', '.text', f('t.elf'), f('t.bin')]);
  const gas = new Uint8Array(fs.readFileSync(f('t.bin')));
  let first = -1;
  for (let i = 0; i < Math.max(gas.length, e.bytes.length); i++)
    if (gas[i] !== e.bytes[i]) {
      first = i;
      break;
    }
  const same = first < 0 && gas.length === e.bytes.length;
  if (!same) {
    for (const x of ['S', 'o', 'elf', 'bin']) fs.copyFileSync(f(`t.${x}`), f(`bad-${name}.${x}`));
    fs.writeFileSync(f(`bad-${name}.enc`), e.bytes);
  }
  return { same, first, e, gas };
}

const RET = { op: 'jalr', rd: 0, rs1: 1, imm: 0 };
const REGS = [0, 1, 2, 8, 9, 10, 15, 16, 31];
const DST = REGS.filter((r) => r !== 0 && r !== 2).concat([2]);
const IMM12 = [-2048, -513, -512, -511, -64, -33, -32, -31, -16, -4, -1, 0, 1, 4, 8, 12, 16, 31, 32, 63, 64, 124, 128, 252, 256, 496, 508, 512, 1020, 1024, 2047];
const LIS = [0, 1, -1, 31, 32, -32, -33, 2047, -2048, 2048, 4096, -4096, 0x1f000, 0x20000, -0x20000, -0x21000, 0x12345, 0x12001, 0x12800, 0x7ffff000, -0x80000000, 0x7fffffff, 0x1000 * 31 + 31, 0xfffff000 | 0];
const syms0 = { gb_read_slow: 0x480946fa, gb_write_slow: 0x48094a00 };
let bad = 0,
  n = 0;
const report = (name, r) => {
  n++;
  if (!r.same) {
    bad++;
    console.log(`${name}: DIFFER at +0x${r.first.toString(16)} (ours ${r.e.size}, as/ld ${r.gas.length})`);
  }
};

// ---------------------------------------------------------------- sweep
const sweeps = {
  li: () => DST.flatMap((rd) => LIS.map((imm) => ({ op: 'li', rd, imm }))),
  lui: () => DST.flatMap((rd) => [1, 31, 32, 0x7ffff, 0x80000, 0xfffdf, 0xfffe0, 0xfffff, 0x12345].map((imm) => ({ op: 'lui', rd, imm }))),
  mv: () => REGS.filter((r) => r !== 0).flatMap((rd) => REGS.map((rs1) => ({ op: 'mv', rd, rs1 }))),
  jr: () => REGS.filter((r) => r !== 0).map((rs1) => ({ op: 'jr', rs1 })),
  jalr: () => DST.flatMap((rd) => REGS.flatMap((rs1) => [0, 4, -4].map((imm) => ({ op: 'jalr', rd, rs1, imm })))),
  ebreak: () => [{ op: 'ebreak' }],
};
for (const op of Object.keys(ISA.RTYPE)) sweeps[op] = () => DST.flatMap((rd) => REGS.flatMap((rs1) => REGS.map((rs2) => ({ op, rd, rs1, rs2 }))));
for (const op of Object.keys(ISA.ITYPE)) sweeps[op] = () => DST.flatMap((rd) => REGS.flatMap((rs1) => IMM12.map((imm) => ({ op, rd, rs1, imm }))));
for (const op of Object.keys(ISA.SHIFTI)) sweeps[op] = () => DST.flatMap((rd) => REGS.flatMap((rs1) => [0, 1, 5, 31].map((imm) => ({ op, rd, rs1, imm }))));
for (const op of Object.keys(ISA.LOAD)) sweeps[op] = () => DST.flatMap((rd) => REGS.flatMap((rs1) => IMM12.map((imm) => ({ op, rd, rs1, imm }))));
for (const op of Object.keys(ISA.STORE)) sweeps[op] = () => REGS.flatMap((rs2) => REGS.flatMap((rs1) => IMM12.map((imm) => ({ op, rs2, rs1, imm }))));
let swept = 0;
for (const [op, gen] of Object.entries(sweeps)) {
  const insts = gen();
  swept += insts.length;
  report(`sweep-${op}`, check(`s_${op}`, [{ label: 'b0', insts: [...insts, RET] }], syms0));
}
console.log(`sweep: ${swept} instructions in ${n} functions, ${bad} differ`);

// ---------------------------------------------------------------- fuzz
let seed = +opt.seed >>> 0 || 1;
const rnd = () => {
  seed ^= seed << 13;
  seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  seed >>>= 0;
  return seed / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const CCS = ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu'];
const FILL = [
  () => ({ op: 'addi', rd: 10, rs1: 10, imm: 1 }), // c.addi
  () => ({ op: 'addi', rd: 10, rs1: 10, imm: 100 }), // addi
  () => ({ op: 'mv', rd: 11, rs1: 12 }), // c.mv
  () => ({ op: 'lbu', rd: 13, rs1: 10, imm: 7 }), // lbu
  () => ({ op: 'sw', rs2: 9, rs1: 8, imm: 8 }), // c.sw
  () => ({ op: 'li', rd: 14, imm: 0x12345 }), // c.lui + addi
];
let fuzzBad = 0;
const tot = { far: 0, jal: 0, cjal: 0, bytes: 0 };
const nf = +opt.fuzz;
for (let t = 0; t < nf; t++) {
  const nb = 2 + Math.floor(rnd() * (t % 4 === 3 ? 60 : 24));
  const scale = pick([4, 16, 40, 90]);
  const blocks = [];
  for (let k = 0; k < nb; k++) {
    const insts = [];
    const fill = Math.floor(rnd() * scale);
    for (let i = 0; i < fill; i++) insts.push(pick(FILL)());
    const r = rnd();
    const target = `b${Math.floor(rnd() * nb)}`;
    if (k === nb - 1 || r < 0.12) insts.push(RET);
    else {
      if (r < 0.3) insts.push({ op: 'call', sym: { fn: pick(['rd_slow', 'wr_slow']) } });
      if (r < 0.75) {
        const z = rnd() < 0.6;
        insts.push({ op: 'bcc', cc: z ? pick(['beq', 'bne']) : pick(CCS), rs1: pick([8, 9, 10, 15, 16, 5, 0]), rs2: z ? 0 : pick([0, 11, 12]), target });
        insts.push({ op: 'j', target: rnd() < 0.7 ? `b${k + 1}` : `b${Math.floor(rnd() * nb)}` });
      } else insts.push({ op: 'j', target });
    }
    blocks.push({ label: `b${k}`, insts });
  }
  // gb_read_slow before the code (some calls in c.jal reach), gb_write_slow almost 1 MiB before it (some in jal reach)
  const syms = rvc ? { gb_read_slow: base - 0x200 - Math.floor(rnd() * 0x600), gb_write_slow: base - 0x100000 + Math.floor(rnd() * 0x3000) } : syms0;
  const r = check(`f${t}`, blocks, syms);
  report(`fuzz-${t}`, r);
  for (const c of ['far', 'jal', 'cjal']) tot[c] += r.e.calls[c];
  tot.bytes += r.e.size;
  if (!r.same) fuzzBad++;
  else if (t % 50 === 49) console.log(`fuzz ${t + 1}/${nf}: last ${r.e.size} bytes, calls far/jal/c.jal ${r.e.calls.far}/${r.e.calls.jal}/${r.e.calls.cjal}`);
}
console.log(`fuzz: ${nf} functions (seed ${opt.seed}), ${tot.bytes} bytes, calls far/jal/c.jal ${tot.far}/${tot.jal}/${tot.cjal}, ${fuzzBad} differ`);
console.log(`${rvc ? 'rvc+relax' : 'norvc'}: ${n} functions, ${bad} differ`);
process.exit(bad ? 1 : 0);
