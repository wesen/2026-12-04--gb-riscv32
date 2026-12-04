/* 19-ours-optest.c — the differential test of Stage 0's instruction semantics against emit.js (GBRV-004 task B0.3),
 * harness half; 18-ours-optest-gen.js writes the functions and the table, 20-ours-optest.sh builds and runs.
 *
 * For each variant (one instruction with its operand bytes), TRIALS random machine states: run emit.js's function
 * (C) and Stage 0's (ours) from the same state and compare all of it — the registers, the flags, SP, IME and the
 * EI delay, halted/stopped, the time, the returned next PC, WRAM, HRAM (with IE), IF, the 64 KB flat memory behind
 * the page tables, and the slow-path accesses in order (address, value, time).
 *
 * The bus: pages 0x00-0xBF and the WRAM pages are mapped (the code image at 0x0000-0x7FFF, flat memory above it,
 * WRAM and its echo in gb_t); writes below 0x8000 and everything in 0xFE00-0xFFFF go to the slow path, which this
 * file defines: it logs the access, keeps HRAM, IE and IF in gb_t, and answers other reads with a function of the
 * address and the time. Non-PIE: Stage 0 code keeps the gb_t pointer in 32 bits. */
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "gb.h"
#include "optest.h"

static gb_t G;
static uint8_t mem[0x10000];
static uint8_t m_wram[0x2000], m_hram[0x80], m_mem[0x10000];

typedef struct { uint8_t w; uint16_t a; uint8_t v; uint32_t cyc; } acc_t;
static acc_t trace[2][64];
static unsigned ntrace[2], side;

static void log_acc(uint8_t w, uint16_t a, uint8_t v, uint32_t cyc) {
  if (ntrace[side] < 64) trace[side][ntrace[side]] = (acc_t){w, a, v, cyc};
  ntrace[side]++;
}

uint8_t gb_read_slow(gb_t *g, uint16_t a, uint32_t cyc) {
  uint8_t v;
  if (a >= 0xff80) v = g->hram[a - 0xff80];
  else if (a == 0xff0f) v = g->if_;
  else v = (uint8_t)(a * 31u + cyc * 7u + (a >> 8));
  log_acc(0, a, v, cyc);
  return v;
}

void gb_write_slow(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc) {
  if (a >= 0xff80) g->hram[a - 0xff80] = v;
  else if (a == 0xff0f) g->if_ = v;
  log_acc(1, a, v, cyc);
}

static uint64_t rs = 0x123456789abcdefull;
static uint32_t rnd(void) {
  rs ^= rs << 13, rs ^= rs >> 7, rs ^= rs << 17;
  return (uint32_t)(rs >> 16);
}

static void map(void) {
  for (int p = 0; p < 256; p++) G.rmap[p] = 0, G.wmap[p] = 0;
  for (int p = 0x00; p < 0xc0; p++) G.rmap[p] = mem + p * 256;
  for (int p = 0x80; p < 0xc0; p++) G.wmap[p] = mem + p * 256;
  for (int p = 0xc0; p < 0xfe; p++) G.rmap[p] = G.wmap[p] = G.wram + ((p - 0xc0) & 0x1f) * 256;
}

typedef struct {
  uint8_t r[11];
  uint16_t sp;
  uint8_t ime, eip, halted, stopped, if_;
  uint32_t cyc, npc;
} regs_t;

static void get(regs_t *s, uint32_t npc) {
  uint8_t r[11] = {G.a, G.b, G.c, G.d, G.e, G.h, G.l, G.fz, G.fn, G.fh, G.fc};
  memcpy(s->r, r, 11);
  s->sp = G.sp, s->ime = G.ime, s->eip = G.ei_pending, s->halted = G.halted, s->stopped = G.stopped;
  s->if_ = G.if_, s->cyc = G.cyc, s->npc = npc;
}

static void put_random(void) {
  uint8_t *r[7] = {&G.a, &G.b, &G.c, &G.d, &G.e, &G.h, &G.l};
  for (int i = 0; i < 7; i++) *r[i] = (uint8_t)rnd();
  G.fz = rnd() & 1, G.fn = rnd() & 1, G.fh = rnd() & 1, G.fc = rnd() & 1;
  static const uint16_t sps[] = {0xc123, 0xdffe, 0xfffe, 0xff81, 0xff80, 0x8100, 0x0001, 0xfe00, 0xe010};
  G.sp = (rnd() & 1) ? sps[rnd() % 9] : (uint16_t)rnd();
  /* HL, BC, DE often in WRAM or HRAM, otherwise anywhere */
  if (rnd() & 1) G.h = 0xc0 | (rnd() & 0x1f);
  if ((rnd() & 3) == 0) G.h = 0xff;
  G.ime = rnd() & 1, G.ei_pending = rnd() & 1, G.halted = 0, G.stopped = 0;
  G.if_ = (uint8_t)rnd();
  G.cyc = (rnd() & 1) ? rnd() : 0xffffffffu - (rnd() & 63); /* near the wrap too */
}

static int cmp(const optest_op *o, unsigned trial, const regs_t *x, const regs_t *y) {
  static const char *nm[11] = {"A", "B", "C", "D", "E", "H", "L", "FZ", "FN", "FH", "FC"};
  char why[256] = "";
  for (int i = 0; i < 11 && !*why; i++)
    if (x->r[i] != y->r[i]) snprintf(why, sizeof why, "%s C %02x ours %02x", nm[i], x->r[i], y->r[i]);
  if (!*why && x->sp != y->sp) snprintf(why, sizeof why, "SP C %04x ours %04x", x->sp, y->sp);
  if (!*why && (x->ime != y->ime || x->eip != y->eip)) snprintf(why, sizeof why, "IME/EIP C %d/%d ours %d/%d", x->ime, x->eip, y->ime, y->eip);
  if (!*why && (x->halted != y->halted || x->stopped != y->stopped)) snprintf(why, sizeof why, "halted/stopped");
  if (!*why && x->if_ != y->if_) snprintf(why, sizeof why, "IF C %02x ours %02x", x->if_, y->if_);
  if (!*why && x->cyc != y->cyc) snprintf(why, sizeof why, "cyc C %u ours %u", x->cyc, y->cyc);
  if (!*why && x->npc != y->npc) snprintf(why, sizeof why, "npc C %04x ours %x", x->npc, y->npc);
  if (!*why && ntrace[0] != ntrace[1]) snprintf(why, sizeof why, "slow accesses C %u ours %u", ntrace[0], ntrace[1]);
  for (unsigned i = 0; i < ntrace[0] && i < 64 && !*why; i++)
    if (memcmp(&trace[0][i], &trace[1][i], sizeof(acc_t)))
      snprintf(why, sizeof why, "slow access %u: C %c %04x %02x @%u ours %c %04x %02x @%u", i, "RW"[trace[0][i].w], trace[0][i].a,
               trace[0][i].v, trace[0][i].cyc, "RW"[trace[1][i].w], trace[1][i].a, trace[1][i].v, trace[1][i].cyc);
  if (!*why && memcmp(m_wram, G.wram, sizeof m_wram)) snprintf(why, sizeof why, "WRAM");
  if (!*why && memcmp(m_hram, G.hram, sizeof m_hram)) snprintf(why, sizeof why, "HRAM/IE");
  if (!*why && memcmp(m_mem, mem, sizeof mem)) snprintf(why, sizeof why, "memory");
  if (!*why) return 0;
  fprintf(stderr, "MISMATCH %-16s pc %04x bank %d bytes %02x %02x %02x trial %u: %s\n", o->mn, o->pc, o->bank, o->bytes[0],
          o->len > 1 ? o->bytes[1] : 0, o->len > 2 ? o->bytes[2] : 0, trial, why);
  return 1;
}

int main(int argc, char **argv) {
  unsigned trials = argc > 1 ? (unsigned)atoi(argv[1]) : 200, bad = 0, badops = 0;
  if ((uintptr_t)&G > 0xffffffffu) { fprintf(stderr, "optest: gb_t above 4 GB: build non-PIE\n"); return 2; }
  map();
  G.rom_bank = 1;
  static uint8_t w0[0x2000], h0[0x80], mem0[0x10000];
  for (unsigned k = 0; k < optest_nops; k++) {
    const optest_op *o = &optest_ops[k];
    unsigned fails = 0;
    for (unsigned t = 0; t < trials; t++) {
      if (t % 32 == 0) { /* fresh memory now and then */
        for (unsigned i = 0; i < sizeof mem0; i++) mem0[i] = (uint8_t)rnd();
        for (unsigned i = 0; i < sizeof w0; i++) w0[i] = (uint8_t)rnd();
        for (unsigned i = 0; i < sizeof h0; i++) h0[i] = (uint8_t)rnd();
        memcpy(mem0, optest_image, sizeof optest_image);
        memcpy(mem0 + o->pc, o->bytes, o->len);
      }
      put_random();
      uint8_t s0[offsetof(gb_t, resync)], if0 = G.if_; /* what a block function may change, besides memory */
      memcpy(s0, &G, sizeof s0);
      regs_t x, y;
      memcpy(mem, mem0, sizeof mem), memcpy(G.wram, w0, sizeof w0), memcpy(G.hram, h0, sizeof h0);
      side = 0, ntrace[0] = 0;
      uint16_t n0 = o->c(&G);
      get(&x, n0);
      memcpy(m_mem, mem, sizeof mem), memcpy(m_wram, G.wram, sizeof w0), memcpy(m_hram, G.hram, sizeof h0);
      memcpy(&G, s0, sizeof s0), G.if_ = if0;
      memcpy(mem, mem0, sizeof mem), memcpy(G.wram, w0, sizeof w0), memcpy(G.hram, h0, sizeof h0);
      side = 1, ntrace[1] = 0;
      uint32_t n1 = o->o((uint32_t)(uintptr_t)&G);
      get(&y, n1);
      if (cmp(o, t, &x, &y) && ++fails >= 3) break;
    }
    if (fails) bad += fails, badops++;
  }
  printf("optest: %u variants x %u states: %u variants differ\n", optest_nops, trials, badops);
  return badops != 0;
}
