/* hir/ours/rvmain.c — our emulator as one bare-metal RV32IM program for the book's RV32 interpreter (GBRV-004 Track B
 * Stage 1, check B1.2). Linked with the runtime (runtime/gb_*.c, ppu_span.c), the bank tables and the region code of
 * one game (Stage 1's printed assembler, or the C path compiled by gcc), it runs FRAMES frames as host/main.c does
 * and records each frame's hash line; ticket scripts 26 (build) and 27 (run and compare) drive it.
 *
 * The interpreter has no system calls, so the host (27-ours-rv32-check.js) fills rv_rom, rv_rom_size and rv_keys
 * (each frame's joypad byte, from runtime/gb_script.c run natively: scripts/25-keys-dump.c) in memory before the run,
 * calls rv_main(frames, no_blocks), and reads rv_out afterwards: per frame the fields of host/main.c's hash line
 * {"frame","hash","cyc","pc","bank","lcd"}. No libc: the few functions gcc may call are below. */
#include <stddef.h>
#include <stdint.h>
#include "gb.h"

#define RV_ROM_MAX (512u * 1024u)
#define RV_FRAMES_MAX 8192u

extern const gb_program *const gbrv_programs[]; /* the game's program (registry.c), or {0} for the interpreter */

uint8_t rv_rom[RV_ROM_MAX] __attribute__((aligned(16)));
uint32_t rv_rom_size;
uint8_t rv_keys[RV_FRAMES_MAX + 1];
uint32_t rv_out[RV_FRAMES_MAX + 1][5]; /* hash, cyc, pc, bank, lcd */
uint32_t rv_stats[4];                   /* region calls, blocks run in regions, interpreted instructions, - */

static gb_t G;

int rv_main(uint32_t frames, uint32_t no_blocks) {
  gb_t *g = &G;
  if (frames > RV_FRAMES_MAX) return -2;
  if (gb_init(g, rv_rom, rv_rom_size, no_blocks ? NULL : gbrv_programs[0])) return -1;
  g->span = ppu_span_words; /* host/main.c's default renderer */
  for (uint32_t f = 1; f <= frames; f++) {
    gb_set_keys(g, rv_keys[f]);
    gb_run_frame(g);
    rv_out[f][0] = gb_frame_hash(g);
    rv_out[f][1] = g->cyc;
    rv_out[f][2] = g->pc;
    rv_out[f][3] = g->rom_bank;
    rv_out[f][4] = g->lcd_on;
  }
  rv_stats[1] = (uint32_t)g->stats.region_blocks;
  return (int)frames;
}

/* what gcc may call: plain byte loops (-fno-builtin-style names would recurse, so these are written to be simple) */
void *memcpy(void *d, const void *s, size_t n) {
  uint8_t *p = d;
  const uint8_t *q = s;
  while (n--) *p++ = *q++;
  return d;
}
void *memmove(void *d, const void *s, size_t n) {
  uint8_t *p = d;
  const uint8_t *q = s;
  if (p < q)
    while (n--) *p++ = *q++;
  else
    while (n--) p[n] = q[n];
  return d;
}
void *memset(void *d, int c, size_t n) {
  uint8_t *p = d;
  while (n--) *p++ = (uint8_t)c;
  return d;
}
int memcmp(const void *a, const void *b, size_t n) {
  const uint8_t *p = a, *q = b;
  for (; n; n--, p++, q++)
    if (*p != *q) return *p - *q;
  return 0;
}
