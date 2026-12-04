/* The PPU span renderers' state (from the book's lib/ppu/span.c, Chapter 12).
 * A span is a run of pixels [p0, p1) of visible line y drawn with fixed registers. */
#ifndef PPU_SPAN_H
#define PPU_SPAN_H
#include <stdint.h>

#define PPU_W 160
#define PPU_H 144

struct sprite {
  int16_t x, y;
  uint8_t tile, attr;
};

struct ppu {
  uint8_t vram[0x2000];
  uint8_t oam[0xa0];
  uint8_t lcdc, scy, scx, bgp, obp0, obp1, wy, wx;
  /* the window's own line counter, which moves on only after a line that
   * showed the window */
  uint8_t wline, wused;
  int16_t wlineOf;
  /* up to ten sprites on line lineOf, in drawing priority */
  int16_t lineOf;
  uint8_t nspr;
  struct sprite spr[10];
  uint8_t fb[PPU_W * PPU_H] __attribute__((aligned(16)));
};

void ppu_frame_start(struct ppu *p);
void ppu_span_ref(struct ppu *p, int y, int p0, int p1);
void ppu_span(struct ppu *p, int y, int p0, int p1);
void ppu_span_packed(struct ppu *p, int y, int p0, int p1);
void ppu_span_words(struct ppu *p, int y, int p0, int p1);
#ifdef GBRV_BOOK_VECTOR_MODEL
void ppu_span_vec(struct ppu *p, int y, int p0, int p1);
#endif
/* shared with ppu_span_pie.c: the window's line counter at line y, and ppu_span_words's sprite pass */
int ppu_window_line(struct ppu *p, int y);
void ppu_span_sprites(struct ppu *p, int y, int p0, int p1, int winOn, int wl);
#if defined(GBRV_PIE)
/* ppu_span_pie.c: the background and window sixteen pixels at a time with ESP32-P4 PIE instructions */
void ppu_span_pie(struct ppu *p, int y, int p0, int p1);
/* checks the PIE operations it relies on, then n random spans against ppu_span_words; 0 when all agree */
int ppu_span_pie_selftest(unsigned seed, int n);
/* times ppu_span_words and ppu_span_pie on p's current picture (frames of whole lines); p is restored */
void ppu_span_pie_bench(struct ppu *p, int frames);
#endif
#endif
