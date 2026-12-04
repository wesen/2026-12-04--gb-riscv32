/* gbrv-host — run a Game Boy ROM on the gb-riscv32 runtime on the host, headless.
 *
 *   gbrv-host ROM [options]
 *     --frames N            frames to run (default 600)
 *     --keys SCRIPT         key presses: "FRAME:KEYS:DURATION,..." with KEYS like start, a+right
 *     --hash-every K        print the frame hash every K frames (default 60)
 *     --png F1,F2,...       write frames F1, F2, ... as PNG into --png-dir (default .)
 *     --renderer NAME       ref | span | packed | words (default words)
 *     --no-blocks           interpreter only, even if compiled blocks are linked in
 *     --step                the reference machine: gb_interp_step one instruction at a time
 *     --lockstep            check every compiled block against the interpreter on a copy of the machine
 *     --profile FILE        (GB_PROFILE builds) write the ROM instructions executed and the control-flow
 *                           targets reached, for the recompiler's discovery
 *     --misses FILE         write the (bank, pc) places where the dispatcher found no compiled block
 *     --monkey SEED:START   seeded random key segments from frame START on (for profiling runs)
 *     --sav FILE            load cartridge RAM from FILE if it exists, write it back at exit
 *   sound (GBRV-005; the unit runs in every mode, these choose what is done with its samples):
 *     --sound on|off|lazy|none  off: the unit keeps its state but makes no samples (default on); lazy (GBRV-008): the
 *                           LAZY access unit alone, no log, no samples; none: no unit (GB_APU_NONE), a measurement
 *     --wav FILE            write every sample to FILE (16-bit stereo, 32,768 Hz), times --wav-gain (default 32)
 *     --sound-hash          print {"sframe":F,"shash":H,"scum":C,"n":N}: FNV-1a of frame F's N samples, and of all
 *                           samples so far (gb_apu_hash chained; the firmware's "#SND F H C N" lines)
 *     --sound-trace PREFIX  write PREFIX.trace (every access the unit sees) and PREFIX.s16 (the samples), the
 *                           format of GBRV-005 scripts/01-fullmachine-trace.js, for scripts/04-apu-replay.js
 *     --sound-split ROOM    (GBRV-008 design doc §9) the firmware's split, on one thread: the machine's unit is LAZY
 *                           (answers reads only) and logs its calls into ROOM events at a time; the log is replayed
 *                           into a second unit at each frame end (and whenever ROOM fills), and the samples (WAV,
 *                           hash, trace) are that unit's
 *     --sound-split-check   with --sound-split: at every read of a sound register, replay the log so far and compare
 *                           the value the LAZY unit returned with the full unit's; at every frame end, every register
 *                           read from a copy of each; print {"split_check":{"reads":..,"probes":..,"differ":..}}
 * Output: JSON lines on stdout ({"frame":..,"hash":..} and a final {"stats":..}).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "gb.h"
#include "gb_script.h"

/* the compiled programs linked into this binary (build/games/GAME/registry.c), NULL-terminated */
extern const gb_program *const gbrv_programs[] __attribute__((weak));

/* ------------------------------------------------------------------ PNG (stored deflate, no dependencies) */
static uint32_t crc_tab[256];
static void crc_init(void) {
  for (uint32_t n = 0; n < 256; n++) {
    uint32_t c = n;
    for (int k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320u ^ (c >> 1) : c >> 1;
    crc_tab[n] = c;
  }
}
static uint32_t crc_upd(uint32_t c, const uint8_t *p, size_t n) {
  for (size_t i = 0; i < n; i++) c = crc_tab[(c ^ p[i]) & 0xff] ^ (c >> 8);
  return c;
}
static void put32(uint8_t *p, uint32_t v) { p[0] = v >> 24; p[1] = v >> 16; p[2] = v >> 8; p[3] = v; }
static void chunk(FILE *f, const char *type, const uint8_t *data, uint32_t n) {
  uint8_t h[8];
  put32(h, n);
  memcpy(h + 4, type, 4);
  fwrite(h, 1, 8, f);
  if (n) fwrite(data, 1, n, f);
  uint32_t c = crc_upd(0xffffffffu, (const uint8_t *)type, 4);
  c = crc_upd(c, data, n) ^ 0xffffffffu;
  put32(h, c);
  fwrite(h, 1, 4, f);
}
static int write_png(const char *path, const uint8_t *shades, int w, int h) {
  static const uint8_t gray[4] = {255, 170, 85, 0};
  size_t raw_n = (size_t)h * (w + 1);
  uint8_t *raw = malloc(raw_n);
  for (int y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    for (int x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = gray[shades[y * w + x] & 3];
  }
  size_t nblk = (raw_n + 65534) / 65535, z_n = 2 + raw_n + nblk * 5 + 4;
  uint8_t *z = malloc(z_n), *q = z;
  *q++ = 0x78; *q++ = 0x01;
  uint32_t s1 = 1, s2 = 0;
  for (size_t off = 0; off < raw_n;) {
    size_t len = raw_n - off > 65535 ? 65535 : raw_n - off;
    *q++ = off + len == raw_n;
    *q++ = len & 0xff; *q++ = len >> 8; *q++ = ~len & 0xff; *q++ = (~len >> 8) & 0xff;
    memcpy(q, raw + off, len);
    for (size_t i = 0; i < len; i++) { s1 = (s1 + raw[off + i]) % 65521; s2 = (s2 + s1) % 65521; }
    q += len; off += len;
  }
  put32(q, (s2 << 16) | s1); q += 4;
  FILE *f = fopen(path, "wb");
  if (!f) { free(raw); free(z); return -1; }
  static const uint8_t sig[8] = {0x89, 'P', 'N', 'G', 13, 10, 26, 10};
  fwrite(sig, 1, 8, f);
  uint8_t ihdr[13];
  put32(ihdr, w); put32(ihdr + 4, h);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunk(f, "IHDR", ihdr, 13);
  chunk(f, "IDAT", z, (uint32_t)(q - z));
  chunk(f, "IEND", NULL, 0);
  fclose(f);
  free(raw); free(z);
  return 0;
}

/* ------------------------------------------------------------------ input: runtime/gb_script.c */
static gb_script script;
static const char *keys_arg = "";
static uint32_t monkey_seed, monkey_start;

/* ------------------------------------------------------------------ sound (GBRV-005) */
static FILE *wav_f, *trace_f, *s16_f;
static int wav_gain = 32;
static uint32_t wav_bytes;
static uint64_t trace_t; /* the runtime's time, unwrapped */
static uint32_t snd_cum = GB_APU_HASH0; /* the hash of every sample so far */
static uint32_t trace_last;

static uint64_t unwrap(uint32_t cyc) {
  trace_t += (uint32_t)(cyc - trace_last);
  trace_last = cyc;
  return trace_t;
}
/* --sound-split (GBRV-008): the log of the machine's LAZY unit, replayed into R as core 0 replays it on the board */
static gb_apu R;
static gb_apu_ev *split_buf;
static gb_apu_log split_log;
static int split_check;
static uint64_t split_reads, split_probes, split_differ;
static void split_drain(void) {
  for (const gb_apu_ev *e = split_buf; e < split_log.p; e++) gb_apu_apply(&R, e);
  split_log.p = split_buf;
}
static void split_full(gb_apu_log *l) { split_drain(); }
static void split_differs(const char *what, uint32_t cyc, uint16_t addr, unsigned lazy, unsigned full) {
  if (++split_differ <= 20)
    fprintf(stderr, "split-check: %s of %04x at %u: lazy unit %02x, full unit %02x\n", what, addr, cyc, lazy, full);
}
/* frame end: every register as a read would see it, from copies of the two units (the copies' catch-ups stay there) */
static void split_probe(gb_t *g) {
  static gb_apu a, b;
  a = g->snd, b = R;
  a.log = NULL;
  for (uint16_t addr = 0xff10; addr < 0xff40; addr++) {
    unsigned x = gb_apu_read(&a, g->cyc, addr), y = gb_apu_read(&b, g->cyc, addr);
    split_probes++;
    if (x != y) split_differs("probe", g->cyc, addr, x, y);
  }
  /* the NR52 read brought both copies to g->cyc: everything the LAZY unit keeps must be the full unit's (not the
   * envelopes or the timers, which it does not keep) */
  int same = !memcmp(a.r, b.r, sizeof a.r) && a.step == b.step && a.seq_at == b.seq_at && a.base == b.base &&
             a.sweep_t == b.sweep_t && a.sweep_on == b.sweep_on && a.shadow == b.shadow;
  for (int i = 0; i < 4; i++) same = same && a.ch[i].on == b.ch[i].on && a.ch[i].len == b.ch[i].len;
  if (!same) split_differs("state", g->cyc, 0, a.step, b.step);
}

static void on_sound(gb_t *g, char kind, uint32_t cyc, uint16_t addr, uint8_t v) {
  if (split_check && kind == 'R') { /* the full unit as it would answer this read: everything logged so far replayed */
    split_drain();
    unsigned w = gb_apu_read(&R, cyc, addr);
    split_reads++;
    if (w != v) split_differs("read", cyc, addr, v, w);
  }
  if (!trace_f) return;
  unsigned long long t = (unsigned long long)unwrap(cyc);
  if (kind == 'D') fprintf(trace_f, "D %llu\n", t);
  else fprintf(trace_f, "%c %llu %u %u\n", kind, t, (unsigned)addr, (unsigned)v);
}
static void put32le(uint8_t *p, uint32_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); p[2] = (uint8_t)(v >> 16); p[3] = (uint8_t)(v >> 24); }
static void wav_header(FILE *f, uint32_t data_bytes) {
  uint8_t h[44] = {'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'A', 'V', 'E', 'f', 'm', 't', ' ', 16, 0, 0, 0, 1, 0, 2, 0,
                   0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 16, 0, 'd', 'a', 't', 'a', 0, 0, 0, 0};
  put32le(h + 4, 36 + data_bytes);
  put32le(h + 24, 32768);    /* samples a second */
  put32le(h + 28, 32768 * 4); /* bytes a second */
  put32le(h + 40, data_bytes);
  fseek(f, 0, SEEK_SET);
  fwrite(h, 1, sizeof h, f);
  fseek(f, 0, SEEK_END);
}
/* the samples since the last take: to the WAV, the trace, the hash line */
static void sound_frame(gb_t *g, gb_apu *unit, uint32_t f, int hash) {
  uint32_t n;
  const uint32_t *s = gb_apu_take(unit, &n); /* g->snd, or R with --sound-split */
  /* the WAV only: a one-pole DC blocker (~10 Hz), as the DMG's output capacitor and the P4's PDM high-pass do; the
   * unit's silent DACs sit at -15 each, a large negative level that would otherwise click at start and stop */
  static double xl, xr, yl, yr;
  if (wav_f)
    for (uint32_t i = 0; i < n; i++) {
      double xa = (int16_t)(s[i] & 0xffff), xb = (int16_t)(s[i] >> 16);
      yl = xa - xl + 0.998 * yl, xl = xa;
      yr = xb - xr + 0.998 * yr, xr = xb;
      int32_t l = (int32_t)(yl * wav_gain), r = (int32_t)(yr * wav_gain);
      l = l > 32767 ? 32767 : l < -32768 ? -32768 : l;
      r = r > 32767 ? 32767 : r < -32768 ? -32768 : r;
      uint8_t b[4] = {(uint8_t)l, (uint8_t)(l >> 8), (uint8_t)r, (uint8_t)(r >> 8)};
      fwrite(b, 1, 4, wav_f);
      wav_bytes += 4;
    }
  if (trace_f) {
    fprintf(trace_f, "F %llu %u\n", (unsigned long long)unwrap(g->cyc), n);
    fwrite(s, 4, n, s16_f); /* little-endian hosts: int16 left, right */
  }
  if (hash) snd_cum = gb_apu_hash(snd_cum, s, n); /* only when asked: it costs as much as making the samples */
  if (hash) printf("{\"sframe\":%u,\"shash\":\"%08x\",\"scum\":\"%08x\",\"n\":%u}\n", f, gb_apu_hash(GB_APU_HASH0, s, n), snd_cum, n);
}

/* ------------------------------------------------------------------ profile: what the interpreter executed */
static uint8_t *exec_bits, *lead_bits; /* one bit per (bank, offset) of the ROM; leaders: reached by a transfer */
static uint32_t prof_prev_next = 0xffffffffu;
static uint8_t LEN[256];
static void len_init(void) {
  for (int i = 0; i < 256; i++) LEN[i] = 1;
  const uint8_t two[] = {0x06, 0x0e, 0x10, 0x16, 0x18, 0x1e, 0x20, 0x26, 0x28, 0x2e, 0x30, 0x36, 0x38, 0x3e,
                         0xc6, 0xcb, 0xce, 0xd6, 0xde, 0xe0, 0xe6, 0xe8, 0xee, 0xf0, 0xf6, 0xf8, 0xfe};
  const uint8_t three[] = {0x01, 0x08, 0x11, 0x21, 0x31, 0xc2, 0xc3, 0xc4, 0xca, 0xcc, 0xcd,
                           0xd2, 0xd4, 0xda, 0xdc, 0xea, 0xfa};
  for (size_t i = 0; i < sizeof two; i++) LEN[two[i]] = 2;
  for (size_t i = 0; i < sizeof three; i++) LEN[three[i]] = 3;
}
static int64_t rom_off(gb_t *g, uint16_t pc) {
  if (pc < 0x4000) return (int64_t)g->rom0_bank * 0x4000 + pc;
  if (pc < 0x8000) return (int64_t)g->rom_bank * 0x4000 + (pc - 0x4000);
  return -1;
}
/* Interrupted addresses. An interrupt can arrive before any instruction, and the handler's RET/RETI returns there;
 * marking those return points as leaders cut the games' wait loops into one-instruction blocks (SML: 3ef9, 3efa,
 * 3efb each its own block, ~440,000 calls in 20,000 frames). A return to an interrupted address is not a leader:
 * if it lands inside a block, the dispatcher interprets up to the next transfer. */
static uint16_t irq_ret[16];
static int irq_n;
static uint8_t prof_prev_op;
/* GBRV-002: the training data for regions. heat[off] counts how often the instruction at ROM offset `off` started;
 * the flow table counts each transfer from the instruction that made it to the place it arrived (both as ROM
 * offsets). Falling through is not recorded (the recompiler knows it); neither is the entry into an interrupt
 * handler nor the return from one (they can happen anywhere and say nothing about which blocks belong together). */
static uint32_t *heat;
#define FLOW_N (1 << 18)
static struct { uint32_t from, to, n; } *flow; /* from/to are ROM offsets + 1; 0 = empty */
static int64_t prof_prev_off = -1;
static int irq_skip;
static void flow_add(uint32_t from, uint32_t to) {
  uint32_t h = ((from * 2654435761u) ^ (to * 40503u)) & (FLOW_N - 1);
  for (int probe = 0; probe < FLOW_N; probe++, h = (h + 1) & (FLOW_N - 1)) {
    if (flow[h].from == from + 1 && flow[h].to == to + 1) { flow[h].n++; return; }
    if (!flow[h].from) { flow[h].from = from + 1; flow[h].to = to + 1; flow[h].n = 1; return; }
  }
}
static void on_irq_prof(gb_t *g, uint16_t ret_pc) {
  if (irq_n == 16) { memmove(irq_ret, irq_ret + 1, 15 * sizeof irq_ret[0]); irq_n--; } /* drop the oldest */
  irq_ret[irq_n++] = ret_pc;
  irq_skip = 1;
}
static void on_insn(gb_t *g, uint16_t pc) {
  int64_t off = rom_off(g, pc);
  int leader = pc != prof_prev_next;
  if (leader && irq_n > 0 && (prof_prev_op == 0xd9 || prof_prev_op == 0xc9 || (prof_prev_op & 0xe7) == 0xc0)) {
    /* RETI / RET / RET cc: back to an interrupted address? (search down: a handler may not have returned) */
    for (int k = irq_n - 1; k >= 0 && k >= irq_n - 4; k--)
      if (irq_ret[k] == pc) { irq_n = k; leader = 0; break; }
  }
  if (off >= 0) {
    exec_bits[off >> 3] |= (uint8_t)(1u << (off & 7));
    if (leader) lead_bits[off >> 3] |= (uint8_t)(1u << (off & 7));
    heat[off]++;
    if (leader && !irq_skip && prof_prev_off >= 0) flow_add((uint32_t)prof_prev_off, (uint32_t)off);
  }
  irq_skip = 0;
  prof_prev_off = off;
  prof_prev_op = gb_peek(g, pc);
  prof_prev_next = (uint16_t)(pc + LEN[prof_prev_op]);
}
static void write_profile(gb_t *g, const char *path) {
  FILE *f = fopen(path, "w");
  if (!f) return;
  fprintf(f, "# gbrv profile: I bank pc = executed instruction, L bank pc = reached by a control transfer,\n"
             "# H bank pc n = the instruction started n times, F bank pc bank pc n = n transfers from the first to the second\n");
  for (uint32_t off = 0; off < g->rom_size; off++) {
    uint32_t bank = off / 0x4000, pc = bank ? 0x4000 + (off & 0x3fff) : off;
    if (exec_bits[off >> 3] & (1u << (off & 7))) fprintf(f, "I %u %04x\n", bank, pc);
    if (lead_bits[off >> 3] & (1u << (off & 7))) fprintf(f, "L %u %04x\n", bank, pc);
    if (heat[off]) fprintf(f, "H %u %04x %u\n", bank, pc, heat[off]);
  }
  for (uint32_t i = 0; i < FLOW_N; i++) {
    if (!flow[i].from) continue;
    uint32_t a = flow[i].from - 1, b = flow[i].to - 1;
    uint32_t ab = a / 0x4000, ap = ab ? 0x4000 + (a & 0x3fff) : a, bb = b / 0x4000, bp = bb ? 0x4000 + (b & 0x3fff) : b;
    fprintf(f, "F %u %04x %u %04x %u\n", ab, ap, bb, bp, flow[i].n);
  }
  fclose(f);
}

/* ------------------------------------------------------------------ misses */
static uint8_t *miss_bits;
static void on_miss(gb_t *g, uint32_t bank, uint16_t pc) {
  uint32_t off = bank * 0x4000 + (pc & 0x3fff);
  if (off < g->rom_size) miss_bits[off >> 3] |= (uint8_t)(1u << (off & 7));
}

/* ------------------------------------------------------------------ lockstep: block versus interpreter */
static gb_t *shadow;
static uint64_t lockstep_blocks, lockstep_fail;
static void clone_into(gb_t *dst, const gb_t *src) {
  memcpy(dst, src, sizeof *dst);
  const uint8_t *lo = (const uint8_t *)src, *hi = lo + sizeof *src;
  ptrdiff_t d = (const uint8_t *)dst - lo;
  for (int p = 0; p < 256; p++) {
    if (dst->rmap[p] && (const uint8_t *)dst->rmap[p] >= lo && (const uint8_t *)dst->rmap[p] < hi)
      dst->rmap[p] = (const uint8_t *)dst->rmap[p] + d;
    if (dst->wmap[p] && (uint8_t *)dst->wmap[p] >= lo && (uint8_t *)dst->wmap[p] < hi) dst->wmap[p] += d;
  }
  dst->on_block = NULL;
  dst->on_insn = NULL;
  dst->on_irq = NULL;
  dst->on_miss = NULL;
  dst->on_sound = NULL; /* the copy's sound accesses replay the real ones: not traced, checked or logged again */
  dst->snd.log = NULL;
}
static void on_block(gb_t *g, const gb_block_ent *b, int after) {
  if (!after) { clone_into(shadow, g); return; }
  lockstep_blocks++;
  /* run the interpreter on the copy for as long as the block ran */
  int guard = 0;
  while (BEFORE(shadow->cyc, g->cyc) && guard++ < 50000000) {
    void gb_interp_one(gb_t *);
    gb_interp_one(shadow);
    shadow->resync = 0;
  }
  const char *why = NULL;
#define CMP(f) if (!why && shadow->f != g->f) why = #f
  CMP(a); CMP(b); CMP(c); CMP(d); CMP(e); CMP(h); CMP(l);
  CMP(fz); CMP(fn); CMP(fh); CMP(fc); CMP(sp); CMP(pc); CMP(cyc); CMP(ime); CMP(ei_pending); CMP(halted);
  CMP(if_); CMP(rom_bank); CMP(ly); CMP(tima);
  if (!why && memcmp(shadow->wram, g->wram, sizeof g->wram)) why = "wram";
  if (!why && memcmp(shadow->hram, g->hram, sizeof g->hram)) why = "hram";
  if (!why && memcmp(shadow->ppu.vram, g->ppu.vram, sizeof g->ppu.vram)) why = "vram";
  if (!why && memcmp(shadow->ppu.oam, g->ppu.oam, sizeof g->ppu.oam)) why = "oam";
  if (!why && memcmp(shadow->eram, g->eram, sizeof g->eram)) why = "eram";
  if (why) {
    lockstep_fail++;
    if (lockstep_fail <= 20)
      fprintf(stderr, "lockstep: block bank %u pc %04x differs in %s (block pc=%04x cyc=%u; interp pc=%04x cyc=%u)\n",
              g->rom_bank, b->pc, why, g->pc, g->cyc, shadow->pc, shadow->cyc);
  }
}

/* ------------------------------------------------------------------ --block-stats: calls and cycles per block */
#define BS_N (1 << 17)
static struct bs { uint32_t key, calls; uint64_t cycles; uint16_t next; uint32_t next_same; } *bs_tab;
static uint32_t bs_c0;
static struct bs *bs_cur;
static void on_block_stats(gb_t *g, const gb_block_ent *b, int after) {
  if (!after) {
    uint32_t key = (((uint32_t)(b->pc >= 0x4000 ? g->rom_bank : 0)) << 16 | b->pc) + 1, h = (key * 2654435761u) & (BS_N - 1);
    while (bs_tab[h].key && bs_tab[h].key != key) h = (h + 1) & (BS_N - 1);
    bs_tab[h].key = key;
    bs_cur = &bs_tab[h];
    bs_c0 = g->cyc;
    return;
  }
  bs_cur->calls++;
  bs_cur->cycles += g->cyc - bs_c0;
  if (bs_cur->next == g->pc) bs_cur->next_same++; else if (bs_cur->next_same == 0) bs_cur->next = g->pc; else bs_cur->next_same--;
}
static int bs_cmp(const void *x, const void *y) {
  const struct bs *a = x, *b = y;
  return a->calls < b->calls ? 1 : a->calls > b->calls ? -1 : 0;
}

static void span_none(struct ppu *p, int y, int p0, int p1) { (void)p; (void)y; (void)p0; (void)p1; }

/* ------------------------------------------------------------------ main */
static uint8_t *read_file(const char *path, uint32_t *n) {
  FILE *f = fopen(path, "rb");
  if (!f) return NULL;
  fseek(f, 0, SEEK_END);
  long sz = ftell(f);
  fseek(f, 0, SEEK_SET);
  uint8_t *p = malloc(sz > 0 ? (size_t)sz : 1);
  if (fread(p, 1, (size_t)sz, f) != (size_t)sz) { fclose(f); free(p); return NULL; }
  fclose(f);
  *n = (uint32_t)sz;
  return p;
}

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: gbrv-host ROM [options] (see host/main.c)\n"); return 2; }
  const char *rom_path = argv[1], *png_list = NULL, *png_dir = ".", *renderer = "words", *profile = NULL,
             *misses = NULL, *sav = NULL, *block_stats = NULL, *wav = NULL, *sound_trace = NULL;
  uint32_t frames = 600, hash_every = 60;
  int no_blocks = 0, step = 0, lockstep = 0, sound_off = 0, sound_hash = 0, split_room = 0;
  for (int i = 2; i < argc; i++) {
    const char *a = argv[i], *v = i + 1 < argc ? argv[i + 1] : NULL;
    if (!strcmp(a, "--frames") && v) { frames = (uint32_t)atoi(v); i++; }
    else if (!strcmp(a, "--keys") && v) { keys_arg = v; i++; }
    else if (!strcmp(a, "--hash-every") && v) { hash_every = (uint32_t)atoi(v); i++; }
    else if (!strcmp(a, "--png") && v) { png_list = v; i++; }
    else if (!strcmp(a, "--png-dir") && v) { png_dir = v; i++; }
    else if (!strcmp(a, "--renderer") && v) { renderer = v; i++; }
    else if (!strcmp(a, "--profile") && v) { profile = v; i++; }
    else if (!strcmp(a, "--misses") && v) { misses = v; i++; }
    else if (!strcmp(a, "--block-stats") && v) { block_stats = v; i++; }
    else if (!strcmp(a, "--sav") && v) { sav = v; i++; }
    else if (!strcmp(a, "--monkey") && v) { sscanf(v, "%u:%u", &monkey_seed, &monkey_start); i++; }
    else if (!strcmp(a, "--no-blocks")) no_blocks = 1;
    else if (!strcmp(a, "--step")) step = 1;
    else if (!strcmp(a, "--lockstep")) lockstep = 1;
    else if (!strcmp(a, "--sound") && v) { sound_off = !strcmp(v, "off") ? GB_APU_MUTE : !strcmp(v, "lazy") ? GB_APU_LAZY : !strcmp(v, "none") ? GB_APU_NONE : GB_APU_PLAY; i++; }
    else if (!strcmp(a, "--wav") && v) { wav = v; i++; }
    else if (!strcmp(a, "--wav-gain") && v) { wav_gain = atoi(v); i++; }
    else if (!strcmp(a, "--sound-hash")) sound_hash = 1;
    else if (!strcmp(a, "--sound-trace") && v) { sound_trace = v; i++; }
    else if (!strcmp(a, "--sound-split") && v) { split_room = atoi(v); i++; }
    else if (!strcmp(a, "--sound-split-check")) split_check = 1;
    else { fprintf(stderr, "unknown option %s\n", a); return 2; }
  }
  uint32_t rom_n = 0;
  uint8_t *rom = read_file(rom_path, &rom_n);
  if (!rom) { fprintf(stderr, "cannot read %s\n", rom_path); return 1; }
  const gb_program *prog = NULL;
  uint32_t crc = gb_crc32(rom, rom_n);
  if (gbrv_programs)
    for (int i = 0; gbrv_programs[i]; i++)
      if (gbrv_programs[i]->rom_crc32 == crc) prog = gbrv_programs[i];
  if (gbrv_programs && !prog) fprintf(stderr, "no compiled program matches this ROM; running interpreter only\n");
  static gb_t G;
  gb_t *g = &G;
  int rc = gb_init(g, rom, rom_n, no_blocks ? NULL : prog);
  if (rc) { fprintf(stderr, "gb_init failed: %d (cartridge type 0x%02x)\n", rc, rom[0x147]); return 1; }
  if (!strcmp(renderer, "none")) g->span = span_none; /* the CPU alone, as the firmware's "renderer none" */
  else if (!strcmp(renderer, "ref")) g->span = ppu_span_ref;
  else if (!strcmp(renderer, "span")) g->span = ppu_span;
  else if (!strcmp(renderer, "packed")) g->span = ppu_span_packed;
  else g->span = ppu_span_words;
  if (sav && g->eram_size) {
    uint32_t n = 0;
    uint8_t *s = read_file(sav, &n);
    if (s) { memcpy(g->eram, s, n < g->eram_size ? n : g->eram_size); free(s); }
  }
  crc_init();
  len_init();
  gb_script_init(&script, keys_arg, monkey_seed, monkey_start);
  if (profile) {
#ifndef GB_PROFILE
    fprintf(stderr, "--profile needs a GB_PROFILE build (make host-profile)\n");
    return 2;
#endif
    exec_bits = calloc(rom_n / 8 + 1, 1);
    lead_bits = calloc(rom_n / 8 + 1, 1);
    heat = calloc(rom_n, sizeof *heat);
    flow = calloc(FLOW_N, sizeof *flow);
    g->on_insn = on_insn;
    g->on_irq = on_irq_prof;
    /* interrupt vectors and the entry are leaders */
  }
  if (misses) { miss_bits = calloc(rom_n / 8 + 1, 1); g->on_miss = on_miss; }
  g->snd.mute = (uint8_t)sound_off;
  if (wav && !(wav_f = fopen(wav, "wb"))) { fprintf(stderr, "cannot write %s\n", wav); return 1; }
  if (wav_f) wav_header(wav_f, 0);
  if (sound_trace) {
    char path[1024];
    snprintf(path, sizeof path, "%s.trace", sound_trace);
    trace_f = fopen(path, "w");
    snprintf(path, sizeof path, "%s.s16", sound_trace);
    s16_f = fopen(path, "wb");
    if (!trace_f || !s16_f) { fprintf(stderr, "cannot write %s.trace/.s16\n", sound_trace); return 1; }
    fprintf(trace_f, "P %u\n", g->snd.seq_at + g->snd.base); /* the first frame-sequencer step; time starts at 0 */
    g->on_sound = on_sound;
  }
  if (split_check && split_room <= 0) split_room = 127;
  if (split_room > 0) { /* GBRV-008: as the firmware does after gb_init (app_main.c load_game) */
    split_buf = calloc((size_t)split_room, sizeof *split_buf);
    split_log.p = split_buf;
    split_log.end = split_buf + split_room;
    split_log.full = split_full;
    g->snd.mute = GB_APU_LAZY;
    g->snd.log = &split_log;
    gb_apu_log_put(&split_log, g->snd.seq_at, GB_APU_EV_RESET, 0); /* right after gb_reset: unit time = runtime time */
    gb_apu_log_put(&split_log, g->cyc, GB_APU_EV_MUTE, sound_off == GB_APU_PLAY ? GB_APU_PLAY : GB_APU_MUTE);
    if (split_check) g->on_sound = on_sound;
  }
  if (lockstep) { shadow = malloc(sizeof *shadow); g->on_block = on_block; }
  if (block_stats && !lockstep) { bs_tab = calloc(BS_N, sizeof *bs_tab); g->on_block = on_block_stats; }

  int want_png[4096] = {0};
  if (png_list) {
    char *s = strdup(png_list);
    for (char *t = strtok(s, ","); t; t = strtok(NULL, ",")) { int f = atoi(t); if (f >= 0 && f < 4096) want_png[f] = 1; }
    free(s);
  }
  printf("{\"rom\":\"%s\",\"crc32\":\"%08x\",\"banks\":%u,\"eram\":%u,\"program\":%s,\"renderer\":\"%s\"}\n", rom_path,
         gb_crc32(rom, rom_n), g->rom_banks, g->eram_size, g->prog ? "true" : "false", renderer);
  struct timespec t0, t1;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  uint32_t done = 0;
  for (uint32_t f = 1; f <= frames; f++) {
    gb_set_keys(g, gb_script_keys(&script, f));
    if (step) {
      uint32_t start = g->frames, limit = g->cyc + GB_CYCLES_PER_FRAME;
      while (g->frames == start && BEFORE(g->cyc, limit)) gb_interp_step(g);
      gb_apu_run(&g->snd, g->cyc); /* as gb_run_frame does at its end */
    } else {
      gb_run_frame(g);
    }
    if (split_room > 0) { /* the frame's log, ending in its RUN, replayed: core 0's work on the board */
      split_drain();
      if (split_check) split_probe(g);
    }
    sound_frame(g, split_room > 0 ? &R : &g->snd, f, sound_hash);
    done = f;
    if (hash_every && f % hash_every == 0)
      printf("{\"frame\":%u,\"hash\":\"%08x\",\"cyc\":%u,\"pc\":\"%04x\",\"bank\":%u,\"lcd\":%u}\n", f, gb_frame_hash(g),
             g->cyc, g->pc, g->rom_bank, g->lcd_on);
    if (f < 4096 && want_png[f]) {
      char path[512];
      snprintf(path, sizeof path, "%s/frame-%05u.png", png_dir, f);
      write_png(path, g->ppu.fb, PPU_W, PPU_H);
    }
  }
  clock_gettime(CLOCK_MONOTONIC, &t1);
  double secs = (t1.tv_sec - t0.tv_sec) + (t1.tv_nsec - t0.tv_nsec) / 1e9;
  const gb_stats *s = &g->stats;
  double run = (double)s->block_cycles + (double)s->interp_cycles;
  printf("{\"stats\":{\"frames\":%u,\"seconds\":%.3f,\"fps\":%.1f,\"blocks_run\":%llu,\"region_blocks\":%llu,\"block_cycles\":%llu,"
         "\"interp_insns\":%llu,\"interp_cycles\":%llu,\"halt_cycles\":%llu,\"irqs\":%llu,\"lookups\":%llu,"
         "\"lookup_misses\":%llu,\"horizon_refusals\":%llu,\"compiled_share\":%.4f,\"lockstep_blocks\":%llu,"
         "\"lockstep_fail\":%llu}}\n",
         done, secs, done / (secs > 0 ? secs : 1), (unsigned long long)s->blocks_run,
         (unsigned long long)s->region_blocks, (unsigned long long)s->block_cycles, (unsigned long long)s->interp_insns,
         (unsigned long long)s->interp_cycles, (unsigned long long)s->halt_cycles, (unsigned long long)s->irqs,
         (unsigned long long)s->lookups, (unsigned long long)s->lookup_misses,
         (unsigned long long)s->horizon_refusals, run > 0 ? s->block_cycles / run : 0.0,
         (unsigned long long)lockstep_blocks, (unsigned long long)lockstep_fail);
  if (split_check)
    printf("{\"split_check\":{\"reads\":%llu,\"probes\":%llu,\"differ\":%llu}}\n", (unsigned long long)split_reads,
           (unsigned long long)split_probes, (unsigned long long)split_differ);
  if (profile) write_profile(g, profile);
  if (block_stats && bs_tab) { /* one line per block, most-called first: bank pc calls cycles next-pc */
    qsort(bs_tab, BS_N, sizeof *bs_tab, bs_cmp);
    FILE *f = fopen(block_stats, "w");
    for (int i = 0; i < BS_N && bs_tab[i].key; i++)
      fprintf(f, "%u %04x %u %llu %04x\n", (bs_tab[i].key - 1) >> 16, (bs_tab[i].key - 1) & 0xffff, bs_tab[i].calls,
              (unsigned long long)bs_tab[i].cycles, bs_tab[i].next);
    fclose(f);
  }
  if (misses) {
    FILE *f = fopen(misses, "w");
    if (f) {
      for (uint32_t off = 0; off < rom_n; off++)
        if (miss_bits[off >> 3] & (1u << (off & 7)))
          fprintf(f, "M %u %04x\n", off / 0x4000, off / 0x4000 ? 0x4000 + (off & 0x3fff) : off);
      fclose(f);
    }
  }
  if (wav_f) { wav_header(wav_f, wav_bytes); fclose(wav_f); }
  if (trace_f) { fclose(trace_f); fclose(s16_f); }
  if (sav && g->eram_size && g->eram_dirty) {
    FILE *f = fopen(sav, "wb");
    if (f) { fwrite(g->eram, 1, g->eram_size, f); fclose(f); }
  }
  return lockstep_fail ? 3 : 0;
}
