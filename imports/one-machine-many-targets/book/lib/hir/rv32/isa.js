'use strict';
// RV32IM for the book's backend: register numbers, the encodings of the
// instructions the backend emits, and the calling convention it follows (the
// standard ilp32 one, which the interpreter of §P.5 checks at every call).
const R = {
  zero: 0,
  ra: 1,
  sp: 2,
  gp: 3,
  tp: 4,
  t0: 5,
  t1: 6,
  t2: 7,
  s0: 8,
  s1: 9,
  a0: 10,
  a1: 11,
  a2: 12,
  a3: 13,
  a4: 14,
  a5: 15,
  a6: 16,
  a7: 17,
  s2: 18,
  s3: 19,
  s4: 20,
  s5: 21,
  s6: 22,
  s7: 23,
  s8: 24,
  s9: 25,
  s10: 26,
  s11: 27,
  t3: 28,
  t4: 29,
  t5: 30,
  t6: 31,
};
const NAME = Object.fromEntries(Object.entries(R).map(([k, v]) => [v, k]));
const ARGS = [10, 11, 12, 13, 14, 15, 16, 17];
// what the allocator may give a value: t0-t3 if it is not live across a call,
// s0-s11 in any case. a0-a7 carry arguments and results only, so moving
// arguments into them never overwrites a value; t4-t6 are the rewriter's
// scratch registers. gp and tp are left alone: the convention says a callee
// keeps them.
const CALLER = [5, 6, 7, 28],
  CALLEE = [8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27];
const SCRATCH = [29, 30, 31];
const CLOBBERED = [1, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16, 17, 28, 29, 30, 31];

const fits12 = (k) => (k | 0) >= -2048 && (k | 0) <= 2047;
// the two halves of a 32-bit constant for lui + addi: hi << 12 plus a
// sign-extended lo
function split(k) {
  k |= 0;
  const lo = (k << 20) >> 20,
    hi = ((k - lo) >>> 12) & 0xfffff;
  return { hi, lo };
}

// ------------------------------------------------------------------ encodings
const r = (f7, rs2, rs1, f3, rd, op) =>
  ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const i = (imm, rs1, f3, rd, op) =>
  (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const s = (imm, rs2, rs1, f3, op) =>
  ((((imm >> 5) & 0x7f) << 25) |
    (rs2 << 20) |
    (rs1 << 15) |
    (f3 << 12) |
    ((imm & 0x1f) << 7) |
    op) >>>
  0;
// a branch reaches 4 KiB either way, a jal 1 MiB: a target beyond is an error,
// not a wrong jump
const reach = (imm, bits, what) => {
  if (imm < -(2 ** (bits - 1)) || imm >= 2 ** (bits - 1))
    throw new Error(`${what} to ${imm} bytes away is out of range`);
  return imm;
};
const b = (imm0, rs2, rs1, f3, imm = reach(imm0, 13, 'branch')) =>
  ((((imm >> 12) & 1) << 31) |
    (((imm >> 5) & 0x3f) << 25) |
    (rs2 << 20) |
    (rs1 << 15) |
    (f3 << 12) |
    (((imm >> 1) & 0xf) << 8) |
    (((imm >> 11) & 1) << 7) |
    0x63) >>>
  0;
const u = (imm20, rd, op) => (((imm20 & 0xfffff) << 12) | (rd << 7) | op) >>> 0;
const j = (imm0, rd, imm = reach(imm0, 21, 'jal')) =>
  ((((imm >> 20) & 1) << 31) |
    (((imm >> 1) & 0x3ff) << 21) |
    (((imm >> 11) & 1) << 20) |
    (((imm >> 12) & 0xff) << 12) |
    (rd << 7) |
    0x6f) >>>
  0;

const RTYPE = {
  add: [0, 0],
  sub: [0x20, 0],
  sll: [0, 1],
  slt: [0, 2],
  sltu: [0, 3],
  xor: [0, 4],
  srl: [0, 5],
  sra: [0x20, 5],
  or: [0, 6],
  and: [0, 7],
  mul: [1, 0],
  divu: [1, 5],
  remu: [1, 7],
};
const ITYPE = { addi: 0, slti: 2, sltiu: 3, xori: 4, ori: 6, andi: 7 };
const SHIFTI = { slli: [0, 1], srli: [0, 5], srai: [0x20, 5] };
const LOAD = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 };
const STORE = { sb: 0, sh: 1, sw: 2 };
const BRANCH = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };
const INVERT = {
  beq: 'bne',
  bne: 'beq',
  blt: 'bge',
  bge: 'blt',
  bltu: 'bgeu',
  bgeu: 'bltu',
};

// one machine instruction, all operands resolved: { op, rd, rs1, rs2, imm }
function encode(m) {
  if (RTYPE[m.op]) {
    const [f7, f3] = RTYPE[m.op];
    return r(f7, m.rs2, m.rs1, f3, m.rd, 0x33);
  }
  if (ITYPE[m.op] !== undefined)
    return i(m.imm, m.rs1, ITYPE[m.op], m.rd, 0x13);
  if (SHIFTI[m.op]) {
    const [f7, f3] = SHIFTI[m.op];
    return i((f7 << 5) | (m.imm & 31), m.rs1, f3, m.rd, 0x13);
  }
  if (LOAD[m.op] !== undefined) return i(m.imm, m.rs1, LOAD[m.op], m.rd, 0x03);
  if (STORE[m.op] !== undefined)
    return s(m.imm, m.rs2, m.rs1, STORE[m.op], 0x23);
  if (BRANCH[m.op] !== undefined) return b(m.imm, m.rs2, m.rs1, BRANCH[m.op]);
  switch (m.op) {
    case 'lui':
      return u(m.imm, m.rd, 0x37);
    case 'auipc':
      return u(m.imm, m.rd, 0x17);
    case 'jal':
      return j(m.imm, m.rd);
    case 'jalr':
      return i(m.imm, m.rs1, 0, m.rd, 0x67);
    case 'ebreak':
      return 0x00100073;
  }
  throw new Error(`encode: ${m.op}`);
}

module.exports = {
  R,
  NAME,
  ARGS,
  CALLER,
  CALLEE,
  SCRATCH,
  CLOBBERED,
  fits12,
  split,
  encode,
  BRANCH,
  INVERT,
  LOAD,
  STORE,
  RTYPE,
  ITYPE,
  SHIFTI,
};
