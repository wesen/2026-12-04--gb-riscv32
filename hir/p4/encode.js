'use strict';
// hir/p4/encode.js — allocated machine functions of our modules (hir/p4/compile.js, hir/ours/asm.js's input) to RV32
// machine code at a known address: the assembler and linker the P4 does not have (GBRV-004 Stage 3; GBRV-006 phase 1).
//
// The bytes are exactly those GNU as and ld make of hir/ours/asm.js's text for the same modules, linked at `base` with
// the module's functions in their own sections, `.text.*` in order, then `. = ALIGN(4)` and the jump tables
// (GBRV-006 scripts/01-encode-vs-gas.js checks this byte for byte on every region of three games):
//   rvc: true (default)  `.option rvc` + `.option relax`, `as -march=rv32imafc_zicsr_zifencei`, `ld` (relaxing):
//   rvc: false           `.option norvc` + `.option norelax`, `ld --no-relax` (GBRV-004 Stage 3; the book's
//                        interpreter runs RV32IM only)
//
// Three stages, as in the tools:
//  1. as, per instruction (hir/p4/rvc.js form): the encoding gas picks for the printed line, compressed where its
//     opcode table allows. `call` is auipc + jalr (8 bytes, R_RISCV_CALL_PLT + R_RISCV_RELAX); `la`, a jump table's
//     `lui %hi` and `%lo` loads are 32-bit with relocations; `j` and conditional branches are variable.
//  2. as, per function section (gasLayout): the sizes of the variable branches, by gas's own relaxation (gas/write.c
//     relax_segment with tc-riscv.c relaxed_branch_length), replayed step by step: frags start at address 0, an initial
//     estimate, sweeps until nothing grows, again while any frag moved. Lengths: j 2 (c.j, [-2048, 2047]) or 4 (jal);
//     beq/bne rs1' (x8-x15), zero: 2 (c.beqz/c.bnez, [-256, 255]), 4 (within [-4096, 4095]) or 6 (inverted c.b over
//     a jal); other branches 4 or 8 (inverted branch over a jal). With rvc, `.balign 4` opens the section with a
//     2-byte c.nop (R_RISCV_ALIGN) and gas pads the section's end to 4 bytes with zeros.
//  3. ld (ldLayout): sections at 4-aligned addresses, zero fill. Pass 0 relaxes calls in trips until none changes, each
//     trip deciding on the addresses at its start (deletions are deferred, bfd elfnn-riscv.c R_RISCV_DELETE):
//     a call becomes jal (c.jal, c.j for a tail) when the target is in reach after adding the largest section
//     alignment (ld's margin, maxAlign). Pass 1 deletes the alignment nops. Then every relocation is resolved.
// So a branch keeps the size gas gave it even when relaxed calls later bring its target closer: the layout is gas's
// fixed point over gas's addresses, followed by ld's deletions, not a minimal one over the final addresses.
//
// Calls of the module's host functions go to the addresses in `syms` (our runtime's gb_read_slow and gb_write_slow);
// nothing else is resolved outside the modules, so the code needs no relocation once placed at `base`.
// Not modelled (an error if met): addresses within 256 KiB of 0 or of 4 GiB, where ld would relax a lui into c.lui or
// an x0-relative access, or a call into `jalr rd, addr(x0)`; a global pointer (the link defines none).
//
//   encodeModule(m, mfs, { base, syms, rvc = true, maxAlign = 4 })
//       -> { bytes: Uint8Array, funcs: Map(name -> address), size, tables, insts, c16, calls: { far, jal, cjal },
//            text, tableBytes, gas: { rounds, sweeps }, slack: { ret, br, call } }
//       size = text + tableBytes + alignment padding; c16: compressed instructions; gas: relax_segment calls and
//       relaxation sweeps, summed over functions; slack: bytes the tools leave by being conservative (see below)
//   encodeModules([{ m, mfs }, ...], opts) -> the same for several modules linked in order (functions, then tables)
//   layoutSize(m, mfs, { rvc = true }) -> bytes encodeModule will take at any 4-aligned base: exact when no call is
//       relaxed (our runtime is more than 1 MiB from generated code), otherwise an upper bound
const ISA = require('../../imports/one-machine-many-targets/book/lib/hir/rv32/isa.js');
const C = require('./rvc.js');

const HOST = { rd_slow: 'gb_read_slow', wr_slow: 'gb_write_slow' };
const FIX = 0, BR = 1, CALL = 2, ABS = 3;
const LOW = 0x40000, HIGH = 0xfffc0000;

const validJ = (k) => (k & 1) === 0 && k >= -(1 << 20) && k < 1 << 20;

// stage 1: one section per region function, its instructions as items with gas's sizes
function sectionsOf(mods, rvc) {
  const secs = [];
  const tables = [];
  mods.forEach(({ m, mfs }) => {
    if (m.globals.length) throw new Error('p4/encode: a module of ours has no globals');
    const funcs = new Map(m.funcs.map((fn) => [fn.name, fn]));
    mfs.forEach((mf, fi) => {
      const fn = m.funcs[fi];
      if (fn.host) return;
      if (!/^gbrv_\w+_r\d+$/.test(fn.name)) throw new Error(`p4/encode: unexpected function ${fn.name}`);
      const sec = { fn: fn.name, funcs, items: [], labels: new Map(), lead: rvc ? 2 : 0, pad: 0, addr: 0, code: 0, size: 0, rounds: 0, sweeps: 0 };
      mf.blocks.forEach((bl, bk) => {
        const next = mf.blocks[bk + 1];
        sec.labels.set(bl.label, sec.items.length);
        bl.insts.forEach((mi, n) => {
          const it = { k: FIX, mi, n: 0, off: 0, enc: null };
          switch (mi.op) {
            case 'j':
              if (n === bl.insts.length - 1 && next && mi.target === next.label) return; // falls through
              it.k = BR;
              it.jump = true;
              it.rvc = rvc;
              break;
            case 'bcc':
              it.k = BR;
              it.jump = false;
              it.rvc = rvc && (mi.cc === 'beq' || mi.cc === 'bne') && C.isC(mi.rs1) && mi.rs2 === 0;
              break;
            case 'call': {
              const t = funcs.get(mi.sym.fn);
              if (!t || (t.host && !HOST[mi.sym.fn])) throw new Error(`p4/encode: no runtime function for ${mi.sym.fn}`);
              it.k = CALL;
              it.n = 8;
              it.rd = 1;
              break;
            }
            case 'la':
              it.k = ABS;
              it.n = 8;
              break;
            case 'lahi':
              it.k = ABS;
              it.n = 4;
              break;
            default:
              if (mi.op === 'li' && mi.sym) throw new Error('p4/encode: a data symbol in a module without globals');
              if (mi.symlo) throw new Error('p4/encode: a data symbol in a module without globals');
              if (mi.sym) {
                // a load from a jump table: `lw rd, %lo(table + imm)(rs)`, 32-bit
                if (ISA.LOAD[mi.op] === undefined && ISA.STORE[mi.op] === undefined) throw new Error(`p4/encode: ${mi.op} of a symbol`);
                it.k = ABS;
                it.n = 4;
              } else {
                it.enc = rvc ? C.form(mi) : C.formNorvc(mi);
                for (const [n2] of it.enc) it.n += n2;
              }
          }
          sec.items.push(it);
        });
      });
      for (const it of sec.items)
        if (it.k === BR) {
          it.t = sec.labels.get(it.mi.target);
          if (it.t === undefined) throw new Error(`p4/encode: ${fn.name}: no block ${it.mi.target}`);
        }
      for (const t of mf.tables)
        tables.push({
          id: t.id,
          sec,
          labels: t.labels.map((l) => {
            const i = sec.labels.get(l);
            if (i === undefined) throw new Error(`p4/encode: ${fn.name}: no block ${l} for a jump table`);
            return i;
          }),
        });
      secs.push(sec);
    });
  });
  return { secs, tables };
}

// stage 2: gas's sizes for the section's branches. A frag ends at each branch (its variable part); a label's value is
// its frag's current address plus its offset in the frag.
function gasLayout(sec, rvc) {
  const items = sec.items;
  const N = items.length;
  const seg = new Int32Array(N + 1); // the frag an item (or a label before it) is in
  const fix = new Int32Array(N + 1); // its offset in that frag
  const brs = [];
  const segFix = [];
  let s = 0,
    x = sec.lead;
  for (let i = 0; i < N; i++) {
    seg[i] = s;
    fix[i] = x;
    if (items[i].k === BR) {
      brs.push(i);
      segFix.push(x);
      s++;
      x = 0;
    } else x += items[i].n;
  }
  seg[N] = s;
  fix[N] = x;
  segFix.push(x);
  const nb = brs.length;
  const addr = new Array(nb + 1).fill(0); // frags are allocated zeroed: address 0 before the first pass
  const last = new Array(nb + 1).fill(0);
  const len = new Array(nb).fill(0);
  const length = (k) => {
    const it = items[brs[k]];
    const val = addr[seg[it.t]] + fix[it.t] - (addr[k] + segFix[k]);
    if (it.rvc) {
      const r = it.jump ? 2048 : 256;
      if (val >= -r && val < r) return 2;
    }
    if (val >= -4096 && val < 4096) return 4;
    if (!it.jump && it.rvc) return 6;
    return it.jump ? 4 : 8;
  };
  for (let round = 0; ; round++) {
    if (round > 100) throw new Error(`p4/encode: ${sec.fn}: gas's branch sizes do not settle`);
    // relax_segment: first guess of the addresses with md_estimate_size_before_relax ...
    let a = 0;
    for (let k = 0; k <= nb; k++) {
      addr[k] = a;
      a += segFix[k];
      if (k < nb) a += len[k] = length(k);
    }
    // ... then sweeps (riscv_relax_frag) until nothing grows or shrinks
    let stretched = true;
    for (let sweep = 0; stretched; sweep++) {
      sec.sweeps++;
      if (sweep > 4 * (nb + 1)) throw new Error(`p4/encode: ${sec.fn}: gas's branch sizes do not settle`);
      let stretch = 0;
      stretched = false;
      for (let k = 0; k <= nb; k++) {
        addr[k] += stretch;
        if (k < nb) {
          const n = length(k);
          if (n !== len[k]) {
            stretch += n - len[k];
            len[k] = n;
            stretched = true;
          }
        }
      }
    }
    // write.c repeats relax_segment while some frag's address differs from the previous call's
    let moved = false;
    for (let k = 0; k <= nb; k++)
      if (addr[k] !== last[k]) {
        last[k] = addr[k];
        moved = true;
      }
    if (!moved) {
      sec.rounds = round + 1;
      break;
    }
  }
  for (let k = 0; k < nb; k++) items[brs[k]].n = len[k];
  const size = addr[nb] + segFix[nb];
  if (!rvc && size % 4) throw new Error(`p4/encode: ${sec.fn}: ${size} bytes without rvc`);
  sec.pad = (4 - (size % 4)) % 4; // SUB_SEGMENT_ALIGN: the end of a code section padded to its alignment (zeros)
}

const place = (sec) => {
  let o = sec.lead;
  for (const it of sec.items) {
    it.off = o;
    o += it.n;
  }
  sec.code = o;
  sec.size = o + sec.pad;
};

function sizeAll(secs, base) {
  let dot = base;
  for (const sec of secs) {
    sec.addr = (dot + 3) & ~3;
    dot = sec.addr + sec.size;
  }
  return dot;
}

// stage 3: ld. target(it, sec) is a call's absolute target with the current layout.
function ldLayout(secs, base, relax, rvc, target, maxAlign) {
  secs.forEach(place);
  sizeAll(secs, base);
  if (!relax) return;
  // pass 0: calls, in trips; a section's decisions use its addresses at the start of its turn, its deletions follow
  for (let trip = 0; ; trip++) {
    if (trip > 1000) throw new Error('p4/encode: call relaxation does not settle');
    let again = false,
      dot = base;
    for (const sec of secs) {
      let hit = false;
      for (const it of sec.items) {
        if (it.k !== CALL || it.relaxed) continue;
        const sym = target(it, sec);
        if (sym >= -2048 && sym < 2048) throw new Error('p4/encode: a call target near address 0 (ld would use jalr from x0)');
        let foff = sym - (sec.addr + it.off);
        if (!validJ(foff)) continue;
        foff += foff < 0 ? -maxAlign : maxAlign;
        if (!validJ(foff)) continue;
        it.relaxed = true;
        it.n = rvc && C.cjOk(foff) && (it.rd === 0 || it.rd === 1) ? 2 : 4;
        hit = true;
      }
      if (hit) {
        place(sec);
        again = true;
      }
      sec.addr = (dot + 3) & ~3;
      dot = sec.addr + sec.size;
    }
    if (!again) break;
  }
  // pass 1: R_RISCV_ALIGN; every section starts 4-aligned, so its leading c.nop goes
  for (const sec of secs) {
    sec.lead = 0;
    place(sec);
  }
  sizeAll(secs, base);
}

function layoutOf(mods, { base = 0, syms = {}, rvc = true, maxAlign = 4, relaxCalls = true } = {}) {
  if (base % 4) throw new Error('p4/encode: base must be 4-byte aligned');
  const { secs, tables } = sectionsOf(mods, rvc);
  for (const sec of secs) gasLayout(sec, rvc);
  const host = (name) => {
    const a = syms[HOST[name]];
    if (a === undefined) throw new Error(`p4/encode: no address for ${HOST[name]}`);
    return a >>> 0;
  };
  const fnSec = new Map(secs.map((s) => [s.fn, s]));
  const target = (it, sec) => {
    const name = it.mi.sym.fn;
    if (sec.funcs.get(name).host) return host(name);
    const t = fnSec.get(name);
    if (!t) throw new Error(`p4/encode: no function ${name}`);
    return t.addr + t.lead;
  };
  ldLayout(secs, base, rvc, rvc, relaxCalls ? target : () => 0x80000000, maxAlign);
  let dot = secs.length ? secs[secs.length - 1].addr + secs[secs.length - 1].size : base;
  dot = (dot + 3) & ~3; // `. = ALIGN(4)`, then the jump tables
  const tableAt = new Map();
  for (const t of tables) {
    tableAt.set(t.id, dot);
    dot += 4 * t.labels.length;
  }
  return { secs, tables, tableAt, end: dot, base, host, fnSec, target };
}

function layoutSize(m, mfs, { rvc = true } = {}) {
  const L = layoutOf([{ m, mfs }], { rvc, relaxCalls: false });
  return L.end - L.base;
}

function encodeModules(mods, { base, syms = {}, rvc = true, maxAlign = 4 } = {}) {
  if (typeof base !== 'number') throw new Error('p4/encode: base is required');
  const L = layoutOf(mods, { base, syms, rvc, maxAlign });
  const { secs, tables, tableAt, end } = L;
  if (base < LOW || end > HIGH) throw new Error('p4/encode: code near address 0 or 4 GiB: ld relaxes lui there, not modelled');
  const size = end - base;
  const bytes = new Uint8Array(size);
  const dv = new DataView(bytes.buffer);
  const put = (at, n, w) => (n === 2 ? dv.setUint16(at - base, w, true) : dv.setUint32(at - base, w >>> 0, true));
  const label = (sec, i) => sec.addr + (i < sec.items.length ? sec.items[i].off : sec.code);
  const fnAddr = (sec, name) => {
    if (sec.funcs.get(name).host) {
      const a = L.host(name);
      if (a < LOW || a > HIGH) throw new Error('p4/encode: a runtime address near 0 or 4 GiB, not modelled');
      return a;
    }
    const t = L.fnSec.get(name);
    if (!t) throw new Error(`p4/encode: no function ${name}`);
    return t.addr;
  };
  const table = (id) => {
    const a = tableAt.get(id);
    if (a === undefined) throw new Error(`p4/encode: no jump table ${id}`);
    return a;
  };
  const stats = { insts: 0, c16: 0, calls: { far: 0, jal: 0, cjal: 0 } };
  // slack (rvc only, information, not used): bytes a minimal choice would save at these final addresses, where the
  // tools are conservative or literal: ret/jalr — `jalr zero|ra, 0(rX)` as printed stays 32-bit, c.jr/c.jalr would do;
  // br — gas sized the branch or jump on its own addresses (nops and pads included), a shorter form reaches now;
  // call — ld kept auipc+jalr or jal for its alignment margin, jal or c.jal reaches now. An upper bound for one
  // shrink: shrinking also moves other code.
  const slack = { ret: 0, br: 0, call: 0 };
  const fitsB = (k) => (k & 1) === 0 && k >= -4096 && k <= 4094;
  const emit = (at, n, w) => {
    put(at, n, w);
    stats.insts++;
    if (n === 2) stats.c16++;
  };
  const W = (mi) => ISA.encode(mi);
  for (const sec of secs)
    for (const it of sec.items) {
      const pc = sec.addr + it.off;
      const mi = it.mi;
      switch (it.k) {
        case FIX: {
          if (rvc && (mi.op === 'jalr' || mi.op === 'callr') && !(mi.imm | 0) && mi.rs1 !== 0 && (mi.op === 'callr' || mi.rd <= 1))
            slack.ret += 2;
          let a = pc;
          for (const [n, w] of it.enc) {
            emit(a, n, w);
            a += n;
          }
          break;
        }
        case BR: {
          const off = label(sec, it.t) - pc;
          if (rvc) slack.br += it.n - (it.jump ? (C.cjOk(off) ? 2 : 4) : it.rvc && C.cbOk(off) ? 2 : fitsB(off) ? 4 : it.rvc ? 6 : 8);
          if (it.jump) {
            if (it.n === 2) emit(pc, 2, C.cj(off));
            else emit(pc, 4, W({ op: 'jal', rd: 0, imm: off }));
          } else if (it.rvc) {
            const eq = mi.cc === 'beq';
            if (it.n === 2) emit(pc, 2, eq ? C.cbeqz(mi.rs1, off) : C.cbnez(mi.rs1, off));
            else if (it.n === 4) emit(pc, 4, W({ op: mi.cc, rs1: mi.rs1, rs2: 0, imm: off }));
            else {
              emit(pc, 2, eq ? C.cbnez(mi.rs1, 6) : C.cbeqz(mi.rs1, 6));
              emit(pc + 2, 4, W({ op: 'jal', rd: 0, imm: off - 2 }));
            }
          } else if (it.n === 4) emit(pc, 4, W({ op: mi.cc, rs1: mi.rs1, rs2: mi.rs2, imm: off }));
          else {
            emit(pc, 4, W({ op: ISA.INVERT[mi.cc], rs1: mi.rs1, rs2: mi.rs2, imm: 8 }));
            emit(pc + 4, 4, W({ op: 'jal', rd: 0, imm: off - 4 }));
          }
          break;
        }
        case CALL: {
          const off = (fnAddr(sec, mi.sym.fn) - pc) | 0;
          if (rvc) slack.call += it.n - (!validJ(off) ? 8 : C.cjOk(off) && it.rd <= 1 ? 2 : 4);
          if (it.n === 8) {
            const { hi, lo } = ISA.split(off);
            emit(pc, 4, W({ op: 'auipc', rd: 6 - 5 * it.rd, imm: hi })); // ra for a call, t1 for a tail
            emit(pc + 4, 4, W({ op: 'jalr', rd: it.rd, rs1: 6 - 5 * it.rd, imm: lo }));
            stats.calls.far++;
          } else if (it.n === 4) {
            emit(pc, 4, W({ op: 'jal', rd: it.rd, imm: off }));
            stats.calls.jal++;
          } else {
            emit(pc, 2, it.rd ? C.cjal(off) : C.cj(off));
            stats.calls.cjal++;
          }
          break;
        }
        case ABS:
          if (mi.op === 'la') {
            const { hi, lo } = ISA.split(fnAddr(sec, mi.sym.fn) | 0);
            emit(pc, 4, W({ op: 'lui', rd: mi.rd, imm: hi }));
            emit(pc + 4, 4, W({ op: 'addi', rd: mi.rd, rs1: mi.rd, imm: lo }));
          } else if (mi.op === 'lahi') emit(pc, 4, W({ op: 'lui', rd: mi.rd, imm: ISA.split(table(mi.sym.table) | 0).hi }));
          // %lo(table + imm), as the assembler resolves the printed operand
          else emit(pc, 4, W({ ...mi, imm: ISA.split((table(mi.sym.table) + (mi.imm | 0)) | 0).lo }));
          break;
      }
    }
  for (const t of tables) t.labels.forEach((i, k) => put(tableAt.get(t.id) + 4 * k, 4, label(t.sec, i)));
  const funcs = new Map(secs.map((s) => [s.fn, s.addr]));
  // text: the functions' code; tableBytes: the jump tables; the rest of size is alignment padding
  const text = secs.reduce((a, s) => a + s.code, 0);
  const tableBytes = tables.reduce((a, t) => a + 4 * t.labels.length, 0);
  const gas = { rounds: secs.reduce((a, s) => a + s.rounds, 0), sweeps: secs.reduce((a, s) => a + s.sweeps, 0) };
  return { bytes, funcs, size, tables: tables.length, insts: stats.insts, c16: stats.c16, calls: stats.calls, text, tableBytes, gas, slack };
}

const encodeModule = (m, mfs, opts) => encodeModules([{ m, mfs }], opts);

module.exports = { encodeModule, encodeModules, layoutSize, HOST };
