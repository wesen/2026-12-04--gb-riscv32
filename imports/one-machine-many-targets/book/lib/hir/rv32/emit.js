'use strict';
// The emitter: allocated machine functions to an RV32 image, in the form
// tools/host/tiers.js's run takes (text from address 0, data from 0x100000,
// `run` the entry, `funcs` the symbols for its profile).
//   - Functions are laid out in module order, blocks in the order selection
//     made them.
//   - Pseudo-instructions expand: li to addi or lui + addi, la to lui + addi
//     (its address is known only after layout), mv to addi, call to jal (or
//     auipc and jalr, for a callee more than 1 MiB away), callr and jr to
//     jalr, j to jal or to nothing when its block is next.
//   - A conditional branch reaches 4 KB either way. One that does not reach
//     becomes the opposite branch over a jal; layout repeats until no branch
//     changes length (branch relaxation).
//   - The data are the globals as ir.layout places them, the handler tables
//     holding the functions' addresses, and after them each switch's jump
//     table, holding its blocks' addresses.
const IR = require('../ir.js');
const { encode, fits12, split, INVERT } = require('./isa.js');

const W = 4;

function emit(m, mfs) {
  const lay = IR.layout(m);
  const imports = m.funcs
      .filter((f) => f.host)
      .map((f) => ({ name: f.name, params: f.params })),
    host = new Map(imports.map((f, k) => [f.name, k])),
    relocations = [];
  // the jump tables, after the globals
  const tables = new Map();
  let p = lay.end;
  for (const mf of mfs)
    for (const t of mf.tables) {
      tables.set(t.id, { at: p, fn: mf.name, labels: t.labels });
      p += 4 * t.labels.length;
    }
  const dataEnd = (p + 15) & ~15;
  // expand each block into items of known or variable size
  const items = []; // { fn, label?, m, size, kind }
  for (const mf of mfs) {
    mf.blocks.forEach((b, k) => {
      const next = mf.blocks[k + 1];
      items.push({
        fn: mf.name,
        label: b.label,
        size: 0,
        kind: 'label',
        first: k === 0,
      });
      b.insts.forEach((mi, n) => {
        const last = n === b.insts.length - 1;
        let size = 1,
          kind = 'fixed';
        if (mi.op === 'li')
          size = fits12(mi.imm) ? 1 : split(mi.imm).lo ? 2 : 1;
        else if (mi.op === 'la') size = 2;
        else if (mi.op === 'lahi') size = 1;
        else if (mi.op === 'j') {
          if (last && next && mi.target === next.label) size = 0;
          kind = 'j';
        } else if (mi.op === 'bcc') kind = 'bcc';
        else if (mi.op === 'call') kind = 'call';
        items.push({ fn: mf.name, m: mi, size, kind });
      });
    });
  }
  // layout, then relaxation until every branch reaches
  let addr, labels, fns;
  for (let round = 0; ; round++) {
    addr = 0;
    labels = new Map();
    fns = new Map();
    for (const it of items) {
      if (it.kind === 'label') {
        labels.set(`${it.fn}:${it.label}`, addr);
        if (it.first) fns.set(it.fn, addr);
        continue;
      }
      it.at = addr;
      addr += W * it.size;
    }
    let changed = false;
    for (const it of items) {
      if (it.size === 2) continue;
      if (it.kind === 'bcc') {
        const off = labels.get(`${it.fn}:${it.m.target}`) - it.at;
        if (off < -4096 || off > 4094) {
          it.size = 2;
          changed = true;
        }
      } else if (it.kind === 'call') {
        // a jal reaches 1 MiB either way; a callee farther away is reached by
        // auipc and jalr
        const off = fns.get(it.m.sym.fn) - it.at;
        if (off < -(1 << 20) || off >= 1 << 20) {
          it.size = 2;
          changed = true;
        }
      }
    }
    if (!changed) break;
    if (round > 50) throw new Error('branch relaxation does not settle');
  }
  // encoding
  const text = Buffer.alloc(addr),
    words = [];
  const target = (it, l) => {
    const a = labels.get(`${it.fn}:${l}`);
    if (a === undefined) throw new Error(`${it.fn}: no block ${l}`);
    return a;
  };
  const symAddr = (s) =>
    s.fn !== undefined ? fns.get(s.fn) : tables.get(s.table).at;
  for (const it of items) {
    if (it.kind === 'label' || it.size === 0) continue;
    const mi = it.m,
      out = [];
    switch (mi.op) {
      case 'li':
      case 'la': {
        const k = mi.op === 'la' ? symAddr(mi.sym) : mi.imm | 0;
        if (mi.op === 'li' && fits12(k))
          out.push({ op: 'addi', rd: mi.rd, rs1: 0, imm: k });
        else {
          const { hi, lo } = split(k);
          out.push({ op: 'lui', rd: mi.rd, imm: hi });
          if (lo || mi.op === 'la')
            out.push({ op: 'addi', rd: mi.rd, rs1: mi.rd, imm: lo });
        }
        break;
      }
      case 'lahi':
        out.push({ op: 'lui', rd: mi.rd, imm: split(symAddr(mi.sym)).hi });
        break;
      case 'mv':
        out.push({ op: 'addi', rd: mi.rd, rs1: mi.rs1, imm: 0 });
        break;
      case 'call': {
        // a call of a host function: the runner sees the address of the
        // instruction that jumps and calls the host instead (relocations)
        const off = fns.get(mi.sym.fn) - it.at,
          jumpAt = it.at + W * (it.size - 1);
        if (host.has(mi.sym.fn))
          relocations.push({ offset: jumpAt, index: host.get(mi.sym.fn) });
        if (it.size === 1) out.push({ op: 'jal', rd: 1, imm: off });
        else {
          const { hi, lo } = split(off);
          out.push({ op: 'auipc', rd: 1, imm: hi });
          out.push({ op: 'jalr', rd: 1, rs1: 1, imm: lo });
        }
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
        if (it.size === 1)
          out.push({
            op: mi.cc,
            rs1: mi.rs1,
            rs2: mi.rs2,
            imm: target(it, mi.target) - it.at,
          });
        else {
          out.push({ op: INVERT[mi.cc], rs1: mi.rs1, rs2: mi.rs2, imm: 8 });
          out.push({
            op: 'jal',
            rd: 0,
            imm: target(it, mi.target) - it.at - 4,
          });
        }
        break;
      default:
        // a load from a symbol: its address's lower half in the offset
        if (mi.sym)
          out.push({ ...mi, imm: (mi.imm | 0) + split(symAddr(mi.sym)).lo });
        else out.push(mi);
    }
    if (out.length !== it.size)
      throw new Error(`${mi.op}: ${out.length} words, laid out as ${it.size}`);
    out.forEach((x, k) => {
      text.writeUInt32LE(encode(x), it.at + 4 * k);
      words.push(x);
    });
  }
  // the data
  const data = Buffer.alloc(dataEnd - IR.DATA);
  for (const g of m.globals) {
    const base = lay.at.get(g.name) - IR.DATA,
      sz = IR.TYPES[g.type];
    if (typeof g.data === 'string')
      Buffer.from(g.data, 'base64').copy(data, base);
    else if (g.data)
      g.data.forEach((x, k) =>
        sz === 1
          ? data.writeUInt8(x & 0xff, base + k)
          : sz === 2
            ? data.writeUInt16LE(x & 0xffff, base + 2 * k)
            : data.writeUInt32LE(x >>> 0, base + 4 * k),
      );
    for (const [k, fn] of g.refs || [])
      data.writeUInt32LE(fns.get(fn), base + 4 * k);
  }
  for (const [, t] of tables)
    t.labels.forEach((l, k) =>
      data.writeUInt32LE(labels.get(`${t.fn}:${l}`), t.at - IR.DATA + 4 * k),
    );
  const syms = Object.fromEntries([
    ...fns,
    ...[...lay.at].map(([g, a]) => [g, a]),
  ]);
  return {
    text,
    data,
    syms,
    funcs: Object.fromEntries(fns),
    textBytes: text.length,
    labels,
    layout: lay,
    imports,
    relocations,
  };
}

module.exports = { emit };
