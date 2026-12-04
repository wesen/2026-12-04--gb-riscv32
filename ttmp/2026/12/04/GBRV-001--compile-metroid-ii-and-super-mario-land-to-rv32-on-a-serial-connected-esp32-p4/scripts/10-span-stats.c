/* 10-span-stats.c (GBRV-001, pie-renderer): how the emulator cuts lines into spans. Runs a game interpreted on
 * the host with the board's scripted input (start keys plus monkey input) and counts the spans the PPU asks for:
 * spans per frame, their lengths, and how many lines have sprites. The renderer's cost per frame is mostly
 * per-span overhead when spans are short, and per pixel when they are long.
 *
 *   cd "$(git rev-parse --show-toplevel)"; S=$(ls -d ttmp/2026/12/04/GBRV-001--STAR/scripts)  (STAR = *)
 *   cc -O2 -Iruntime -o OUT/span-stats $S/10-span-stats.c runtime/gb_core.c runtime/gb_ppu.c \
 *      runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c runtime/gb_script.c
 *   OUT/span-stats ROM FRAMES KEYS SEED:START     e.g. ... 3000 100:start:5 77:500 (tools/gbrv.py START)
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "gb.h"
#include "gb_script.h"

static unsigned long long spans, pixels, hist[8], full, sprLines, lines, sprRows, behindRows, behindPix;
static int lastY = -1;

static void count_span(struct ppu *p, int y, int p0, int p1) {
  int n = p1 - p0, b = n >= 160 ? 7 : n >= 128 ? 6 : n >= 64 ? 5 : n >= 32 ? 4 : n >= 16 ? 3 : n >= 8 ? 2 : n >= 4 ? 1 : 0;
  spans++, pixels += (unsigned)n, hist[b]++;
  full += n == 160;
  ppu_span_words(p, y, p0, p1);
  /* the sprite rows this span draws (after ppu_span_words chose them), and those drawn behind the background */
  if (p->lcdc & 2)
    for (int k = 0; k < p->nspr; k++) {
      int a = p->spr[k].x < p0 ? p0 : p->spr[k].x, b = p->spr[k].x + 8 > p1 ? p1 : p->spr[k].x + 8;
      if (a >= b) continue;
      sprRows++;
      if (p->spr[k].attr & 0x80) behindRows++, behindPix += (unsigned)(b - a);
    }
  if (y != lastY) {
    lines++;
    lastY = y;
    if ((p->lcdc & 2) && p->lineOf == y && p->nspr) sprLines++;
  }
}

int main(int argc, char **argv) {
  if (argc < 5) { fprintf(stderr, "usage: %s ROM FRAMES KEYS SEED:START\n", argv[0]); return 2; }
  FILE *f = fopen(argv[1], "rb");
  if (!f) { perror(argv[1]); return 1; }
  static uint8_t rom[8 << 20];
  uint32_t n = (uint32_t)fread(rom, 1, sizeof rom, f);
  fclose(f);
  static gb_t G;
  if (gb_init(&G, rom, n, NULL)) { fprintf(stderr, "gb_init failed\n"); return 1; }
  G.span = count_span;
  unsigned seed = 0, start = 0;
  sscanf(argv[4], "%u:%u", &seed, &start);
  static gb_script sc;
  gb_script_init(&sc, argv[3], seed, start);
  uint32_t frames = (uint32_t)atoi(argv[2]);
  for (uint32_t i = 1; i <= frames; i++) {
    gb_set_keys(&G, gb_script_keys(&sc, i));
    gb_run_frame(&G);
  }
  static const char *B[8] = {"1-3", "4-7", "8-15", "16-31", "32-63", "64-127", "128-159", "160"};
  printf("frames %u spans %.1f/frame pixels %.0f/frame mean %.1f px/span; full lines %.1f/frame; "
         "lines with sprites %.1f/frame\n  sprite rows drawn %.1f/frame, behind the background %.1f/frame "
         "(%.0f pixels)\n  lengths:", frames, spans / (double)frames, pixels / (double)frames,
         pixels / (double)spans, full / (double)frames, sprLines / (double)frames, sprRows / (double)frames,
         behindRows / (double)frames, behindPix / (double)frames);
  for (int b = 0; b < 8; b++) printf(" %s:%.1f%%", B[b], 100.0 * hist[b] / spans);
  printf("\n");
  printf("frame hash %08x\n", gb_frame_hash(&G));
  return 0;
}
