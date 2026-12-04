'use strict';
// emit.js — write discovered blocks as C functions over runtime/gb_cpu.h.
//
// A block is a straight run of instructions from a leader to the first one that transfers control. Its C
// function loads the registers into locals, runs each instruction's snippet from sm83.js with the operands
// as constants, and stores back only the registers the block can change:
//
//   static uint16_t b03_4a3c(gb_t *g) {          // bank 3, 0x4A3C
//     uint32_t cyc = g->cyc; uint16_t npc;
//     uint8_t A = g->a, ...;
//   top:
//     /* 4a3c  LD A, [HL+] */  TICK(4); A = RD(HL); SET_HL(HL + 1); TICK(4);
//     /* 4a3d  CP A, $10  */  TICK(8); CP8(0x10);
//     /* 4a3f  JR NZ, $4a3c */ npc = 0x4a41; TICK(8); if (!FZ) { TICK(4); npc = 0x4a3c; }
//     if (npc == 0x4a3c && !g->resync && !BEFORE(g->horizon, cyc + 24)) goto top;   // a loop stays inside
//   out:
//     g->cyc = cyc; g->a = A; g->h = H; g->l = L; g->fz = FZ; ...
//     return npc;
//   }
//
// A write that may change the machine's events or its ROM bank (an IO register, the MBC, IE) is followed by
//   if (g->resync) { npc = <next>; goto out; }
// so the dispatcher sees the change before the next instruction, as the interpreter would. A block whose code lies in
// 0x0000-0x3FFF tests only GB_RESYNC_ALL: a switch of the bank at 0x4000-0x7FFF does not move it (GBRV-004 A1).

const S = require('./sm83.js');
const hex = S.hex;
const REGS = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'FZ', 'FN', 'FH', 'FC', 'SP'];
const FIELD = { A: 'a', B: 'b', C: 'c', D: 'd', E: 'e', H: 'h', L: 'l', FZ: 'fz', FN: 'fn', FH: 'fh', FC: 'fc', SP: 'sp' };

// a constant address in a snippet: RD(0x1234), RD(0xff00 | 0x44), WR(0x1234, v), WR(0xff00 | 0x80, v)
const constAddr = (a, b) => (parseInt(a, 16) | (b ? parseInt(b, 16) : 0)) & 0xffff;
function fastRead(addr) {
  if (addr >= 0xc000 && addr < 0xe000) return `g->wram[${hex(addr - 0xc000, 4)}]`;
  if (addr >= 0xe000 && addr < 0xfe00) return `g->wram[${hex(addr - 0xe000, 4)}]`;
  if (addr >= 0xff80) return `g->hram[${hex(addr - 0xff80, 2)}]`;
  return null;
}
function fastWrite(addr) {
  if (addr >= 0xc000 && addr < 0xe000) return `g->wram[${hex(addr - 0xc000, 4)}]`;
  if (addr >= 0xe000 && addr < 0xfe00) return `g->wram[${hex(addr - 0xe000, 4)}]`;
  if (addr >= 0xff80 && addr < 0xffff) return `g->hram[${hex(addr - 0xff80, 2)}]`;
  return null;
}
// can a write to this constant address set resync? (IO registers, IE, the MBC's control area)
const mayResync = (addr) => addr < 0x8000 || (addr >= 0xff00 && addr < 0xff80) || addr === 0xffff;

function specialize(code) {
  code = code.replace(/RD\((0x[0-9a-f]+)(?: \| (0x[0-9a-f]+))?\)/g, (m, a, b) => fastRead(constAddr(a, b)) || m);
  code = code.replace(/WR\((0x[0-9a-f]+)(?: \| (0x[0-9a-f]+))?, ([^;]*?)\);/g, (m, a, b, v) => {
    const f = fastWrite(constAddr(a, b));
    return f ? `${f} = (uint8_t)(${v});` : m;
  });
  return code;
}

function needsResyncCheck(d) {
  const w = d.e.writes;
  if (w === 'none' || w === 'stack') return false;
  if (w === 'n8') return mayResync(0xff00 | d.n8);
  if (w === 'n16') return mayResync(d.n16) || mayResync((d.n16 + 1) & 0xffff);
  return true; // through HL, BC, DE or C: unknown until run time
}

// the resync test after a write inside block b: bank-0 code runs on after a switch of the upper bank (GBRV-004 A1)
const inBank0 = (b) => b.insns.every((d) => d.next <= 0x4000 && d.pc < 0x4000);
const resyncTest = (b) => (inBank0(b) ? '(g->resync & GB_RESYNC_ALL)' : 'g->resync');

const nameOf = (b) => `b${b.bank.toString(16).padStart(2, '0')}_${b.pc.toString(16).padStart(4, '0')}`;

function emitBlock(b) {
  const defs = new Set();
  for (const d of b.insns) for (const r of d.e.defs || []) defs.add(r);
  const last = b.insns[b.insns.length - 1];
  const selfLoop = ['jr', 'jp', 'jrcc', 'jpcc'].includes(last.e.kind) && last.target === b.pc;
  const out = [];
  out.push(`static uint16_t ${nameOf(b)}(gb_t *g) {`);
  out.push('  uint32_t cyc = g->cyc;');
  out.push('  uint16_t npc;');
  out.push('  uint8_t A = g->a, B = g->b, C = g->c, D = g->d, E = g->e, H = g->h, L = g->l;');
  out.push('  uint8_t FZ = g->fz, FN = g->fn, FH = g->fh, FC = g->fc;');
  out.push('  uint16_t SP = g->sp;');
  if (selfLoop) out.push('top:');
  b.insns.forEach((d, i) => {
    const isLast = i === b.insns.length - 1;
    let code = specialize(S.constSnippet(d));
    out.push(`  /* ${d.pc.toString(16).padStart(4, '0')}  ${S.mnemonic(d)} */`);
    if (isLast) out.push(`  npc = ${hex(d.next, 4)};`);
    out.push(`  ${code}`);
    // also after the last instruction: a block can end on a write (the next instruction is a leader) and fall through
    // to a block of the same region, whose direct-jump test reads only the horizon, which a GB_RESYNC_ROMX write does
    // not clamp (GBRV-004 A1/A2; found by Stage 0's script 24). npc is already set after a last instruction.
    if (needsResyncCheck(d)) out.push(isLast ? `  if (${resyncTest(b)}) goto out;` : `  if (${resyncTest(b)}) { npc = ${hex(d.next, 4)}; goto out; }`);
  });
  if (selfLoop) out.push(`  if (npc == ${hex(b.pc, 4)} && !${resyncTest(b)} && !BEFORE(g->horizon, cyc + ${b.maxcyc})) goto top;`);
  out.push('  goto out;');
  out.push('out:');
  const stores = REGS.filter((r) => defs.has(r)).map((r) => `g->${FIELD[r]} = ${r};`);
  out.push(`  g->cyc = cyc;${stores.length ? ' ' + stores.join(' ') : ''}`);
  out.push('  return npc;');
  out.push('}');
  return out.join('\n');
}

// ---- regions (GBRV-002): a group of blocks as one function, with direct jumps among them
//
//   uint16_t gbrv_sml_r12(gb_t *g, unsigned entry) {
//     locals as in a block; uint32_t nb = 1;
//     switch (entry) { case 0: goto E0; case 1: goto E1; ... }    // the dispatcher checked that block 0/1/... fits
//   again:                                                         // a successor not known in advance
//     if (g->resync || g->halted || g->stopped || g->ei_pending || (g->ime && (IE & IF))) goto out;
//     switch (npc) { case 0x3ef9: goto L0; case 0x4a3c: if (g->rom_bank == 3) goto L1; goto out; default: goto out; }
//   L0: if (g->resync || BEFORE(g->horizon, cyc + MAXCYC0)) { npc = 0x3ef9; goto out; } nb++;   // a direct jump's checks
//   E0: ... block 0's instructions ...
//       if (npc == 0x3ef9) goto L0;     // known successors in the group
//       goto again;                     // anything else (HALT, STOP, EI: goto out)
//   ...
//   out: g->cyc = cyc; stores; g->stats.region_blocks += nb; return npc;
//   }
const R = require('./regions.js');

function blockLines(b, out) {
  b.insns.forEach((d, i) => {
    const isLast = i === b.insns.length - 1;
    out.push(`  /* ${d.pc.toString(16).padStart(4, '0')}  ${S.mnemonic(d)} */`);
    if (isLast) out.push(`  npc = ${hex(d.next, 4)};`);
    out.push(`  ${specialize(S.constSnippet(d))}`);
    // also after the last instruction: a block can end on a write (the next instruction is a leader) and fall through
    // to a block of the same region, whose direct-jump test reads only the horizon, which a GB_RESYNC_ROMX write does
    // not clamp (GBRV-004 A1/A2; found by Stage 0's script 24). npc is already set after a last instruction.
    if (needsResyncCheck(d)) out.push(isLast ? `  if (${resyncTest(b)}) goto out;` : `  if (${resyncTest(b)}) { npc = ${hex(d.next, 4)}; goto out; }`);
  });
}

const OUT_KINDS = new Set(['halt', 'stop', 'ei', 'illegal']); // back to the dispatcher, always

// A region of one block (GBRV-004 A4): no entry switch (the entry is always 0) and no `again` switch, whose one case
// the dispatcher handles as well; a jump back to the block's own start stays inside after the same horizon test as a
// direct jump in a larger region. Same signature as a region, so the tables do not change.
//   uint16_t gbrv_sml_r7(gb_t *g, unsigned entry) {
//     locals; uint32_t nb = 1;
//   top:
//     ... the block's instructions ...
//     if (npc == 0x4a3c && !BEFORE(g->horizon, cyc + 24)) { nb++; goto top; }
//   out: g->cyc = cyc; stores; g->stats.region_blocks += nb; return npc;
//   }
function emitSingle(fname, b) {
  const defs = new Set();
  for (const d of b.insns) for (const r of d.e.defs || []) defs.add(r);
  const last = b.insns[b.insns.length - 1];
  const selfLoop = ['jr', 'jp', 'jrcc', 'jpcc'].includes(last.e.kind) && last.target === b.pc;
  const out = [];
  out.push(`uint16_t ${fname}(gb_t *g, unsigned entry) {`);
  out.push('  uint32_t cyc = g->cyc, nb = 1;');
  out.push('  uint16_t npc;');
  out.push('  uint8_t A = g->a, B = g->b, C = g->c, D = g->d, E = g->e, H = g->h, L = g->l;');
  out.push('  uint8_t FZ = g->fz, FN = g->fn, FH = g->fh, FC = g->fc;');
  out.push('  uint16_t SP = g->sp;');
  out.push('  (void)entry;');
  if (selfLoop) out.push('top:');
  blockLines(b, out);
  // the horizon test alone, as at a region's L-labels: a write that set GB_RESYNC_ALL clamped the horizon (A2), and a
  // banked block left right after any write that may switch banks
  if (selfLoop) out.push(`  if (npc == ${hex(b.pc, 4)} && !BEFORE(g->horizon, cyc + ${b.maxcyc})) { nb++; goto top; }`);
  out.push('  goto out;');
  out.push('out:');
  const stores = REGS.filter((r) => defs.has(r)).map((r) => `g->${FIELD[r]} = ${r};`);
  out.push(`  g->cyc = cyc;${stores.length ? ' ' + stores.join(' ') : ''}`);
  out.push('  g->stats.region_blocks += nb;');
  out.push('  return npc;');
  out.push('}');
  return out.join('\n');
}

function emitRegion(fname, group, byKey) {
  if (group.length === 1) return emitSingle(fname, group[0]);
  const idx = new Map(group.map((b, i) => [R.blockKey(b), i]));
  const defs = new Set();
  for (const b of group) for (const d of b.insns) for (const r of d.e.defs || []) defs.add(r);
  const out = [];
  out.push(`uint16_t ${fname}(gb_t *g, unsigned entry) {`);
  out.push('  uint32_t cyc = g->cyc, nb = 1;');
  out.push('  uint16_t npc;');
  out.push('  uint8_t A = g->a, B = g->b, C = g->c, D = g->d, E = g->e, H = g->h, L = g->l;');
  out.push('  uint8_t FZ = g->fz, FN = g->fn, FH = g->fh, FC = g->fc;');
  out.push('  uint16_t SP = g->sp;');
  out.push(`  switch (entry) {${group.map((b, i) => ` case ${i}: goto E${i};`).join('')} }`);
  out.push('  npc = g->pc;');
  out.push('  goto out;');
  // the group's switch, after the dispatcher's checks
  out.push('again:');
  // GB_RESYNC_ROMX alone does not stop here: a target in 0x4000-0x7FFF is entered only after an explicit bank test
  out.push('  if ((g->resync & GB_RESYNC_ALL) || g->halted || g->stopped || g->ei_pending || (g->ime && (g->hram[0x7f] & g->if_ & 0x1f))) goto out;');
  // past this check resync holds at most GB_RESYNC_ROMX, which means nothing from here on: every target in 0x4000-0x7FFF
  // is entered only after the explicit bank test below. Clear it, or a banked block entered here would stop at its
  // first IO write (SML: a bank-0 helper switches banks and returns into banked sound code)
  out.push('  g->resync = 0;');
  const byPc = new Map();
  group.forEach((b, i) => { if (!byPc.has(b.pc)) byPc.set(b.pc, []); byPc.get(b.pc).push([b, i]); });
  out.push('  switch (npc) {');
  for (const [pc, list] of [...byPc].sort((a, c) => a[0] - c[0])) {
    if (pc < 0x4000) { out.push(`  case ${hex(pc, 4)}: goto L${list[0][1]};`); continue; }
    out.push(`  case ${hex(pc, 4)}:${list.map(([b, i]) => ` if (g->rom_bank == ${b.bank}) goto L${i};`).join('')} goto out;`);
  }
  out.push('  default: goto out;');
  out.push('  }');
  group.forEach((b, i) => {
    out.push(`L${i}: /* ${b.bank}:${b.pc.toString(16).padStart(4, '0')} */`);
    // One test: a write that set GB_RESYNC_ALL also clamped the horizon to its own time (gb_resync_all, GBRV-004 A2).
    // GB_RESYNC_ROMX cannot matter here: a banked block leaves right after any write that may switch banks, and a
    // bank-0 block's known successors are all in bank 0 (regions.js resolve)
    out.push(`  if (BEFORE(g->horizon, cyc + ${b.maxcyc})) { npc = ${hex(b.pc, 4)}; goto out; }`);
    out.push('  nb++;');
    out.push(`E${i}:`);
    blockLines(b, out);
    const kind = b.insns[b.insns.length - 1].e.kind;
    if (OUT_KINDS.has(kind)) { out.push('  goto out;'); return; }
    for (const k of R.successorsOf(b, byKey)) {
      if (idx.has(k)) out.push(`  if (npc == ${hex(byKey.get(k).pc, 4)}) goto L${idx.get(k)};`);
    }
    out.push('  goto again;');
  });
  out.push('out:');
  const stores = REGS.filter((r) => defs.has(r)).map((r) => `g->${FIELD[r]} = ${r};`);
  out.push(`  g->cyc = cyc;${stores.length ? ' ' + stores.join(' ') : ''}`);
  out.push('  g->stats.region_blocks += nb;');
  out.push('  return npc;');
  out.push('}');
  return out.join('\n');
}

const PRELUDE = `/* Generated by recomp/gbrv-recomp.js from a Game Boy ROM. Do not edit; do not commit (derived from the ROM). */
#include "gb_cpu.h"
#include "regions.h"
#pragma GCC diagnostic ignored "-Wunused-variable"
#pragma GCC diagnostic ignored "-Wunused-but-set-variable"
#pragma GCC diagnostic ignored "-Wunused-label"
`;

// regions.h (the region functions), rgnNNN.c (the functions, PER_FILE to a file), bankNN.c (each bank's sorted
// table of block entries: pc, maxcyc, region function, entry index) and program.c (the bank list).
const PER_FILE = 24;
function emitProgram(name, crc32, nbanks, blockList, groups) {
  const files = {};
  const byKey = new Map(blockList.map((b) => [R.blockKey(b), b]));
  const fname = (gi) => `gbrv_${name}_r${gi}`;
  const where = new Map(); // block key -> [region index, entry]
  groups.forEach((g, gi) => g.forEach((b, i) => where.set(R.blockKey(b), [gi, i])));
  files['regions.h'] = `/* Generated by recomp/gbrv-recomp.js. Do not edit. */\n#pragma once\n#include "gb.h"\n` +
    groups.map((g, gi) => `uint16_t ${fname(gi)}(gb_t *g, unsigned entry);`).join('\n') + '\n';
  for (let f = 0; f * PER_FILE < groups.length; f++) {
    const parts = [PRELUDE];
    for (let gi = f * PER_FILE; gi < Math.min(groups.length, (f + 1) * PER_FILE); gi++) parts.push(emitRegion(fname(gi), groups[gi], byKey));
    files[`rgn${String(f).padStart(3, '0')}.c`] = parts.join('\n\n') + '\n';
  }
  const byBank = new Map();
  for (const b of blockList) {
    if (!byBank.has(b.bank)) byBank.set(b.bank, []);
    byBank.get(b.bank).push(b);
  }
  const counts = [];
  for (let bank = 0; bank < nbanks; bank++) {
    const list = (byBank.get(bank) || []).slice().sort((x, y) => x.pc - y.pc);
    counts.push(list.length);
    const tag = bank.toString(16).padStart(2, '0');
    const parts = [PRELUDE, `const gb_block_ent gbrv_${name}_bank${tag}[] = {`];
    for (const b of list) {
      const [gi, i] = where.get(R.blockKey(b));
      parts.push(`  {${hex(b.pc, 4)}, ${b.maxcyc}, ${i}, ${fname(gi)}},`);
    }
    if (!list.length) parts.push('  {0, 0, 0, 0},');
    parts.push('};');
    files[`bank${tag}.c`] = parts.join('\n') + '\n';
  }
  const prog = [`/* Generated by recomp/gbrv-recomp.js. Do not edit. */`, '#include "gb.h"'];
  for (let bank = 0; bank < nbanks; bank++) prog.push(`extern const gb_block_ent gbrv_${name}_bank${bank.toString(16).padStart(2, '0')}[];`);
  prog.push('static const gb_bank_blocks banks[] = {');
  for (let bank = 0; bank < nbanks; bank++) prog.push(`  {gbrv_${name}_bank${bank.toString(16).padStart(2, '0')}, ${counts[bank]}},`);
  prog.push('};');
  prog.push(`const gb_program gbrv_program_${name} = {"${name}", ${hex(crc32 >>> 0, 8)}u, ${nbanks}, banks};`);
  files['program.c'] = prog.join('\n') + '\n';
  return files;
}

module.exports = { emitBlock, emitRegion, emitProgram, nameOf, specialize };
