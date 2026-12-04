// rvc.js — the RISC-V C extension for RV32 (RV32C with the F forms): expand one 16-bit instruction to the 32-bit
// instruction it stands for, so the executor decodes and executes one instruction set. Returns 0 for an encoding the
// model does not implement (RV32DC loads/stores, reserved encodings); the executor then faults.
// Reference: The RISC-V Instruction Set Manual, Volume I, chapter "C" (Compressed Instructions), RVC opcode map.
"use strict";

const R = (f7, rs2, rs1, f3, rd, op) => ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) | 0;
const I = (imm, rs1, f3, rd, op) => (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) | 0;
const S = (imm, rs2, rs1, f3, op) =>
    ((((imm >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 0x1f) << 7) | op) | 0;
const B = (imm, rs2, rs1, f3) =>
    ((((imm >> 12) & 1) << 31) | (((imm >> 5) & 0x3f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) |
     (((imm >> 1) & 0xf) << 8) | (((imm >> 11) & 1) << 7) | 0x63) | 0;
const U = (imm, rd, op) => ((imm & 0xfffff000) | (rd << 7) | op) | 0;
const J = (imm, rd) =>
    ((((imm >> 20) & 1) << 31) | (((imm >> 1) & 0x3ff) << 21) | (((imm >> 11) & 1) << 20) |
     (((imm >> 12) & 0xff) << 12) | (rd << 7) | 0x6f) | 0;

const sext = (v, bits) => (v << (32 - bits)) >> (32 - bits);
const bit = (i, n) => (i >>> n) & 1;

// c.j / c.jal offset: imm[11|4|9:8|10|6|7|3:1|5] = inst[12:2]
function cjOffset(i) {
    const v = (bit(i, 12) << 11) | (bit(i, 11) << 4) | (((i >>> 9) & 3) << 8) | (bit(i, 8) << 10) |
        (bit(i, 7) << 6) | (bit(i, 6) << 7) | (((i >>> 3) & 7) << 1) | (bit(i, 2) << 5);
    return sext(v, 12);
}
// c.beqz / c.bnez offset: imm[8|4:3] = inst[12:10], imm[7:6|2:1|5] = inst[6:2]
function cbOffset(i) {
    const v = (bit(i, 12) << 8) | (((i >>> 10) & 3) << 3) | (((i >>> 5) & 3) << 6) | (((i >>> 3) & 3) << 1) |
        (bit(i, 2) << 5);
    return sext(v, 9);
}

function expand(i) {
    const op = i & 3, f3 = (i >>> 13) & 7;
    const rdp = 8 + ((i >>> 2) & 7), rs1p = 8 + ((i >>> 7) & 7); // rd'/rs2' at [4:2], rs1'/rd' at [9:7]
    const rd = (i >>> 7) & 31, rs2 = (i >>> 2) & 31;
    if (op === 0) {
        // c.lw/c.sw/c.flw/c.fsw offset: uimm[5:3] = inst[12:10], uimm[2] = inst[6], uimm[6] = inst[5]
        const off = (((i >>> 10) & 7) << 3) | (bit(i, 6) << 2) | (bit(i, 5) << 6);
        switch (f3) {
        case 0: { // c.addi4spn: nzuimm[5:4|9:6|2|3] = inst[12:5]
            const imm = (((i >>> 11) & 3) << 4) | (((i >>> 7) & 15) << 6) | (bit(i, 6) << 2) | (bit(i, 5) << 3);
            return imm === 0 ? 0 : I(imm, 2, 0, rdp, 0x13);
        }
        case 2: return I(off, rs1p, 2, rdp, 0x03);           // c.lw
        case 3: return I(off, rs1p, 2, rdp, 0x07);           // c.flw
        case 6: return S(off, rdp, rs1p, 2, 0x23);           // c.sw
        case 7: return S(off, rdp, rs1p, 2, 0x27);           // c.fsw
        default: return 0;                                   // c.fld, c.fsd, reserved
        }
    }
    if (op === 1) {
        const imm6 = sext((bit(i, 12) << 5) | ((i >>> 2) & 31), 6);
        switch (f3) {
        case 0: return I(imm6, rd, 0, rd, 0x13);             // c.addi (c.nop)
        case 1: return J(cjOffset(i), 1);                    // c.jal
        case 2: return I(imm6, 0, 0, rd, 0x13);              // c.li
        case 3:
            if (rd === 2) {                                  // c.addi16sp: nzimm[9|4|6|8:7|5]
                const v = sext((bit(i, 12) << 9) | (bit(i, 6) << 4) | (bit(i, 5) << 6) | (((i >>> 3) & 3) << 7) |
                    (bit(i, 2) << 5), 10);
                return v === 0 ? 0 : I(v, 2, 0, 2, 0x13);
            }
            if (imm6 === 0) return 0;
            return U(imm6 << 12, rd, 0x37);                  // c.lui
        case 4: {
            const f2 = (i >>> 10) & 3, shamt = ((i >>> 2) & 31) | (bit(i, 12) << 5);
            if (f2 === 0) return shamt & 32 ? 0 : I(shamt, rs1p, 5, rs1p, 0x13);            // c.srli
            if (f2 === 1) return shamt & 32 ? 0 : I(0x400 | shamt, rs1p, 5, rs1p, 0x13);    // c.srai
            if (f2 === 2) return I(imm6, rs1p, 7, rs1p, 0x13);                              // c.andi
            if (bit(i, 12)) return 0;                                                       // c.subw etc. (RV64)
            const f = (i >>> 5) & 3, rs2p = rdp;
            if (f === 0) return R(0x20, rs2p, rs1p, 0, rs1p, 0x33);                         // c.sub
            if (f === 1) return R(0, rs2p, rs1p, 4, rs1p, 0x33);                            // c.xor
            if (f === 2) return R(0, rs2p, rs1p, 6, rs1p, 0x33);                            // c.or
            return R(0, rs2p, rs1p, 7, rs1p, 0x33);                                         // c.and
        }
        case 5: return J(cjOffset(i), 0);                    // c.j
        case 6: return B(cbOffset(i), 0, rs1p, 0);           // c.beqz
        default: return B(cbOffset(i), 0, rs1p, 1);          // c.bnez
        }
    }
    if (op === 2) {
        switch (f3) {
        case 0: {                                            // c.slli
            const shamt = rs2 | (bit(i, 12) << 5);
            return shamt & 32 ? 0 : I(shamt, rd, 1, rd, 0x13);
        }
        case 2: case 3: {                                    // c.lwsp, c.flwsp: uimm[5] = inst[12], [4:2] = [6:4], [7:6] = [3:2]
            const off = (bit(i, 12) << 5) | (((i >>> 4) & 7) << 2) | (((i >>> 2) & 3) << 6);
            if (f3 === 2 && rd === 0) return 0;
            return I(off, 2, 2, rd, f3 === 2 ? 0x03 : 0x07);
        }
        case 4:
            if (!bit(i, 12)) {
                if (rs2 === 0) return rd === 0 ? 0 : I(0, rd, 0, 0, 0x67);     // c.jr
                return R(0, rs2, 0, 0, rd, 0x33);                               // c.mv
            }
            if (rs2 === 0) return rd === 0 ? 0x00100073 : I(0, rd, 0, 1, 0x67); // c.ebreak, c.jalr
            return R(0, rs2, rd, 0, rd, 0x33);                                  // c.add
        case 6: case 7: {                                    // c.swsp, c.fswsp: uimm[5:2] = inst[12:9], [7:6] = [8:7]
            const off = (((i >>> 9) & 15) << 2) | (((i >>> 7) & 3) << 6);
            return S(off, rs2, 2, 2, f3 === 6 ? 0x23 : 0x27);
        }
        default: return 0;                                   // c.fldsp, c.fsdsp
        }
    }
    return 0; // op 3 is not compressed
}

module.exports = { expand };
