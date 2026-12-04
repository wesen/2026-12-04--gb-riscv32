/* gb_ppu.c — the PPU's timing and registers; the pixels come from the span renderers of ppu_span.c.
 *
 * The model is the book's (lib/gb/full.js, Chapter 12): a line is 456 dots, mode 2 for dots 0-79, mode 3 for
 * dots 80-251, mode 0 after that; lines 144-153 are VBlank (mode 1). Pixel x of a visible line is drawn at
 * dot 80 + x with the registers as they are at that dot. The PPU is lazy: gb_ppu_catch_up(t) processes every
 * dot before t, so a line is drawn in spans, one per catch-up, and a register write in the middle of a line
 * (which first catches the PPU up) splits it. One dot is one T-cycle.
 */
#include "gb.h"

static void stat_update(gb_t *g) {
  uint8_t s = g->stat;
  /* no source selected: the line is low (the book's `quiet`, devices.js 205-216, without the stat_line test) */
  if (!(s & 0x78)) { g->stat_line = 0; return; }
  int line = ((s & 0x40) && g->ly == g->lyc) || ((s & 0x08) && g->mode == 0) || ((s & 0x20) && g->mode == 2) ||
             ((s & 0x10) && g->mode == 1);
  if (line && !g->stat_line) g->if_ |= 0x02;
  g->stat_line = (uint8_t)line;
}

/* a mode change within a line: LY and LYC are unchanged, so with no mode source selected the line cannot change */
#define MODE_STAT(g) do { if ((g)->stat & 0x38) stat_update(g); } while (0)

static void line_start(gb_t *g) {
  g->drawn = 0;
  if (g->ly == 0) ppu_frame_start(&g->ppu);
  if (g->ly < 144) {
    g->mode = 2;
  } else if (g->ly == 144) {
    g->mode = 1;
    g->if_ |= 0x01;
    g->frames++;
    g->frame_done = 1;
  }
  stat_update(g);
}

void gb_ppu_catch_up(gb_t *g, uint32_t t) {
  if (!g->lcd_on) { g->ppu_now = t; return; }
  while (BEFORE(g->ppu_now, t)) {
    uint32_t dot = g->ppu_now - g->line_t;
    uint32_t end;
    /* t is at or past this line's end: every point left in it, the rest of its pixels in one span (devices.js 145-185) */
    end = g->line_t + GB_CYCLES_PER_LINE;
    if (!BEFORE(t, end)) {
      if (g->ly < 144) {
        if (dot < 80) { g->mode = 3; MODE_STAT(g); }
        if (dot < 252) {
          if (g->drawn < PPU_W) { g->span(&g->ppu, g->ly, g->drawn, PPU_W); g->drawn = PPU_W; }
          g->mode = 0;
          MODE_STAT(g);
        }
      }
      g->ppu_now = end;
      g->line_t = end;
      g->ly = (uint8_t)(g->ly == 153 ? 0 : g->ly + 1);
      line_start(g);
      continue;
    }
    if (g->ly < 144 && dot < 80) {
      end = g->line_t + 80;
      if (BEFORE(t, end)) { g->ppu_now = t; return; }
      g->ppu_now = end;
      g->mode = 3;
      MODE_STAT(g);
    } else if (g->ly < 144 && dot < 252) {
      end = g->line_t + 252;
      uint32_t upto = BEFORE(t, end) ? t : end;
      int x = (int)(upto - g->line_t) - 80;
      if (x > PPU_W) x = PPU_W;
      if (x > g->drawn) {
        g->span(&g->ppu, g->ly, g->drawn, x);
        g->drawn = x;
      }
      g->ppu_now = upto;
      if (upto != end) return;
      g->mode = 0;
      MODE_STAT(g);
    } else {
      end = g->line_t + GB_CYCLES_PER_LINE;
      if (BEFORE(t, end)) { g->ppu_now = t; return; }
      g->ppu_now = end;
      g->line_t = end;
      g->ly = (uint8_t)(g->ly == 153 ? 0 : g->ly + 1);
      line_start(g);
    }
  }
}

/* The earliest time the PPU could raise an enabled interrupt, or begin VBlank (which ends a frame). */
uint32_t gb_ppu_next_event(gb_t *g) {
  if (!g->lcd_on) return g->cyc + GB_NEVER;
  uint32_t ly = g->ly;
  uint32_t lines = ly < 144 ? 144 - ly : 154 - ly + 144;
  uint32_t best = g->line_t + lines * GB_CYCLES_PER_LINE;
  if (g->hram[0x7f] & 0x02) {
    uint8_t s = g->stat;
    if (s & 0x38) { /* a mode source: the next mode boundary */
      uint32_t dot = g->ppu_now - g->line_t, next;
      if (ly < 144) next = g->line_t + (dot < 80 ? 80 : dot < 252 ? 252 : GB_CYCLES_PER_LINE);
      else next = g->line_t + GB_CYCLES_PER_LINE;
      if (BEFORE(next, best)) best = next;
    }
    if ((s & 0x40) && g->lyc <= 153) { /* the start of line LYC */
      uint32_t n = (g->lyc + 154u - ly) % 154u;
      if (n == 0) n = 154;
      uint32_t t = g->line_t + n * GB_CYCLES_PER_LINE;
      if (BEFORE(t, best)) best = t;
    }
  }
  return best;
}

uint8_t gb_ppu_read(gb_t *g, uint16_t a, uint32_t cyc) {
  switch (a & 0xff) {
  case 0x40: return g->ppu.lcdc;
  case 0x41:
    gb_ppu_catch_up(g, cyc);
    return (uint8_t)(0x80 | g->stat | (g->lcd_on ? ((g->ly == g->lyc ? 4 : 0) | g->mode) : 0));
  case 0x42: return g->ppu.scy;
  case 0x43: return g->ppu.scx;
  case 0x44: gb_ppu_catch_up(g, cyc); return g->lcd_on ? g->ly : 0;
  case 0x45: return g->lyc;
  case 0x46: return g->io[0x46];
  case 0x47: return g->ppu.bgp;
  case 0x48: return g->ppu.obp0;
  case 0x49: return g->ppu.obp1;
  case 0x4a: return g->ppu.wy;
  case 0x4b: return g->ppu.wx;
  }
  return 0xff;
}

void gb_ppu_write(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc) {
  gb_ppu_catch_up(g, cyc);
  int resched = 0;
  switch (a & 0xff) {
  case 0x40:
    if ((v & 0x80) && !g->lcd_on) { /* on: line 0, dot 0 */
      g->lcd_on = 1;
      g->line_t = cyc;
      g->ppu_now = cyc;
      g->ly = 0;
      g->ppu.lcdc = v;
      line_start(g);
    } else if (!(v & 0x80) && g->lcd_on) { /* off */
      g->lcd_on = 0;
      g->ly = 0;
      g->mode = 0;
      g->stat_line = 0;
    }
    g->ppu.lcdc = v;
    resched = 1;
    break;
  case 0x41: g->stat = v & 0x78; stat_update(g); resched = 1; break;
  case 0x42: g->ppu.scy = v; break;
  case 0x43: g->ppu.scx = v; break;
  case 0x44: break; /* LY is read-only */
  case 0x45: g->lyc = v; stat_update(g); resched = 1; break;
  case 0x47: g->ppu.bgp = v; break;
  case 0x48: g->ppu.obp0 = v; break;
  case 0x49: g->ppu.obp1 = v; break;
  case 0x4a: g->ppu.wy = v; break;
  case 0x4b: g->ppu.wx = v; break;
  }
  if (resched) {
    gb_reschedule(g);
    g->resync |= GB_RESYNC_ALL;
  }
}
