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
#if defined(GBRV_PIE)
void ppu_span_pie(struct ppu *p, int y, int p0, int p1);
#endif
#endif
