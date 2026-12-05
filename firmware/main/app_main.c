/* gbrv-p4 — Game Boy games recompiled to RV32, on the PicoCalc's ESP32-P4.
 *
 * Tasks:
 *   emu      core 1, prio 5   runs the machine (compiled blocks + interpreter), paced to 59.73 frames/s (by the
 *                             esp_timer, or with sound on by the audio DMA through the snd task), and executes every
 *                             console command between frames
 *   snd      core 0, prio 6   (GBRV-008, snd0.c) replays the emulator core's log of sound accesses into the sound
 *                             unit, which makes the samples, and plays them (sound.c)
 *   lcd      core 0, prio 4   draws the newest finished frame, 2x, on the ST7365P
 *   kbd      core 0, prio 5   polls the keyboard controller every 20 ms
 *   console  core 0, prio 3   reads command lines from UART0 and queues them for emu
 *
 * Console commands (each reply ends with "#OK <command>"):
 *   help | games | game N|NAME | reset | mode compiled|interp | keys SPEC|none | press SPEC FRAMES
 *   stats | hash | shot | renderer none|ref|span|packed|words|pie | palette green|gray | misses [clear]
 *   run FRAMES [KEYSCRIPT|-] [SEED:START] [EVERY]   reset, then run unpaced with scripted input,
 *                                                    printing "#HASH frame hash" every EVERY frames
 *   engine gcc|book|bookc|ours|oursc (GBRV-002: compiled mode runs our gcc regions, the book's RV32 image, or the
 *                          same Host IR as C through gcc; GBRV-004: ours runs our own regions through the book's
 *                          RV32 backend (Stage 1), oursc the same regions printed as C for gcc (Stage 0))
 *   turbo on|off | lcd on|off | lcd mhz N | lcd full on|off | lcd sync latest|skip | status on|off | hold | reboot
 *   sound [on|off] | sound tone [HZ] [MS] | sound hash on|off | sound clear | volume N    (GBRV-005) the sound unit's
 *                          samples on the PicoCalc's speakers; `sound` alone prints the state and the measured rate;
 *                          with `sound hash on`, `run` prints "#SND frame hash cumulative-hash samples" beside #HASH
 *   sound synth | sound none | sound path 0|1   (GBRV-008) synth: samples made, the driver off; none: no sound unit
 *                          at all (a measurement; NR52 reads see no channel); path 0 (default): synthesis and the
 *                          driver on core 0 (snd0.c), path 1: both on the emulator core as before. `run` also prints
 *                          "#CORE0 {...}": core 0's work and core 1's waits over the run
 *   pie test [N] [SEED] | pie bench [FRAMES]        (GBRV_PIE builds) the PIE renderer checked against words,
 *                                                    and the renderers and PIE operations timed alone
 *   cal info | cal list | cal run NAME [ITERS] [SIZE] [ARG] [MEM] | cal sweep NAME MEM | cal pipe
 *                                                    (GBRV-003) micro-benchmarks and counters for the cost model;
 *                                                    `run` also prints "#PERF {...}": core 1's counters over the run
 *   (GBRV_P4JIT builds, GBRV-004 Stage 3, firmware/main/p4jit.c)
 *   xmem [heap|iram]                                 generated code in the code cache, called (step a)
 *   js bench | js eval CODE | js gc                  QuickJS in the p4c task (core 0)
 *   p4 load | p4 compile K|A-B|all | p4 bg [SEL] | p4 status | p4 stop | p4 cache
 *                                                    our compiler on the chip; engine p4 runs what it compiled
 */
#include <inttypes.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "calibrate.h"
#include "console.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "gb.h"
#include "gb_script.h"
#include "gbrv_games.h"
#ifdef GBRV_HIR
#include "gbx.h"
#endif
#include "kbd.h"
#include "lcd.h"
#ifdef GBRV_P4JIT
#include "p4jit.h"
#endif
#include "snd0.h"
#include "sdcard.h"
#include "sound.h"

static const char *TAG = "gbrv";
#define FRAME_US 16742.706 /* 70224 T-cycles at 4,194,304 Hz */

#ifdef GBRV_G_PSRAM
/* GBRV-007 item 3, a measurement variant only: with the L2 at 512 KB, IDF's sram_high (0x80000 - L2 size) is empty and
 * G no longer fits in internal RAM; it goes to PSRAM (CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY) */
#include "esp_attr.h"
EXT_RAM_BSS_ATTR
#endif
static gb_t G; /* internal SRAM: the machine is hot */
static int engine_book; /* compiled-code engine: 0 gcc, 1 book (RV32 image), 2 bookc, 3 ours, 4 oursc, 5 p4 (apply_mode) */
static const char *const engine_names[] = {"gcc", "book", "bookc", "ours", "oursc", "p4"};
static uint32_t cur_crc; /* the running ROM's CRC-32, which a program must match */
/* the status line's name for compiled mode under the program engines (0 gcc, 3 ours, 4 oursc) */
static const char *compiled_label(void) {
  return engine_book == 3 ? "OURS" : engine_book == 4 ? "OURS C" : engine_book == 5 ? "P4" : "COMPILED";
}
static int cur_game = -1;
static uint8_t *rom_copy;    /* the ROM in PSRAM */
static uint8_t *miss_bits;   /* (bank, pc) where the dispatcher found no block, for hybrid recompilation */
static uint32_t miss_bits_n;
static QueueHandle_t cmdq;

/* Frame hand-off, a triple buffer: emu writes tb[tb_back] and swaps it with tb_mid; the lcd task swaps tb_mid with
 * tb_front when a newer frame is there and draws tb_front. The lcd task always draws the newest finished frame, and
 * neither side waits for the other. ("lcd sync skip" restores the old rule: offer a frame only when the lcd is idle.) */
static uint8_t (*tb)[PPU_W * PPU_H]; /* 3 x 23,040 bytes in PSRAM (allocated in app_main): internal RAM is scarce */
static int tb_back = 0, tb_mid = 1, tb_front = 2;
static volatile int tb_fresh, disp_busy, lcd_enabled = 1, lcd_skip;
static portMUX_TYPE tb_mux = portMUX_INITIALIZER_UNLOCKED;
static volatile uint32_t disp_frames, disp_lines, disp_us, lcd_req_hz;
static volatile int lcd_full; /* lcd full on: redraw every line of every picture (to measure the panel) */
static volatile uint32_t disp_fps_x10; /* pictures per second over the last half second, for the status bar */
static TaskHandle_t lcd_h;
static uint16_t palette[4] = {0xe7da, 0x8e0e, 0x334a, 0x08c4}; /* DMG green */

static const char *renderer_name;

/* On-screen status: two text bars in the free strips above (rows 0-15) and below (304-319) the 2x picture, and a help
 * page. emu publishes its numbers every 30 frames; the lcd task redraws a bar only when its text changed. */
static volatile int show_status = 1, help_on, status_dirty = 1;
static volatile uint32_t bar_load_x10, bar_fps_x10, bar_share;
static const uint16_t BAR_BG = 0x0000, BAR_FG = 0xc618, BAR_GREEN = 0x07e0, BAR_ORANGE = 0xfc00, BAR_BLUE = 0x7dff;

/* sound (GBRV-005): on = the unit makes samples and the I2S plays them (and paces the emulator); off = the unit keeps
 * its state without samples (gb_apu mute), the channel is stopped, the esp_timer paces */
static int snd_hash;                   /* `sound hash on`: run prints #SND lines */
static int snd_synth; /* GBRV-008 `sound synth`: the unit makes samples, the driver is off (measures synthesis alone) */
static int snd_none;  /* GBRV-008 `sound none`: no unit at all (G.snd in GB_APU_NONE), to measure the floor */
static int snd_path;  /* GBRV-008: 0 = the sound unit on core 0 fed by G.snd's log (snd0.c), 1 = G.snd itself (before) */
static uint64_t snd_clear_t;           /* when the sound statistics were cleared (for the measured rate) */
static int core0(void) { return snd_path == 0 && !snd_none; }
/* the mode of the unit that makes the samples: G.snd (path 1) or core 0's (path 0) */
static uint8_t unit_mute(void) { return sound_enabled() || snd_synth ? GB_APU_PLAY : GB_APU_MUTE; }
static void apply_sound(int on) {
  if (core0()) snd0_drain(); /* core 0 idle: never inside i2s_channel_write while the channel is switched */
  sound_enable(on);
  if (snd_none) G.snd.mute = GB_APU_NONE;
  else if (snd_path == 0) snd0_mute(unit_mute());
  else G.snd.mute = unit_mute();
  status_dirty = 1;
}
/* after gb_init cleared G.snd */
static void attach_unit(void) {
  if (snd_none) G.snd.mute = GB_APU_NONE;
  else if (snd_path == 0) snd0_attach(&G.snd); /* LAZY with the log; core 0's unit is reset (its mode kept) */
  else G.snd.mute = unit_mute();
}
/* sound path 0|1: the full unit's state moves to the side that makes the samples, so nothing is lost or changed */
static void set_path(int p) {
  if (p == snd_path) return;
  if (!snd_none && p == 1) {
    snd0_drain();
    G.snd = *snd0_unit(); /* current to the last frame's end, its samples taken */
    G.snd.log = NULL;
    G.snd.mute = unit_mute();
  } else if (!snd_none) {
    G.snd.mute = unit_mute();
    snd0_adopt(&G.snd);
  }
  snd_path = p;
}
/* core 0's work (snd0.c, since the last `sound clear` or `run`) and the driver's (sound.c, since `since`), per frame */
static void print_snd0(const char *tag, uint32_t frames, const sound_stats_t *since) {
  snd0_stats_t a;
  sound_stats_t b;
  snd0_get_stats(&a);
  sound_get_stats(&b);
  b.conv_cyc -= since->conv_cyc;
  b.write_cyc -= since->write_cyc;
  double f = frames ? frames : a.frames ? a.frames : 1, mhz = 360.0;
  printf("#CORE0 {\"tag\":\"%s\",\"path\":%d,\"frames\":%" PRIu32 ",\"events\":%" PRIu32 ",\"slots\":%" PRIu32
         ",\"samples\":%" PRIu32 ",\"c0_unit_us\":%.2f,\"c0_unit_ins\":%.0f,\"c0_hash_us\":%.2f,\"c0_play_us\":%.2f"
         ",\"conv_us\":%.2f,\"write_us\":%.2f,\"sleeps\":%" PRIu32 ",\"wakes\":%" PRIu32 ",\"full\":%" PRIu32
         ",\"c1_waits\":%" PRIu32 ",\"c1_paced\":%" PRIu32 ",\"c1_drains\":%" PRIu32 ",\"c1_wait_us\":%.1f}\n",
         tag, snd_path, a.frames, a.events, a.slots, a.samples, a.unit_cyc / mhz / f, a.unit_ins / f,
         a.hash_cyc / mhz / f, a.play_cyc / mhz / f, b.conv_cyc / mhz / f, b.write_cyc / mhz / f, a.sleeps, a.wakes,
         a.full, a.c1_waits, a.c1_paced, a.c1_drains, a.c1_wait_us / f);
}

static const char *short_name(void) {
  if (cur_game < 0) return "-";
  const char *n = gbrv_games[cur_game].name;
  if (!strcmp(n, "metroid2")) return "METROID 2";
  if (!strcmp(n, "sml")) return "MARIO";
  if (!strcmp(n, "sml2")) return "MARIO 2";
  return n;
}

/* "LEFT ... RIGHT" padded to 26 columns; returns the index where RIGHT starts */
static int two_sided(char *out, const char *left, const char *right) {
  int l = (int)strlen(left), r = (int)strlen(right);
  if (l + 1 + r > 26) l = 26 - 1 - r;
  if (l < 0) l = 0;
  memset(out, ' ', 26);
  memcpy(out, left, (size_t)l);
  memcpy(out + 26 - r, right, (size_t)r);
  out[26] = 0;
  return 26 - r;
}

static void draw_help(void) {
  char l[4][64];
  if (sound_enabled()) snprintf(l[0], 64, "GAME  %s  SOUND %d", short_name(), sound_volume());
  else snprintf(l[0], 64, "GAME  %s  SOUND OFF", short_name());
  snprintf(l[1], 64, "MODE  %s %u%%", G.slice ? (engine_book == 2 ? "BOOK C" : "BOOK RV32") : G.use_blocks ? compiled_label() : "INTERP", (unsigned)bar_share);
  snprintf(l[2], 64, "DRAW  %s SPI %u LCD %u", renderer_name, (unsigned)(lcd_actual_khz() / 1000),
           (unsigned)(disp_fps_x10 / 10));
  snprintf(l[3], 64, "CPU   %u.%u%% OF CORE 1", (unsigned)(bar_load_x10 / 10), (unsigned)(bar_load_x10 % 10));
  const char *page[20] = {
      "GBRV ON THE PICOCALC", "",
      "ARROWS     D-PAD", "X  K  L    A", "Z  J       B", "ENTER      START", "SPACE      SELECT",
      "F1 F2 F3   CHOOSE GAME", "F4         STATUS BARS", "F5         COMPILED/INTERP", "F6         RENDERER",
      "F7         SPI 40/60/80MHZ", "F8         PALETTE", "F9         HELP AND PAUSE", "F10        SOUND ON/OFF",
      "ESC        RESET GAME",
      l[0], l[1], l[2], l[3]};
  for (int i = 0; i < 20; i++)
    lcd_text_line(i * 16, page[i], i == 0 ? BAR_GREEN : BAR_FG, i >= 2 && i < 16 ? 11 : -1, 0xffff, BAR_BG);
}

static void draw_bars(void) {
  static char last_top[27], last_bot[27];
  char top[27], bot[27], right[32];
  if (!show_status) {
    if (last_top[0] || last_bot[0]) {
      lcd_text_line(0, "", BAR_FG, -1, BAR_FG, BAR_BG);
      lcd_text_line(304, "", BAR_FG, -1, BAR_FG, BAR_BG);
      last_top[0] = last_bot[0] = 0;
    }
    return;
  }
  int compiled = G.use_blocks;
  /* top: GAME .... MODE RENDERER, the mode green (compiled) or orange (interpreted), the renderer light blue */
  const char *mode = G.slice ? (engine_book == 2 ? "BOOK C" : "BOOK") : compiled ? compiled_label() : "INTERP";
  compiled = compiled || G.slice != NULL;
  char mr[32];
  snprintf(mr, sizeof mr, "%s  %s", mode, renderer_name);
  int split = two_sided(top, short_name(), mr);
  uint16_t topcol[26];
  for (int i = 0; i < 26; i++)
    topcol[i] = i < split ? BAR_FG : i < split + (int)strlen(mode) ? (compiled ? BAR_GREEN : BAR_ORANGE) : BAR_BLUE;
  /* GBRV-005: the sound's state where the LCD rate was (the LCD rate is on the help page) */
  if (sound_enabled()) snprintf(right, sizeof right, "SND %d", sound_volume());
  else snprintf(right, sizeof right, "SND OFF");
  char left[48];
  snprintf(left, sizeof left, "CPU %u%%  FPS %u.%u", (unsigned)((bar_load_x10 + 5) / 10), (unsigned)(bar_fps_x10 / 10),
           (unsigned)(bar_fps_x10 % 10));
  two_sided(bot, left, right);
  if (status_dirty || strcmp(top, last_top)) {
    lcd_text_colors(0, top, topcol, BAR_BG);
    strcpy(last_top, top);
  }
  if (status_dirty || strcmp(bot, last_bot)) {
    lcd_text_line(304, bot, BAR_FG, -1, BAR_FG, BAR_BG);
    strcpy(last_bot, bot);
  }
  status_dirty = 0;
}

/* run state */
static uint8_t con_keys, turbo;
static uint32_t press_left;
static uint8_t press_keys;
#ifdef GBRV_PIE
static const char *renderer_name = "pie"; /* pixel-identical to words on all three games, 0.38-0.56 of its time */
#else
static const char *renderer_name = "words";
#endif

/* statistics over the last reporting window */
static struct {
  uint32_t frames, emu_us_max;
  uint64_t emu_us, t0;
  uint64_t blocks_cyc0, interp_cyc0;
} win;

/* ------------------------------------------------------------------ games */
static void on_miss(gb_t *g, uint32_t bank, uint16_t pc) {
  uint32_t off = bank * 0x4000u + (pc & 0x3fffu);
  if (miss_bits && off / 8 < miss_bits_n) miss_bits[off >> 3] |= (uint8_t)(1u << (off & 7));
#ifdef GBRV_P4JIT
  p4_on_miss(bank, pc); /* the background compiler takes missed regions first */
#endif
}

static void span_none(struct ppu *p, int y, int p0, int p1) {} /* for timing the CPU alone */

static void set_renderer(const char *name) {
  /* renderer_name must point at a constant: the command line it came from is reused */
  if (!strcmp(name, "none")) { G.span = span_none; renderer_name = "none"; }
  else if (!strcmp(name, "ref")) { G.span = ppu_span_ref; renderer_name = "ref"; }
  else if (!strcmp(name, "span")) { G.span = ppu_span; renderer_name = "span"; }
  else if (!strcmp(name, "packed")) { G.span = ppu_span_packed; renderer_name = "packed"; }
#ifdef GBRV_PIE
  else if (!strcmp(name, "pie")) { G.span = ppu_span_pie; renderer_name = "pie"; }
#endif
  else { G.span = ppu_span_words; renderer_name = "words"; }
}

/* GBRV-002 Phase B: which engine runs compiled code. 0 (gcc): our gcc-compiled regions (gb_run.c's blocks); 1 (book):
 * the book's Host IR regions compiled to RV32 by the book's own backend (hir/gbx.c); 2 (bookc): the same Host IR
 * module printed as C by the book's toC and compiled by gcc (step 5). Book engines exist for games that link an
 * image; what an image cannot run falls back to the interpreter, so each engine is measured alone. */

static const char *mode_name(void) {
  return G.slice || (G.use_blocks && engine_book >= 3) ? engine_names[engine_book] : G.use_blocks ? "compiled" : "interp";
}

/* GBRV-004: engines 3 (ours) and 4 (oursc) are programs of the same shape as gcc's (gb_program: the bank tables of the
 * same regions, other region functions), run by the same dispatcher; switching programs empties the dispatcher's
 * lookup cache, whose entries point into the old program's tables (as gb_init leaves it). */
static const gb_program *engine_program(const gbrv_game *gm) {
  if (!gm) return NULL;
#ifdef GBRV_P4JIT
  if (engine_book == 5) return p4_program(cur_crc); /* GBRV-004 Stage 3: the regions compiled on the chip */
#endif
  const gb_program *p = engine_book == 3 ? gm->ours : engine_book == 4 ? gm->oursc : gm->prog;
  return p && p->rom_crc32 == cur_crc ? p : NULL;
}
static void use_program(const gb_program *p) {
  if (G.prog == p) return;
  G.prog = p;
  for (int i = 0; i < GB_LOOKUP_CACHE; i++) { G.lcache[i].key = 0; G.lcache[i].e = NULL; }
}

/* compiled: the selected engine; otherwise the interpreter alone */
static void apply_mode(int compiled) {
#ifdef GBRV_HIR
  const gbrv_game *gm = cur_game >= 0 ? &gbrv_games[cur_game] : NULL;
  const void *img = !gm ? NULL : engine_book == 1 ? gm->hir : engine_book == 2 ? gm->hirc : NULL;
  if (compiled && img) {
    gbx_use(&G, (const gbx_program *)img);
    G.slice = gbx_slice;
    G.use_blocks = 0;
    status_dirty = 1;
    return;
  }
  gbx_use(&G, NULL);
#endif
  G.slice = NULL;
  use_program(engine_program(cur_game >= 0 ? &gbrv_games[cur_game] : NULL));
  G.use_blocks = G.prog && compiled;
  status_dirty = 1;
}

/* GBRV-010: battery saves. While save_live, the running game's cartridge RAM belongs to its file on the SD card: it was
 * loaded from there, and save_check hands it to the card's writer task when it differs from save_shadow (what the card
 * holds). Interactive loads attach (boot, F1-F3, Esc, `game`, `reset`); `run` (tests, lockstep, hash lists) detaches:
 * zeroed RAM as before and nothing written, so a test never sees or overwrites a save. */
/* save_shadow: what the card holds or the writer will put there (a posted snapshot is the writer's until it is on a
 * card: sdcard.c keeps it and tries again after a failed write) */
static uint8_t *save_shadow, *save_seen; /* PSRAM: the card's copy as above; the RAM at the previous check */
static int save_live;
static int64_t save_dirty_t; /* when the RAM first differed from the card's copy (0: it does not) */
static uint32_t save_quiet;  /* checks in a row without a change */
static int cart_battery(const uint8_t *rom) {
  switch (rom[0x147]) {
  case 0x03: case 0x06: case 0x09: case 0x0d: case 0x0f: case 0x10: case 0x13: case 0x1b: case 0x1e: case 0xff:
    return 1;
  default: return 0;
  }
}
/* about once a second (every 64 frames) in play, and with FORCE on a game switch or reset. A changed RAM goes to the
 * card once it has been quiet for 2 checks (a save is a burst of writes), or 30 s after it first changed for games
 * that write their battery RAM all the time (SML2 does, also on its title screen); FORCE writes at once. */
static void save_check(int force) {
  if (!save_live || !G.eram_size) return;
  uint32_t n = G.eram_size;
  if (!memcmp(G.eram, save_shadow, n)) { save_dirty_t = 0; return; }
  int64_t now = esp_timer_get_time();
  if (memcmp(G.eram, save_seen, n)) { memcpy(save_seen, G.eram, n); save_quiet = 0; }
  else save_quiet++;
  if (!save_dirty_t) save_dirty_t = now;
  if (!force && save_quiet < 2 && now - save_dirty_t < 30000000) return;
  uint32_t first = n, last = 0, diff = 0;
  for (uint32_t i = 0; i < n; i++)
    if (G.eram[i] != save_shadow[i]) { if (first == n) first = i; last = i; diff++; }
  if (sd_save_post(cur_crc, gbrv_games[cur_game].title, G.eram, n, force ? 500 : 0)) {
    printf("#SAVE {\"ev\":\"post\",\"why\":\"%s\",\"changed\":%" PRIu32 ",\"first\":%" PRIu32 ",\"last\":%" PRIu32
           ",\"ram_crc\":\"%08" PRIx32 "\"}\n", force ? "force" : save_quiet >= 2 ? "quiet" : "30s", diff, first, last,
           gb_crc32(G.eram, n));
    memcpy(save_shadow, G.eram, n);
    save_dirty_t = 0;
  }
}

static int load_game(int i, int play) {
  if (i < 0 || i >= gbrv_ngames) return -1;
  save_check(1); /* the game that is ending: its last changes to the card */
  save_live = 0;
  const gbrv_game *gm = &gbrv_games[i];
  uint32_t n = (uint32_t)(gm->rom_end - gm->rom_start);
  if (i != cur_game) {
    free(rom_copy);
    free(miss_bits);
    rom_copy = heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
    memcpy(rom_copy, gm->rom_start, n);
    miss_bits_n = n / 8 + 1;
    miss_bits = heap_caps_calloc(miss_bits_n, 1, MALLOC_CAP_SPIRAM);
  }
  int use_blocks = cur_game == i ? (G.use_blocks || G.slice != NULL) : 1; /* compiled (either engine) or not */
  int rc = gb_init(&G, rom_copy, n, gm->prog);
  if (rc) { printf("gb_init failed: %d\n", rc); return rc; }
  cur_crc = gb_crc32(rom_copy, n);
#ifdef GBRV_P4JIT
  p4_set_game(gm->name, gm->rom_start, n, cur_crc, gm->ours);
#endif
  if (gm->prog && gm->prog->rom_crc32 != gb_crc32(rom_copy, n)) {
    printf("program %s does not match its ROM; interpreting\n", gm->name);
    G.prog = NULL;
  }
  G.use_blocks = G.prog && use_blocks;
  G.on_miss = on_miss;
  attach_unit(); /* gb_init cleared G.snd */
  set_renderer(renderer_name);
  cur_game = i;
  if (play && sd_mount_point() && G.eram_size && cart_battery(rom_copy)) {
    if (!save_shadow) save_shadow = heap_caps_malloc(sizeof G.eram, MALLOC_CAP_SPIRAM);
    if (!save_seen) save_seen = heap_caps_malloc(sizeof G.eram, MALLOC_CAP_SPIRAM);
    if (save_shadow && save_seen) {
      int got = sd_save_load(cur_crc, G.eram, G.eram_size);
      if (got > 0) printf("#SAVE {\"ev\":\"loaded\",\"ram_crc\":\"%08" PRIx32 "\"}\n", gb_crc32(G.eram, G.eram_size));
      memcpy(save_shadow, G.eram, G.eram_size);
      memcpy(save_seen, G.eram, G.eram_size);
      save_dirty_t = 0;
      save_quiet = 0;
      save_live = 1;
    }
  }
  apply_mode(use_blocks);
  memset(&win, 0, sizeof win);
  win.t0 = esp_timer_get_time();
  printf("#GBRV {\"ev\":\"game\",\"name\":\"%s\",\"title\":\"%s\",\"rom\":%" PRIu32 ",\"crc32\":\"%08" PRIx32
         "\",\"compiled\":%d,\"save\":%d}\n", gm->name, gm->title, n, gb_crc32(rom_copy, n), G.use_blocks || G.slice != NULL,
         save_live);
  return 0;
}

/* ------------------------------------------------------------------ display */
static void lcd_task(void *arg) {
  lcd_init(60000000); /* 80 MHz is faster but once showed ghosting on this board (GBRV-001 reference/03 §ghosting) */
  lcd_fill(0x0000);
  int help_shown = 0;
  uint32_t pics = 0;
  int64_t bar_t = esp_timer_get_time();
  for (;;) {
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(250));
    if (lcd_req_hz) {
      lcd_set_hz((int)lcd_req_hz);
      lcd_req_hz = 0;
      lcd_invalidate();
      status_dirty = 1;
    }
    if (help_on) {
      if (!help_shown) { draw_help(); help_shown = 1; }
      continue;
    }
    if (help_shown) { /* back from the help page: everything must be redrawn */
      help_shown = 0;
      lcd_fill(0x0000);
      lcd_invalidate();
      status_dirty = 1;
    }
    int64_t now = esp_timer_get_time();
    if (status_dirty || now - bar_t >= 500000) {
      disp_fps_x10 = (uint32_t)(pics * 10000000ull / (uint64_t)(now - bar_t));
      pics = 0;
      bar_t = now;
      draw_bars();
    }
    if (lcd_full) lcd_invalidate();
    int64_t t0 = esp_timer_get_time();
    taskENTER_CRITICAL(&tb_mux);
    int fresh = tb_fresh;
    if (fresh) { int t = tb_front; tb_front = tb_mid; tb_mid = t; tb_fresh = 0; }
    taskEXIT_CRITICAL(&tb_mux);
    if (!fresh) { disp_busy = 0; continue; }
    disp_lines += (uint32_t)lcd_draw_gb(tb[tb_front], palette);
    disp_us += (uint32_t)(esp_timer_get_time() - t0);
    disp_frames++;
    pics++;
    disp_busy = 0;
  }
}

static void offer_frame(void) {
  if (!lcd_enabled || (lcd_skip && disp_busy)) return;
  uint8_t *dst = tb[tb_back]; /* only emu touches tb_back */
  if (G.lcd_on) memcpy(dst, G.ppu.fb, PPU_W * PPU_H);
  else memset(dst, 0, PPU_W * PPU_H);
  taskENTER_CRITICAL(&tb_mux);
  int t = tb_back; tb_back = tb_mid; tb_mid = t; tb_fresh = 1;
  taskEXIT_CRITICAL(&tb_mux);
  disp_busy = 1;
  xTaskNotifyGive(lcd_h);
}

/* ------------------------------------------------------------------ output helpers */
static void print_stats(const char *ev) {
  uint64_t now = esp_timer_get_time();
  double secs = (now - win.t0) / 1e6;
  const gb_stats *s = &G.stats;
  double bc = (double)(s->block_cycles - win.blocks_cyc0), ic = (double)(s->interp_cycles - win.interp_cyc0);
  printf("#GBRV {\"ev\":\"%s\",\"game\":\"%s\",\"mode\":\"%s\",\"renderer\":\"%s\",\"fps\":%.2f,\"emu_us\":%.0f,"
         "\"emu_us_max\":%" PRIu32 ",\"load\":%.3f,\"compiled_share\":%.4f,\"lcd_fps\":%.1f,\"lcd_lines\":%.0f,"
         "\"lcd_khz\":%" PRIu32 ",\"lcd_us\":%.0f,\"frames\":%" PRIu32
         ",\"kbd\":%d,\"heap_int\":%u,\"heap_psram\":%u}\n",
         ev, cur_game >= 0 ? gbrv_games[cur_game].name : "-", mode_name(), renderer_name,
         secs > 0 ? win.frames / secs : 0, win.frames ? (double)win.emu_us / win.frames : 0, win.emu_us_max,
         win.frames ? (double)win.emu_us / win.frames / FRAME_US : 0, bc + ic > 0 ? bc / (bc + ic) : 0,
         secs > 0 ? disp_frames / secs : 0, disp_frames ? (double)disp_lines / disp_frames : 0, lcd_actual_khz(),
         disp_frames ? (double)disp_us / disp_frames : 0,
         G.frames, kbd_ok(),
         (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL), (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM));
  memset(&win, 0, sizeof win);
  win.t0 = now;
  win.blocks_cyc0 = s->block_cycles;
  win.interp_cyc0 = s->interp_cycles;
  disp_frames = 0;
  disp_lines = 0;
  disp_us = 0;
}

static void base64_lines(const uint8_t *p, size_t n) {
  static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  char line[80];
  int k = 0;
  for (size_t i = 0; i < n; i += 3) {
    uint32_t v = (uint32_t)p[i] << 16 | (i + 1 < n ? (uint32_t)p[i + 1] << 8 : 0) | (i + 2 < n ? p[i + 2] : 0);
    line[k++] = T[(v >> 18) & 63];
    line[k++] = T[(v >> 12) & 63];
    line[k++] = i + 1 < n ? T[(v >> 6) & 63] : '=';
    line[k++] = i + 2 < n ? T[v & 63] : '=';
    if (k >= 76) { line[k] = 0; puts(line); k = 0; }
  }
  if (k) { line[k] = 0; puts(line); }
}

/* the frame as 2 bits per pixel, four pixels to a byte, leftmost in the high bits */
static void shot(void) {
  static uint8_t packed[PPU_W * PPU_H / 4];
  for (int i = 0; i < PPU_W * PPU_H; i += 4)
    packed[i / 4] = (uint8_t)((G.ppu.fb[i] & 3) << 6 | (G.ppu.fb[i + 1] & 3) << 4 | (G.ppu.fb[i + 2] & 3) << 2 |
                              (G.ppu.fb[i + 3] & 3));
  printf("#SHOT 160 144 2bpp frame=%" PRIu32 " hash=%08" PRIx32 " lcd=%d\n", G.frames, gb_frame_hash(&G), G.lcd_on);
  base64_lines(packed, sizeof packed);
  printf("#END %08" PRIx32 "\n", gb_crc32(packed, sizeof packed));
}

/* ------------------------------------------------------------------ commands (run on the emu task) */
static int game_index(const char *s) {
  for (int i = 0; i < gbrv_ngames; i++)
    if (!strcmp(s, gbrv_games[i].name)) return i;
  char *end;
  long v = strtol(s, &end, 10);
  return (*s && !*end) ? (int)v : -1;
}

static void run_script(uint32_t frames, const char *keys, uint32_t seed, uint32_t start, uint32_t every) {
  static gb_script sc;
  load_game(cur_game, 0); /* detached from the save (GBRV-010) */
  gb_script_init(&sc, keys, seed, start);
  if (core0()) snd0_drain(); /* the frames still in flight from before, and the reset: core 0 starts the run idle */
  snd0_clear_stats();
  sound_stats_t ss0;
  sound_get_stats(&ss0);
  cal_perf p0, p1;
  cal_perf_clear(); /* GBRV-007: the cache counters saturate at 2^32; start every run from zero */
  cal_perf_read(&p0);
  uint64_t t0 = esp_timer_get_time();
  uint32_t cum = GB_APU_HASH0;
  for (uint32_t f = 1; f <= frames; f++) {
    gb_set_keys(&G, gb_script_keys(&sc, f));
#ifdef GBRV_P4JIT
    p4_drain(&G); /* regions the compiler finished meanwhile (p4 bg): installed between frames */
#endif
    int print = every && f % every == 0;
    if (core0()) { /* GBRV-008: core 0 makes, hashes, prints and plays (unpaced: dropped where the DMA has no room) */
      snd0_frame_begin((sound_enabled() ? SND0_PLAY : 0) | (snd_hash ? SND0_HASH : 0) | (snd_hash && print ? SND0_PRINT : 0));
      gb_run_frame(&G);
      snd0_frame_end(0);
    } else {
      gb_run_frame(&G);
      uint32_t sn;
      const uint32_t *sp = gb_apu_take(&G.snd, &sn);
      sound_play(sp, sn, 0); /* unpaced: what the DMA has no room for is dropped (nothing when sound is off) */
      if (snd_hash) cum = gb_apu_hash(cum, sp, sn);
      if (snd_hash && print)
        printf("#SND %" PRIu32 " %08" PRIx32 " %08" PRIx32 " %" PRIu32 "\n", f, gb_apu_hash(GB_APU_HASH0, sp, sn), cum, sn);
    }
    if (print) printf("#HASH %" PRIu32 " %08" PRIx32 " %" PRIu32 "\n", f, gb_frame_hash(&G), G.cyc);
    if ((f & 31) == 0) offer_frame();
  }
  uint64_t us = esp_timer_get_time() - t0;
  cal_perf_read(&p1);
  if (core0()) { /* after the timing: core 0 finishes the last frames (and prints their #SND lines) */
    snd0_drain();
    cum = snd0_cum();
  }
  cal_perf_print("run", &p0, &p1);
  print_snd0("run", frames, &ss0);
  const gb_stats *s = &G.stats;
  double run = (double)s->block_cycles + (double)s->interp_cycles;
  printf("#GBRV {\"ev\":\"run\",\"game\":\"%s\",\"mode\":\"%s\",\"renderer\":\"%s\",\"frames\":%" PRIu32
         ",\"us\":%" PRIu64 ",\"fps\":%.1f,\"us_per_frame\":%.1f,\"realtime_x\":%.2f,\"hash\":\"%08" PRIx32
         "\",\"cyc\":%" PRIu32 ",\"blocks_run\":%" PRIu64 ",\"compiled_share\":%.4f,\"interp_insns\":%" PRIu64
         ",\"lookups\":%" PRIu64 ",\"lookup_misses\":%" PRIu64 ",\"irqs\":%" PRIu64 ",\"sound\":%d,\"scum\":\"%08" PRIx32
         "\"}\n",
         gbrv_games[cur_game].name, mode_name(), renderer_name, frames, us,
         frames * 1e6 / (double)us, us / (double)frames, FRAME_US * frames / (double)us, gb_frame_hash(&G), G.cyc,
         s->blocks_run, run > 0 ? s->block_cycles / run : 0, s->interp_insns, s->lookups, s->lookup_misses, s->irqs,
         sound_enabled(), cum);
}

static void command(char *line) {
  char *argv[8];
  int argc = 0;
  for (char *t = strtok(line, " \t"); t && argc < 8; t = strtok(NULL, " \t")) argv[argc++] = t;
  if (!argc) return;
  const char *c = argv[0];
  if (!strcmp(c, "help")) {
    puts("help | games | game N|NAME | reset | mode compiled|interp | keys SPEC|none | press SPEC FRAMES");
    puts("stats | hash | shot | renderer none|ref|span|packed|words|pie | palette green|gray | misses [clear] | pie test [N] [SEED] | pie bench [FRAMES]");
    puts("run FRAMES [KEYSCRIPT|-] [SEED:START] [EVERY] | turbo on|off | lcd on|off | lcd mhz N | lcd full on|off | lcd sync latest|skip | status on|off | hold | reboot");
    puts("sound [on|off|synth|none] | sound path 0|1 | sound tone [HZ] [MS] | sound hash on|off | sound clear | volume 0-16");
    puts("sd [info] | sd cd | sd ldo on|off | sd mount pc|mod [KHZ] | sd umount | sd ls [PATH] | sd rm REL | sd crc REL");
    puts("sd bench [MB] [raw] | recv REL SIZE CRCHEX [BAUD]   (GBRV-010; REL is under /sd/gbrv/, saves in /sd/gbrv/<crc>/)");
    puts("keys: arrows=D-pad X/K/L=A Z/J=B Enter=START Space=SELECT; F1-F3 game, F4 status bars, F5 mode,");
    puts("      F6 renderer, F7 SPI clock, F8 palette, F9 help+pause, F10 sound, Esc reset");
  } else if (!strcmp(c, "games")) {
    for (int i = 0; i < gbrv_ngames; i++)
      printf("%d %s \"%s\" rom=%u compiled=%s ours=%s oursc=%s%s\n", i, gbrv_games[i].name, gbrv_games[i].title,
             (unsigned)(gbrv_games[i].rom_end - gbrv_games[i].rom_start), gbrv_games[i].prog ? "yes" : "no",
             gbrv_games[i].ours ? "yes" : "no", gbrv_games[i].oursc ? "yes" : "no", i == cur_game ? " (running)" : "");
  } else if (!strcmp(c, "game") && argc > 1) {
    load_game(game_index(argv[1]), 1);
  } else if (!strcmp(c, "reset")) {
    load_game(cur_game, 1);
  } else if (!strcmp(c, "mode") && argc > 1) {
    apply_mode(!strcmp(argv[1], "compiled") || !strcmp(argv[1], "book"));
    printf("mode %s\n", mode_name());
  } else if (!strcmp(c, "engine") && argc > 1) {
    engine_book = !strcmp(argv[1], "book") ? 1 : !strcmp(argv[1], "bookc") ? 2 : !strcmp(argv[1], "ours") ? 3
                : !strcmp(argv[1], "oursc") ? 4 : !strcmp(argv[1], "p4") ? 5 : 0;
    apply_mode(G.use_blocks || G.slice != NULL);
    printf("engine %s, mode %s\n", engine_names[engine_book], mode_name());
  } else if (!strcmp(c, "keys") && argc > 1) {
    con_keys = strcmp(argv[1], "none") ? gb_key_bits(argv[1]) : 0;
  } else if (!strcmp(c, "press") && argc > 2) {
    press_keys = gb_key_bits(argv[1]);
    press_left = (uint32_t)atoi(argv[2]);
  } else if (!strcmp(c, "stats")) {
    print_stats("stats");
  } else if (!strcmp(c, "hash")) {
    printf("#HASH %" PRIu32 " %08" PRIx32 " %" PRIu32 "\n", G.frames, gb_frame_hash(&G), G.cyc);
  } else if (!strcmp(c, "shot")) {
    shot();
  } else if (!strcmp(c, "renderer") && argc > 1) {
    set_renderer(argv[1]);
    printf("renderer %s\n", renderer_name);
  } else if (!strcmp(c, "palette") && argc > 1) {
    static const uint16_t green[4] = {0xe7da, 0x8e0e, 0x334a, 0x08c4}, gray[4] = {0xffff, 0xad55, 0x52aa, 0x0000};
    memcpy(palette, strcmp(argv[1], "gray") ? green : gray, sizeof palette);
  } else if (!strcmp(c, "misses")) {
    if (argc > 1 && !strcmp(argv[1], "clear")) memset(miss_bits, 0, miss_bits_n);
    else
      for (uint32_t off = 0; off < miss_bits_n * 8; off++)
        if (miss_bits[off >> 3] & (1u << (off & 7)))
          printf("M %" PRIu32 " %04" PRIx32 "\n", off / 0x4000, off / 0x4000 ? 0x4000 + (off & 0x3fff) : off);
  } else if (!strcmp(c, "run") && argc > 1) {
    uint32_t frames = (uint32_t)atoi(argv[1]), seed = 0, start = 0, every = argc > 4 ? (uint32_t)atoi(argv[4]) : 60;
    if (argc > 3) sscanf(argv[3], "%" SCNu32 ":%" SCNu32, &seed, &start);
    run_script(frames, argc > 2 && strcmp(argv[2], "-") ? argv[2] : "", seed, start, every);
#ifdef GBRV_PIE
  } else if (!strcmp(c, "pie") && argc > 1 && !strcmp(argv[1], "test")) {
    /* pie test [CASES] [SEED]: the PIE operations, then random spans against ppu_span_words */
    int bad = ppu_span_pie_selftest(argc > 3 ? (unsigned)strtoul(argv[3], NULL, 0) : 1, argc > 2 ? atoi(argv[2]) : 500);
    printf("#PIE %s\n", bad ? "FAIL" : "PASS");
  } else if (!strcmp(c, "pie") && argc > 1 && !strcmp(argv[1], "bench")) {
    ppu_span_pie_bench(&G.ppu, argc > 2 ? atoi(argv[2]) : 200); /* pie bench [FRAMES]: the renderers alone */
#endif
  } else if (!strcmp(c, "cal")) {
    const cal_app_info ai = {&G, rom_copy, miss_bits, tb, (uint32_t)sizeof(gb_t), (uint32_t)offsetof(gb_t, use_blocks),
                             (uint32_t)offsetof(gb_t, span), (uint32_t)offsetof(gb_t, on_miss),
                             (uint32_t)offsetof(gb_t, slice), (uint32_t)(offsetof(gb_t, ppu) + offsetof(struct ppu, fb)),
                             (uint32_t)offsetof(gb_t, lcd_on), (uint32_t)offsetof(gb_t, cyc),
                             (uint32_t)offsetof(gb_t, frames)};
    cal_command(argc, argv, &ai);
  } else if (!strcmp(c, "sound")) {
    /* sound on|off|synth|none: leaving `none` reloads the game (a unit in GB_APU_NONE has no state to go on from) */
    int was_none = snd_none;
    if (argc > 1 && (!strcmp(argv[1], "on") || !strcmp(argv[1], "off") || !strcmp(argv[1], "synth")))
      snd_none = 0;
    if (argc > 1 && (!strcmp(argv[1], "on") || !strcmp(argv[1], "off"))) {
      snd_synth = 0;
      apply_sound(!strcmp(argv[1], "on"));
    }
    /* GBRV-008: the unit makes its samples but the driver is off (sound_play returns at once), to measure synthesis
     * apart from the output path; kept across game reloads */
    else if (argc > 1 && !strcmp(argv[1], "synth")) { snd_synth = 1; apply_sound(0); }
    else if (argc > 1 && !strcmp(argv[1], "none")) {
      snd_synth = 0;
      apply_sound(0);
      snd_none = 1;
      load_game(cur_game, save_live);
    }
    else if (argc > 2 && !strcmp(argv[1], "path")) set_path(atoi(argv[2]) ? 1 : 0);
    else if (argc > 1 && !strcmp(argv[1], "tone")) {
      if (core0()) snd0_drain(); /* the driver is core 0's while it plays frames */
      sound_tone(argc > 2 ? atoi(argv[2]) : 440, argc > 3 ? atoi(argv[3]) : 1000);
    }
    else if (argc > 2 && !strcmp(argv[1], "hash")) snd_hash = !strcmp(argv[2], "on");
    else if (argc > 1 && !strcmp(argv[1], "clear")) {
      if (core0()) snd0_drain();
      sound_clear_stats();
      snd0_clear_stats();
      G.snd.dropped = 0;
      snd0_unit()->dropped = 0;
      snd_clear_t = esp_timer_get_time();
    }
    if (was_none && !snd_none) load_game(cur_game, save_live);
    sound_stats_t st;
    sound_get_stats(&st);
    const gb_apu *u = core0() ? snd0_unit() : &G.snd; /* the unit that makes the samples */
    double secs = (esp_timer_get_time() - snd_clear_t) / 1e6;
    printf("#SOUND {\"ready\":%d,\"on\":%d,\"volume\":%d,\"rate\":%" PRIu32 ",\"accepted\":%" PRIu32
           ",\"dropped\":%" PRIu32 ",\"sent\":%" PRIu32 ",\"played_hz\":%.1f,\"underruns\":%" PRIu32
           ",\"write_us_max\":%" PRIu32 ",\"unit_dropped\":%" PRIu32 ",\"mute\":%d,\"hash\":%d,\"secs\":%.1f"
           ",\"path\":%d,\"none\":%d,\"synth\":%d}\n",
           sound_ready(), sound_enabled(), sound_volume(), st.rate_hz, st.accepted, st.dropped, st.sent_bufs,
           secs > 0 ? st.sent_bufs * (double)st.buf_frames / secs : 0, st.underruns, st.write_us_max, u->dropped,
           u->mute, snd_hash, secs, snd_path, snd_none, snd_synth);
    /* core 0's share over the same time (paced play: play/write include waiting on the DMA, so the load is
     * unit + hash + conversion; the copy is measured by unpaced runs) */
    static const sound_stats_t zero;
    print_snd0("sound", 0, &zero);
    snd0_stats_t a;
    snd0_get_stats(&a);
    if (secs > 0)
      printf("#CORE0LOAD {\"secs\":%.1f,\"c0_busy_pct\":%.3f,\"frames_per_s\":%.2f}\n", secs,
             100.0 * ((double)a.unit_cyc + (double)a.hash_cyc + (double)st.conv_cyc) / 360e6 / secs, a.frames / secs);
  } else if (!strcmp(c, "volume") && argc > 1) {
    sound_set_volume(atoi(argv[1]));
    status_dirty = 1;
    printf("volume %d\n", sound_volume());
  } else if (!strcmp(c, "turbo") && argc > 1) {
    turbo = !strcmp(argv[1], "on");
  } else if (!strcmp(c, "status") && argc > 1) {
    show_status = !strcmp(argv[1], "on");
    status_dirty = 1;
  } else if (!strcmp(c, "lcd") && argc > 2 && !strcmp(argv[1], "sync")) {
    lcd_skip = !strcmp(argv[2], "skip");
  } else if (!strcmp(c, "lcd") && argc > 2 && !strcmp(argv[1], "full")) {
    lcd_full = !strcmp(argv[2], "on");
  } else if (!strcmp(c, "lcd") && argc > 2 && !strcmp(argv[1], "mhz")) {
    lcd_req_hz = (uint32_t)atoi(argv[2]) * 1000000u; /* applied by the lcd task before its next picture */
  } else if (!strcmp(c, "lcd") && argc > 1) {
    lcd_enabled = !strcmp(argv[1], "on");
  } else if (!strcmp(c, "sd")) {
    sd_command(argc, argv);
  } else if (!strcmp(c, "hold")) {
    kbd_hold();
    puts("i2c0 held between transactions; reboot or flash now");
#ifdef GBRV_P4JIT
  } else if (!strcmp(c, "xmem") || !strcmp(c, "js") || !strcmp(c, "p4")) {
    p4_command(argc, argv);
    p4_drain(&G);
#endif
  } else if (!strcmp(c, "reboot")) {
    kbd_hold();
    printf("#OK reboot\n");
    fflush(stdout);
    vTaskDelay(pdMS_TO_TICKS(50));
    esp_restart();
  } else {
    printf("unknown command %s (try help)\n", c);
  }
  printf("#OK %s\n", c);
}

static void on_line(const char *line) {
  if (sd_console_line(line)) return; /* sd and recv run here, on the console task (core 0; GBRV-010) */
  char buf[256];
  snprintf(buf, sizeof buf, "%s", line);
  xQueueSend(cmdq, buf, pdMS_TO_TICKS(100));
}

/* ------------------------------------------------------------------ the emulation task */
static void emu_task(void *arg) {
  cal_perf_init(); /* core 1's counters (GBRV-003) */
  load_game(0, 1);
  double deadline = (double)esp_timer_get_time();
  uint64_t last_report = esp_timer_get_time();
  char line[256];
  for (;;) {
    while (xQueueReceive(cmdq, line, 0) == pdTRUE) {
      command(line);
      deadline = (double)esp_timer_get_time();
    }
    switch (kbd_take_command()) {
    case KBD_CMD_GAME1: load_game(0, 1); break;
    case KBD_CMD_GAME2: load_game(1, 1); break;
    case KBD_CMD_GAME3: load_game(2, 1); break;
    case KBD_CMD_MODE: apply_mode(!(G.use_blocks || G.slice)); print_stats("mode"); break;
    case KBD_CMD_RENDERER: {
#ifdef GBRV_PIE
      static const char *R[] = {"words", "packed", "span", "ref", "pie"};
#else
      static const char *R[] = {"words", "packed", "span", "ref"};
#endif
      const int nr = (int)(sizeof R / sizeof R[0]);
      int k = 0;
      while (k < nr && strcmp(R[k], renderer_name)) k++;
      set_renderer(R[(k + 1) % nr]);
      print_stats("renderer");
      break;
    }
    case KBD_CMD_STATUS: show_status = !show_status; status_dirty = 1; break;
    case KBD_CMD_CLOCK: {
      uint32_t k = lcd_actual_khz();
      lcd_req_hz = k < 50000 ? 60000000u : k < 70000 ? 80000000u : 40000000u;
      break;
    }
    case KBD_CMD_PALETTE: {
      static const uint16_t green[4] = {0xe7da, 0x8e0e, 0x334a, 0x08c4}, gray[4] = {0xffff, 0xad55, 0x52aa, 0x0000};
      memcpy(palette, palette[0] == green[0] ? gray : green, sizeof palette);
      break;
    }
    case KBD_CMD_HELP: help_on = !help_on; xTaskNotifyGive(lcd_h); break;
    case KBD_CMD_SOUND: apply_sound(!sound_enabled()); printf("sound %s\n", sound_enabled() ? "on" : "off"); break;
    case KBD_CMD_RESET: load_game(cur_game, 1); break;
    default: break;
    }
    if (help_on) { /* paused: keep pacing and taking commands */
      deadline = (double)esp_timer_get_time();
      vTaskDelay(pdMS_TO_TICKS(20));
      continue;
    }
    uint8_t keys = kbd_gb_keys() | con_keys;
    if (press_left) { keys |= press_keys; press_left--; }
    gb_set_keys(&G, keys);
#ifdef GBRV_P4JIT
    if (p4_drain(&G)) status_dirty = 1;
#endif
    /* GBRV-008: what core 0 does with this frame's samples; paced (sound on, not turbo): it waits on the DMA */
    int paced = sound_enabled() && !turbo;
    if (core0()) snd0_frame_begin(sound_enabled() ? SND0_PLAY | (paced ? SND0_WAIT : 0) : 0);
    uint64_t t0 = esp_timer_get_time();
    gb_run_frame(&G);
    uint64_t t1 = esp_timer_get_time();
    uint32_t us = (uint32_t)(t1 - t0);
    win.frames++;
    win.emu_us += us;
    if (us > win.emu_us_max) win.emu_us_max = us;
    { /* the status bar's numbers, every 30 frames */
      static uint32_t n, sum_us;
      static uint64_t t_start, bc0, ic0;
      if (n == 0) { t_start = t0; bc0 = G.stats.block_cycles; ic0 = G.stats.interp_cycles; }
      sum_us += us;
      if (++n == 30) {
        double bc = (double)(G.stats.block_cycles - bc0), ic = (double)(G.stats.interp_cycles - ic0);
        bar_load_x10 = (uint32_t)(sum_us * 1000.0 / (30 * FRAME_US));
        bar_fps_x10 = (uint32_t)(30 * 1e7 / (double)(t1 - t_start + FRAME_US - us));
        bar_share = bc + ic > 0 ? (uint32_t)(100 * bc / (bc + ic)) : 0;
        n = 0;
        sum_us = 0;
      }
    }
    offer_frame();
    if ((win.frames & 63) == 0) save_check(0); /* about once a second: a changed battery RAM to the card (GBRV-010) */
    if (core0()) { /* GBRV-008: the frame's log to core 0. Paced: wait until core 0 is at most one frame behind; core 0
                      waits on the DMA's 47 ms, so the audio clock paces the game and the esp_timer pacing is skipped */
      snd0_frame_end(paced);
      if (paced) {
        deadline = (double)esp_timer_get_time();
        if (t1 - last_report > 10000000) { print_stats("status"); last_report = t1; }
        continue;
      }
    } else { /* the frame's samples (GBRV-005, sound path 1). Sound on and not turbo: this write blocks while the DMA's
                47 ms are full, so the audio clock paces the game and the esp_timer pacing below is skipped */
      uint32_t sn;
      const uint32_t *sp = gb_apu_take(&G.snd, &sn);
      if (sound_enabled()) {
        sound_play(sp, sn, !turbo);
        if (!turbo) {
          deadline = (double)esp_timer_get_time();
          if (t1 - last_report > 10000000) { print_stats("status"); last_report = t1; }
          continue;
        }
      }
    }
    if (t1 - last_report > 10000000) { print_stats("status"); last_report = t1; }
    /* pace to the Game Boy's 59.73 frames per second */
    deadline += FRAME_US;
    double now = (double)esp_timer_get_time();
    if (turbo || now - deadline > 4 * FRAME_US) { deadline = now; continue; }
    if (deadline - now > 2500) vTaskDelay(pdMS_TO_TICKS((uint32_t)((deadline - now) / 1000) - 1));
    while ((double)esp_timer_get_time() < deadline) {}
  }
}

void app_main(void) {
  cmdq = xQueueCreate(8, 256);
  console_start(on_line);
  sd_init(); /* GBRV-010: mount the card before the first game loads its save */
  ESP_LOGI(TAG, "gbrv-p4: %d games, gb_t %u bytes", gbrv_ngames, (unsigned)sizeof(gb_t));
  tb = heap_caps_calloc(3, PPU_W * PPU_H, MALLOC_CAP_SPIRAM);
  assert(tb);
  if (sound_init() != 0) ESP_LOGW(TAG, "no sound"); /* on by default when it works (GBRV-005) */
  snd_clear_t = esp_timer_get_time();
  snd0_start(unit_mute()); /* GBRV-008: the sound unit on core 0, before the emu task's first load_game attaches to it */
  kbd_start();
#ifdef GBRV_P4JIT
  p4_start();
#endif
  xTaskCreatePinnedToCore(lcd_task, "lcd", 4096, NULL, 4, &lcd_h, 0);
  xTaskCreatePinnedToCore(emu_task, "emu", 16384, NULL, 5, NULL, 1);
}
