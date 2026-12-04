/* gb.h — the Game Boy (DMG) runtime shared by the host harness and the ESP32-P4 firmware.
 *
 * One machine, two engines:
 *   - an SM83 interpreter (gb_interp.c), generated from recomp/sm83.js;
 *   - recompiled blocks: C functions generated per game by recomp/gbrv-recomp.js from the same table,
 *     compiled to RV32 by riscv32-esp-elf-gcc (or to x86 for host tests).
 * The dispatcher (gb_run.c) runs a compiled block when one starts at PC and ends before the next device
 * event that could raise an interrupt (the "horizon"); otherwise it interprets. Devices are lazy: each
 * one is caught up to the current time only when the CPU touches it or an event is due.
 *
 * Time is counted in T-cycles (4,194,304 per second; an M-cycle is 4) in a wrapping uint32_t. Compare
 * times with BEFORE(a, b), never with <.
 */
#ifndef GB_H
#define GB_H
#include <stddef.h>
#include <stdint.h>

#include "gb_apu.h"
#include "ppu_span.h"

#ifdef __cplusplus
extern "C" {
#endif

#define GB_CYCLES_PER_FRAME 70224u
#define GB_CYCLES_PER_LINE 456u
#define BEFORE(a, b) ((int32_t)((uint32_t)(a) - (uint32_t)(b)) < 0)
#define GB_NEVER 0x7fffffffu /* added to the current time: "no event" */

/* joypad bits (gb_t.keys, 1 = pressed) */
enum {
  GB_RIGHT = 1 << 0, GB_LEFT = 1 << 1, GB_UP = 1 << 2, GB_DOWN = 1 << 3,
  GB_A = 1 << 4, GB_B = 1 << 5, GB_SELECT = 1 << 6, GB_START = 1 << 7,
};

typedef struct gb gb_t;

#ifndef GB_HRAM_ALIGN
#define GB_HRAM_ALIGN 4 /* see struct gb's hram */
#endif

/* Why a write asks the running engine to stop after this instruction (GBRV-004 A1). */
enum {
  GB_RESYNC_ALL = 1,  /* every engine stops: an interrupt may be pending, the next event moved, or the bank at
                         0x0000-0x3FFF changed (MBC1 mode 1) */
  GB_RESYNC_ROMX = 2, /* the bank at 0x4000-0x7FFF changed: code running there stops (it must not run on into the new
                         bank's bytes); compiled code in 0x0000-0x3FFF continues, because bank 0 did not move and its
                         reads of 0x4000-0x7FFF go through the page table, which the write has updated */
};
/* A compiled block: runs from its start PC, returns the next PC, keeps g->cyc and the registers. */
/* A compiled region (GBRV-002): a group of blocks in one function. `entry` says which of its blocks to start with;
 * it returns the PC where it stopped. */
typedef uint16_t (*gb_block_fn)(gb_t *g, unsigned entry);

typedef struct {
  uint16_t pc;     /* the block's first instruction */
  uint16_t maxcyc; /* the most T-cycles any path through the block takes */
  uint16_t entry;  /* the block's index in its region */
  gb_block_fn fn;  /* the region */
} gb_block_ent;

typedef struct {
  const gb_block_ent *ents; /* sorted by pc */
  uint32_t n;
} gb_bank_blocks;

/* What a recompiled game provides (generated table.c); NULL for "interpreter only". */
typedef struct {
  const char *name;
  uint32_t rom_crc32; /* the ROM the code was generated from; checked at load */
  uint32_t nbanks;
  const gb_bank_blocks *banks; /* [nbanks]; bank 0 holds 0x0000-0x3FFF */
} gb_program;

typedef struct {
  uint64_t blocks_run, block_cycles; /* calls of compiled regions and the T-cycles they ran */
  uint64_t region_blocks;            /* blocks run inside those calls (>= blocks_run: direct jumps within a region) */
  uint64_t interp_insns, interp_cycles;
  uint64_t halt_cycles, irqs, lookups, lookup_misses, horizon_refusals;
} gb_stats;

#define GB_LOOKUP_CACHE 4096

struct gb {
  /* ---- CPU (registers live here between blocks; blocks keep them in locals) */
  uint8_t a, b, c, d, e, h, l;
  uint8_t fz, fn, fh, fc; /* flags, each 0 or 1 */
  uint16_t sp, pc;
  uint8_t ime, ei_pending, halted, stopped;
  uint32_t cyc;        /* now */
  uint32_t next_event; /* the earliest time a device may next raise an enabled interrupt (or VBlank) */
  uint32_t horizon;    /* min(next_event, the end of the frame's time budget): blocks must end by it */
  volatile uint8_t resync; /* GB_RESYNC_* bits, set by slow-path writes; the dispatcher clears them after every run */

  /* ---- memory map: 256-byte pages; NULL = slow path (gb_read_slow / gb_write_slow) */
  const uint8_t *rmap[256];
  uint8_t *wmap[256];

  /* ---- cartridge (MBC1) */
  const uint8_t *rom;
  uint32_t rom_size, rom_banks;
  uint8_t mbc_type; /* 0 none, 1 MBC1 */
  uint8_t mbc_ram_en, mbc_lo, mbc_hi, mbc_mode;
  uint32_t rom_bank;  /* bank mapped at 0x4000-0x7FFF */
  uint32_t rom0_bank; /* bank mapped at 0x0000-0x3FFF (MBC1 mode 1 can change it) */
  uint8_t eram[0x8000];
  uint32_t eram_size;
  uint8_t eram_dirty;

  /* ---- memories */
  uint8_t wram[0x2000];
  /* 0xFF80-0xFFFF; hram[0x7f] is IE. Aligned (GBRV-003): hir/gbx.c copies it twice per slice, and at the odd offset it
   * had (0xa845) the P4 ROM's memcpy copied byte by byte, 650 instead of 137 cycles per copy; aligning it took 46.5 us
   * per SML frame off the bookc engine on the chip and changed nothing for the others. GB_HRAM_ALIGN overrides it. */
  uint8_t hram[0x80] __attribute__((aligned(GB_HRAM_ALIGN)));
  uint8_t io[0x80];   /* raw IO register storage for registers without a device */

  /* ---- interrupts */
  uint8_t if_; /* IF; IE is hram[0x7f] */

  /* ---- timer */
  uint32_t div_base; /* the time DIV's internal 16-bit counter was zero */
  uint8_t tima, tma, tac;
  uint32_t tima_t; /* the time TIMA is up to date at */

  /* ---- joypad */
  uint8_t p1_sel; /* bits 4-5 as written */
  uint8_t keys;   /* GB_* bits, 1 = pressed */

  /* ---- serial (no partner: a transfer completes after 8 bits with 0xFF received) */
  uint8_t sb, sc;
  uint32_t serial_end;
  uint8_t serial_busy;

  /* ---- PPU timing (pixels are drawn by the span renderers into ppu.fb) */
  struct ppu ppu;
  uint8_t stat, ly, lyc, mode, stat_line, lcd_on;
  uint32_t line_t; /* the time the current line began */
  uint32_t ppu_now; /* the time the PPU is caught up to */
  int drawn;        /* pixels of the current line already drawn */
  uint32_t frames;  /* completed frames (VBlank starts) */
  uint8_t frame_done;
  void (*span)(struct ppu *p, int y, int p0, int p1); /* the renderer */

  /* ---- compiled code */
  const gb_program *prog;
  struct { uint32_t key; const gb_block_ent *e; } lcache[GB_LOOKUP_CACHE];
  uint8_t use_blocks; /* 0: interpreter only */

  gb_stats stats;
  /* optional: called for each (bank, pc) where the dispatcher found no block (hybrid recompilation) */
  void (*on_miss)(gb_t *g, uint32_t bank, uint16_t pc);
  /* host builds with -DGB_PROFILE: called before each interpreted instruction */
  void (*on_insn)(gb_t *g, uint16_t pc);
  void (*on_irq)(gb_t *g, uint16_t ret_pc); /* an interrupt is dispatched; ret_pc is where its RETI will return */
  /* GBRV-002 Phase B: another engine for compiled code (hir/gbx.c, the book's Host IR compiled to RV32). The
   * dispatcher calls it at the point where it would look up a block; it returns 1 if it ran anything. NULL: none. */
  int (*slice)(gb_t *g);
  /* host test hook: called around each compiled block (lockstep checking) */
  void (*on_block)(gb_t *g, const gb_block_ent *b, int after);
  void *user;
  /* host test hook (GBRV-005): every access the sound unit sees, before it sees it: kind 'W' a write to 0xFF10-0xFF3F,
   * 'D' a write to DIV, 'R' a read of 0xFF10-0xFF3F (for 'R', v is the value read, and the hook runs after it) */
  void (*on_sound)(gb_t *g, char kind, uint32_t cyc, uint16_t addr, uint8_t v);

  /* ---- the sound unit (GBRV-005, gb_apu.c). Last, so that every field above keeps its offset except those that
   * followed the old 0x30-byte register copy (hir/ours/gbt.js asserts the offsets its modules were made for). */
  gb_apu snd;
};

/* ---- lifecycle */
int gb_init(gb_t *g, const uint8_t *rom, uint32_t rom_size, const gb_program *prog);
void gb_reset(gb_t *g);

/* ---- running */
/* Runs until the next frame completes (VBlank begins) or one frame's worth of time passes with the LCD off.
 * Returns 1 if a new frame is in g->ppu.fb. At its end the sound unit is brought up to g->cyc: the samples made since
 * the last gb_apu_take(&g->snd, ...) are in g->snd. */
int gb_run_frame(gb_t *g);
void gb_set_keys(gb_t *g, uint8_t keys);
/* Executes one instruction (or one HALT wait / interrupt dispatch) in the interpreter: the reference step. */
void gb_interp_step(gb_t *g);
/* Interprets exactly one instruction: no interrupt check, no HALT wait, no EI bookkeeping (gb_interp.c). */
void gb_interp_one(gb_t *g);
/* Interprets instructions until a control transfer completes, an event is due, or a write asks to resync. */
void gb_interp_run(gb_t *g, uint32_t horizon);

/* ---- devices (gb_core.c) */
uint8_t gb_read_slow(gb_t *g, uint16_t a, uint32_t cyc);
void gb_write_slow(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc);
void gb_catch_up(gb_t *g, uint32_t t); /* brings every device to time t */
void gb_reschedule(gb_t *g);           /* recomputes next_event */
void gb_service_events(gb_t *g);       /* catch up to g->cyc and reschedule */
int gb_service_interrupt(gb_t *g);     /* if an interrupt is taken: push PC, jump; returns 1 */
void gb_map_rom(gb_t *g);
void gb_ppu_catch_up(gb_t *g, uint32_t t);
uint32_t gb_ppu_next_event(gb_t *g);
void gb_ppu_write(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc);
uint8_t gb_ppu_read(gb_t *g, uint16_t a, uint32_t cyc);

/* ---- bus access with the page-table fast path; cyc is the time of the access.
 * always_inline: a region (GBRV-002) is one large function, and past gcc's inlining budget for large functions these
 * became real calls on every guest load and store (Metroid II, regions of 32 blocks: 1,477 calls to gb_read8 and
 * 1,144 to gb_write8 left in the code, and the game ran slower than with one block per function). */
#define GB_ALWAYS_INLINE static inline __attribute__((always_inline))
/* A write that sets GB_RESYNC_ALL also pulls the horizon down to its own time (GBRV-004 A2), so compiled code's test
 * before each direct jump, BEFORE(g->horizon, cyc + MAXCYC), catches it without a second load of resync. The
 * dispatcher sets the horizon afresh before every run, so a clamp never outlives the run that made it. */
static inline void gb_resync_all(gb_t *g, uint32_t cyc) {
  g->resync |= GB_RESYNC_ALL;
  g->horizon = cyc;
}

GB_ALWAYS_INLINE uint8_t gb_read8(gb_t *g, uint16_t a, uint32_t cyc) {
  const uint8_t *p = g->rmap[a >> 8];
  if (__builtin_expect(p != NULL, 1)) return p[a & 0xff];
  return gb_read_slow(g, a, cyc);
}
GB_ALWAYS_INLINE void gb_write8(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc) {
  uint8_t *p = g->wmap[a >> 8];
  if (__builtin_expect(p != NULL, 1)) {
    p[a & 0xff] = v;
    return;
  }
  gb_write_slow(g, a, v, cyc);
}
/* code fetch for the interpreter (no device catch-up: code is never in IO registers) */
static inline uint8_t gb_peek(gb_t *g, uint16_t a) {
  const uint8_t *p = g->rmap[a >> 8];
  if (__builtin_expect(p != NULL, 1)) return p[a & 0xff];
  if (a >= 0xff80) return g->hram[a - 0xff80];
  if (a >= 0xfe00 && a < 0xfea0) return g->ppu.oam[a - 0xfe00];
  if (a >= 0x8000 && a < 0xa000) return g->ppu.vram[a - 0x8000];
  return 0xff;
}

uint32_t gb_crc32(const uint8_t *p, uint32_t n);
uint32_t gb_frame_hash(const gb_t *g); /* FNV-1a of the 160x144 shades */

#ifdef __cplusplus
}
#endif
#endif
