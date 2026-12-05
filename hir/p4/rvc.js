'use strict';
// hir/p4/rvc.js — compressed instructions (RV32C) for hir/p4/encode.js, and the choice GNU as makes between a compressed
// and a full encoding for each line hir/ours/asm.js prints (GBRV-006 phase 1).
//
// GNU as (binutils 2.43, opcodes/riscv-opc.c; gas/config/tc-riscv.c riscv_ip) tries the opcode-table entries of a
// mnemonic in order, compressed ones first, and takes the first whose operands parse and whose match function accepts
// the encoding. The choice therefore follows the printed TEXT, not only the instruction:
//   - `jalr zero, 0(ra)` (our return) and `jalr ra, 0(rX)` (our callr) stay 32-bit: the compressed entries match
//     `ret`, `jr rX`, `jalr rX`, not the explicit `rd, 0(rs)` form;
//   - `addi sp, sp, -16` is c.addi (its entry precedes c.addi16sp); `addi rd, rs, 0` is c.mv when rd, rs != zero;
//   - `li` beyond 12 bits is gas's load_const, which assembles `lui` and `addi` as text, each compressed if it can be;
//   - no Zcb (-march=rv32imafc_zicsr_zifencei): lbu, lhu, sb, sh, mul, zext.b have no compressed form.
// Branches and jumps (c.beqz, c.bnez, c.j) and calls (c.jal) depend on addresses: encode.js decides those.
//
//   form(mi) -> [[bytes, word], ...]     the encoding of one address-independent machine instruction as `as` makes it
//                                        from asm.js's text with `.option rvc` (bytes 2 or 4 per instruction)
//   formNorvc(mi) -> same, with `.option norvc` (every instruction 4 bytes)
//   cj(imm), cbeqz(rs1, imm), cbnez(rs1, imm), cjal(imm)  the address-dependent compressed encodings
//   isC(r): r is one of x8-x15 (the registers of the 3-bit fields)
const ISA = require('../../imports/one-machine-many-targets/book/lib/hir/rv32/isa.js');

const isC = (r) => r >= 8 && r <= 15;
const b = (x, n) => (x >> n) & 1;
const f = (x, lo, n) => (x >> lo) & ((1 << n) - 1);
const s6 = (k) => k >= -32 && k <= 31;

// ------------------------------------------------------------------ RV32C encodings (operands already checked)
const E = {
  addi4spn: (rd, k) => (f(k, 4, 2) << 11) | (f(k, 6, 4) << 7) | (b(k, 2) << 6) | (b(k, 3) << 5) | ((rd - 8) << 2),
  lw: (rd, rs1, k) => (2 << 13) | (f(k, 3, 3) << 10) | ((rs1 - 8) << 7) | (b(k, 2) << 6) | (b(k, 6) << 5) | ((rd - 8) << 2),
  sw: (rs2, rs1, k) => (6 << 13) | (f(k, 3, 3) << 10) | ((rs1 - 8) << 7) | (b(k, 2) << 6) | (b(k, 6) << 5) | ((rs2 - 8) << 2),
  nop: () => 0x0001,
  addi: (rd, k) => (b(k, 5) << 12) | (rd << 7) | (f(k, 0, 5) << 2) | 1,
  li: (rd, k) => (2 << 13) | (b(k, 5) << 12) | (rd << 7) | (f(k, 0, 5) << 2) | 1,
  addi16sp: (k) => (3 << 13) | (b(k, 9) << 12) | (2 << 7) | (b(k, 4) << 6) | (b(k, 6) << 5) | (f(k, 7, 2) << 3) | (b(k, 5) << 2) | 1,
  lui: (rd, v) => (3 << 13) | (b(v, 5) << 12) | (rd << 7) | (f(v, 0, 5) << 2) | 1,
  srli: (rd, sh) => (4 << 13) | (b(sh, 5) << 12) | ((rd - 8) << 7) | (f(sh, 0, 5) << 2) | 1,
  srai: (rd, sh) => (4 << 13) | (b(sh, 5) << 12) | (1 << 10) | ((rd - 8) << 7) | (f(sh, 0, 5) << 2) | 1,
  andi: (rd, k) => (4 << 13) | (b(k, 5) << 12) | (2 << 10) | ((rd - 8) << 7) | (f(k, 0, 5) << 2) | 1,
  ca: (op2, rd, rs2) => (0x23 << 10) | ((rd - 8) << 7) | (op2 << 5) | ((rs2 - 8) << 2) | 1, // sub 0, xor 1, or 2, and 3
  slli: (rd, sh) => (b(sh, 5) << 12) | (rd << 7) | (f(sh, 0, 5) << 2) | 2,
  lwsp: (rd, k) => (2 << 13) | (b(k, 5) << 12) | (rd << 7) | (f(k, 2, 3) << 4) | (f(k, 6, 2) << 2) | 2,
  jr: (rs1) => (8 << 12) | (rs1 << 7) | 2,
  mv: (rd, rs2) => (8 << 12) | (rd << 7) | (rs2 << 2) | 2,
  ebreak: () => 0x9002,
  add: (rd, rs2) => (9 << 12) | (rd << 7) | (rs2 << 2) | 2,
  swsp: (rs2, k) => (6 << 13) | (f(k, 2, 4) << 9) | (f(k, 6, 2) << 7) | (rs2 << 2) | 2,
};
const CA = { sub: 0, xor: 1, or: 2, and: 3 };

// the reaches of the compressed jumps and branches (riscv.h VALID_CJTYPE_IMM, VALID_CBTYPE_IMM)
const cjOk = (k) => (k & 1) === 0 && k >= -2048 && k <= 2046;
const cbOk = (k) => (k & 1) === 0 && k >= -256 && k <= 254;
function cjImm(k) {
  if (!cjOk(k)) throw new Error(`rvc: compressed jump to ${k} bytes away is out of range`);
  return (b(k, 11) << 12) | (b(k, 4) << 11) | (f(k, 8, 2) << 9) | (b(k, 10) << 8) | (b(k, 6) << 7) | (b(k, 7) << 6) | (f(k, 1, 3) << 3) | (b(k, 5) << 2);
}
function cbImm(k) {
  if (!cbOk(k)) throw new Error(`rvc: compressed branch to ${k} bytes away is out of range`);
  return (b(k, 8) << 12) | (f(k, 3, 2) << 10) | (f(k, 6, 2) << 5) | (f(k, 1, 2) << 3) | (b(k, 5) << 2);
}
const cj = (k) => (5 << 13) | cjImm(k) | 1;
const cjal = (k) => (1 << 13) | cjImm(k) | 1;
const cbeqz = (rs1, k) => (6 << 13) | cbImm(k) | ((rs1 - 8) << 7) | 1;
const cbnez = (rs1, k) => (7 << 13) | cbImm(k) | ((rs1 - 8) << 7) | 1;

// ------------------------------------------------------------------ GNU as's choice, entry by entry
const W = (mi) => [4, ISA.encode(mi)];
const H = (h) => [2, h];

// `lui rd, V` (V the 20-bit field): c.lui when rd is not zero or sp and V is a nonzero 6-bit signed value
const cluiOk = (rd, v) => rd !== 0 && rd !== 2 && ((v > 0 && v < 32) || (v >= 0xfffe0 && v <= 0xfffff));
const lui = (rd, v) => (cluiOk(rd, v) ? H(E.lui(rd, v)) : W({ op: 'lui', rd, imm: v }));

// `addi rd, rs, k`: the table's entries in order
function addi(rd, rs, k) {
  if (isC(rd) && rs === 2 && k > 0 && k < 1024 && (k & 3) === 0) return H(E.addi4spn(rd, k)); // Ct,Cc,CK
  if (rd !== 0 && rs === rd && k !== 0 && s6(k)) return H(E.addi(rd, k)); // d,CU,Cj
  if (rd === 0 && rs === 0 && k === 0) return H(E.nop()); // d,CU,z (match_c_nop)
  if (rd === 2 && rs === 2 && k !== 0 && (k & 15) === 0 && k >= -512 && k <= 496) return H(E.addi16sp(k)); // Cc,Cc,CL
  if (rs === 0 && rd !== 0 && s6(k)) return H(E.li(rd, k)); // d,Cz,Co
  if (k === 0 && rd !== 0 && rs !== 0) return H(E.mv(rd, rs)); // d,CV,z (match_c_add)
  return W({ op: 'addi', rd, rs1: rs, imm: k });
}

// `li rd, k`: c.lui (d,Cv), c.li (d,Co), addi (d,j), else load_const: lui and/or addi, each assembled as text
function li(rd, k) {
  k |= 0;
  if ((k & 0xfff) === 0 && cluiOk(rd, k >>> 12)) return [H(E.lui(rd, k >>> 12))];
  if (rd !== 0 && s6(k)) return [H(E.li(rd, k))];
  if (ISA.fits12(k)) return [W({ op: 'addi', rd, rs1: 0, imm: k })];
  const { hi, lo } = ISA.split(k);
  const out = [];
  if (hi !== 0) out.push(lui(rd, hi));
  if (lo !== 0 || hi === 0) out.push(addi(rd, hi !== 0 ? rd : 0, lo));
  return out;
}

function rtype(mi) {
  const { op, rd, rs1, rs2 } = mi;
  if (op === 'add') {
    if (rd !== 0 && rs1 === rd && rs2 !== 0) return H(E.add(rd, rs2)); // d,CU,CV
    if (rd !== 0 && rs2 === rd && rs1 !== 0) return H(E.add(rd, rs1)); // d,CV,CU
    if (rd !== 0 && rs1 === 0 && rs2 !== 0) return H(E.mv(rd, rs2)); // d,Cz,CV
  } else if (op === 'sub') {
    if (isC(rd) && rs1 === rd && isC(rs2)) return H(E.ca(CA.sub, rd, rs2)); // Cs,Cw,Ct
  } else if (CA[op] !== undefined) {
    if (isC(rd) && rs1 === rd && isC(rs2)) return H(E.ca(CA[op], rd, rs2)); // Cs,Cw,Ct
    if (isC(rd) && rs2 === rd && isC(rs1)) return H(E.ca(CA[op], rd, rs1)); // Cs,Ct,Cw
  }
  return W(mi);
}

function form(mi) {
  switch (mi.op) {
    case 'li':
      return li(mi.rd, mi.imm);
    case 'mv': // d,CV (match_c_add), else addi rd, rs, 0
      return [mi.rd !== 0 && mi.rs1 !== 0 ? H(E.mv(mi.rd, mi.rs1)) : W({ op: 'addi', rd: mi.rd, rs1: mi.rs1, imm: 0 })];
    case 'lui':
      return [lui(mi.rd, mi.imm & 0xfffff)];
    case 'jr': // d (match_rd_nonzero)
      return [mi.rs1 !== 0 ? H(E.jr(mi.rs1)) : W({ op: 'jalr', rd: 0, rs1: 0, imm: 0 })];
    case 'callr': // printed `jalr ra, 0(rX)`: d,o(s), 32-bit
      return [W({ op: 'jalr', rd: 1, rs1: mi.rs1, imm: 0 })];
    case 'jalr': // printed `jalr rd, imm(rs)`: d,o(s), 32-bit
      return [W({ op: 'jalr', rd: mi.rd, rs1: mi.rs1, imm: mi.imm | 0 })];
    case 'ebreak':
      return [H(E.ebreak())];
  }
  if (ISA.RTYPE[mi.op]) return [rtype(mi)];
  if (ISA.ITYPE[mi.op] !== undefined) {
    const k = mi.imm | 0;
    if (mi.op === 'addi') return [addi(mi.rd, mi.rs1, k)];
    if (mi.op === 'andi' && isC(mi.rd) && mi.rs1 === mi.rd && s6(k)) return [H(E.andi(mi.rd, k))]; // Cs,Cw,Co
    return [W(mi)];
  }
  if (ISA.SHIFTI[mi.op]) {
    const sh = mi.imm & 31;
    if (sh !== 0 && mi.rs1 === mi.rd) {
      if (mi.op === 'slli' && mi.rd !== 0) return [H(E.slli(mi.rd, sh))]; // d,CU,C> (match_slli_as_c_slli)
      if (mi.op === 'srli' && isC(mi.rd)) return [H(E.srli(mi.rd, sh))]; // Cs,Cw,C>
      if (mi.op === 'srai' && isC(mi.rd)) return [H(E.srai(mi.rd, sh))];
    }
    return [W({ ...mi, imm: sh })];
  }
  if (ISA.LOAD[mi.op] !== undefined) {
    const k = mi.imm | 0;
    if (mi.op === 'lw' && (k & 3) === 0 && k >= 0) {
      if (mi.rd !== 0 && mi.rs1 === 2 && k <= 252) return [H(E.lwsp(mi.rd, k))]; // d,Cm(Cc)
      if (isC(mi.rd) && isC(mi.rs1) && k <= 124) return [H(E.lw(mi.rd, mi.rs1, k))]; // Ct,Ck(Cs)
    }
    return [W(mi)];
  }
  if (ISA.STORE[mi.op] !== undefined) {
    const k = mi.imm | 0;
    if (mi.op === 'sw' && (k & 3) === 0 && k >= 0) {
      if (mi.rs1 === 2 && k <= 252) return [H(E.swsp(mi.rs2, k))]; // CV,CM(Cc)
      if (isC(mi.rs2) && isC(mi.rs1) && k <= 124) return [H(E.sw(mi.rs2, mi.rs1, k))]; // Ct,Ck(Cs)
    }
    return [W(mi)];
  }
  throw new Error(`rvc: ${mi.op}`);
}

// the same with `.option norvc` (GBRV-004 Stage 3's encoding)
function formNorvc(mi) {
  switch (mi.op) {
    case 'li': {
      const k = mi.imm | 0;
      if (ISA.fits12(k)) return [W({ op: 'addi', rd: mi.rd, rs1: 0, imm: k })];
      const { hi, lo } = ISA.split(k);
      return lo ? [W({ op: 'lui', rd: mi.rd, imm: hi }), W({ op: 'addi', rd: mi.rd, rs1: mi.rd, imm: lo })] : [W({ op: 'lui', rd: mi.rd, imm: hi })];
    }
    case 'mv':
      return [W({ op: 'addi', rd: mi.rd, rs1: mi.rs1, imm: 0 })];
    case 'lui':
      return [W({ op: 'lui', rd: mi.rd, imm: mi.imm & 0xfffff })];
    case 'jr':
      return [W({ op: 'jalr', rd: 0, rs1: mi.rs1, imm: 0 })];
    case 'callr':
      return [W({ op: 'jalr', rd: 1, rs1: mi.rs1, imm: 0 })];
    case 'jalr':
      return [W({ op: 'jalr', rd: mi.rd, rs1: mi.rs1, imm: mi.imm | 0 })];
    case 'ebreak':
      return [W({ op: 'ebreak' })];
  }
  if (ISA.RTYPE[mi.op] || ISA.ITYPE[mi.op] !== undefined || ISA.LOAD[mi.op] !== undefined || ISA.STORE[mi.op] !== undefined) return [W(mi)];
  if (ISA.SHIFTI[mi.op]) return [W({ ...mi, imm: mi.imm & 31 })];
  throw new Error(`rvc: ${mi.op}`);
}

module.exports = { form, formNorvc, cj, cjal, cbeqz, cbnez, cjOk, cbOk, isC, E };
