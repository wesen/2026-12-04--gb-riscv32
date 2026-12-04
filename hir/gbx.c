/* gbx.c — the C side of the book's Host IR regions (see gbx.h).
 *
 * Why the image's slices make exactly our runtime's state transitions:
 *   - Stop rule. The image runs a block only if T + max <= horizon and stops when T >= horizon (the book's
 *     regionFunction and probe), which is gb_run.c's rule with time in M-cycles. The horizon handed over is
 *     (g->horizon - g->cyc) / 4; a slice is tried only when that is a whole number of M-cycles.
 *   - Writes. The book ends a block after any store to a device address (lib/sem/specialize.js), and after a
 *     write that set g->resync the glue makes the horizon 0, so the slice stops at the same instruction boundary
 *     where our interpreter and our compiled blocks stop (gb_interp.c, recomp/emit.js).
 *   - Access times. The book's spec and our CPU agree on the M-cycle of every bus access (GBRV-001 CPU oracle);
 *     an access at slice M-cycle t is ours at base + 4 t.
 *   - Everything else (events, HALT, STOP, EI's delay, interrupt dispatch, code no block holds) runs in C: the
 *     image returns instead of stepping an instruction itself, and no block holds HALT, STOP or an illegal opcode.
 */
#include "gbx.h"

#include <string.h>

gbx_stats gbx_stat;

static gb_t *G_;
static const gbx_program *P_;
static uint32_t base_; /* g->cyc when the slice began: the image's T counts M-cycles from here */

/* what a device access may have changed, handed back to the image (the book's host.js after()) */
static void after(void) {
  gb_t *g = G_;
  const gbx_program *p = P_;
  p->ints[0] = g->hram[0x7f];
  p->ints[1] = g->if_;
  *p->bank = g->rom_bank % g->rom_banks;
  if (g->resync) *p->horizon = 0; /* stop after this instruction, as our interpreter does */
}

uint32_t gbx_dev_rd(uint32_t a, uint32_t t) {
  uint8_t v = gb_read8(G_, (uint16_t)a, base_ + 4 * t);
  after();
  return v;
}

void gbx_dev_wr(uint32_t a, uint32_t v, uint32_t t) {
  gb_write8(G_, (uint16_t)a, (uint8_t)v, base_ + 4 * t);
  after();
}

void gbx_attach(gb_t *g, const gbx_program *p) {
  static const gbx_program *inited;
  if (inited != p) {
    if (p->init) p->init();
    inited = p;
  }
  uint8_t *w = p->ram + 0x4000;
  if (g->rmap[0xc0] == w) return;
  /* WRAM lives in the image's RAM from now on: the runtime reaches it only through these pages (gb_core.c map_all;
   * OAM DMA copies through rmap), and the image through its own addresses. Copy it from where it lives now: g->wram
   * after gb_init/gb_reset, or another image's RAM when the firmware switches images mid-game (both 8 KB contiguous). */
  memmove(w, g->rmap[0xc0], 0x2000);
  for (int pg = 0xc0; pg < 0xe0; pg++) g->rmap[pg] = g->wmap[pg] = w + (pg - 0xc0) * 256;
  for (int pg = 0xe0; pg < 0xfe; pg++) g->rmap[pg] = g->wmap[pg] = w + (pg - 0xe0) * 256;
}

/* One slice of the image. Returns 1 if it ran anything. */
static int slice(gb_t *g, const gbx_program *p) {
  uint32_t room = g->horizon - g->cyc; /* > 0 */
  if (room & 3) return 0;              /* the horizon must be a whole M-cycle away for the stop rule to agree */
  if (g->rom0_bank != 0) return 0;     /* the image reads bank 0 at 0x0000-0x3FFF (MBC1 mode 1 on large ROMs) */
  uint8_t *st = p->st;
  st[GBX_A] = g->a; st[GBX_B] = g->b; st[GBX_C] = g->c; st[GBX_D] = g->d;
  st[GBX_E] = g->e; st[GBX_H] = g->h; st[GBX_L] = g->l;
  st[GBX_FZ] = g->fz; st[GBX_FN] = g->fn; st[GBX_FH] = g->fh; st[GBX_FC] = g->fc;
  st[GBX_IME] = g->ime; st[GBX_EIP] = g->ei_pending; st[GBX_MODE] = 0; st[GBX_HBUG] = 0;
  st[GBX_SP] = (uint8_t)g->sp; st[GBX_SP + 1] = (uint8_t)(g->sp >> 8);
  st[GBX_PC] = (uint8_t)g->pc; st[GBX_PC + 1] = (uint8_t)(g->pc >> 8);
  p->ints[0] = g->hram[0x7f];
  p->ints[1] = g->if_;
  *p->T = 0;
  *p->horizon = room >> 2;
  *p->bank = g->rom_bank % g->rom_banks;
  memcpy(p->ram + 0x7f80, g->hram, 0x7f); /* HRAM; IE stays in g->hram[0x7f] (the image reaches it by dev_rd/wr) */
  G_ = g;
  P_ = p;
  base_ = g->cyc;
  g->resync = 0;
  uint32_t t = p->run();
  gbx_stat.slices++;
  if (!t) {
    gbx_stat.empty++;
    return 0;
  }
  memcpy(g->hram, p->ram + 0x7f80, 0x7f);
  g->a = st[GBX_A]; g->b = st[GBX_B]; g->c = st[GBX_C]; g->d = st[GBX_D];
  g->e = st[GBX_E]; g->h = st[GBX_H]; g->l = st[GBX_L];
  g->fz = st[GBX_FZ]; g->fn = st[GBX_FN]; g->fh = st[GBX_FH]; g->fc = st[GBX_FC];
  g->ime = st[GBX_IME]; g->ei_pending = st[GBX_EIP];
  g->sp = (uint16_t)(st[GBX_SP] | st[GBX_SP + 1] << 8);
  g->pc = (uint16_t)(st[GBX_PC] | st[GBX_PC + 1] << 8);
  g->cyc = base_ + 4 * t;
  gbx_stat.mcycles += t;
  g->stats.blocks_run++;
  g->stats.block_cycles += 4 * t;
  return 1;
}

/* The hook form, for a gb_run.c that calls an engine where it would run a compiled block:
 *     if (g->slice && g->slice(g)) { g->resync = 0; continue; }
 * gbx_use() chooses the image (and points the WRAM pages into it); gbx_slice() runs one slice. */
static const gbx_program *current;

void gbx_use(gb_t *g, const gbx_program *p) {
  current = p;
  if (p) gbx_attach(g, p);
}

int gbx_slice(gb_t *g) {
  const gbx_program *p = current;
  if (!p || !BEFORE(g->cyc, g->horizon)) return 0;
  if (g->rmap[0xc0] != p->ram + 0x4000) gbx_attach(g, p); /* after a gb_reset, which maps WRAM to g->wram again */
  return slice(g, p);
}

/* gb_run_frame (gb_run.c) with the image where our compiled blocks would run. Keep in step with gb_run.c. */
int gbx_run_frame(gb_t *g, const gbx_program *p) {
  gbx_attach(g, p);
  uint32_t limit = g->cyc + GB_CYCLES_PER_FRAME;
  g->frame_done = 0;
  for (;;) {
    if (!BEFORE(g->cyc, g->next_event)) {
      gb_service_events(g);
      if (g->frame_done) break;
    }
    if (!BEFORE(g->cyc, limit)) break;
    if (g->stopped) {
      uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
      g->cyc = t;
      continue;
    }
    if (g->halted) {
      if (g->hram[0x7f] & g->if_ & 0x1f) {
        g->halted = 0;
      } else {
        uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
        if (BEFORE(g->cyc, t)) { g->stats.halt_cycles += t - g->cyc; g->cyc = t; }
        continue;
      }
    }
    if (g->ei_pending) {
      gb_interp_one(g);
      if (g->ei_pending) { g->ime = 1; g->ei_pending = 0; }
      g->resync = 0;
      continue;
    }
    if (g->ime && (g->hram[0x7f] & g->if_ & 0x1f)) {
      gb_service_interrupt(g);
      continue;
    }
    g->horizon = BEFORE(limit, g->next_event) ? limit : g->next_event;
    if (slice(g, p)) {
      g->resync = 0;
      continue;
    }
    gb_interp_run(g, g->horizon);
    g->resync = 0;
  }
  gb_apu_run(&g->snd, g->cyc); /* the frame's samples, as in gb_run.c (GBRV-005) */
  return g->frame_done;
}
