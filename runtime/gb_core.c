/* gb_core.c — the DMG around the CPU: memory map, MBC1 cartridge, timer, joypad, serial, interrupts,
 * and the lazy scheduler that tells the dispatcher how far it may run before a device needs attention.
 *
 * Devices are lazy (the book's Chapter 2): each keeps the time it is caught up to. The CPU's accesses
 * to IO registers catch the device up to the time of the access; the dispatcher catches every device up
 * when the time passes next_event, the earliest moment a device could raise an *enabled* interrupt (or
 * the PPU reaches VBlank, which ends a frame).
 */
#include <string.h>

#include "gb.h"

/* ------------------------------------------------------------------ memory map */
static void map_eram(gb_t *g) {
  /* the sizes are powers of two (ERAM_SIZES, clamped to 0x8000): a mask instead of a % per page */
  if (g->mbc_ram_en && g->eram_size) {
    uint32_t bank = (g->mbc_mode && g->eram_size > 0x2000) ? (g->mbc_hi & 3) : 0, m = g->eram_size - 1;
    for (int p = 0xa0; p < 0xc0; p++) {
      uint8_t *q = g->eram + ((bank * 0x2000 + (uint32_t)(p - 0xa0) * 256) & m);
      g->rmap[p] = q;
      g->wmap[p] = q;
    }
    g->eram_dirty = 1; /* writable through the page table: dirty from the moment it is enabled */
  } else {
    for (int p = 0xa0; p < 0xc0; p++) { g->rmap[p] = NULL; g->wmap[p] = NULL; }
  }
}

void gb_map_rom(gb_t *g) {
  const uint8_t *r0 = g->rom + (g->rom0_bank * 0x4000u) % g->rom_size;
  const uint8_t *rx = g->rom + (g->rom_bank * 0x4000u) % g->rom_size;
  for (int p = 0; p < 0x40; p++) g->rmap[p] = r0 + p * 256;
  for (int p = 0x40; p < 0x80; p++) g->rmap[p] = rx + (p - 0x40) * 256;
}

static void map_all(gb_t *g) {
  for (int p = 0; p < 256; p++) { g->rmap[p] = NULL; g->wmap[p] = NULL; }
  gb_map_rom(g);
  for (int p = 0x80; p < 0xa0; p++) g->rmap[p] = g->ppu.vram + (p - 0x80) * 256; /* writes: slow (PPU catch-up) */
  map_eram(g);
  for (int p = 0xc0; p < 0xe0; p++) { g->rmap[p] = g->wram + (p - 0xc0) * 256; g->wmap[p] = g->wram + (p - 0xc0) * 256; }
  for (int p = 0xe0; p < 0xfe; p++) { g->rmap[p] = g->wram + (p - 0xe0) * 256; g->wmap[p] = g->wram + (p - 0xe0) * 256; }
  /* 0xFE (OAM and the unusable area) and 0xFF (IO, HRAM, IE) take the slow path */
}

/* ------------------------------------------------------------------ MBC1 */
static void mbc_write(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc) {
  if (g->mbc_type == 0) return;
  if (a < 0x2000) {
    g->mbc_ram_en = (v & 0x0f) == 0x0a;
    map_eram(g);
    return;
  }
  if (a < 0x4000) {
    g->mbc_lo = v & 0x1f;
    if (g->mbc_lo == 0) g->mbc_lo = 1;
  } else if (a < 0x6000) {
    g->mbc_hi = v & 3;
  } else {
    g->mbc_mode = v & 1;
  }
  uint32_t mask = g->rom_banks - 1; /* the bank count is a power of two */
  uint32_t bank = (((uint32_t)g->mbc_hi << 5) | g->mbc_lo) & mask;
  uint32_t bank0 = g->mbc_mode ? (((uint32_t)g->mbc_hi << 5) & mask) : 0;
  /* only the half whose bank changed; the RAM mapping only for a write that can change it (not 2000-3FFF) */
  if (bank0 != g->rom0_bank) {
    g->rom0_bank = bank0;
    const uint8_t *r0 = g->rom + (bank0 * 0x4000u) % g->rom_size;
    for (int p = 0; p < 0x40; p++) g->rmap[p] = r0 + p * 256;
    gb_resync_all(g, cyc);
  }
  if (bank != g->rom_bank) {
    g->rom_bank = bank;
    const uint8_t *rx = g->rom + (bank * 0x4000u) % g->rom_size;
    for (int p = 0x40; p < 0x80; p++) g->rmap[p] = rx + (p - 0x40) * 256;
    g->resync |= GB_RESYNC_ROMX; /* a block in 0x4000-0x7FFF must not run on into the new bank */
  }
  if (a >= 0x4000) map_eram(g);
}

/* ------------------------------------------------------------------ timer */
static const uint8_t TAC_SHIFT[4] = {10, 4, 6, 8}; /* the TIMA period is 1 << shift T-cycles */

static void timer_catch_up(gb_t *g, uint32_t t) {
  if (!(g->tac & 4)) { g->tima_t = t; return; }
  unsigned s = TAC_SHIFT[g->tac & 3];
  uint32_t mask = (s == 0) ? 0xffffffffu : (0xffffffffu >> s);
  uint32_t n = (((t - g->div_base) >> s) - ((g->tima_t - g->div_base) >> s)) & mask;
  g->tima_t = t;
  while (n) {
    uint32_t room = 256u - g->tima;
    if (n < room) { g->tima = (uint8_t)(g->tima + n); break; }
    n -= room;
    g->tima = g->tma;
    g->if_ |= 0x04;
  }
}

static uint32_t timer_next(gb_t *g) {
  if (!(g->tac & 4) || !(g->hram[0x7f] & 0x04)) return g->cyc + GB_NEVER;
  unsigned s = TAC_SHIFT[g->tac & 3];
  uint32_t P = 1u << s;
  uint32_t first = g->tima_t - ((g->tima_t - g->div_base) & (P - 1)) + P; /* the next tick after tima_t */
  return first + (255u - g->tima) * P;
}

/* ------------------------------------------------------------------ serial (no link partner) */
static void serial_catch_up(gb_t *g, uint32_t t) {
  if (g->serial_busy && !BEFORE(t, g->serial_end)) {
    g->serial_busy = 0;
    g->sb = 0xff;
    g->sc &= 0x7f;
    g->if_ |= 0x08;
  }
}

/* ------------------------------------------------------------------ the scheduler */
void gb_catch_up(gb_t *g, uint32_t t) {
  gb_ppu_catch_up(g, t);
  timer_catch_up(g, t);
  serial_catch_up(g, t);
}

void gb_reschedule(gb_t *g) {
  uint32_t best = gb_ppu_next_event(g), t;
  t = timer_next(g);
  if (BEFORE(t, best)) best = t;
  if (g->serial_busy && (g->hram[0x7f] & 0x08) && BEFORE(g->serial_end, best)) best = g->serial_end;
  g->next_event = best;
}

void gb_service_events(gb_t *g) {
  gb_catch_up(g, g->cyc);
  gb_reschedule(g);
}

int gb_service_interrupt(gb_t *g) {
  uint8_t pend = g->hram[0x7f] & g->if_ & 0x1f;
  if (!g->ime || !pend) return 0;
  int bit = __builtin_ctz(pend);
  g->if_ &= (uint8_t)~(1u << bit);
  g->ime = 0;
  if (g->on_irq) g->on_irq(g, g->pc);
  uint32_t cyc = g->cyc + 8;
  g->sp = (uint16_t)(g->sp - 1);
  gb_write8(g, g->sp, (uint8_t)(g->pc >> 8), cyc);
  cyc += 4;
  g->sp = (uint16_t)(g->sp - 1);
  gb_write8(g, g->sp, (uint8_t)g->pc, cyc);
  cyc += 8;
  g->cyc = cyc;
  g->pc = (uint16_t)(0x40 + 8 * bit);
  g->stats.irqs++;
  return 1;
}

/* ------------------------------------------------------------------ joypad */
static uint8_t joypad_read(gb_t *g) {
  uint8_t r = (uint8_t)(0xc0 | (g->p1_sel & 0x30) | 0x0f);
  if (!(g->p1_sel & 0x10)) r &= (uint8_t)~(g->keys & 0x0f);
  if (!(g->p1_sel & 0x20)) r &= (uint8_t)~((g->keys >> 4) & 0x0f);
  return r;
}

void gb_set_keys(gb_t *g, uint8_t keys) {
  uint8_t pressed = keys & (uint8_t)~g->keys;
  g->keys = keys;
  if (pressed) {
    uint8_t sel = 0;
    if (!(g->p1_sel & 0x10)) sel |= 0x0f;
    if (!(g->p1_sel & 0x20)) sel |= 0xf0;
    if (pressed & sel) g->if_ |= 0x10;
    if (g->stopped == 1) g->stopped = 0;
  }
}

/* ------------------------------------------------------------------ sound: gb_apu.c (GBRV-005) */
/* The unit requests no interrupt, so it never enters next_event and its writes need no resync. It is brought up to the
 * time of each access (gb_apu_read/write/div), and to the end of each frame by gb_run_frame. */

/* ------------------------------------------------------------------ the slow path */
static uint8_t io_read(gb_t *g, uint8_t r, uint32_t cyc) {
  switch (r) {
  case 0x00: return joypad_read(g);
  case 0x01: serial_catch_up(g, cyc); return g->sb;
  case 0x02: serial_catch_up(g, cyc); return (uint8_t)(g->sc | 0x7e);
  case 0x04: return (uint8_t)((cyc - g->div_base) >> 8);
  case 0x05: timer_catch_up(g, cyc); return g->tima;
  case 0x06: return g->tma;
  case 0x07: return (uint8_t)(g->tac | 0xf8);
  case 0x0f: gb_catch_up(g, cyc); return (uint8_t)(0xe0 | g->if_);
  default: break;
  }
  if (r >= 0x10 && r < 0x40) {
    uint8_t v = gb_apu_read(&g->snd, cyc, (uint16_t)(0xff00 | r));
    if (g->on_sound) g->on_sound(g, 'R', cyc, (uint16_t)(0xff00 | r), v);
    return v;
  }
  if (r >= 0x40 && r <= 0x4b) return gb_ppu_read(g, (uint16_t)(0xff00 | r), cyc);
  return 0xff;
}

static void io_write(gb_t *g, uint8_t r, uint8_t v, uint32_t cyc) {
  switch (r) {
  case 0x00: g->p1_sel = v & 0x30; return;
  case 0x01: serial_catch_up(g, cyc); g->sb = v; return;
  case 0x02:
    serial_catch_up(g, cyc);
    g->sc = v & 0x81;
    if ((v & 0x81) == 0x81) { g->serial_busy = 1; g->serial_end = cyc + 4096; }
    gb_reschedule(g);
    gb_resync_all(g, cyc);
    return;
  case 0x04:
    timer_catch_up(g, cyc);
    if (g->on_sound) g->on_sound(g, 'D', cyc, 0xff04, v);
    gb_apu_div(&g->snd, cyc); /* DIV's bit 4 clocks the sound unit's frame sequencer */
    g->div_base = cyc;
    g->tima_t = cyc;
    break;
  case 0x05: timer_catch_up(g, cyc); g->tima = v; break;
  case 0x06: timer_catch_up(g, cyc); g->tma = v; break;
  case 0x07: timer_catch_up(g, cyc); g->tac = v & 7; break;
  case 0x0f: gb_catch_up(g, cyc); g->if_ = v & 0x1f; break;
  case 0x46: { /* OAM DMA, all 160 bytes at once */
    gb_ppu_catch_up(g, cyc);
    g->io[0x46] = v;
    uint16_t src = (uint16_t)(v << 8);
    /* the 160 bytes lie in one 256-byte page: when the page table maps it, one copy (devices.js 974-997 does WRAM) */
    const uint8_t *pg = g->rmap[v];
    if (pg) memcpy(g->ppu.oam, pg, 0xa0);
    else
    for (int i = 0; i < 0xa0; i++) g->ppu.oam[i] = gb_peek(g, (uint16_t)(src + i));
    g->ppu.lineOf = -1;
    return;
  }
  default:
    if (r >= 0x10 && r < 0x40) {
      if (g->on_sound) g->on_sound(g, 'W', cyc, (uint16_t)(0xff00 | r), v);
      gb_apu_write(&g->snd, cyc, (uint16_t)(0xff00 | r), v);
      return;
    }
    if (r >= 0x40 && r <= 0x4b) { gb_ppu_write(g, (uint16_t)(0xff00 | r), v, cyc); return; }
    g->io[r] = v;
    return;
  }
  /* timer and IF writes change when the next interrupt can come */
  gb_reschedule(g);
  gb_resync_all(g, cyc);
}

uint8_t gb_read_slow(gb_t *g, uint16_t a, uint32_t cyc) {
  if (a >= 0xff80) return g->hram[a - 0xff80];
  if (a >= 0xff00) return io_read(g, (uint8_t)(a & 0x7f), cyc);
  if (a >= 0xfe00) return a < 0xfea0 ? g->ppu.oam[a - 0xfe00] : 0x00;
  if (a >= 0xa000 && a < 0xc000) return 0xff; /* cartridge RAM disabled or absent */
  if (a >= 0x8000 && a < 0xa000) return g->ppu.vram[a - 0x8000];
  return 0xff;
}

void gb_write_slow(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc) {
  if (a < 0x8000) { mbc_write(g, a, v, cyc); return; }
  if (a < 0xa000) { gb_ppu_catch_up(g, cyc); g->ppu.vram[a - 0x8000] = v; return; }
  if (a < 0xc000) {
    if (g->mbc_ram_en && g->eram_size) {
      uint32_t bank = (g->mbc_mode && g->eram_size > 0x2000) ? (g->mbc_hi & 3) : 0;
      g->eram[(bank * 0x2000 + (a - 0xa000)) % g->eram_size] = v;
      g->eram_dirty = 1;
    }
    return;
  }
  if (a < 0xfe00) { g->wram[a & 0x1fff] = v; return; }
  if (a < 0xff00) {
    if (a < 0xfea0) { gb_ppu_catch_up(g, cyc); g->ppu.oam[a - 0xfe00] = v; g->ppu.lineOf = -1; }
    return;
  }
  if (a == 0xffff) { /* IE */
    gb_catch_up(g, cyc);
    g->hram[0x7f] = v;
    gb_reschedule(g);
    gb_resync_all(g, cyc);
    return;
  }
  if (a >= 0xff80) { g->hram[a - 0xff80] = v; return; }
  io_write(g, (uint8_t)(a & 0x7f), v, cyc);
}

/* ------------------------------------------------------------------ lifecycle */
static const uint32_t ERAM_SIZES[6] = {0, 0x800, 0x2000, 0x8000, 0x20000, 0x10000};

int gb_init(gb_t *g, const uint8_t *rom, uint32_t rom_size, const gb_program *prog) {
  memset(g, 0, sizeof *g);
  if (rom_size < 0x8000 || (rom_size & (rom_size - 1))) return -1;
  g->rom = rom;
  g->rom_size = rom_size;
  g->rom_banks = rom_size / 0x4000;
  uint8_t type = rom[0x147];
  if (type == 0x00) g->mbc_type = 0;
  else if (type >= 0x01 && type <= 0x03) g->mbc_type = 1;
  else return -2; /* only ROM-only and MBC1 cartridges */
  uint8_t rs = rom[0x149];
  g->eram_size = rs < 6 ? ERAM_SIZES[rs] : 0;
  if (g->eram_size > sizeof g->eram) g->eram_size = sizeof g->eram;
  g->prog = prog;
  g->use_blocks = prog != NULL;
  g->span = ppu_span_words;
  gb_reset(g);
  return 0;
}

void gb_reset(gb_t *g) {
  /* the DMG's state when its boot ROM hands over at 0x0100 */
  g->a = 0x01; g->fz = 1; g->fn = 0; g->fh = 1; g->fc = 1;
  g->b = 0x00; g->c = 0x13; g->d = 0x00; g->e = 0xd8; g->h = 0x01; g->l = 0x4d;
  g->sp = 0xfffe; g->pc = 0x0100;
  g->ime = 0; g->ei_pending = 0; g->halted = 0; g->stopped = 0;
  g->cyc = 0;
  g->resync = 0;
  memset(g->wram, 0, sizeof g->wram);
  memset(g->hram, 0, sizeof g->hram);
  memset(g->io, 0xff, sizeof g->io);
  memset(&g->ppu, 0, sizeof g->ppu);
  g->mbc_ram_en = 0; g->mbc_lo = 1; g->mbc_hi = 0; g->mbc_mode = 0;
  g->rom_bank = g->rom_banks > 1 ? 1 : 0;
  g->rom0_bank = 0;
  g->if_ = 0x01;
  g->hram[0x7f] = 0x00;
  g->div_base = (uint32_t)(0u - 0xabccu); /* DIV reads 0xAB */
  g->tima = 0; g->tma = 0; g->tac = 0; g->tima_t = 0;
  g->p1_sel = 0x30; g->keys = 0;
  g->sb = 0; g->sc = 0; g->serial_busy = 0;
  /* the sound unit as the boot ROM leaves it. Its frame sequencer steps where DIV's bit 4 falls: DIV's counter is 0xABCC
   * at time 0, so first at 0x1434 (the book's DIV starts at 0, its first step at 8192) */
  gb_apu_reset(&g->snd, GB_APU_SEQ - ((0u - g->div_base) & (GB_APU_SEQ - 1)));
  /* the PPU: LCD on, line 0 */
  g->ppu.lcdc = 0x91; g->ppu.bgp = 0xfc; g->ppu.obp0 = 0xff; g->ppu.obp1 = 0xff;
  g->ppu.lineOf = -1;
  ppu_frame_start(&g->ppu);
  g->stat = 0; g->lyc = 0; g->ly = 0; g->mode = 2; g->stat_line = 0;
  g->lcd_on = 1; g->line_t = 0; g->ppu_now = 0; g->drawn = 0;
  g->frames = 0; g->frame_done = 0;
  for (int i = 0; i < GB_LOOKUP_CACHE; i++) { g->lcache[i].key = 0; g->lcache[i].e = NULL; }
  memset(&g->stats, 0, sizeof g->stats);
  map_all(g);
  gb_reschedule(g);
}

/* ------------------------------------------------------------------ utilities */
uint32_t gb_crc32(const uint8_t *p, uint32_t n) {
  uint32_t c = 0xffffffffu;
  for (uint32_t i = 0; i < n; i++) {
    c ^= p[i];
    for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xedb88320u & (0u - (c & 1)));
  }
  return ~c;
}

uint32_t gb_frame_hash(const gb_t *g) {
  uint32_t h = 2166136261u;
  for (int i = 0; i < PPU_W * PPU_H; i++) h = (h ^ g->ppu.fb[i]) * 16777619u;
  return h;
}
