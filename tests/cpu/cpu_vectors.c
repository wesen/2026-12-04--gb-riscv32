/* cpu_vectors.c — replays the SM83 vectors of tests/cpu/gen-vectors.js (made by the book's specification) through
 * the runtime's interpreter, one instruction each (gb_interp_one), and compares.
 *
 *   cpu_vectors VECTORS.bin [--show N] [--op XX | --op cbXX]
 *
 * Memory is a flat 64 KB array: every rmap/wmap page points into it, so gb_peek (code fetch) and the fast path of
 * RD/WR never reach a device. Two builds (make cpu-test builds both):
 *   -DGB_TEST_BUS  RD/WR in gb_cpu.h call gb_test_rd/gb_test_wr below, which log every data access with its time;
 *                  the log must equal the spec's loads and stores: same order, address, value, and T offset
 *                  (4 x the spec's M-cycle).
 *   (no define)    the production RD/WR (page-table fast path); the final memory must hold the spec's stores and
 *                  nothing else changes (checked on every vector that stores and on every 16th otherwise).
 * Both compare A B C D E H L, the flags, SP, PC, IME, EI's pending enable, the halted/stopped mode and the T-cycles,
 * and check sm83.js's metadata on the fly: the T-cycles never exceed `maxcyc`, and every register the instruction
 * changed is in `defs` (a recompiled block stores only those).
 *
 * Prints a summary and exits 1 on any mismatch, 2 on a bad vector file.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gb.h"

#ifdef GB_TEST_BUS
#define BUILD "test-bus (logged RD/WR)"
#else
#define BUILD "flat (production RD/WR)"
#endif

/* ------------------------------------------------------------------ the bus */
static uint8_t mem[0x10000], filler[0x10000];

#define MAXLOG 16
static int nlog;          /* data accesses the instruction made (test-bus build) */
static uint32_t t_start;  /* g->cyc before the instruction */

#ifdef GB_TEST_BUS
typedef struct { uint8_t kind; uint16_t addr; uint8_t val; uint32_t t; } access_t;
static access_t logv[MAXLOG];
uint8_t gb_test_rd(gb_t *g, uint16_t a, uint32_t cyc) {
  (void)g;
  uint8_t v = mem[a];
  if (nlog < MAXLOG) logv[nlog] = (access_t){'r', a, v, cyc - t_start};
  nlog++;
  return v;
}
void gb_test_wr(gb_t *g, uint16_t a, uint8_t v, uint32_t cyc) {
  (void)g;
  mem[a] = v;
  if (nlog < MAXLOG) logv[nlog] = (access_t){'w', a, v, cyc - t_start};
  nlog++;
}
#endif

/* ------------------------------------------------------------------ the vector file */
typedef struct {
  uint8_t a, b, c, d, e, h, l, f;
  uint16_t sp, pc;
  uint8_t ime, eip, ie, if_, mode;
} cpu_state;

typedef struct {
  uint8_t cb, op;
  cpu_state init, fin;
  uint8_t mcycles;
  uint8_t nmem;
  struct { uint16_t addr; uint8_t val; } m[32];
  uint8_t nacc;
  struct { uint8_t kind; uint16_t addr; uint8_t val; uint8_t mcycle; } acc[MAXLOG];
} vector_t;

typedef struct {
  int present;
  uint16_t defs;
  uint8_t maxcyc, len;
  char mn[40];
  uint32_t vectors, bad;
  uint32_t bad_state, bad_time, bad_bus, bad_meta;
  int shown;
} op_info;

static op_info ops[512];

static const uint8_t *buf;
static size_t bufn, pos;
static int need(size_t n) { return pos + n <= bufn; }
static uint8_t u8(void) { return buf[pos++]; }
static uint16_t u16(void) { uint16_t v = (uint16_t)(buf[pos] | (buf[pos + 1] << 8)); pos += 2; return v; }
static uint32_t u32(void) { uint32_t v = (uint32_t)buf[pos] | ((uint32_t)buf[pos + 1] << 8) | ((uint32_t)buf[pos + 2] << 16) | ((uint32_t)buf[pos + 3] << 24); pos += 4; return v; }

static void read_state(cpu_state *s, int initial) {
  s->a = u8(); s->b = u8(); s->c = u8(); s->d = u8(); s->e = u8(); s->h = u8(); s->l = u8(); s->f = u8();
  s->sp = u16(); s->pc = u16();
  s->ime = u8(); s->eip = u8();
  if (initial) { s->ie = u8(); s->if_ = u8(); s->mode = 0; }
  else { s->mode = u8(); s->ie = s->if_ = 0; }
}

static int read_vector(vector_t *v) {
  if (!need(2 + 16 + 15 + 2)) return -1;
  v->cb = u8(); v->op = u8();
  read_state(&v->init, 1);
  read_state(&v->fin, 0);
  v->mcycles = u8();
  v->nmem = u8();
  if (v->nmem > 32 || !need((size_t)v->nmem * 3 + 1)) return -1;
  for (int i = 0; i < v->nmem; i++) { v->m[i].addr = u16(); v->m[i].val = u8(); }
  v->nacc = u8();
  if (v->nacc > MAXLOG || !need((size_t)v->nacc * 5)) return -1;
  for (int i = 0; i < v->nacc; i++) { v->acc[i].kind = u8(); v->acc[i].addr = u16(); v->acc[i].val = u8(); v->acc[i].mcycle = u8(); }
  return 0;
}

/* ------------------------------------------------------------------ comparing */
static uint8_t f_of(const gb_t *g) { return (uint8_t)((g->fz << 7) | (g->fn << 6) | (g->fh << 5) | (g->fc << 4)); }
static uint8_t mode_of(const gb_t *g) {
  if (g->halted && g->stopped) return 0xff;
  if (g->halted) return 1;
  if (g->stopped == 1) return 2;
  if (g->stopped == 2) return 3;
  return 0;
}
static void snap(const gb_t *g, cpu_state *s) {
  s->a = g->a; s->b = g->b; s->c = g->c; s->d = g->d; s->e = g->e; s->h = g->h; s->l = g->l; s->f = f_of(g);
  s->sp = g->sp; s->pc = g->pc; s->ime = g->ime; s->eip = g->ei_pending; s->mode = mode_of(g);
  s->ie = g->hram[0x7f]; s->if_ = g->if_;
}
static void print_state(const char *tag, const cpu_state *s) {
  printf("      %-6s A=%02x B=%02x C=%02x D=%02x E=%02x H=%02x L=%02x F=%02x SP=%04x PC=%04x IME=%d EIP=%d mode=%d\n", tag,
         s->a, s->b, s->c, s->d, s->e, s->h, s->l, s->f, s->sp, s->pc, s->ime, s->eip, s->mode);
}

/* registers changed between two states, as sm83.js defs bits: A B C D E H L SP FZ FN FH FC */
static uint16_t changed(const cpu_state *x, const cpu_state *y) {
  uint16_t m = 0;
  if (x->a != y->a) m |= 1 << 0;
  if (x->b != y->b) m |= 1 << 1;
  if (x->c != y->c) m |= 1 << 2;
  if (x->d != y->d) m |= 1 << 3;
  if (x->e != y->e) m |= 1 << 4;
  if (x->h != y->h) m |= 1 << 5;
  if (x->l != y->l) m |= 1 << 6;
  if (x->sp != y->sp) m |= 1 << 7;
  for (int i = 0; i < 4; i++) if (((x->f ^ y->f) >> (7 - i)) & 1) m |= (uint16_t)(1 << (8 + i));
  return m;
}
static const char *DEFNAME[12] = {"A", "B", "C", "D", "E", "H", "L", "SP", "FZ", "FN", "FH", "FC"};

int main(int argc, char **argv) {
  const char *file = NULL;
  int show = 3, only = -1;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--show") && i + 1 < argc) show = atoi(argv[++i]);
    else if (!strcmp(argv[i], "--op") && i + 1 < argc) {
      const char *s = argv[++i];
      only = !strncmp(s, "cb", 2) ? 0x100 | (int)strtol(s + 2, NULL, 16) : (int)strtol(s, NULL, 16);
    } else file = argv[i];
  }
  if (!file) { fprintf(stderr, "usage: %s VECTORS.bin [--show N] [--op XX|cbXX]\n", argv[0]); return 2; }
  FILE *fp = fopen(file, "rb");
  if (!fp) { perror(file); return 2; }
  fseek(fp, 0, SEEK_END);
  bufn = (size_t)ftell(fp);
  fseek(fp, 0, SEEK_SET);
  uint8_t *b = malloc(bufn);
  if (!b || fread(b, 1, bufn, fp) != bufn) { fprintf(stderr, "%s: read failed\n", file); return 2; }
  fclose(fp);
  buf = b;
  if (bufn < 12 || memcmp(buf, "GBCV", 4)) { fprintf(stderr, "%s: not a vector file\n", file); return 2; }
  pos = 4;
  if (u32() != 1) { fprintf(stderr, "%s: unknown version\n", file); return 2; }
  uint32_t nops = u32();
  for (uint32_t i = 0; i < nops; i++) {
    if (!need(7)) return 2;
    int cb = u8(), op = u8();
    op_info *o = &ops[(cb << 8) | op];
    o->present = 1; o->defs = u16(); o->maxcyc = u8(); o->len = u8();
    int n = u8();
    if (!need((size_t)n)) return 2;
    int k = n < (int)sizeof o->mn - 1 ? n : (int)sizeof o->mn - 1;
    memcpy(o->mn, buf + pos, (size_t)k);
    o->mn[k] = 0;
    pos += (size_t)n;
  }
  if (!need(4)) return 2;
  uint32_t nvec = u32();

  for (uint32_t i = 0; i < 0x10000; i++) filler[i] = (uint8_t)((i * 0x9du) ^ (i >> 8) ^ 0x5a);
  memcpy(mem, filler, sizeof mem);
  gb_t *g = calloc(1, sizeof *g);
  for (int p = 0; p < 256; p++) { g->rmap[p] = mem + p * 256; g->wmap[p] = mem + p * 256; }

  uint32_t ran = 0, bad = 0;
  uint64_t accesses = 0; /* spec loads and stores compared (by log in the test-bus build, by final memory otherwise) */
  vector_t v;
  for (uint32_t vi = 0; vi < nvec; vi++) {
    if (read_vector(&v)) { fprintf(stderr, "%s: truncated at vector %u\n", file, vi); return 2; }
    int key = (v.cb << 8) | v.op;
    if (only >= 0 && key != only) continue;
    op_info *o = &ops[key];
    o->vectors++;
    ran++;

    /* set up */
    const cpu_state *I = &v.init, *F = &v.fin;
    g->a = I->a; g->b = I->b; g->c = I->c; g->d = I->d; g->e = I->e; g->h = I->h; g->l = I->l;
    g->fz = (I->f >> 7) & 1; g->fn = (I->f >> 6) & 1; g->fh = (I->f >> 5) & 1; g->fc = (I->f >> 4) & 1;
    g->sp = I->sp; g->pc = I->pc; g->ime = I->ime; g->ei_pending = I->eip;
    g->hram[0x7f] = I->ie; g->if_ = I->if_;
    g->halted = 0; g->stopped = 0; g->resync = 0;
    g->cyc = t_start = vi * 0x9e3779b1u; /* any start time, wrap-around included */
    for (int k = 0; k < v.nmem; k++) mem[v.m[k].addr] = v.m[k].val;
    nlog = 0;

    gb_interp_one(g);

    /* compare */
    cpu_state got;
    snap(g, &got);
    uint32_t t = g->cyc - t_start;
    int st_bad = got.a != F->a || got.b != F->b || got.c != F->c || got.d != F->d || got.e != F->e || got.h != F->h ||
                 got.l != F->l || got.f != F->f || got.sp != F->sp || got.pc != F->pc || got.ime != F->ime ||
                 got.eip != F->eip || got.mode != F->mode;
    int time_bad = t != 4u * v.mcycles;
    int bus_bad = 0;
    char busmsg[160] = "";
    accesses += v.nacc;
#ifdef GB_TEST_BUS
    if (nlog != v.nacc) { bus_bad = 1; snprintf(busmsg, sizeof busmsg, "%d data accesses, spec %d", nlog, v.nacc); }
    else for (int k = 0; k < nlog; k++) {
      const access_t *x = &logv[k];
      if (x->kind != v.acc[k].kind || x->addr != v.acc[k].addr || x->val != v.acc[k].val || x->t != 4u * v.acc[k].mcycle) {
        bus_bad = 1;
        snprintf(busmsg, sizeof busmsg, "access %d: %c %04x=%02x @T%u, spec %c %04x=%02x @T%u", k, x->kind, x->addr, x->val,
                 x->t, v.acc[k].kind, v.acc[k].addr, v.acc[k].val, 4u * v.acc[k].mcycle);
        break;
      }
    }
#endif
    /* final memory: each address the spec stored to holds its last stored value */
    int nw = 0;
    for (int k = 0; k < v.nacc; k++) {
      if (v.acc[k].kind != 'w') continue;
      nw++;
      int last = 1;
      for (int j = k + 1; j < v.nacc; j++) if (v.acc[j].kind == 'w' && v.acc[j].addr == v.acc[k].addr) last = 0;
      if (last && mem[v.acc[k].addr] != v.acc[k].val && !bus_bad) {
        bus_bad = 1;
        snprintf(busmsg, sizeof busmsg, "mem[%04x]=%02x, spec stored %02x", v.acc[k].addr, mem[v.acc[k].addr], v.acc[k].val);
      }
    }
    /* metadata: time within maxcyc, changed registers within defs */
    uint16_t ch = changed(I, &got) & ~o->defs;
    int meta_bad = t > o->maxcyc || ch;

    /* restore memory, then look for stray writes */
    for (int k = 0; k < v.nmem; k++) mem[v.m[k].addr] = filler[v.m[k].addr];
    for (int k = 0; k < v.nacc; k++) mem[v.acc[k].addr] = filler[v.acc[k].addr];
#ifdef GB_TEST_BUS
    for (int k = 0; k < nlog && k < MAXLOG; k++) mem[logv[k].addr] = filler[logv[k].addr];
#else
    if ((nw || !(vi & 15)) && memcmp(mem, filler, sizeof mem)) {
      for (uint32_t a = 0; a < 0x10000; a++)
        if (mem[a] != filler[a]) {
          if (!bus_bad) { bus_bad = 1; snprintf(busmsg, sizeof busmsg, "stray write mem[%04x]=%02x", a, mem[a]); }
          mem[a] = filler[a];
        }
    }
#endif

    if (st_bad || time_bad || bus_bad || meta_bad) {
      bad++;
      o->bad++;
      o->bad_state += st_bad; o->bad_time += time_bad; o->bad_bus += bus_bad; o->bad_meta += meta_bad;
      if (o->shown < show) {
        o->shown++;
        printf("MISMATCH %s%02x %-16s vector %u:%s%s%s%s\n", v.cb ? "cb " : "", v.op, o->mn, vi, st_bad ? " state" : "",
               time_bad ? " time" : "", bus_bad ? " bus" : "", meta_bad ? " meta" : "");
        printf("      mem   ");
        for (int k = 0; k < v.nmem; k++) printf(" %04x=%02x", v.m[k].addr, v.m[k].val);
        printf("\n");
        print_state("init", I);
        print_state("spec", F);
        print_state("ours", &got);
        if (time_bad) printf("      T-cycles: ours %u, spec %u\n", t, 4u * v.mcycles);
        if (bus_bad) printf("      bus: %s\n", busmsg);
        if (t > o->maxcyc) printf("      meta: %u T-cycles > maxcyc %u\n", t, o->maxcyc);
        if (ch) {
          printf("      meta: changed outside defs:");
          for (int k = 0; k < 12; k++) if (ch & (1 << k)) printf(" %s", DEFNAME[k]);
          printf("\n");
        }
      }
    }
  }

  int nop = 0, nbadop = 0;
  for (int k = 0; k < 512; k++) if (ops[k].vectors) { nop++; if (ops[k].bad) nbadop++; }
  printf("cpu_vectors [%s]: %d opcodes, %u vectors (%llu data accesses), %u mismatching vectors in %d opcodes\n", BUILD, nop,
         ran, (unsigned long long)accesses, bad, nbadop);
  for (int k = 0; k < 512; k++) {
    op_info *o = &ops[k];
    if (!o->bad) continue;
    printf("  %s%02x %-16s %u/%u bad (state %u, time %u, bus %u, meta %u)\n", k >> 8 ? "cb " : "", k & 0xff, o->mn, o->bad,
           o->vectors, o->bad_state, o->bad_time, o->bad_bus, o->bad_meta);
  }
  free(b);
  free(g);
  return bad ? 1 : 0;
}
