/* Vendored from imports/one-machine-many-targets/book/lib/ppu/span.c (the book's Chapter 12).
 * Changes for gb-riscv32 (GBRV-001):
 *   - struct ppu and the W/H constants moved to ppu_span.h so the runtime can embed the struct;
 *   - ppu_span_vec, the book's *model* of PIE written as custom-0 .insn encodings that only the book's
 *     RV32 interpreter executes, is compiled only with -DGBRV_BOOK_VECTOR_MODEL (it would trap on a real
 *     ESP32-P4); the real-PIE port lives in ppu_span_pie.c;
 *   - ppu_span_words's sprite pass is a function of its own (sprites_words, always inlined there) so that
 *     ppu_span_pie can share it through ppu_span_sprites, with ppu_window_line.
 */
/* Chapter 12: the picture, drawn a span at a time.
 *
 * The full machine's PPU (lib/gb/full.js) draws pixel x of a visible line at
 * dot 80 + x, with the registers as they are at that dot. Its devices are
 * lazy: when something catches them up to T, the PPU draws every pixel whose
 * dot has passed, so it draws a line in spans, one span per catch-up, and the
 * registers are fixed within a span. These functions draw one span, as
 * FullPPU.draw(y, p0, p1) does, into a frame buffer of shades 0 to 3:
 *
 *   ppu_span_ref  the JavaScript loop, line for line: every pixel looks up
 *                 its tile, its two bit planes and its palette, and walks
 *                 the line's sprites
 *   ppu_span      the same picture a tile row at a time: a tile's row is
 *                 two bytes, spread into eight 2-bit colours by a table,
 *                 mapped to shades by a four-entry palette made once per
 *                 span; each sprite row is decoded once and laid over the
 *                 span's pixels it covers
 *
 * Both keep the window's line counter and the line's sprites as FullPPU does:
 * ppu_frame_start at line 0, the sprites chosen at a line's first span.
 */
#include "ppu_span.h"
#define W PPU_W
#define H PPU_H

void ppu_frame_start(struct ppu *p) {
  p->wline = 0;
  p->wlineOf = -1;
  p->wused = 0;
}

static int window_line(struct ppu *p, int y) {
  if (p->wlineOf != y) {
    if (p->wused) p->wline++;
    p->wused = 0;
    p->wlineOf = y;
  }
  return p->wline;
}

/* the sprites on line y: OAM order, the first ten that cover the line, then
 * smaller x first (insertion sort keeps OAM order between equal x) */
static void choose_sprites(struct ppu *p, int y) {
  if (p->lineOf == y) return;
  int tall = p->lcdc & 0x04 ? 16 : 8, n = 0;
  for (int i = 0; i < 40 && n < 10; i++) {
    int sy = p->oam[i * 4] - 16;
    if (y >= sy && y < sy + tall) {
      struct sprite s = {(int16_t)(p->oam[i * 4 + 1] - 8), (int16_t)sy,
                         p->oam[i * 4 + 2], p->oam[i * 4 + 3]};
      int k = n++;
      while (k > 0 && p->spr[k - 1].x > s.x) {
        p->spr[k] = p->spr[k - 1];
        k--;
      }
      p->spr[k] = s;
    }
  }
  p->nspr = (uint8_t)n;
  p->lineOf = (int16_t)y;
}

static int tile_at(uint8_t lcdc, uint8_t idx) {
  return lcdc & 0x10 ? idx * 16 : 0x1000 + (int8_t)idx * 16;
}

void ppu_span_ref(struct ppu *p, int y, int p0, int p1) {
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  int bgMap = lcdc & 0x08 ? 0x1c00 : 0x1800,
      winMap = lcdc & 0x40 ? 0x1c00 : 0x1800;
  int winOn = (lcdc & 0x20) && (lcdc & 0x01) && y >= p->wy && p->wx <= 166;
  int wl = winOn ? window_line(p, y) : 0;
  int spr = lcdc & 0x02, tall = lcdc & 0x04 ? 16 : 8;
  if (spr) choose_sprites(p, y);
  for (int x = p0; x < p1; x++) {
    int color = 0;
    if (lcdc & 1) {
      int mx, my, map;
      if (winOn && x >= p->wx - 7) {
        mx = x - (p->wx - 7);
        my = wl;
        map = winMap;
        p->wused = 1;
      } else {
        mx = (x + p->scx) & 255;
        my = (y + p->scy) & 255;
        map = bgMap;
      }
      int at = tile_at(lcdc, v[map + (my >> 3) * 32 + (mx >> 3)]);
      int row = (my & 7) * 2, bit = 7 - (mx & 7);
      color = (((v[at + row + 1] >> bit) & 1) << 1) | ((v[at + row] >> bit) & 1);
    }
    int shade = (p->bgp >> (color * 2)) & 3;
    if (spr)
      for (int k = 0; k < p->nspr; k++) {
        const struct sprite *s = &p->spr[k];
        if (x < s->x || x >= s->x + 8) continue;
        int r = y - s->y;
        if (s->attr & 0x40) r = tall - 1 - r;
        int idx = tall == 16 ? (s->tile & 0xfe) + (r >> 3) : s->tile;
        int at = idx * 16 + (r & 7) * 2;
        int bit = s->attr & 0x20 ? x - s->x : 7 - (x - s->x);
        int c = (((v[at + 1] >> bit) & 1) << 1) | ((v[at] >> bit) & 1);
        if (!c) continue;
        if (!((s->attr & 0x80) && color))
          shade = ((s->attr & 0x10 ? p->obp1 : p->obp0) >> (c * 2)) & 3;
        break;
      }
    p->fb[y * W + x] = (uint8_t)shade;
  }
}

/* a byte's eight bits spread to the even bits of 16, the leftmost pixel at
 * the top: SPREAD[b] has bit 2*(7-i) set when bit 7-i of b is, for i = 0..7
 * from the left. A tile row's colours are SPREAD[lo] | SPREAD[hi] << 1, two
 * bits per pixel, the leftmost pixel in bits 15-14. */
static const uint16_t SPREAD[256] = {
#define S1(b) (((b) & 1) | ((b) & 2) << 1 | ((b) & 4) << 2 | ((b) & 8) << 3)
#define S(b) (S1(b) | S1((b) >> 4) << 8)
#define R4(b) S(b), S(b + 1), S(b + 2), S(b + 3)
#define R16(b) R4(b), R4(b + 4), R4(b + 8), R4(b + 12)
#define R64(b) R16(b), R16(b + 16), R16(b + 32), R16(b + 48)
    R64(0), R64(64), R64(128), R64(192)};
/* and the same with the pixels' order reversed, for a sprite flipped in x */
static uint8_t reverse8(uint8_t b) {
  b = (uint8_t)((b & 0xf0) >> 4 | (b & 0x0f) << 4);
  b = (uint8_t)((b & 0xcc) >> 2 | (b & 0x33) << 2);
  return (uint8_t)((b & 0xaa) >> 1 | (b & 0x55) << 1);
}

/* a tile row's colours: two bits per pixel, leftmost first from bit 15 */
static uint32_t row_colors(const uint8_t *v, int at) {
  return SPREAD[v[at]] | (uint32_t)SPREAD[v[at + 1]] << 1;
}

void ppu_span(struct ppu *p, int y, int p0, int p1) {
  if (p0 >= p1) return;
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  uint8_t *out = p->fb + y * W;
  /* the colours of the span's background and window pixels, 0 to 3 */
  uint8_t color[W];
  int x = p0;
  if (lcdc & 1) {
    int winOn = (lcdc & 0x20) && y >= p->wy && p->wx <= 166;
    int wx0 = p->wx - 7, wl = winOn ? window_line(p, y) : 0;
    int bgEnd = winOn ? (wx0 < p0 ? p0 : wx0 > p1 ? p1 : wx0) : p1;
    /* the background, a tile at a time */
    if (x < bgEnd) {
      int my = (y + p->scy) & 255, rowOff = (my & 7) * 2;
      const uint8_t *map = v + (lcdc & 0x08 ? 0x1c00 : 0x1800) + (my >> 3) * 32;
      int mx = (x + p->scx) & 255;
      while (x < bgEnd) {
        uint32_t c = row_colors(v, tile_at(lcdc, map[mx >> 3]) + rowOff);
        int i = mx & 7, n = 8 - i;
        if (n > bgEnd - x) n = bgEnd - x;
        c <<= 2 * i;
        for (int k = 0; k < n; k++, c <<= 2) color[x + k] = (c >> 14) & 3;
        x += n;
        mx = (mx + n) & 255;
      }
    }
    /* the window, from its left edge to the span's end */
    if (x < p1) {
      p->wused = 1;
      int mx = x - wx0, rowOff = (wl & 7) * 2;
      const uint8_t *map = v + (lcdc & 0x40 ? 0x1c00 : 0x1800) + (wl >> 3) * 32;
      while (x < p1) {
        uint32_t c = row_colors(v, tile_at(lcdc, map[mx >> 3]) + rowOff);
        int i = mx & 7, n = 8 - i;
        if (n > p1 - x) n = p1 - x;
        c <<= 2 * i;
        for (int k = 0; k < n; k++, c <<= 2) color[x + k] = (c >> 14) & 3;
        x += n;
        mx += n;
      }
    }
  } else
    for (; x < p1; x++) color[x] = 0;
  /* the palette, once for the span */
  uint8_t bg[4];
  for (int c = 0; c < 4; c++) bg[c] = (p->bgp >> (c * 2)) & 3;
  for (x = p0; x < p1; x++) out[x] = bg[color[x]];
  /* the sprites: the first in drawing priority with a nonzero colour at a
   * pixel decides that pixel, drawn or hidden behind the background */
  if (lcdc & 0x02) {
    choose_sprites(p, y);
    int tall = lcdc & 0x04 ? 16 : 8;
    uint8_t taken[W + 8];
    for (x = p0; x < p1; x++) taken[x] = 0;
    for (int k = 0; k < p->nspr; k++) {
      const struct sprite *s = &p->spr[k];
      int a = s->x < p0 ? p0 : s->x, b = s->x + 8 > p1 ? p1 : s->x + 8;
      if (a >= b) continue;
      int r = y - s->y;
      if (s->attr & 0x40) r = tall - 1 - r;
      int idx = tall == 16 ? (s->tile & 0xfe) + (r >> 3) : s->tile;
      int at = idx * 16 + (r & 7) * 2;
      uint8_t lo = v[at], hi = v[at + 1];
      if (s->attr & 0x20) {
        lo = reverse8(lo);
        hi = reverse8(hi);
      }
      uint32_t c = (SPREAD[lo] | (uint32_t)SPREAD[hi] << 1) << 2 * (a - s->x);
      uint8_t pal = s->attr & 0x10 ? p->obp1 : p->obp0;
      int behind = s->attr & 0x80;
      for (x = a; x < b; x++, c <<= 2) {
        int ci = (c >> 14) & 3;
        if (!ci || taken[x]) continue;
        taken[x] = 1;
        if (!(behind && color[x])) out[x] = (pal >> (ci * 2)) & 3;
      }
    }
  }
}

/* ppu_span_packed: four pixels at a time. A tile row's two bit planes, taken
 * a nibble from each, index a table of 256 words whose four bytes are the
 * shades of those four pixels under the current palette; the table is made
 * again only when the palette changes. The background and the window are
 * drawn whole tiles at a time into a line buffer aligned to the tile grid,
 * and the span is copied out of it at the fine scroll's offset. The colours a
 * sprite may hide behind are worked out only for the pixels such a sprite
 * covers. */
static uint32_t SHADE4[256];
static int shade4For = -1;

static void make_shade4(uint8_t bgp) {
  for (int k = 0; k < 256; k++) {
    uint32_t w = 0;
    for (int i = 0; i < 4; i++) {
      int bit = 3 - i;
      int c = ((k >> (4 + bit)) & 1) << 1 | ((k >> bit) & 1);
      w |= (uint32_t)((bgp >> (c * 2)) & 3) << (8 * i);
    }
    SHADE4[k] = w;
  }
  shade4For = bgp;
}

/* eight shades of a tile row into dst, which is 4-byte aligned */
static inline void tile8(uint32_t *dst, uint8_t lo, uint8_t hi) {
  dst[0] = SHADE4[(lo >> 4) | (hi & 0xf0)];
  dst[1] = SHADE4[(lo & 0x0f) | (hi & 0x0f) << 4];
}

/* the colour (0 to 3) of background or window pixel x of line y */
static int color_at(struct ppu *p, int y, int x, int winOn, int wl) {
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  if (!(lcdc & 1)) return 0;
  int mx, my, map;
  if (winOn && x >= p->wx - 7) {
    mx = x - (p->wx - 7);
    my = wl;
    map = lcdc & 0x40 ? 0x1c00 : 0x1800;
  } else {
    mx = (x + p->scx) & 255;
    my = (y + p->scy) & 255;
    map = lcdc & 0x08 ? 0x1c00 : 0x1800;
  }
  int at = tile_at(lcdc, v[map + (my >> 3) * 32 + (mx >> 3)]) + (my & 7) * 2;
  int bit = 7 - (mx & 7);
  return ((v[at + 1] >> bit) & 1) << 1 | ((v[at] >> bit) & 1);
}

/* tiles of one map row into the line buffer from tile column `col`, n tiles */
static void map_row(struct ppu *p, uint32_t *lb, const uint8_t *map, int col,
                    int n, int rowOff) {
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  for (int t = 0; t < n; t++, col = (col + 1) & 31) {
    const uint8_t *r = v + tile_at(lcdc, map[col]) + rowOff;
    tile8(lb + 2 * t, r[0], r[1]);
  }
}

void ppu_span_packed(struct ppu *p, int y, int p0, int p1) {
  if (p0 >= p1) return;
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  uint8_t *out = p->fb + y * W;
  if (p->bgp != shade4For) make_shade4(p->bgp);
  int winOn = (lcdc & 0x21) == 0x21 && y >= p->wy && p->wx <= 166;
  int wx0 = p->wx - 7, wl = winOn ? window_line(p, y) : 0;
  int x = p0;
  /* a line buffer of 22 tiles: enough for a span of 160 at any fine scroll */
  uint32_t lb[2 * 22];
  if (!(lcdc & 1)) {
    uint8_t s = p->bgp & 3;
    for (; x < p1; x++) out[x] = s;
  } else {
    int bgEnd = winOn ? (wx0 < p0 ? p0 : wx0 > p1 ? p1 : wx0) : p1;
    if (x < bgEnd) {
      int my = (y + p->scy) & 255, mx = (x + p->scx) & 255;
      const uint8_t *map = v + (lcdc & 0x08 ? 0x1c00 : 0x1800) + (my >> 3) * 32;
      int fine = mx & 7, n = (fine + (bgEnd - x) + 7) >> 3;
      map_row(p, lb, map, mx >> 3, n, (my & 7) * 2);
      const uint8_t *src = (const uint8_t *)lb + fine;
      for (int k = 0; x < bgEnd; x++, k++) out[x] = src[k];
    }
    if (x < p1) {
      p->wused = 1;
      int mx = x - wx0;
      const uint8_t *map = v + (lcdc & 0x40 ? 0x1c00 : 0x1800) + (wl >> 3) * 32;
      int fine = mx & 7, n = (fine + (p1 - x) + 7) >> 3;
      map_row(p, lb, map, mx >> 3, n, (wl & 7) * 2);
      const uint8_t *src = (const uint8_t *)lb + fine;
      for (int k = 0; x < p1; x++, k++) out[x] = src[k];
    }
  }
  /* the sprites, last in drawing priority first, so that the first one with
   * a nonzero colour at a pixel is the last to decide it */
  if (lcdc & 0x02) {
    choose_sprites(p, y);
    int tall = lcdc & 0x04 ? 16 : 8;
    for (int k = p->nspr - 1; k >= 0; k--) {
      const struct sprite *s = &p->spr[k];
      int a = s->x < p0 ? p0 : s->x, b = s->x + 8 > p1 ? p1 : s->x + 8;
      if (a >= b) continue;
      int r = y - s->y;
      if (s->attr & 0x40) r = tall - 1 - r;
      int idx = tall == 16 ? (s->tile & 0xfe) + (r >> 3) : s->tile;
      int at = idx * 16 + (r & 7) * 2;
      uint8_t lo = v[at], hi = v[at + 1];
      if (s->attr & 0x20) {
        lo = reverse8(lo);
        hi = reverse8(hi);
      }
      uint32_t c = (SPREAD[lo] | (uint32_t)SPREAD[hi] << 1) << 2 * (a - s->x);
      uint8_t pal = s->attr & 0x10 ? p->obp1 : p->obp0;
      int behind = s->attr & 0x80;
      for (int i = a; i < b; i++, c <<= 2) {
        int ci = (c >> 14) & 3;
        if (!ci) continue;
        int bc = behind ? color_at(p, y, i, winOn, wl) : 0;
        out[i] = bc ? (p->bgp >> (bc * 2)) & 3 : (pal >> (ci * 2)) & 3;
      }
    }
  }
}

/* the sprites of ppu_span_words (and ppu_span_pie), last in drawing priority first, over the span's
 * background and window already in the frame buffer (moved out of ppu_span_words for GBRV-001) */
static inline __attribute__((always_inline)) void sprites_words(struct ppu *p, int y, int p0, int p1,
                                                                int winOn, int wl) {
  const uint8_t *v = p->vram;
  uint8_t *out = p->fb + y * W;
  choose_sprites(p, y);
  int tall = p->lcdc & 0x04 ? 16 : 8;
  for (int k = p->nspr - 1; k >= 0; k--) {
    const struct sprite *s = &p->spr[k];
    int a = s->x < p0 ? p0 : s->x, b = s->x + 8 > p1 ? p1 : s->x + 8;
    if (a >= b) continue;
    int r = y - s->y;
    if (s->attr & 0x40) r = tall - 1 - r;
    int idx = tall == 16 ? (s->tile & 0xfe) + (r >> 3) : s->tile;
    int at = idx * 16 + (r & 7) * 2;
    uint8_t lo = v[at], hi = v[at + 1];
    if (s->attr & 0x20) {
      lo = reverse8(lo);
      hi = reverse8(hi);
    }
    uint32_t c = (SPREAD[lo] | (uint32_t)SPREAD[hi] << 1) << 2 * (a - s->x);
    uint8_t pal = s->attr & 0x10 ? p->obp1 : p->obp0;
    int behind = s->attr & 0x80;
    for (int i = a; i < b; i++, c <<= 2) {
      int ci = (c >> 14) & 3;
      if (!ci) continue;
      int bc = behind ? color_at(p, y, i, winOn, wl) : 0;
      out[i] = bc ? (p->bgp >> (bc * 2)) & 3 : (pal >> (ci * 2)) & 3;
    }
  }
}

/* ppu_span_words: the packed renderer's background and window written into
 * the frame buffer a word at a time. The row's shade words are made tile by
 * tile into a small buffer, starting a tile early so that the frame buffer's
 * first aligned word, which may begin before x, begins inside them; each word
 * of the frame buffer is then two of them shifted by the fine scroll. The
 * first and last words of the span keep the bytes that lie outside it. */
static void row_words(struct ppu *p, uint8_t *out, int x, int end,
                      const uint8_t *map, int col, int fine, int rowOff) {
  uint8_t lcdc = p->lcdc;
  /* a tile's row: base + (index ^ flip) * 16, for either addressing */
  const uint8_t *base = p->vram + rowOff + (lcdc & 0x10 ? 0 : 0x800);
  unsigned flip = lcdc & 0x10 ? 0 : 0x80;
  int first = x & ~3, s = fine - (x & 3) + 8, sh = (s & 3) * 8;
  int nw = (end - first + 3) >> 2, need = (s >> 2) + nw + 1;
  uint32_t buf[2 * 23];
  col = (col - 1) & 31;
  for (int k = 0; k < need; k += 2, col = (col + 1) & 31) {
    const uint8_t *r = base + ((map[col] ^ flip) << 4);
    unsigned lo = r[0], hi = r[1];
    buf[k] = SHADE4[(lo >> 4) | (hi & 0xf0)];
    buf[k + 1] = SHADE4[(lo & 0x0f) | ((hi << 4) & 0xf0)];
  }
  const uint32_t *src = buf + (s >> 2);
  uint32_t *dst = (uint32_t *)(out + first);
  uint32_t w[24];
  if (sh)
    for (int j = 0; j < nw; j++)
      w[j] = (src[j] >> sh) | (src[j + 1] << (32 - sh));
  else
    for (int j = 0; j < nw; j++) w[j] = src[j];
  /* the ends, masked */
  uint32_t head = (x & 3) ? 0xffffffffu >> (32 - 8 * (x & 3)) : 0;
  int left = end - (first + 4 * (nw - 1));
  uint32_t tail = left < 4 ? 0xffffffffu << (8 * left) : 0;
  if (nw == 1) {
    uint32_t keep = head | tail;
    dst[0] = (dst[0] & keep) | (w[0] & ~keep);
    return;
  }
  dst[0] = (dst[0] & head) | (w[0] & ~head);
  for (int j = 1; j < nw - 1; j++) dst[j] = w[j];
  dst[nw - 1] = (dst[nw - 1] & tail) | (w[nw - 1] & ~tail);
}

void ppu_span_words(struct ppu *p, int y, int p0, int p1) {
  if (p0 >= p1) return;
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  uint8_t *out = p->fb + y * W;
  if (p->bgp != shade4For) make_shade4(p->bgp);
  int winOn = (lcdc & 0x21) == 0x21 && y >= p->wy && p->wx <= 166;
  int wx0 = p->wx - 7, wl = winOn ? window_line(p, y) : 0;
  int x = p0;
  if (!(lcdc & 1)) {
    uint8_t s = p->bgp & 3;
    for (; x < p1; x++) out[x] = s;
  } else {
    int bgEnd = winOn ? (wx0 < p0 ? p0 : wx0 > p1 ? p1 : wx0) : p1;
    if (x < bgEnd) {
      int my = (y + p->scy) & 255, mx = (x + p->scx) & 255;
      const uint8_t *map = v + (lcdc & 0x08 ? 0x1c00 : 0x1800) + (my >> 3) * 32;
      row_words(p, out, x, bgEnd, map, mx >> 3, mx & 7, (my & 7) * 2);
      x = bgEnd;
    }
    if (x < p1) {
      p->wused = 1;
      int mx = x - wx0;
      const uint8_t *map = v + (lcdc & 0x40 ? 0x1c00 : 0x1800) + (wl >> 3) * 32;
      row_words(p, out, x, p1, map, mx >> 3, mx & 7, (wl & 7) * 2);
    }
  }
  if (lcdc & 0x02) sprites_words(p, y, p0, p1, winOn, wl);
}

/* for ppu_span_pie.c (GBRV-001), which draws the background and window with PIE and the sprites as the word
 * renderer does: the window's line counter and the word renderer's sprite pass, as functions */
int ppu_window_line(struct ppu *p, int y) { return window_line(p, y); }
void ppu_span_sprites(struct ppu *p, int y, int p0, int p1, int winOn, int wl) {
  sprites_words(p, y, p0, p1, winOn, wl);
}

#ifdef GBRV_BOOK_VECTOR_MODEL
/* ppu_span_vec: the same picture on a SIMD unit, Chapter 12's model of
 * ESP32-P4's PIE (tools/host/rv32-interp.js, options.vector): eight 128-bit
 * registers q0-q7 and a few operations, each one instruction, reached here as
 * custom-0 instructions. Sixteen pixels at a time: a tile row's two bit planes
 * become two masks of eight bytes each, 0xff where the bit is set, by a table
 * of 256 rows (EXPM); two tiles fill a register's two halves. The shade of a
 * pixel with bits l and h is S0 ^ (l & A) ^ (h & B) ^ (l & h & C), with S0
 * the shade of colour 0 and A, B and C made from the palette once per span.
 * The fine scroll is a byte shift across two registers (vsrc). */
#define QOP(f7, d, a, b)                                                     \
  __asm__ volatile(".insn r 0x0b, 0, " #f7 ", x" #d ", x" #a ", x" #b         \
                   ::: "memory")
#define QADDR(f7, d, ptr)                                                    \
  __asm__ volatile(".insn r 0x0b, 0, " #f7 ", x" #d ", %0, x0"               \
                   ::"r"(ptr)                                                \
                   : "memory")
#define QSTORE(q, ptr)                                                       \
  __asm__ volatile(".insn r 0x0b, 0, 3, x0, %0, x" #q ::"r"(ptr) : "memory")
#define VLDL(q, p) QADDR(0, q, p)
#define VLDH(q, p) QADDR(1, q, p)
#define VLD(q, p) QADDR(2, q, p)
#define VST(q, p) QSTORE(q, p)
#define VOR(d, a, b) QOP(4, d, a, b)
#define VAND(d, a, b) QOP(5, d, a, b)
#define VXOR(d, a, b) QOP(6, d, a, b)
#define VCMPEQ(d, a, b) QOP(7, d, a, b)
#define VSPLAT(q, v) QADDR(8, q, (uintptr_t)(v))
#define VSAR(v) QADDR(9, 0, (uintptr_t)(v))
#define VSRC(d, a, b) QOP(10, d, a, b)

#define M1(b, i) (((b) >> (7 - (i)) & 1) ? 0xff : 0)
#define MROW(b)                                                              \
  {M1(b, 0), M1(b, 1), M1(b, 2), M1(b, 3), M1(b, 4), M1(b, 5), M1(b, 6),      \
   M1(b, 7)}
#define MR4(b) MROW(b), MROW(b + 1), MROW(b + 2), MROW(b + 3)
#define MR16(b) MR4(b), MR4(b + 4), MR4(b + 8), MR4(b + 12)
#define MR64(b) MR16(b), MR16(b + 16), MR16(b + 32), MR16(b + 48)
static const uint8_t EXPM[256][8] __attribute__((aligned(16))) = {
    MR64(0), MR64(64), MR64(128), MR64(192)};
/* HEAD[h]: bytes below h set; TAIL[t]: bytes from t on set */
#define HB(h, i) ((i) < (h) ? 0xff : 0)
#define HROW(h)                                                              \
  {HB(h, 0),  HB(h, 1),  HB(h, 2),  HB(h, 3),  HB(h, 4),  HB(h, 5),          \
   HB(h, 6),  HB(h, 7),  HB(h, 8),  HB(h, 9),  HB(h, 10), HB(h, 11),         \
   HB(h, 12), HB(h, 13), HB(h, 14), HB(h, 15)}
static const uint8_t HEAD[17][16] __attribute__((aligned(16))) = {
    HROW(0),  HROW(1),  HROW(2),  HROW(3),  HROW(4),  HROW(5),
    HROW(6),  HROW(7),  HROW(8),  HROW(9),  HROW(10), HROW(11),
    HROW(12), HROW(13), HROW(14), HROW(15), HROW(16)};

/* one 16-pixel block of the frame buffer, written only from byte h to byte
 * t (q7 holds the new bytes; q5 and q6 are free) */
static inline void store_masked(uint8_t *dst, int h, int t) {
  VLD(5, HEAD[h]);
  VLD(6, HEAD[t]);
  VXOR(6, 5, 6);  /* the bytes to write: h <= i < t */
  VAND(7, 7, 6);
  VCMPEQ(5, 5, 5);
  VXOR(6, 6, 5);  /* the bytes to keep */
  VLD(5, dst);
  VAND(5, 5, 6);
  VOR(7, 7, 5);
  VST(7, dst);
}

static void row_vec(struct ppu *p, uint8_t *out, int x, int end,
                    const uint8_t *map, int col, int fine, int rowOff) {
  uint8_t lcdc = p->lcdc;
  const uint8_t *base = p->vram + rowOff + (lcdc & 0x10 ? 0 : 0x800);
  unsigned flip = lcdc & 0x10 ? 0 : 0x80;
  int first = x & ~15, s = fine - (x & 15) + 16;
  int nb = (end - first + 15) >> 4;
  VSAR(s & 15);
  /* the stream starts two tiles early; its first vector is skipped when the
   * frame buffer's first block begins past it */
  col = (col - 2 + 2 * (s >> 4)) & 31;
  uint8_t *dst = out + first;
  for (int j = -1; j < nb; j++) {
    const uint8_t *ra = base + ((map[col] ^ flip) << 4);
    const uint8_t *rb = base + ((map[(col + 1) & 31] ^ flip) << 4);
    col = (col + 2) & 31;
    VLDL(5, EXPM[ra[0]]);
    VLDH(5, EXPM[rb[0]]);
    VLDL(6, EXPM[ra[1]]);
    VLDH(6, EXPM[rb[1]]);
    VAND(7, 5, 6);
    VAND(7, 7, 3);
    VAND(5, 5, 1);
    VAND(6, 6, 2);
    VXOR(5, 5, 6);
    VXOR(5, 5, 7);
    VXOR(5, 5, 0); /* q5: the shades of this vector */
    if (j < 0) {
      VOR(4, 5, 5);
      continue;
    }
    VSRC(7, 4, 5);
    VOR(4, 5, 5);
    int h = j == 0 ? x - first : 0, t = end - first - 16 * j;
    if (h || t < 16) store_masked(dst, h, t > 16 ? 16 : t);
    else VST(7, dst);
    dst += 16;
  }
}

void ppu_span_vec(struct ppu *p, int y, int p0, int p1) {
  if (p0 >= p1) return;
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  uint8_t *out = p->fb + y * W;
  int winOn = (lcdc & 0x21) == 0x21 && y >= p->wy && p->wx <= 166;
  int wx0 = p->wx - 7, wl = winOn ? window_line(p, y) : 0;
  int x = p0;
  /* the palette's four constants, in q0-q3 */
  unsigned s0 = p->bgp & 3, s1 = (p->bgp >> 2) & 3, s2 = (p->bgp >> 4) & 3,
           s3 = (p->bgp >> 6) & 3;
  VSPLAT(0, s0);
  VSPLAT(1, s0 ^ s1);
  VSPLAT(2, s0 ^ s2);
  VSPLAT(3, s0 ^ s1 ^ s2 ^ s3);
  if (!(lcdc & 1)) {
    for (; x < p1; x++) out[x] = (uint8_t)s0;
  } else {
    int bgEnd = winOn ? (wx0 < p0 ? p0 : wx0 > p1 ? p1 : wx0) : p1;
    if (x < bgEnd) {
      int my = (y + p->scy) & 255, mx = (x + p->scx) & 255;
      const uint8_t *map = v + (lcdc & 0x08 ? 0x1c00 : 0x1800) + (my >> 3) * 32;
      row_vec(p, out, x, bgEnd, map, mx >> 3, mx & 7, (my & 7) * 2);
      x = bgEnd;
    }
    if (x < p1) {
      p->wused = 1;
      int mx = x - wx0;
      const uint8_t *map = v + (lcdc & 0x40 ? 0x1c00 : 0x1800) + (wl >> 3) * 32;
      row_vec(p, out, x, p1, map, mx >> 3, mx & 7, (wl & 7) * 2);
    }
  }
  if (lcdc & 0x02) {
    choose_sprites(p, y);
    int tall = lcdc & 0x04 ? 16 : 8;
    for (int k = p->nspr - 1; k >= 0; k--) {
      const struct sprite *s = &p->spr[k];
      int a = s->x < p0 ? p0 : s->x, b = s->x + 8 > p1 ? p1 : s->x + 8;
      if (a >= b) continue;
      int r = y - s->y;
      if (s->attr & 0x40) r = tall - 1 - r;
      int idx = tall == 16 ? (s->tile & 0xfe) + (r >> 3) : s->tile;
      int at = idx * 16 + (r & 7) * 2;
      uint8_t lo = v[at], hi = v[at + 1];
      if (s->attr & 0x20) {
        lo = reverse8(lo);
        hi = reverse8(hi);
      }
      uint32_t c = (SPREAD[lo] | (uint32_t)SPREAD[hi] << 1) << 2 * (a - s->x);
      uint8_t pal = s->attr & 0x10 ? p->obp1 : p->obp0;
      int behind = s->attr & 0x80;
      for (int i = a; i < b; i++, c <<= 2) {
        int ci = (c >> 14) & 3;
        if (!ci) continue;
        int bc = behind ? color_at(p, y, i, winOn, wl) : 0;
        out[i] = bc ? (p->bgp >> (bc * 2)) & 3 : (pal >> (ci * 2)) & 3;
      }
    }
  }
}

#endif /* GBRV_BOOK_VECTOR_MODEL */

/* where the host finds the struct's parts */
#include <stddef.h>
const uint32_t PPU_OFFSETS[] = {
    offsetof(struct ppu, vram), offsetof(struct ppu, oam),
    offsetof(struct ppu, lcdc), offsetof(struct ppu, scy),
    offsetof(struct ppu, scx),  offsetof(struct ppu, bgp),
    offsetof(struct ppu, obp0), offsetof(struct ppu, obp1),
    offsetof(struct ppu, wy),   offsetof(struct ppu, wx),
    offsetof(struct ppu, fb),   offsetof(struct ppu, lineOf),
    sizeof(struct ppu)};
