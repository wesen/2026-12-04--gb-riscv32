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

void gb_interp_run(gb_t *g, uint32_t horizon) {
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
