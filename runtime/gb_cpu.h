/* gb_cpu.h — the SM83 instruction semantics as C macros over local variables.
 *
 * Both engines include this file: the interpreter (gb_interp.c, its cases generated into gen/interp_ops.inc)
 * and every recompiled block (generated per game). recomp/sm83.js writes each instruction once, as a C snippet
 * using these macros; the interpreter fills the operands from memory, a block fills them with constants.
 *
 * The locals a snippet may use:
 *   g                 gb_t *
 *   A B C D E H L     uint8_t registers
 *   SP                uint16_t
 *   FZ FN FH FC       uint8_t flags, each 0 or 1
 *   cyc               uint32_t, the time; TICK(n) advances it, and RD/WR pass it to the bus
 *   npc               uint16_t, the next PC (preset to the fall-through address; control transfers set it)
 */
#ifndef GB_CPU_H
#define GB_CPU_H
#include "gb.h"

#define TICK(n) (cyc += (uint32_t)(n))
#ifdef GB_TEST_BUS
/* Test builds only (tests/cpu/cpu_vectors.c, `make cpu-test`): every data access goes through hooks the test
 * defines, so it can log the address, value and time of each one. Normal builds never define GB_TEST_BUS. */
uint8_t gb_test_rd(gb_t *g, uint16_t a, uint32_t cyc);
void gb_test_wr(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc);
#define RD(ad) gb_test_rd(g, (uint16_t)(ad), cyc)
#define WR(ad, v) gb_test_wr(g, (uint16_t)(ad), (uint8_t)(v), cyc)
#else
#define RD(ad) gb_read8(g, (uint16_t)(ad), cyc)
#define WR(ad, v) gb_write8(g, (uint16_t)(ad), (uint8_t)(v), cyc)
#endif

#define BC ((uint16_t)((B << 8) | C))
#define DE ((uint16_t)((D << 8) | E))
#define HL ((uint16_t)((H << 8) | L))
#define SET_BC(v) do { uint16_t v_ = (uint16_t)(v); B = (uint8_t)(v_ >> 8); C = (uint8_t)v_; } while (0)
#define SET_DE(v) do { uint16_t v_ = (uint16_t)(v); D = (uint8_t)(v_ >> 8); E = (uint8_t)v_; } while (0)
#define SET_HL(v) do { uint16_t v_ = (uint16_t)(v); H = (uint8_t)(v_ >> 8); L = (uint8_t)v_; } while (0)
#define F_BYTE ((uint8_t)((FZ << 7) | (FN << 6) | (FH << 5) | (FC << 4)))
#define SET_F(v) do { uint8_t f_ = (uint8_t)(v); FZ = (f_ >> 7) & 1; FN = (f_ >> 6) & 1; FH = (f_ >> 5) & 1; FC = (f_ >> 4) & 1; } while (0)

/* ---- 8-bit arithmetic on A */
#define ADD8(v) do { uint8_t v_ = (uint8_t)(v); unsigned r_ = (unsigned)A + v_; \
    FH = ((A & 0xf) + (v_ & 0xf)) > 0xf; FC = r_ > 0xff; A = (uint8_t)r_; FZ = A == 0; FN = 0; } while (0)
#define ADC8(v) do { uint8_t v_ = (uint8_t)(v); unsigned r_ = (unsigned)A + v_ + FC; \
    FH = ((A & 0xf) + (v_ & 0xf) + FC) > 0xf; FC = r_ > 0xff; A = (uint8_t)r_; FZ = A == 0; FN = 0; } while (0)
#define SUB8(v) do { uint8_t v_ = (uint8_t)(v); FH = (A & 0xf) < (v_ & 0xf); FC = A < v_; \
    A = (uint8_t)(A - v_); FZ = A == 0; FN = 1; } while (0)
#define SBC8(v) do { uint8_t v_ = (uint8_t)(v); int r_ = (int)A - v_ - FC; \
    FH = ((int)(A & 0xf) - (v_ & 0xf) - FC) < 0; FC = r_ < 0; A = (uint8_t)r_; FZ = A == 0; FN = 1; } while (0)
#define AND8(v) do { A &= (uint8_t)(v); FZ = A == 0; FN = 0; FH = 1; FC = 0; } while (0)
#define XOR8(v) do { A ^= (uint8_t)(v); FZ = A == 0; FN = 0; FH = 0; FC = 0; } while (0)
#define OR8(v) do { A |= (uint8_t)(v); FZ = A == 0; FN = 0; FH = 0; FC = 0; } while (0)
#define CP8(v) do { uint8_t v_ = (uint8_t)(v); FZ = A == v_; FN = 1; FH = (A & 0xf) < (v_ & 0xf); FC = A < v_; } while (0)
#define INC8(r) do { r = (uint8_t)(r + 1); FZ = r == 0; FN = 0; FH = (r & 0xf) == 0; } while (0)
#define DEC8(r) do { r = (uint8_t)(r - 1); FZ = r == 0; FN = 1; FH = (r & 0xf) == 0xf; } while (0)

/* ---- 16-bit arithmetic */
#define ADDHL(v) do { unsigned h_ = HL, v_ = (uint16_t)(v), r_ = h_ + v_; FN = 0; \
    FH = ((h_ & 0xfff) + (v_ & 0xfff)) > 0xfff; FC = r_ > 0xffff; SET_HL(r_); } while (0)
/* SP + e8: the flags come from the low byte, as unsigned */
#define SPE(e, dst) do { uint8_t e_ = (uint8_t)(e); FZ = 0; FN = 0; \
    FH = ((SP & 0xf) + (e_ & 0xf)) > 0xf; FC = ((SP & 0xff) + e_) > 0xff; \
    dst = (uint16_t)(SP + (int8_t)e_); } while (0)

/* ---- the accumulator's own operations */
#define DAA() do { int a_ = A; \
    if (!FN) { if (FC || a_ > 0x99) { a_ += 0x60; FC = 1; } if (FH || (a_ & 0x0f) > 0x09) a_ += 0x06; } \
    else { if (FC) a_ -= 0x60; if (FH) a_ -= 0x06; } \
    A = (uint8_t)a_; FZ = A == 0; FH = 0; } while (0)
#define CPL() do { A = (uint8_t)~A; FN = 1; FH = 1; } while (0)
#define SCF() do { FN = 0; FH = 0; FC = 1; } while (0)
#define CCF() do { FN = 0; FH = 0; FC = !FC; } while (0)
#define RLCA() do { FC = A >> 7; A = (uint8_t)((A << 1) | FC); FZ = 0; FN = 0; FH = 0; } while (0)
#define RRCA() do { FC = A & 1; A = (uint8_t)((A >> 1) | (FC << 7)); FZ = 0; FN = 0; FH = 0; } while (0)
#define RLA() do { uint8_t c_ = A >> 7; A = (uint8_t)((A << 1) | FC); FC = c_; FZ = 0; FN = 0; FH = 0; } while (0)
#define RRA() do { uint8_t c_ = A & 1; A = (uint8_t)((A >> 1) | (FC << 7)); FC = c_; FZ = 0; FN = 0; FH = 0; } while (0)

/* ---- CB-prefixed rotates, shifts and bits, on an lvalue */
#define RLC(r) do { FC = (r) >> 7; r = (uint8_t)(((r) << 1) | FC); FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define RRC(r) do { FC = (r) & 1; r = (uint8_t)(((r) >> 1) | (FC << 7)); FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define RL(r) do { uint8_t c_ = (r) >> 7; r = (uint8_t)(((r) << 1) | FC); FC = c_; FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define RR(r) do { uint8_t c_ = (r) & 1; r = (uint8_t)(((r) >> 1) | (FC << 7)); FC = c_; FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define SLA(r) do { FC = (r) >> 7; r = (uint8_t)((r) << 1); FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define SRA(r) do { FC = (r) & 1; r = (uint8_t)(((r) >> 1) | ((r) & 0x80)); FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define SWAP(r) do { r = (uint8_t)(((r) << 4) | ((r) >> 4)); FZ = (r) == 0; FN = 0; FH = 0; FC = 0; } while (0)
#define SRL(r) do { FC = (r) & 1; r = (uint8_t)((r) >> 1); FZ = (r) == 0; FN = 0; FH = 0; } while (0)
#define BIT(n, v) do { FZ = !(((v) >> (n)) & 1); FN = 0; FH = 1; } while (0)

/* ---- the stack: a push writes the high byte first, one M-cycle each */
#define PUSH16(v) do { uint16_t p_ = (uint16_t)(v); SP = (uint16_t)(SP - 1); WR(SP, p_ >> 8); TICK(4); \
    SP = (uint16_t)(SP - 1); WR(SP, p_ & 0xff); TICK(4); } while (0)
#define POP16(dst) do { uint8_t lo_ = RD(SP); SP = (uint16_t)(SP + 1); TICK(4); \
    uint8_t hi_ = RD(SP); SP = (uint16_t)(SP + 1); TICK(4); dst = (uint16_t)((hi_ << 8) | lo_); } while (0)

#endif
