/* 38-census-run.c — GBRV-004 Stage 2 census: what happens between one region call and the next.
 *
 * A copy of runtime/gb_run.c's gb_run_frame (as of 1b10167) with a measurement added. host/main.c is compiled with
 * -Dgb_run_frame=census_run_frame and linked with this file, the runtime and a game's generated C whose regions record
 * the block they are running (39-census.sh adds `census_last = i;` after each block's entry label: a store to a global
 * of this file, no guest state). The copy must decide exactly as gb_run_frame: 39-census.sh checks its 8,000-frame
 * hash list against build/hir/ref/GAME-compiled.txt.
 *
 * Every region call returns a PC P. What the dispatcher does next, before it calls a region again, classifies the
 * return (the "transition"):
 *   chain        the next region call follows at once: g->cyc unchanged, no event serviced, nothing interpreted, no
 *                interrupt (the strict sense: a direct link from region to region would have replaced the round trip)
 *   events_chain the same, but the dispatcher serviced device events first (g->cyc still unchanged, no interrupt): the
 *                region stopped at the horizon; a link would have stopped there too
 *   frame_end    the frame ended (VBlank or the frame's time budget) before the next region call
 *   stop, halt   STOP or HALT (the HALT wait, or a pending interrupt waking it)
 *   ei           the instruction after EI is interpreted
 *   irq          an interrupt is dispatched
 *   horizon      a block starts at P but does not fit before the horizon: interpreted
 *   no_block_ram P >= 0x8000: code in RAM, interpreted
 *   no_block_rom P in ROM but no block starts there (a resync stop in mid-block, or code discovery missed it)
 * Every return is also classified by the exit itself, exactly, from the block that ran last (census_last) and the
 * metadata of 38-census-meta.js:
 *   inside       P starts a block of the same region (the region left early: a direct jump's horizon test failed, or
 *                a resync / pending interrupt / HALT made the group switch leave)
 *   static       P is a constant successor of the last block's last instruction (JP/JR/CALL nn, a conditional
 *                branch's target or fall-through, an RST vector, the fall-through of a block cut by a leader, of
 *                RET cc not taken, of HALT/STOP/EI); "static_banked" counts those from a bank-0 block into
 *                0x4000-0x7FFF, whose bank is a run-time value (a link needs a bank test)
 *   dynamic      the last instruction is RET, RETI, JP HL, or a taken RET cc
 *   mid          none of these: a write asked to resync after an instruction that is not the block's last
 * and by the region-level rule (P in the union of the region's blocks' constant successors = static, else dynamic),
 * reported for comparison.
 * Inline caches, updated on every dynamic return (any transition) and counted on the chainable ones: one entry per
 * region and one entry per exit site (the block that ran last), each compared on P alone and on (bank, P).
 * The report is one JSON line on stderr at exit.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gb.h"

void gb_interp_one(gb_t *g);

unsigned census_last; /* written by the instrumented regions: the index of the block running now */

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

/* ---- metadata (38-census-meta.js) */
enum { K_SEQ, K_JP, K_JR, K_JPCC, K_JRCC, K_CALL, K_CALLCC, K_RST, K_RET, K_RETCC, K_RETI, K_JPHL, K_HALT, K_STOP, K_EI,
       K_ILLEGAL, K_N };
static const char *const KNAMES[K_N] = {"seq", "jp", "jr", "jpcc", "jrcc", "call", "callcc", "rst", "ret", "retcc",
                                        "reti", "jphl", "halt", "stop", "ei", "illegal"};
typedef struct { uint32_t bank; uint16_t pc, next; int32_t target; uint8_t kind; } blk;
typedef struct { uint32_t first, n; gb_block_fn fn; uint32_t nsucc; uint16_t *succ; } region;
static blk *blks;
static region *regs;
static uint32_t nblks, nregs;
static uint32_t *rid[256]; /* per bank table, per entry: its region */

static int kind_of(const char *s) {
  for (int k = 0; k < K_N; k++)
    if (!strcmp(s, KNAMES[k])) return k;
  return -1;
}
static void die(const char *m) { fprintf(stderr, "38-census-run: %s\n", m); exit(2); }

/* the constant successors of a block's last instruction (static exits); returns how many */
static int static_succ(const blk *x, uint16_t out[2]) {
  switch (x->kind) {
  case K_JP: case K_JR: case K_CALL: case K_RST: out[0] = (uint16_t)x->target; return 1;
  case K_JPCC: case K_JRCC: case K_CALLCC: out[0] = (uint16_t)x->target; out[1] = x->next; return 2;
  case K_RET: case K_RETI: case K_JPHL: return 0;
  default: out[0] = x->next; return 1; /* seq, retcc (not taken), halt, stop, ei, illegal */
  }
}

static int cmp_key(const void *a, const void *b) {
  const blk *x = *(const blk *const *)a, *y = *(const blk *const *)b;
  uint32_t kx = x->bank << 16 | x->pc, ky = y->bank << 16 | y->pc;
  return kx < ky ? -1 : kx > ky;
}

static void load_meta(gb_t *g) {
  const char *path = getenv("CENSUS_META");
  FILE *f = path ? fopen(path, "r") : NULL;
  if (!f) die("CENSUS_META not readable");
  char line[512];
  uint32_t cap_b = 1024, cap_r = 256;
  blks = malloc(cap_b * sizeof *blks);
  regs = malloc(cap_r * sizeof *regs);
  while (fgets(line, sizeof line, f)) {
    if (line[0] == 'R') {
      unsigned gi, n;
      if (sscanf(line, "R %u %u", &gi, &n) != 2 || gi != nregs) die("bad R line");
      if (nregs == cap_r) regs = realloc(regs, (cap_r *= 2) * sizeof *regs);
      regs[nregs++] = (region){nblks, n, NULL, 0, NULL};
    } else if (line[0] == 'B') {
      unsigned gi, i, bank, pc, next;
      char kind[16], tgt[16];
      if (sscanf(line, "B %u %u %u %x %15s %x %15s", &gi, &i, &bank, &pc, kind, &next, tgt) != 7) die("bad B line");
      if (gi + 1 != nregs || nblks != regs[gi].first + i) die("B lines out of order");
      int k = kind_of(kind);
      if (k < 0) die("unknown kind");
      if (nblks == cap_b) blks = realloc(blks, (cap_b *= 2) * sizeof *blks);
      blks[nblks++] = (blk){bank, (uint16_t)pc, (uint16_t)next, tgt[0] == '-' ? -1 : (int32_t)strtol(tgt, NULL, 16),
                            (uint8_t)k};
    }
  }
  fclose(f);
  for (uint32_t gi = 0; gi < nregs; gi++)
    if (regs[gi].first + regs[gi].n > nblks || (gi + 1 < nregs && regs[gi + 1].first != regs[gi].first + regs[gi].n))
      die("region sizes do not add up");
  /* region-level static successor sets (PCs; the user's definition of a static exit target) */
  for (uint32_t gi = 0; gi < nregs; gi++) {
    region *r = &regs[gi];
    r->succ = malloc(2 * r->n * sizeof *r->succ);
    for (uint32_t i = 0; i < r->n; i++) {
      uint16_t s[2];
      int n = static_succ(&blks[r->first + i], s);
      for (int j = 0; j < n; j++) {
        uint32_t q = 0;
        while (q < r->nsucc && r->succ[q] != s[j]) q++;
        if (q == r->nsucc) r->succ[r->nsucc++] = s[j];
      }
    }
  }
  /* check the generated tables against the metadata: every entry's pc, entry index and one function per region */
  const blk **sorted = malloc(nblks * sizeof *sorted);
  for (uint32_t i = 0; i < nblks; i++) sorted[i] = &blks[i];
  qsort(sorted, nblks, sizeof *sorted, cmp_key);
  uint32_t seen = 0;
  if (g->prog->nbanks > 256) die("too many banks");
  for (uint32_t bank = 0; bank < g->prog->nbanks; bank++) {
    const gb_bank_blocks *bb = &g->prog->banks[bank];
    rid[bank] = malloc((bb->n + 1) * sizeof *rid[bank]);
    for (uint32_t e = 0; e < bb->n; e++) {
      const gb_block_ent *ent = &bb->ents[e];
      blk probe = {ent->pc < 0x4000 ? 0 : bank, ent->pc, 0, 0, 0};
      const blk *pp = &probe, **hit = bsearch(&pp, sorted, nblks, sizeof *sorted, cmp_key);
      if (!hit) { fprintf(stderr, "bank %u pc %04x\n", bank, ent->pc); die("table entry not in the metadata"); }
      uint32_t idx = (uint32_t)(*hit - blks), gi = 0;
      while (gi + 1 < nregs && regs[gi + 1].first <= idx) gi++;
      if (ent->entry != idx - regs[gi].first) die("entry index differs from the metadata");
      if (!regs[gi].fn) regs[gi].fn = ent->fn;
      else if (regs[gi].fn != ent->fn) die("two functions for one region");
      rid[bank][e] = gi;
      seen++;
    }
  }
  if (seen != nblks) die("the tables and the metadata have different block counts");
  free(sorted);
  fprintf(stderr, "38-census-run: %u regions, %u blocks, tables match the metadata\n", nregs, nblks);
}

/* ---- the measurement */
enum { T_CHAIN, T_EVCHAIN, T_FRAME, T_STOP, T_HALT, T_EI, T_IRQ, T_HORIZON, T_RAM, T_ROM, T_N };
static const char *const TNAMES[T_N] = {"chain", "events_chain", "frame_end", "stop", "halt", "ei", "irq", "horizon",
                                        "no_block_ram", "no_block_rom"};
enum { X_INSIDE, X_STATIC, X_STATIC_BANKED, X_DYNAMIC, X_MID, X_N };
static const char *const XNAMES[X_N] = {"inside", "static", "static_banked", "dynamic", "mid"};
static uint64_t cnt[T_N][X_N][3]; /* [transition][exit class][resync at return: 0 none, 1 ROMX only, 2 ALL] */
static uint64_t setclass[T_N][3]; /* region-level rule: [transition][inside, static, dynamic] */
static uint64_t setdiff_chain;     /* chain returns where the region-level rule disagrees with the exact class */
static uint64_t kindcnt[T_N][K_N]; /* [transition][kind of the last block's last instruction] */
static uint64_t ic[2][4], ic_n[2]; /* [0: chain, 1: every dynamic return][region pc, region bank:pc, site pc, site bank:pc] */
static uint64_t iters, frames_seen, calls, anomalies, last_unset;
static uint32_t *reg_last_pc, *reg_last_key, *site_last_pc, *site_last_key;
/* dynamic chain returns by the exit's last instruction, and per exit site: [n, per-site bank:PC cache hits] */
static uint64_t dyn_kind[K_N][2];
static uint64_t (*site_dyn)[2];
/* the pending return */
static int pend, pend_ev, pend_x, pend_rs, pend_kind, pend_setx;
static uint32_t pend_cyc, pend_site, pend_gi, pend_key, pend_hits; /* pend_hits: 4 bits, as ic[][] */
static uint16_t pend_pc;
/* distinct targets per exit site among chain returns (dynamic and static), for link-table sizes */
#define EDGE_N (1 << 16)
static struct { uint32_t site1, key; uint64_t n; uint8_t x; } edge[EDGE_N];
static uint32_t nedges;

static void edge_add(uint32_t site, uint32_t key, int x) {
  uint32_t h = ((site + 1) * 2654435761u ^ key * 40503u) & (EDGE_N - 1);
  for (uint32_t p = 0; p < EDGE_N; p++, h = (h + 1) & (EDGE_N - 1)) {
    if (edge[h].site1 == site + 1 && edge[h].key == key) { edge[h].n++; return; }
    if (!edge[h].site1) { edge[h].site1 = site + 1; edge[h].key = key; edge[h].n = 1; edge[h].x = (uint8_t)x; nedges++; return; }
  }
  die("edge table full");
}

static uint32_t key_of(gb_t *g, uint16_t pc) {
  uint32_t bank = pc < 0x4000 ? g->rom0_bank : pc < 0x8000 ? g->rom_bank : 0xff;
  return ((bank << 16) | pc) + 1;
}

/* a region returned: classify the exit (the transition is decided later, by resolve) */
static void on_return(gb_t *g, uint32_t gi) {
  calls++;
  uint16_t p = g->pc;
  region *r = &regs[gi];
  if (census_last >= r->n) { last_unset++; census_last = 0; }
  uint32_t site = r->first + census_last;
  const blk *x = &blks[site];
  int cls, inside = 0;
  if (p < 0x8000) {
    uint32_t bank = p < 0x4000 ? g->rom0_bank : g->rom_bank;
    if (bank < g->prog->nbanks) {
      const gb_block_ent *e = find(&g->prog->banks[bank], p);
      if (e && rid[bank][e - g->prog->banks[bank].ents] == gi) inside = 1;
    }
  }
  if (inside) cls = X_INSIDE;
  else if (x->kind == K_RET || x->kind == K_RETI || x->kind == K_JPHL || (x->kind == K_RETCC && p != x->next)) cls = X_DYNAMIC;
  else {
    uint16_t s[2];
    int n = static_succ(x, s), hit = 0;
    for (int j = 0; j < n; j++) hit |= s[j] == p;
    cls = !hit ? X_MID : x->bank == 0 && p >= 0x4000 && p < 0x8000 ? X_STATIC_BANKED : X_STATIC;
  }
  int setx = 2;
  if (inside) setx = 0;
  else for (uint32_t q = 0; q < r->nsucc; q++) if (r->succ[q] == p) { setx = 1; break; }
  uint32_t key = key_of(g, p);
  uint32_t hits = 0;
  if (cls == X_DYNAMIC) {
    hits = (reg_last_pc[gi] == (uint32_t)p + 1u) | (reg_last_key[gi] == key) << 1 | (site_last_pc[site] == (uint32_t)p + 1u) << 2 |
           (site_last_key[site] == key) << 3;
    reg_last_pc[gi] = site_last_pc[site] = (uint32_t)p + 1u;
    reg_last_key[gi] = site_last_key[site] = key;
    ic_n[1]++;
    for (int v = 0; v < 4; v++) ic[1][v] += hits >> v & 1;
  }
  pend = 1;
  pend_ev = 0;
  pend_x = cls;
  pend_setx = setx;
  pend_rs = g->resync & GB_RESYNC_ALL ? 2 : g->resync ? 1 : 0;
  pend_kind = x->kind;
  pend_cyc = g->cyc;
  pend_site = site;
  pend_gi = gi;
  pend_key = key;
  pend_pc = p;
  pend_hits = hits;
}

static void resolve(gb_t *g, int t) {
  if (!pend) return;
  pend = 0;
  cnt[t][pend_x][pend_rs]++;
  setclass[t][pend_setx]++;
  kindcnt[t][pend_kind]++;
  if (t == T_CHAIN || t == T_EVCHAIN) {
    if (g->cyc != pend_cyc || g->pc != pend_pc) anomalies++;
  }
  if (t == T_CHAIN) {
    int ex = pend_x == X_INSIDE ? 0 : pend_x == X_DYNAMIC || pend_x == X_MID ? 2 : 1;
    if (ex != pend_setx) setdiff_chain++;
    if (pend_x == X_DYNAMIC) {
      ic_n[0]++;
      for (int v = 0; v < 4; v++) ic[0][v] += pend_hits >> v & 1;
      dyn_kind[pend_kind][0]++;
      dyn_kind[pend_kind][1] += pend_hits >> 3 & 1;
      site_dyn[pend_site][0]++;
      site_dyn[pend_site][1] += pend_hits >> 3 & 1;
    }
    if (pend_x != X_INSIDE) edge_add(pend_site, pend_key, pend_x);
  }
}

static int cmp_n_desc(const void *a, const void *b) {
  uint64_t x = *(const uint64_t *)a, y = *(const uint64_t *)b;
  return x < y ? 1 : x > y ? -1 : 0;
}

/* edges of one kind (static or dynamic): how many, and how many carry 90% / 99% of the chain returns */
static void edge_report(int dyn) {
  uint64_t *v = malloc((nedges + 1) * sizeof *v), tot = 0;
  uint32_t n = 0;
  for (uint32_t i = 0; i < EDGE_N; i++)
    if (edge[i].site1 && (edge[i].x == X_DYNAMIC) == dyn && edge[i].x != X_MID) { v[n++] = edge[i].n; tot += edge[i].n; }
  qsort(v, n, sizeof *v, cmp_n_desc);
  uint64_t acc = 0;
  uint32_t n90 = 0, n99 = 0;
  for (uint32_t i = 0; i < n; i++) {
    acc += v[i];
    if (!n90 && acc * 100 >= tot * 90) n90 = i + 1;
    if (!n99 && acc * 100 >= tot * 99) n99 = i + 1;
  }
  /* distinct targets per site, weighted by the site's chain returns */
  fprintf(stderr, "{\"edges\":%u,\"returns\":%llu,\"edges90\":%u,\"edges99\":%u", n, (unsigned long long)tot, n90, n99);
  if (dyn) {
    uint32_t *nt = calloc(nblks, sizeof *nt);
    uint64_t *nr = calloc(nblks, sizeof *nr);
    for (uint32_t i = 0; i < EDGE_N; i++)
      if (edge[i].site1 && edge[i].x == X_DYNAMIC) { nt[edge[i].site1 - 1]++; nr[edge[i].site1 - 1] += edge[i].n; }
    uint64_t hist[6] = {0};
    uint32_t sites = 0;
    for (uint32_t s = 0; s < nblks; s++) {
      if (!nt[s]) continue;
      sites++;
      int b = nt[s] == 1 ? 0 : nt[s] == 2 ? 1 : nt[s] <= 4 ? 2 : nt[s] <= 8 ? 3 : nt[s] <= 16 ? 4 : 5;
      hist[b] += nr[s];
    }
    fprintf(stderr, ",\"sites\":%u,\"returns_by_site_targets\":{\"1\":%llu,\"2\":%llu,\"3-4\":%llu,\"5-8\":%llu,\"9-16\":%llu,\">16\":%llu}",
            sites, (unsigned long long)hist[0], (unsigned long long)hist[1], (unsigned long long)hist[2],
            (unsigned long long)hist[3], (unsigned long long)hist[4], (unsigned long long)hist[5]);
    /* the busiest dynamic exit sites (addresses only): site block bank:pc, kind, distinct targets, returns, cache hits */
    fprintf(stderr, ",\"top_sites\":[");
    for (int k = 0; k < 8; k++) {
      uint32_t best = nblks;
      for (uint32_t s = 0; s < nblks; s++)
        if (site_dyn[s][0] && (best == nblks || site_dyn[s][0] > site_dyn[best][0])) best = s;
      if (best == nblks) break;
      fprintf(stderr, "%s[\"%u:%04x\",\"%s\",%u,%llu,%llu]", k ? "," : "", blks[best].bank, blks[best].pc, KNAMES[blks[best].kind],
              nt[best], (unsigned long long)site_dyn[best][0], (unsigned long long)site_dyn[best][1]);
      site_dyn[best][0] = 0; /* report() runs once, at exit */
    }
    fprintf(stderr, "],\"by_kind\":{");
    int first = 1;
    for (int k = 0; k < K_N; k++)
      if (dyn_kind[k][0]) {
        fprintf(stderr, "%s\"%s\":[%llu,%llu]", first ? "" : ",", KNAMES[k], (unsigned long long)dyn_kind[k][0],
                (unsigned long long)dyn_kind[k][1]);
        first = 0;
      }
    fprintf(stderr, "}");
    free(nt);
    free(nr);
  }
  fprintf(stderr, "}");
  free(v);
}

static gb_t *census_g;
static void report(void) {
  gb_t *g = census_g;
  fprintf(stderr, "{\"census\":{\"frames\":%llu,\"iterations\":%llu,\"calls\":%llu,\"blocks_run\":%llu,\"region_blocks\":%llu,"
          "\"irqs\":%llu,\"interp_insns\":%llu,\"horizon_refusals\":%llu,\"anomalies\":%llu,\"last_unset\":%llu,\"pending_at_exit\":%d,"
          "\"setdiff_chain\":%llu,\"transitions\":{",
          (unsigned long long)frames_seen, (unsigned long long)iters, (unsigned long long)calls,
          (unsigned long long)g->stats.blocks_run, (unsigned long long)g->stats.region_blocks, (unsigned long long)g->stats.irqs,
          (unsigned long long)g->stats.interp_insns, (unsigned long long)g->stats.horizon_refusals,
          (unsigned long long)anomalies, (unsigned long long)last_unset, pend, (unsigned long long)setdiff_chain);
  for (int t = 0; t < T_N; t++) {
    fprintf(stderr, "%s\"%s\":{\"exit\":{", t ? "," : "", TNAMES[t]);
    for (int x = 0; x < X_N; x++)
      fprintf(stderr, "%s\"%s\":[%llu,%llu,%llu]", x ? "," : "", XNAMES[x], (unsigned long long)cnt[t][x][0],
              (unsigned long long)cnt[t][x][1], (unsigned long long)cnt[t][x][2]);
    fprintf(stderr, "},\"region_rule\":[%llu,%llu,%llu],\"last_kind\":{", (unsigned long long)setclass[t][0],
            (unsigned long long)setclass[t][1], (unsigned long long)setclass[t][2]);
    int first = 1;
    for (int k = 0; k < K_N; k++)
      if (kindcnt[t][k]) { fprintf(stderr, "%s\"%s\":%llu", first ? "" : ",", KNAMES[k], (unsigned long long)kindcnt[t][k]); first = 0; }
    fprintf(stderr, "}}");
  }
  fprintf(stderr, "},\"ic\":{");
  static const char *const SC[2] = {"chain", "all_dynamic"};
  for (int s = 0; s < 2; s++)
    fprintf(stderr, "%s\"%s\":{\"n\":%llu,\"region_pc\":%llu,\"region_bankpc\":%llu,\"site_pc\":%llu,\"site_bankpc\":%llu}",
            s ? "," : "", SC[s], (unsigned long long)ic_n[s], (unsigned long long)ic[s][0], (unsigned long long)ic[s][1],
            (unsigned long long)ic[s][2], (unsigned long long)ic[s][3]);
  fprintf(stderr, "},\"chain_edges\":{\"static\":");
  edge_report(0);
  fprintf(stderr, ",\"dynamic\":");
  edge_report(1);
  fprintf(stderr, "}}}\n");
}

int census_run_frame(gb_t *g) {
  static int init;
  if (!init) {
    init = 1;
    load_meta(g);
    reg_last_pc = calloc(nregs, sizeof *reg_last_pc);
    reg_last_key = calloc(nregs, sizeof *reg_last_key);
    site_last_pc = calloc(nblks, sizeof *site_last_pc);
    site_last_key = calloc(nblks, sizeof *site_last_key);
    site_dyn = calloc(nblks, sizeof *site_dyn);
    census_g = g;
    atexit(report);
  }
  frames_seen++;
  /* ---- from here on: gb_run_frame, with resolve() at each decision and on_return() after each region call */
  uint32_t limit = g->cyc + GB_CYCLES_PER_FRAME;
  g->frame_done = 0;
  for (;;) {
    iters++;
    if (!BEFORE(g->cyc, g->next_event)) {
      pend_ev = 1;
      gb_service_events(g);
      if (g->frame_done) { resolve(g, T_FRAME); break; }
    }
    if (!BEFORE(g->cyc, limit)) { resolve(g, T_FRAME); break; }
    if (g->stopped) {
      resolve(g, T_STOP);
      uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
      g->cyc = t;
      continue;
    }
    if (g->halted) {
      resolve(g, T_HALT);
      if (g->hram[0x7f] & g->if_ & 0x1f) {
        g->halted = 0;
      } else {
        uint32_t t = BEFORE(g->next_event, limit) ? g->next_event : limit;
        if (BEFORE(g->cyc, t)) { g->stats.halt_cycles += t - g->cyc; g->cyc = t; }
        continue;
      }
    }
    if (g->ei_pending) {
      resolve(g, T_EI);
      gb_interp_one(g);
      if (g->ei_pending) { g->ime = 1; g->ei_pending = 0; }
      g->resync = 0;
      continue;
    }
    if (g->ime && (g->hram[0x7f] & g->if_ & 0x1f)) {
      resolve(g, T_IRQ);
      gb_service_interrupt(g);
      continue;
    }
    g->horizon = BEFORE(limit, g->next_event) ? limit : g->next_event;
    if (g->slice && g->slice(g)) { /* not used by this binary */
      g->resync = 0;
      continue;
    }
    if (g->use_blocks) {
      const gb_block_ent *b = lookup(g, g->pc);
      if (b) {
        if (!BEFORE(g->horizon, g->cyc + b->maxcyc)) {
          uint32_t c0 = g->cyc;
          uint32_t bank = g->pc < 0x4000 ? g->rom0_bank : g->rom_bank;
          uint32_t gi = rid[bank][b - g->prog->banks[bank].ents];
          if (regs[gi].fn != b->fn) die("region of a call not found");
          resolve(g, pend_ev ? T_EVCHAIN : T_CHAIN);
          if (g->on_block) g->on_block(g, b, 0);
          census_last = ~0u;
          g->pc = b->fn(g, b->entry);
          if (g->on_block) g->on_block(g, b, 1);
          g->stats.blocks_run++;
          g->stats.block_cycles += g->cyc - c0;
          on_return(g, gi);
          g->resync = 0;
          continue;
        }
        g->stats.horizon_refusals++;
        resolve(g, T_HORIZON);
      } else {
        resolve(g, g->pc >= 0x8000 ? T_RAM : T_ROM);
      }
    }
    gb_interp_run(g, g->horizon);
    g->resync = 0;
  }
  return g->frame_done;
}
