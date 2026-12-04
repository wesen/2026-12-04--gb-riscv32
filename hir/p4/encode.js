'use strict';
// hir/p4/encode.js — allocated machine functions of one of our modules (hir/p4/compile.js, hir/ours/asm.js's input)
// to RV32 machine code at a known address: the assembler and linker of GBRV-004 Stage 3, which the P4 does not have.
//
// It encodes exactly what hir/ours/asm.js prints, as GNU as and ld would assemble and link that text with
// `.option norvc` and `.option norelax` (scripts/52-encode-vs-gas.sh checks this byte for byte):
//   - li: addi from x0 when the constant fits 12 bits, else lui and (when its low part is not 0) addi; la: lui + addi
//   - mv: addi rd, rs, 0; j: jal x0, omitted when its target is the next block; jr: jalr x0, 0(rs)
//   - call: auipc ra + jalr ra (norelax keeps both, and our runtime is more than 1 MiB away from generated code anyway)
//   - a conditional branch reaches 4 KiB either way; one that does not becomes the opposite branch over a jal (as GNU as
//     relaxes it), and layout repeats until no branch changes size
//   - the switches' jump tables follow the code, 4-byte aligned, holding absolute block addresses; lahi is the lui of
//     a table's address and the load after it adds %lo(table + imm)
// Calls of the module's host functions go to the addresses in `syms` (our runtime's gb_read_slow and gb_write_slow);
// nothing else is resolved outside the module, so the code needs no relocation once placed at `base`.
//
//   encodeModule(m, mfs, { base, syms }) -> { bytes: Uint8Array, funcs: Map(name -> address), size, tables, insts }
//   layoutSize(m, mfs) -> bytes the module will take (encodeModule's size, at any base)
const ISA = require('../../imports/one-machine-many-targets/book/lib/hir/rv32/isa.js');

const HOST = { rd_slow: 'gb_read_slow', wr_slow: 'gb_write_slow' };

function items(m, mfs) {
  const funcs = new Map(m.funcs.map((f) => [f.name, f]));
  const out = [];
  const tables = [];
  mfs.forEach((mf, fi) => {
    const f = m.funcs[fi];
    if (f.host) return;
    if (!/^gbrv_\w+_r\d+$/.test(f.name)) throw new Error(`p4/encode: unexpected function ${f.name}`);
    out.push({ kind: 'func', fn: f.name });
    mf.blocks.forEach((b, bk) => {
      const next = mf.blocks[bk + 1];
      out.push({ kind: 'label', fn: f.name, label: b.label });
      b.insts.forEach((mi, n) => {
        const last = n === b.insts.length - 1;
        let size = 1,
          kind = 'fixed';
        switch (mi.op) {
          case 'li':
            if (mi.sym) throw new Error('p4/encode: a data symbol in a module without globals');
            size = ISA.fits12(mi.imm) ? 1 : ISA.split(mi.imm).lo ? 2 : 1;
            break;
          case 'la':
            size = 2;
            break;
          case 'call':
            if (funcs.get(mi.sym.fn).host && !HOST[mi.sym.fn]) throw new Error(`p4/encode: no runtime function for ${mi.sym.fn}`);
            size = 2;
            break;
          case 'j':
            if (last && next && mi.target === next.label) size = 0;
            break;
          case 'bcc':
            kind = 'bcc';
            break;
        }
        out.push({ kind, fn: f.name, m: mi, size });
      });
    });
    mf.tables.forEach((t) => tables.push({ id: t.id, fn: f.name, labels: t.labels }));
  });
  return { list: out, tables, funcs };
}

// addresses of every label and function, with branch relaxation, from `base`
function place(list, tables, base) {
  for (let round = 0; ; round++) {
    let a = base;
    const labels = new Map(),
      fns = new Map();
    for (const it of list) {
      if (it.kind === 'func') fns.set(it.fn, a);
      else if (it.kind === 'label') labels.set(`${it.fn}:${it.label}`, a);
      else {
        it.at = a;
        a += 4 * it.size;
      }
    }
    const tableAt = new Map();
    for (const t of tables) {
      tableAt.set(t.id, a);
      a += 4 * t.labels.length;
    }
    let changed = false;
    for (const it of list)
      if (it.kind === 'bcc' && it.size === 1) {
        const off = labels.get(`${it.fn}:${it.m.target}`) - it.at;
        if (off < -4096 || off > 4094) {
          it.size = 2;
          changed = true;
        }
      }
    if (!changed) return { labels, fns, tableAt, end: a };
    if (round > 50) throw new Error('p4/encode: branch relaxation does not settle');
  }
}

function layoutSize(m, mfs) {
  const { list, tables } = items(m, mfs);
  return place(list, tables, 0).end;
}

function encodeModule(m, mfs, { base, syms }) {
  if (m.globals.length) throw new Error('p4/encode: a module of ours has no globals');
  if (base % 4) throw new Error('p4/encode: base must be 4-byte aligned');
  const { list, tables, funcs } = items(m, mfs);
  const { labels, fns, tableAt, end } = place(list, tables, base);
  const size = end - base;
  const bytes = new Uint8Array(size);
  const dv = new DataView(bytes.buffer);
  const put = (at, w) => dv.setUint32(at - base, w >>> 0, true);
  const target = (it, l) => {
    const a = labels.get(`${it.fn}:${l}`);
    if (a === undefined) throw new Error(`p4/encode: ${it.fn}: no block ${l}`);
    return a;
  };
  const fnAddr = (fn) => {
    const f = funcs.get(fn);
    if (f && f.host) {
      const a = syms[HOST[fn]];
      if (a === undefined) throw new Error(`p4/encode: no address for ${HOST[fn]}`);
      return a >>> 0;
    }
    if (!fns.has(fn)) throw new Error(`p4/encode: no function ${fn}`);
    return fns.get(fn);
  };
  let insts = 0;
  for (const it of list) {
    if (it.kind === 'func' || it.kind === 'label' || it.size === 0) continue;
    const mi = it.m,
      out = [];
    switch (mi.op) {
      case 'li': {
        const k = mi.imm | 0;
        if (ISA.fits12(k)) out.push({ op: 'addi', rd: mi.rd, rs1: 0, imm: k });
        else {
          const { hi, lo } = ISA.split(k);
          out.push({ op: 'lui', rd: mi.rd, imm: hi });
          if (lo) out.push({ op: 'addi', rd: mi.rd, rs1: mi.rd, imm: lo });
        }
        break;
      }
      case 'la': {
        const { hi, lo } = ISA.split(fnAddr(mi.sym.fn) | 0);
        out.push({ op: 'lui', rd: mi.rd, imm: hi }, { op: 'addi', rd: mi.rd, rs1: mi.rd, imm: lo });
        break;
      }
      case 'lahi':
        out.push({ op: 'lui', rd: mi.rd, imm: ISA.split(tableAt.get(mi.sym.table) | 0).hi });
        break;
      case 'mv':
        out.push({ op: 'addi', rd: mi.rd, rs1: mi.rs1, imm: 0 });
        break;
      case 'call': {
        const { hi, lo } = ISA.split((fnAddr(mi.sym.fn) - it.at) | 0);
        out.push({ op: 'auipc', rd: 1, imm: hi }, { op: 'jalr', rd: 1, rs1: 1, imm: lo });
        break;
      }
      case 'callr':
        out.push({ op: 'jalr', rd: 1, rs1: mi.rs1, imm: 0 });
        break;
      case 'jr':
        out.push({ op: 'jalr', rd: 0, rs1: mi.rs1, imm: 0 });
        break;
      case 'j':
        out.push({ op: 'jal', rd: 0, imm: target(it, mi.target) - it.at });
        break;
      case 'bcc':
        if (it.size === 1) out.push({ op: mi.cc, rs1: mi.rs1, rs2: mi.rs2, imm: target(it, mi.target) - it.at });
        else
          out.push({ op: ISA.INVERT[mi.cc], rs1: mi.rs1, rs2: mi.rs2, imm: 8 }, { op: 'jal', rd: 0, imm: target(it, mi.target) - it.at - 4 });
        break;
      case 'ebreak':
        out.push({ op: 'ebreak' });
        break;
      case 'jalr':
        out.push({ op: 'jalr', rd: mi.rd, rs1: mi.rs1, imm: mi.imm | 0 });
        break;
      case 'lui':
        out.push({ op: 'lui', rd: mi.rd, imm: mi.imm & 0xfffff });
        break;
      default:
        if (ISA.RTYPE[mi.op] || ISA.ITYPE[mi.op] !== undefined) out.push(mi);
        else if (ISA.SHIFTI[mi.op]) out.push({ ...mi, imm: mi.imm & 31 });
        else if (ISA.LOAD[mi.op] !== undefined || ISA.STORE[mi.op] !== undefined) {
          if (mi.symlo) throw new Error('p4/encode: a data symbol in a module without globals');
          // %lo(table + imm), as the assembler resolves the printed operand
          out.push(mi.sym ? { ...mi, imm: ISA.split((tableAt.get(mi.sym.table) + (mi.imm | 0)) | 0).lo } : mi);
        } else throw new Error(`p4/encode: ${mi.op}`);
    }
    if (out.length !== it.size) throw new Error(`p4/encode: ${mi.op}: ${out.length} words, laid out as ${it.size}`);
    out.forEach((x, k) => put(it.at + 4 * k, ISA.encode(x)));
    insts += out.length;
  }
  for (const t of tables) t.labels.forEach((l, k) => put(tableAt.get(t.id) + 4 * k, target({ fn: t.fn }, l)));
  return { bytes, funcs: fns, size, tables: tables.length, insts };
}

module.exports = { encodeModule, layoutSize, HOST };
