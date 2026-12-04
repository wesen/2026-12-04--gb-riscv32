/* gb_interp.c — the SM83 interpreter. Its cases are generated from recomp/sm83.js (gen/interp_ops.inc), the same
 * table the recompiler instantiates, so the two engines cannot disagree about what an instruction does.
 * The registers live in locals while it runs and go back to gb_t when it stops. */
#include "gb_cpu.h"

#define LOAD_REGS()                                                                                  \
  uint8_t A = g->a, B = g->b, C = g->c, D = g->d, E = g->e, H = g->h, L = g->l;                       \
  uint8_t FZ = g->fz, FN = g->fn, FH = g->fh, FC = g->fc;                                            \
  uint16_t SP = g->sp
#define STORE_REGS()                                                                                 \
  do {                                                                                               \
    g->a = A; g->b = B; g->c = C; g->d = D; g->e = E; g->h = H; g->l = L;                            \
    g->fz = FZ; g->fn = FN; g->fh = FH; g->fc = FC; g->sp = SP;                                      \
  } while (0)

/* Runs instructions until one transfers control (or HALTs, or is EI), the time reaches horizon, a write asks
 * to resync, or max instructions have run. */
static inline void interp(gb_t *g, uint32_t horizon, uint32_t max) {
  LOAD_REGS();
  uint32_t cyc = g->cyc, c0 = cyc;
  uint16_t pc = g->pc, npc;
  uint32_t n = 0;
  for (;;) {
    uint8_t op = gb_peek(g, pc);
    int ends = 0;
#ifdef GB_PROFILE
    if (g->on_insn) g->on_insn(g, pc);
#endif
    switch (op) {
#include "gen/interp_ops.inc"
    }
    pc = npc;
    n++;
    if (ends || g->resync || !BEFORE(cyc, horizon) || n >= max) break;
  }
  STORE_REGS();
  g->pc = pc;
  g->cyc = cyc;
  g->stats.interp_insns += n;
  g->stats.interp_cycles += cyc - c0;
}

/* GBRV-004 A3 (see gb_interp_run): kept out of line so that the interpreter's entry stays small; called only for a PC in
 * HRAM. Returns 1 if it ran the routine. */
__attribute__((noinline)) static int dma_routine_step(gb_t *g, uint32_t horizon, uint16_t pc0) {
  const uint8_t *r = &g->hram[pc0 - 0xff80];
  uint32_t pre = 0;
  uint8_t page = g->a;
  if (r[0] == 0x3e && r[2] == 0xe0) { page = r[1]; pre = 8; r += 2; } /* LD A,page first */
  if (r[0] == 0xe0 && r[1] == 0x46 && r[2] == 0x3e && r[4] == 0x3d && r[5] == 0x20 && r[6] == 0xfd && r[7] == 0xc9) {
    uint32_t passes = r[3] ? r[3] : 256u, total = pre + 16 * passes + 32, t0 = g->cyc;
    if (!BEFORE(horizon, t0 + total)) {
      gb_write8(g, 0xff46, page, t0 + pre + 8);
      uint16_t sp = g->sp;
      uint32_t tr = t0 + pre + 16 * passes + 16; /* RET's first cycle */
      uint8_t lo = gb_read8(g, sp, tr + 4);
      uint8_t hi = gb_read8(g, (uint16_t)(sp + 1), tr + 8);
      g->sp = (uint16_t)(sp + 2);
      g->pc = (uint16_t)((hi << 8) | lo);
      g->a = 0; /* the last DEC A: Z, N, no half-borrow (A was 1); C unchanged */
      g->fz = 1;
      g->fn = 1;
      g->fh = 0;
      g->cyc = t0 + total;
      g->stats.interp_insns += (pre ? 4 : 3) + 2 * passes;
      g->stats.interp_cycles += total;
      return 1;
    }
  }
  return 0;
}

void gb_interp_run(gb_t *g, uint32_t horizon) {
  /* GBRV-004 A3: the OAM DMA routine nearly every game copies into HRAM (the CPU may only run from HRAM during the
   * DMA; Pan Docs, "OAM DMA"), [LD A,page] / LDH [$46],A / LD A,n / DEC A / JR NZ,-3 / RET, as one step when it ends
   * by the horizon. All three of our games use the form with the leading LD A,page. The step makes the interpreter's
   * accesses at the interpreter's times (recomp/sm83.js: LD A,n8 takes 8; LDH writes at +8 and takes 12; a pass is
   * DEC 4 + JR 12, the last JR 8; RET reads the stack at +4 and +8 and takes 16). With the prefix's p = 8 or 0 T-cycles
   * and P passes, the DMA write is at p+8, the pops at p+16P+20 and p+16P+24, and the routine takes p+16P+32 T-cycles.
   * Nothing else can happen before the horizon, so the dispatcher's round trips (one per JR and RET) changed nothing. */
  uint16_t pc0 = g->pc;
  if (pc0 >= 0xff80 && pc0 <= 0xfff5
#ifdef GB_PROFILE
      && !g->on_insn
#endif
      && dma_routine_step(g, horizon, pc0))
    return;
  /* OAM DMA's wait loop, DEC A / JR NZ,-3, run from RAM by nearly every game (the book's §13.4 "hypersimulation"):
   * the dispatcher would call us once per pass, 16 T-cycles each, with nothing else able to happen before the
   * horizon. Do the taken passes whose DEC ends before the horizon at once; the last pass (A = 1) and any pass
   * that reaches the horizon are left to the interpreter, so the instruction boundaries the dispatcher sees at or
   * after the horizon are the ones it would have seen. */
  uint16_t pc = g->pc;
  if (pc >= 0x8000 && gb_peek(g, pc) == 0x3d && gb_peek(g, (uint16_t)(pc + 1)) == 0x20 &&
      gb_peek(g, (uint16_t)(pc + 2)) == 0xfd
#ifdef GB_PROFILE
      && !g->on_insn
#endif
  ) {
    uint32_t passes = g->a ? g->a : 256u; /* DECs until A is 0 */
    uint32_t room = horizon - g->cyc;     /* > 0: the dispatcher calls us only before the horizon */
    if (passes > 1 && BEFORE(g->cyc, horizon) && room > 4) {
      uint32_t k = (room - 5) / 16 + 1; /* pass j's DEC ends at cyc + 16 (j - 1) + 4, which must be < horizon */
      if (k > passes - 1) k = passes - 1;
      uint8_t a = (uint8_t)(g->a - k);
      g->a = a;
      g->fz = 0; /* a >= 1 */
      g->fn = 1;
      g->fh = (uint8_t)((a & 0x0f) == 0x0f); /* as DEC8: the last DEC's half-borrow */
      g->cyc += 16 * k;
      g->stats.interp_insns += 2 * k;
      g->stats.interp_cycles += 16 * k;
      return; /* PC stays at the DEC */
    }
  }
  interp(g, horizon, 0xffffffffu);
}

void gb_interp_one(gb_t *g) { interp(g, g->cyc + GB_NEVER, 1); }
