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

void gb_interp_run(gb_t *g, uint32_t horizon) { interp(g, horizon, 0xffffffffu); }

void gb_interp_one(gb_t *g) { interp(g, g->cyc + GB_NEVER, 1); }
