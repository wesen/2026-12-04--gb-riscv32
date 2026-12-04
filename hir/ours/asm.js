'use strict';
// hir/ours/asm.js — a Stage 0 module (hir/ours/module.js) to GNU assembler for the P4 through the book's RV32 backend
// (GBRV-004 Track B Stage 1; design doc §7.2). The allocation is GBRV-002 Phase B's driver (hir/rv32/index.js: the
// book's selection with symbols kept, the book's allocator, clean-up and block order); the printing is hir/asm.js's,
// for a module of OUR shape:
//   - every region function `gbrv_<tag>_r<i>` is a global function of that name, in its own section
//     .text.gbrv_<tag>_r<i> (the bank tables written by recomp/emit.js emitProgram call it by that name, as
//     `uint16_t f(gb_t *, unsigned)`: a0, a1 in, a0 out, the standard calling convention, which the book's allocator
//     keeps: it saves the callee-saved registers a function uses, and frames are 16-byte aligned);
//   - the host functions are our runtime's slow paths: rd_slow -> gb_read_slow, wr_slow -> gb_write_slow;
//   - there are no data globals (everything is reached through %g); the switches' jump tables go to
//     .rodata.<file>.jt.
//
//   toAsmOurs(m, { file, rvc = true, ra = {}, cold = false }) -> { S, stats }
//       ra: options for the book's allocator (regalloc.js); cold: print each function's cold blocks (slow paths and
//       exits: the IR blocks hir/ours/module.js names rdslow, wrslow, X, rs, noentry, and the blocks the allocator
//       splits off their edges) after its hot ones, so that the hot code is contiguous (GBRV-004 Stage 2, T1). Every
//       allocated block ends in an explicit jump or return (scripts/30-mir-block-ends.js), so the order is free; a
//       jump to the block printed next is dropped as before.
// rvc: false prints `.option norvc` and `.option norelax` (the book's RV32 interpreter runs RV32IM only).
//
// Tail calls (GBRV-004 Stage 2, T2): hir/ours/module.js chains to another region with `calli` (or a call of a host
// function tail_<sym>) followed by `ret` of its result. After allocation such a block reads
//     [addi sp,-n; sw ra] pcopy-to-a0/a1  callr rX  [lw ra|s*, k(sp)]* [addi sp, k]*  jalr zero, 0(ra)
// tailCalls() drops the call (moving rX to t1 first) and prints the final return as `jr t1` (or `tail <sym>`): the
// registers restored after the call are only ra and callee-saved ones from our own frame, which the target does not
// read, and a0/a1 still hold its arguments. Any other instruction between the call and the return is an error.
//
// enter (GBRV-004 Stage 2, T4a; with chaining only): the regions keep no callee-saved register for their caller.
// stripSaves() removes the allocator's prologue stores and epilogue loads of s0-s11 (the frame keeps its size); each
// region is printed as a 12-byte wrapper gbrv_<tag>_r<i> (`auipc t1, 0`, a far jump to gbrv_<tag>_enter, which saves
// them once per dispatcher call: hir/ours/chain.js chainS) followed by its body gbrv_<tag>_r<i>_body, where chained
// regions jump to.
//
// farcall (GBRV-004 Stage 2): a call of a host function is printed as `auipc t1, %pcrel_hi(f); jalr ra,
// %pcrel_lo(..)(t1)` instead of `call f`. In the firmware our regions lie more than 1 MiB from gb_read_slow, so
// `call` stays `auipc ra; jalr ra, N(ra)`, which the P4 (and GBRV-003's model, calibrated on it) treats as a return
// and a call: the return-address stack loses an entry and mispredicts. t1 is free at a call (caller-saved, not an
// argument). The linker no longer turns a near call into `jal`.
const IR = require('../../imports/one-machine-many-targets/book/lib/hir/ir.js');
const ISA = require('../../imports/one-machine-many-targets/book/lib/hir/rv32/isa.js');
const { allocateModule } = require('../rv32/index.js');
const { layout } = require('../asm.js');

const HOST = { rd_slow: 'gb_read_slow', wr_slow: 'gb_write_slow' };

const COLD = /^(rdslow|wrslow|X|rs|noentry)\d/;

function stripSaves(mf, stats) {
  const slot = new Map();
  (mf.saved || []).forEach((r, k) => {
    if (ISA.CALLEE.includes(r)) slot.set(4 * k, r);
  });
  if (!slot.size) return;
  for (const b of mf.blocks)
    b.insts = b.insts.filter((mi) => {
      const r = mi.op === 'sw' ? mi.rs2 : mi.op === 'lw' ? mi.rd : null;
      const hit = r !== null && mi.rs1 === 2 && slot.get(mi.imm | 0) === r;
      if (hit) stats.savesStripped++;
      return !hit;
    });
}

function tailCalls(mf, stats, where) {
  const SP = 2, RA = 1, A0 = 10, T1 = 6;
  for (const b of mf.blocks) {
    const k = b.insts.findIndex((mi) => mi.op === 'callr' || (mi.op === 'call' && /^tail_/.test(mi.sym.fn)));
    if (k < 0) continue;
    const call = b.insts[k], last = b.insts[b.insts.length - 1];
    const bad = (why) => new Error(`hir/ours/asm: tail call in ${where} ${b.label}: ${why}`);
    if (!(last.op === 'jalr' && last.rd === 0 && last.rs1 === RA && (last.imm | 0) === 0)) throw bad(`ends in ${last.op}`);
    for (const mi of b.insts.slice(k + 1, -1)) {
      const ok =
        (mi.op === 'lw' && mi.rs1 === SP && (mi.rd === RA || ISA.CALLEE.includes(mi.rd))) ||
        (mi.op === 'addi' && mi.rd === SP && mi.rs1 === SP) ||
        ((mi.op === 'mv' || (mi.op === 'addi' && (mi.imm | 0) === 0)) && mi.rd === A0 && mi.rs1 === A0);
      if (!ok) throw bad(`${mi.op} ${JSON.stringify(mi)} after the call`);
    }
    if (call.op === 'callr' && (ISA.ARGS.includes(call.rs1) || call.rs1 === RA || call.rs1 === SP)) throw bad(`target in ${call.rs1}`);
    const pre = call.op === 'callr' && call.rs1 !== T1 ? [{ op: 'mv', rd: T1, rs1: call.rs1 }] : [];
    b.insts.splice(k, 1, ...pre);
    b.insts[b.insts.length - 1] = call.op === 'callr' ? { op: 'jr', rs1: T1 } : { op: 'tail', sym: call.sym };
    stats.tailCalls++;
  }
}

function toAsmOurs(m, { file, rvc = true, ra = {}, cold = false, enter = null, farcall = false } = {}) {
  if (m.globals.length) throw new Error('hir/ours/asm: a Stage 0 module has no globals');
  const mfs = allocateModule(m, { layout: layout(m), ra });
  const R = ISA.NAME;
  const funcs = new Map(m.funcs.map((f) => [f.name, f]));
  const fsym = (fn) => {
    const f = funcs.get(fn);
    if (f.host) {
      if (/^tail_gbrv_\w+_r\d+$/.test(fn)) return enter ? `${fn.slice(5)}_body` : fn.slice(5);
      if (/^tail_gbrv_\w+_chain_(ret|look|dyn)$/.test(fn)) return fn.slice(5);
      if (!HOST[fn]) throw new Error(`hir/ours/asm: no runtime function for host function ${fn}`);
      return HOST[fn];
    }
    if (!/^gbrv_\w+_r\d+$/.test(fn)) throw new Error(`hir/ours/asm: unexpected function ${fn}`);
    return fn;
  };
  const tableSym = new Map();
  mfs.forEach((mf, fi) => mf.tables.forEach((t, k) => tableSym.set(t.id, `.L${file}_jt${fi}_${k}`)));
  const L = [];
  const stats = { functions: 0, machineInsts: 0, jumpTables: tableSym.size, hostCalls: 0, andi255: 0, coldBlocks: 0, tailCalls: 0, savesStripped: 0 };
  L.push(`/* generated by hir/ours/asm.js (GBRV-004 Stage 1) from a Game Boy ROM: never commit */`);
  L.push(rvc ? '\t.option rvc' : '\t.option norvc');
  L.push(rvc ? '\t.option relax' : '\t.option norelax');
  mfs.forEach((mf, fi) => {
    const f = m.funcs[fi];
    if (f.host) return;
    stats.functions++;
    const lab = (l) => `.L${file}_${fi}_${l.replace(/[^\w]/g, '_')}`;
    const fs_ = fsym(f.name);
    if (enter) stripSaves(mf, stats);
    tailCalls(mf, stats, fs_);
    L.push(`\t.section .text.${fs_},"ax",@progbits`, '\t.balign 4', `\t.globl ${fs_}`, `\t.type ${fs_}, @function`, `${fs_}:`);
    if (enter) {
      // the wrapper, exactly 12 bytes (hir/ours/chain.js: the body is at the wrapper + 12)
      L.push('\t.option push', '\t.option norvc', '\t.option norelax', '\tauipc t1, 0');
      L.push(`.L${file}_w${fi}:`, `\tauipc t2, %pcrel_hi(gbrv_${enter}_enter)`, `\tjalr zero, %pcrel_lo(.L${file}_w${fi})(t2)`, '\t.option pop');
      L.push(`\t.globl ${fs_}_body`, `${fs_}_body:`);
    }
    let order = mf.blocks;
    if (cold) {
      const isCold = (b, k) => k > 0 && COLD.test(b.label);
      const hot = order.filter((b, k) => !isCold(b, k)), cb = order.filter((b, k) => isCold(b, k));
      stats.coldBlocks += cb.length;
      order = [...hot, ...cb];
    }
    order.forEach((b, bk) => {
      const next = order[bk + 1];
      L.push(`${lab(b.label)}:`);
      b.insts.forEach((mi, n) => {
        stats.machineInsts++;
        const last = n === b.insts.length - 1,
          r = (x) => R[x];
        switch (mi.op) {
          case 'li':
            if (mi.sym) throw new Error('hir/ours/asm: a data symbol in a module without globals');
            L.push(`\tli ${r(mi.rd)}, ${mi.imm | 0}`);
            return;
          case 'la':
            L.push(`\tlui ${r(mi.rd)}, %hi(${fsym(mi.sym.fn)})`, `\taddi ${r(mi.rd)}, ${r(mi.rd)}, %lo(${fsym(mi.sym.fn)})`);
            return;
          case 'lahi':
            L.push(`\tlui ${r(mi.rd)}, %hi(${tableSym.get(mi.sym.table)})`);
            return;
          case 'mv':
            L.push(`\tmv ${r(mi.rd)}, ${r(mi.rs1)}`);
            return;
          case 'call':
            if (funcs.get(mi.sym.fn).host) stats.hostCalls++;
            if (farcall) {
              const l = `.L${file}_c${stats.hostCalls}_${fi}`;
              L.push(`${l}:`, `\tauipc t1, %pcrel_hi(${fsym(mi.sym.fn)})`, `\tjalr ra, %pcrel_lo(${l})(t1)`);
            } else L.push(`\tcall ${fsym(mi.sym.fn)}`);
            return;
          case 'callr':
            L.push(`\tjalr ra, 0(${r(mi.rs1)})`);
            return;
          case 'tail':
            L.push(`\ttail ${fsym(mi.sym.fn)}`);
            return;
          case 'jr':
            L.push(`\tjr ${r(mi.rs1)}`);
            return;
          case 'j':
            if (!(last && next && mi.target === next.label)) L.push(`\tj ${lab(mi.target)}`);
            return;
          case 'bcc':
            L.push(`\t${mi.cc} ${r(mi.rs1)}, ${r(mi.rs2)}, ${lab(mi.target)}`);
            return;
          case 'ebreak':
            L.push('\tebreak');
            return;
          case 'jalr':
            L.push(`\tjalr ${r(mi.rd)}, ${mi.imm | 0}(${r(mi.rs1)})`);
            return;
          case 'lui':
            L.push(`\tlui ${r(mi.rd)}, 0x${(mi.imm & 0xfffff).toString(16)}`);
            return;
        }
        if (ISA.RTYPE[mi.op]) return void L.push(`\t${mi.op} ${r(mi.rd)}, ${r(mi.rs1)}, ${r(mi.rs2)}`);
        if (ISA.ITYPE[mi.op] !== undefined) {
          if (mi.op === 'andi' && (mi.imm | 0) === 255) stats.andi255++;
          return void L.push(`\t${mi.op} ${r(mi.rd)}, ${r(mi.rs1)}, ${mi.imm | 0}`);
        }
        if (ISA.SHIFTI[mi.op]) return void L.push(`\t${mi.op} ${r(mi.rd)}, ${r(mi.rs1)}, ${mi.imm & 31}`);
        const off = () => {
          if (mi.sym) return `%lo(${tableSym.get(mi.sym.table)}+${mi.imm | 0})`;
          if (mi.symlo) throw new Error('hir/ours/asm: a data symbol in a module without globals');
          return `${mi.imm | 0}`;
        };
        if (ISA.LOAD[mi.op] !== undefined) return void L.push(`\t${mi.op} ${r(mi.rd)}, ${off()}(${r(mi.rs1)})`);
        if (ISA.STORE[mi.op] !== undefined) return void L.push(`\t${mi.op} ${r(mi.rs2)}, ${off()}(${r(mi.rs1)})`);
        throw new Error(`hir/ours/asm: ${mi.op}`);
      });
    });
    L.push(`\t.size ${fs_}, .-${fs_}`);
  });
  if (tableSym.size) {
    L.push(`\t.section .rodata.${file}.jt,"a",@progbits`, '\t.balign 4');
    mfs.forEach((mf, fi) =>
      mf.tables.forEach((t) => {
        L.push(`${tableSym.get(t.id)}:`);
        for (let k = 0; k < t.labels.length; k += 8)
          L.push(`\t.word ${t.labels.slice(k, k + 8).map((l) => `.L${file}_${fi}_${l.replace(/[^\w]/g, '_')}`).join(', ')}`);
      }),
    );
  }
  const S = L.join('\n') + '\n';
  stats.sBytes = S.length;
  return { S, stats };
}

module.exports = { toAsmOurs };
