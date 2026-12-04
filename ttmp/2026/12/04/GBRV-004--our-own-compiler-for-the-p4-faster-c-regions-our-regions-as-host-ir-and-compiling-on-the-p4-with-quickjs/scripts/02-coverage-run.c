/* 02-coverage-run.c — GBRV-004 measurement: why compiled mode still interprets.
 *
 * A copy of runtime/gb_run.c's gb_run_frame (as of 6ad65ae) that attributes every interpreted T-cycle to the cause
 * that sent the dispatcher to the interpreter. host/main.c is compiled with -Dgb_run_frame=cov_run_frame and linked
 * with this file, the runtime and a game's generated code (03-coverage.sh). The copy must make exactly the same
 * decisions as gb_run_frame: 03-coverage.sh checks that its per-frame hash list equals the reference list.
 *
 * Causes, decided where the dispatcher calls the interpreter (the whole interpreted run is charged to its cause):
 *   ram_hram              PC >= 0xFF80: code in HRAM (the OAM DMA routine and its wait loop)
 *   ram_other             0x8000 <= PC < 0xFF80: code in WRAM, cartridge RAM or VRAM
 *   horizon_refused       a block starts at PC but does not fit before the horizon
 *   irq_return_mid_block  PC is inside a block (not its start) and is where a dispatched interrupt will return
 *   resync_bank           PC is inside a block and the previous run (compiled or interpreted) stopped there on resync,
 *                         and the ROM bank changed during that run (an MBC write)
 *   resync_other          the same, the bank unchanged (an IO, IE, timer, serial or LCD write that set resync)
 *   horizon_continuation  PC is inside a block and the previous run stopped there at the horizon
 *   mid_block_other       PC is inside a block for another reason
 *   rom_not_in_any_block  PC is in ROM and in no block: code discovery did not find it
 *   after_ei              the one instruction after EI (the dispatcher's ei_pending path)
 *
 * Each cause's interpreter calls go through their own non-inlined function (cov_interp_<cause>, cov_one_after_ei),
 * so a callgrind run attributes the host instructions to causes (04-coverage-cost.sh).
 * The block map comes from 01-coverage-blocks.js (env COV_BLOCKS). The report is one JSON line on stderr at exit,
 * with the ten addresses that cost the most cycles in each cause (addresses only).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gb.h"

void gb_interp_one(gb_t *g);

/* ---- copies of gb_run.c's static lookup (unchanged) */
static const gb_block_ent *find(const gb_bank_blocks *bb, uint16_t pc) {
  uint32_t lo = 0, hi = bb->n;
  while (lo < hi) {
    uint32_t mid = (lo + hi) >> 1;
    if (bb->ents[mid].pc < pc) lo = mid + 1;
    else hi = mid;
  }
  return lo < bb->n && bb->ents[lo].pc == pc ? &bb->ents[lo] : NULL;
}

static const gb_block_ent *lookup(gb_t *g, uint16_t pc) {
  uint32_t bank;
  if (pc < 0x4000) bank = g->rom0_bank;
  else if (pc < 0x8000) bank = g->rom_bank;
  else return NULL;
  if (bank >= g->prog->nbanks) return NULL;
  uint32_t key = ((bank << 16) | pc) + 1;
  uint32_t i = (pc ^ (bank * 0x9e3u)) & (GB_LOOKUP_CACHE - 1);
  if (g->lcache[i].key == key) return g->lcache[i].e;
  g->stats.lookups++;
  const gb_block_ent *e = find(&g->prog->banks[bank], pc);
  g->lcache[i].key = key;
  g->lcache[i].e = e;
  if (!e) {
    g->stats.lookup_misses++;
    if (g->on_miss) g->on_miss(g, bank, pc);
  }
  return e;
}

/* ---- the measurement */
enum { C_HRAM, C_RAM, C_HORIZON, C_IRQRET, C_RESYNC_BANK, C_RESYNC_IO, C_HCONT, C_MID, C_UNDISC, C_EI, C_N };
static const char *const NAMES[C_N] = {"ram_hram", "ram_other", "horizon_refused", "irq_return_mid_block",
                                       "resync_bank", "resync_other", "horizon_continuation", "mid_block_other",
                                       "rom_not_in_any_block", "after_ei"};
static uint64_t c_cyc[C_N], c_ins[C_N], c_runs[C_N];
static uint8_t *map; /* per ROM offset: 0 no block, 1 block start, 2 inside a block */
static uint32_t map_n;
#define TOP_N 4096
static struct { uint32_t key; uint64_t cyc; } top[C_N][TOP_N]; /* key = (bank << 16 | pc) + 1 */
static uint16_t irq_ret[16];
static int irq_n;
static uint16_t stop_pc;
static int stop_kind; /* 0 none, 1 resync with a bank change, 2 horizon, 3 resync without */
static uint32_t run_bank0, run_bank;
static uint64_t frames_seen;
/* runs the OAM DMA wait-loop shortcut of gb_interp_run took (PC back at the DEC after more than one pass): their
 * instructions are counted by the runtime but not executed one by one */
static uint64_t sim_runs, sim_insns;

static void on_irq_cov(gb_t *g, uint16_t ret_pc) {
  (void)g;
  if (irq_n == 16) { memmove(irq_ret, irq_ret + 1, 15 * sizeof irq_ret[0]); irq_n--; }
  irq_ret[irq_n++] = ret_pc;
  stop_kind = 0; /* an interrupt intervened: a later entry at stop_pc is its return, not a continuation */
}

static int64_t rom_off(gb_t *g, uint16_t pc) {
  if (pc < 0x4000) return (int64_t)g->rom0_bank * 0x4000 + pc;
  if (pc < 0x8000) return (int64_t)g->rom_bank * 0x4000 + (pc - 0x4000);
  return -1;
}

static void load_map(gb_t *g) {
  const char *path = getenv("COV_BLOCKS");
  map_n = g->rom_size;
  map = calloc(map_n, 1);
  FILE *f = path ? fopen(path, "r") : NULL;
  if (!f) { fprintf(stderr, "02-coverage-run: COV_BLOCKS not readable\n"); exit(2); }
  char line[8192];
  while (fgets(line, sizeof line, f)) {
    if (line[0] != 'B') continue;
    char *s = line + 2, *e;
    unsigned long bank = strtoul(s, &e, 10);
    int first = 1;
    for (s = e;;) {
      unsigned long pc = strtoul(s, &e, 16);
      if (e == s) break;
      s = e;
      uint32_t off = pc < 0x4000 ? (uint32_t)pc : (uint32_t)(bank * 0x4000 + (pc - 0x4000));
      if (off < map_n) map[off] = first ? 1 : (map[off] == 1 ? 1 : 2);
      first = 0;
    }
  }
  fclose(f);
}

static void charge(int c, gb_t *g, uint16_t pc, uint32_t bank, uint64_t cyc, uint64_t ins) {
  (void)g;
  c_cyc[c] += cyc;
  c_ins[c] += ins;
  c_runs[c]++;
  uint32_t key = ((bank << 16) | pc) + 1, h = (key * 2654435761u) & (TOP_N - 1);
  for (int p = 0; p < TOP_N; p++, h = (h + 1) & (TOP_N - 1)) {
    if (top[c][h].key == key) { top[c][h].cyc += cyc; return; }
    if (!top[c][h].key) { top[c][h].key = key; top[c][h].cyc = cyc; return; }
  }
}

static int classify(gb_t *g, uint16_t pc, int refused) {
  if (pc >= 0xff80) return C_HRAM;
  if (pc >= 0x8000) return C_RAM;
  if (refused) return C_HORIZON;
  int64_t off = rom_off(g, pc);
  uint8_t m = off >= 0 && (uint64_t)off < map_n ? map[off] : 0;
  if (m == 0) return C_UNDISC;
  if (m == 1) return C_MID; /* a block start that lookup did not find: should not happen; counted, reported */
  for (int k = irq_n - 1; k >= 0; k--)
    if (irq_ret[k] == pc) { irq_n = k; return C_IRQRET; }
  if (stop_kind == 1 && stop_pc == pc) return C_RESYNC_BANK;
  if (stop_kind == 3 && stop_pc == pc) return C_RESYNC_IO;
  if (stop_kind == 2 && stop_pc == pc) return C_HCONT;
  return C_MID;
}

static void note_stop(gb_t *g) {
  if (g->resync) { stop_kind = g->rom_bank != run_bank || g->rom0_bank != run_bank0 ? 1 : 3; stop_pc = g->pc; }
  else if (!BEFORE(g->cyc, g->horizon)) { stop_kind = 2; stop_pc = g->pc; }
  else stop_kind = 0;
}

static int cmp_top(const void *x, const void *y) {
  const uint64_t a = ((const uint64_t *)x)[1], b = ((const uint64_t *)y)[1];
  return a < b ? 1 : a > b ? -1 : 0;
}

static void report(void) {
  uint64_t tot = 0;
  for (int c = 0; c < C_N; c++) tot += c_cyc[c];
  fprintf(stderr, "{\"coverage\":{\"frames\":%llu,\"interp_cycles\":%llu,\"dma_wait_shortcut\":{\"runs\":%llu,\"insns\":%llu},\"causes\":{",
          (unsigned long long)frames_seen, (unsigned long long)tot, (unsigned long long)sim_runs,
          (unsigned long long)sim_insns);
  for (int c = 0; c < C_N; c++) {
    fprintf(stderr, "%s\"%s\":{\"cycles\":%llu,\"share\":%.4f,\"insns\":%llu,\"runs\":%llu,\"top\":[", c ? "," : "",
            NAMES[c], (unsigned long long)c_cyc[c], tot ? (double)c_cyc[c] / tot : 0.0, (unsigned long long)c_ins[c],
            (unsigned long long)c_runs[c]);
    static uint64_t buf[TOP_N][2];
    int n = 0;
    for (int i = 0; i < TOP_N; i++)
      if (top[c][i].key) { buf[n][0] = top[c][i].key - 1; buf[n][1] = top[c][i].cyc; n++; }
    qsort(buf, (size_t)n, sizeof buf[0], cmp_top);
    for (int i = 0; i < n && i < 10; i++)
      fprintf(stderr, "%s\"%u:%04x=%llu\"", i ? "," : "", (unsigned)(buf[i][0] >> 16), (unsigned)(buf[i][0] & 0xffff),
              (unsigned long long)buf[i][1]);
    fprintf(stderr, "]}");
  }
  fprintf(stderr, "}}}\n");
}

/* One non-inlined function per cause, so that callgrind (04-coverage-cost.sh) reports the host instructions each
 * cause costs as the inclusive cost of cov_interp_<cause>. */
#define CAUSE_FN(name) \
  __attribute__((noinline)) void cov_interp_##name(gb_t *g) { gb_interp_run(g, g->horizon); } \
  __attribute__((noinline)) void cov_one_##name(gb_t *g) { gb_interp_one(g); }
CAUSE_FN(ram_hram) CAUSE_FN(ram_other) CAUSE_FN(horizon_refused) CAUSE_FN(irq_return_mid_block)
CAUSE_FN(resync_bank) CAUSE_FN(resync_other) CAUSE_FN(horizon_continuation) CAUSE_FN(mid_block_other) CAUSE_FN(rom_not_in_any_block)
CAUSE_FN(after_ei)
static void (*const RUN[C_N])(gb_t *) = {cov_interp_ram_hram, cov_interp_ram_other, cov_interp_horizon_refused,
                                         cov_interp_irq_return_mid_block, cov_interp_resync_bank, cov_interp_resync_other,
                                         cov_interp_horizon_continuation, cov_interp_mid_block_other,
                                         cov_interp_rom_not_in_any_block, cov_interp_after_ei};

/* interpreted-run wrapper: charge the run to its cause */
static void interp_run(gb_t *g, int cause) {
  uint16_t pc = g->pc;
  uint32_t bank = pc < 0x4000 ? 0 : pc < 0x8000 ? g->rom_bank : 0xff;
  uint64_t c0 = g->stats.interp_cycles, i0 = g->stats.interp_insns;
  RUN[cause](g);
  uint64_t di = g->stats.interp_insns - i0;
  if (g->pc == pc && pc >= 0x8000 && di > 2 && gb_peek(g, pc) == 0x3d) { sim_runs++; sim_insns += di; }
  charge(cause, g, pc, bank, g->stats.interp_cycles - c0, di);
}

int cov_run_frame(gb_t *g) {
  static int init;
  if (!init) {
    init = 1;
    load_map(g);
    if (!g->on_irq) g->on_irq = on_irq_cov;
    atexit(report);
  }
  frames_seen++;
  /* ---- from here on: gb_run_frame, with the measurement added at the interpreter calls and after each run */
  uint32_t limit = g->cyc + GB_CYCLES_PER_FRAME;
  g->frame_done = 0;
  for (;;) {
    if (!BEFORE(g->cyc, g->next_event)) {
      gb_service_events(g);
      if (g->frame_done) break;
    }
    if (!BEFORE(g->cyc, limit)) break;
    if (g->stopped) {
      uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
      g->cyc = t;
      continue;
    }
    if (g->halted) {
      if (g->hram[0x7f] & g->if_ & 0x1f) {
        g->halted = 0;
      } else {
        uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
        if (BEFORE(g->cyc, t)) { g->stats.halt_cycles += t - g->cyc; g->cyc = t; }
        continue;
      }
    }
    run_bank = g->rom_bank;
    run_bank0 = g->rom0_bank;
    if (g->ei_pending) {
      uint16_t pc = g->pc;
      uint32_t bank = pc < 0x4000 ? 0 : pc < 0x8000 ? g->rom_bank : 0xff;
      uint64_t c0 = g->stats.interp_cycles, i0 = g->stats.interp_insns;
      cov_one_after_ei(g);
      charge(C_EI, g, pc, bank, g->stats.interp_cycles - c0, g->stats.interp_insns - i0);
      if (g->ei_pending) { g->ime = 1; g->ei_pending = 0; }
      note_stop(g);
      g->resync = 0;
      continue;
    }
    if (g->ime && (g->hram[0x7f] & g->if_ & 0x1f)) {
      gb_service_interrupt(g);
      continue;
    }
    g->horizon = BEFORE(limit, g->next_event) ? limit : g->next_event;
    if (g->slice && g->slice(g)) {
      g->resync = 0;
      continue;
    }
    int refused = 0;
    if (g->use_blocks) {
      const gb_block_ent *b = lookup(g, g->pc);
      if (b) {
        if (!BEFORE(g->horizon, g->cyc + b->maxcyc)) {
          uint32_t c0 = g->cyc;
          if (g->on_block) g->on_block(g, b, 0);
          g->pc = b->fn(g, b->entry);
          if (g->on_block) g->on_block(g, b, 1);
          g->stats.blocks_run++;
          g->stats.block_cycles += g->cyc - c0;
          note_stop(g);
          g->resync = 0;
          continue;
        }
        g->stats.horizon_refusals++;
        refused = 1;
      }
    }
    interp_run(g, classify(g, g->pc, refused));
    note_stop(g);
    g->resync = 0;
  }
  return g->frame_done;
}
