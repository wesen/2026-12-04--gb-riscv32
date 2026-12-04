/* p4jit.c — GBRV-004 Stage 3: our compiler running on the P4 under QuickJS, and the code it generates (design doc 03).
 *
 *   code cache   CC_BYTES of PSRAM taken from the heap (64 KB aligned) and mapped a second time with esp_mmu_map at an
 *                address above the PMP entry that makes the PSRAM heap read/write only (cpu_region_protect.c): no PMP
 *                entry covers the alias, so machine mode may write and execute it (§6). Code is written through the
 *                alias, written back from the data caches and invalidated in every instruction cache (§6.4).
 *   xmem         step (a): hand-written functions placed in the code cache and called
 *   RAM program  engine p4's gb_program: one sorted table per ROM bank, filled as regions arrive (§8); the compiler
 *                queues finished regions, the emulator inserts them between frames (p4_drain)
 *   p4c task     core 0, priority 2: one QuickJS runtime (heap in PSRAM, 8-byte aligned blocks, a limit), the global
 *                P4 object (§3.4), the compiler bundle (build/p4/p4c.js, embedded) evaluated on first use
 */
#include "p4jit.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_cache.h"
#include "esp_heap_caps.h"
#include "esp_mmu_map.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/idf_additions.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "quickjs.h"

/* written by main/CMakeLists.txt (p4_embed.c): the compiler bundle, the micro-benchmark, each game's region records */
typedef struct { const char *name, *json; } p4_records_t;
extern const char *const p4_bundle_js, *const p4_bench_js;
extern const p4_records_t p4_records_tab[];

#define PSRAM_CAPS (MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)

/* ------------------------------------------------------------------ the code cache */
#define CC_BYTES (2u << 20) /* SML: 771 KB without RVC */
#define CC_ALIGN 64u        /* the cache line: esp_cache_msync M2C needs whole lines */
static uint8_t *cc_back;    /* the heap block (never touched through this address after init) */
static uint8_t *cc_base;    /* the executable alias */
static esp_paddr_t cc_paddr;
static uint32_t cc_used;
static esp_err_t cc_err = ESP_FAIL;

static esp_err_t cc_init(void) {
  mmu_target_t target;
  cc_back = heap_caps_aligned_alloc(0x10000, CC_BYTES, MALLOC_CAP_SPIRAM);
  if (!cc_back) return ESP_ERR_NO_MEM;
  esp_err_t e = esp_mmu_vaddr_to_paddr(cc_back, &cc_paddr, &target);
  if (e != ESP_OK) return e;
  if (target != MMU_TARGET_PSRAM0) return ESP_ERR_INVALID_STATE;
  /* no dirty line of the heap address may be written back over code later */
  e = esp_cache_msync(cc_back, CC_BYTES, ESP_CACHE_MSYNC_FLAG_DIR_C2M | ESP_CACHE_MSYNC_FLAG_INVALIDATE);
  if (e != ESP_OK) return e;
  void *alias = NULL;
  /* The caps only choose a virtual range (on the P4 one PSRAM range serves instruction and data buses) and EXEC may
   * not be combined with WRITE or 8BIT (esp_mmu_map.c s_mem_caps_check: "invalid caps"). Whether the CPU may execute
   * the alias is decided by the PMP, not by this call: map it as data. */
  e = esp_mmu_map(cc_paddr, CC_BYTES, MMU_TARGET_PSRAM0,
                  MMU_MEM_CAP_READ | MMU_MEM_CAP_WRITE | MMU_MEM_CAP_8BIT | MMU_MEM_CAP_32BIT,
                  ESP_MMU_MMAP_FLAG_PADDR_SHARED, &alias);
  if (e != ESP_OK) return e;
  cc_base = alias;
  cc_used = 0;
  return ESP_OK;
}

static uint32_t cc_alloc(uint32_t n) {
  if (!cc_base) return 0;
  uint32_t at = (cc_used + CC_ALIGN - 1) & ~(CC_ALIGN - 1);
  if (at + n > CC_BYTES) return 0;
  cc_used = at + n;
  return (uint32_t)cc_base + at;
}

static int cc_contains(uint32_t a, uint32_t n) {
  return cc_base && a >= (uint32_t)cc_base && a + n <= (uint32_t)cc_base + CC_BYTES && a + n >= a;
}

/* copy, write back the data caches, invalidate the instruction caches of both cores (and L1 D / L2) for the lines */
static esp_err_t cc_place(uint32_t addr, const void *src, uint32_t n) {
  if (!cc_contains(addr, n)) return ESP_ERR_INVALID_ARG;
  memcpy((void *)addr, src, n);
  uint32_t a0 = addr & ~(CC_ALIGN - 1), a1 = (addr + n + CC_ALIGN - 1) & ~(CC_ALIGN - 1);
  esp_err_t e = esp_cache_msync((void *)a0, a1 - a0, ESP_CACHE_MSYNC_FLAG_DIR_C2M | ESP_CACHE_MSYNC_FLAG_TYPE_DATA);
  if (e == ESP_OK)
    e = esp_cache_msync((void *)a0, a1 - a0, ESP_CACHE_MSYNC_FLAG_DIR_M2C | ESP_CACHE_MSYNC_FLAG_TYPE_INST);
  __asm__ volatile("fence.i" ::: "memory");
  return e;
}

/* ------------------------------------------------------------------ xmem: step (a) */
static uint32_t rv_lui(int rd, uint32_t hi) { return (hi << 12) | ((uint32_t)rd << 7) | 0x37; }
static uint32_t rv_addi(int rd, int rs, int32_t imm) {
  return (((uint32_t)imm & 0xfff) << 20) | ((uint32_t)rs << 15) | ((uint32_t)rd << 7) | 0x13;
}
static void rv_split(uint32_t k, uint32_t *hi, int32_t *lo) {
  *lo = ((int32_t)(k << 20)) >> 20;
  *hi = ((k - (uint32_t)*lo) >> 12) & 0xfffff;
}
static int __attribute__((noinline)) xmem_cb(int x) { return 3 * x + 1; }
typedef int (*fn1_t)(int);
extern int _instruction_reserved_end, _rodata_reserved_end;

static void xmem(const char *what) {
  printf("xmem: code cache %s: heap block %p (paddr 0x%08" PRIx32 "), alias %p, %u bytes; text end %p, rodata end %p\n",
         esp_err_to_name(cc_err), cc_back, (uint32_t)cc_paddr, cc_base, (unsigned)CC_BYTES,
         (void *)&_instruction_reserved_end, (void *)&_rodata_reserved_end);
  esp_mmu_map_dump_mapped_blocks(stdout);
  if (!strcmp(what, "heap")) { /* expected: an instruction access fault (PMP entry 10: PSRAM heap RW) */
    uint32_t *p = heap_caps_aligned_alloc(64, 64, MALLOC_CAP_SPIRAM);
    p[0] = rv_addi(10, 10, 1);
    p[1] = 0x00008067;
    esp_cache_msync(p, 64, ESP_CACHE_MSYNC_FLAG_DIR_C2M | ESP_CACHE_MSYNC_FLAG_TYPE_DATA);
    esp_cache_msync(p, 64, ESP_CACHE_MSYNC_FLAG_DIR_M2C | ESP_CACHE_MSYNC_FLAG_TYPE_INST);
    __asm__ volatile("fence.i" ::: "memory");
    printf("xmem heap: calling %p (a plain PSRAM heap block); expect an instruction access fault\n", p);
    fflush(stdout);
    vTaskDelay(pdMS_TO_TICKS(20));
    int r = ((fn1_t)p)(41);
    printf("xmem heap: returned %d (no fault: the PSRAM heap is executable)\n", r);
    return;
  }
  if (!strcmp(what, "iram")) {
    void *p = heap_caps_malloc(64, MALLOC_CAP_EXEC | MALLOC_CAP_INTERNAL);
    printf("xmem iram: heap_caps_malloc(64, MALLOC_CAP_EXEC) = %p (not called: PMP entry 5 makes it RW)\n", p);
    free(p);
    return;
  }
  /* 1: addi a0, a0, 1; ret */
  uint32_t f1[2] = {rv_addi(10, 10, 1), 0x00008067};
  uint32_t a1 = cc_alloc(sizeof f1);
  int64_t t0 = esp_timer_get_time();
  esp_err_t e = cc_place(a1, f1, sizeof f1);
  int64_t t1 = esp_timer_get_time();
  printf("xmem: f1 at 0x%08" PRIx32 " (place %s, %" PRId64 " us)\n", a1, esp_err_to_name(e), t1 - t0);
  fflush(stdout);
  int r1 = ((fn1_t)a1)(41);
  printf("xmem: f1(41) = %d (want 42)\n", r1);
  /* 2: a call into the firmware through an absolute address: addi sp,-16; sw ra; lui/addi t0, cb; jalr; lw ra; ret */
  uint32_t hi;
  int32_t lo;
  rv_split((uint32_t)xmem_cb, &hi, &lo);
  uint32_t f2[8] = {0xff010113, 0x00112623, rv_lui(5, hi), rv_addi(5, 5, lo), 0x000280e7, 0x00c12083, 0x01010113, 0x00008067};
  uint32_t a2 = cc_alloc(sizeof f2);
  e = cc_place(a2, f2, sizeof f2);
  int r2 = ((fn1_t)a2)(5);
  printf("xmem: f2 at 0x%08" PRIx32 " (place %s) calls xmem_cb at %p: f2(5) = %d (want 16)\n", a2, esp_err_to_name(e),
         (void *)xmem_cb, r2);
  /* 3: rewrite f1 after it ran (stale instruction-cache lines would still return 42) */
  f1[0] = rv_addi(10, 10, 2);
  e = cc_place(a1, f1, sizeof f1);
  int r3 = ((fn1_t)a1)(41);
  printf("xmem: f1 rewritten (addi a0,a0,2; place %s): f1(41) = %d (want 43)\n", esp_err_to_name(e), r3);
  /* 4: the place cost for a region-sized block (16 KB) */
  static uint32_t big[4096];
  for (int i = 0; i < 4096; i++) big[i] = 0x00008067;
  uint32_t a4 = cc_alloc(sizeof big);
  t0 = esp_timer_get_time();
  e = cc_place(a4, big, sizeof big);
  t1 = esp_timer_get_time();
  int r4 = ((fn1_t)(a4 + 4 * 1000))(7);
  printf("xmem: 16 KB placed at 0x%08" PRIx32 " in %" PRId64 " us (%s); a ret in it returns %d (want 7)\n", a4, t1 - t0,
         esp_err_to_name(e), r4);
  printf("#XMEM {\"alias\":\"%p\",\"paddr\":\"0x%08" PRIx32 "\",\"f1\":%d,\"f2\":%d,\"rewrite\":%d,\"ret\":%d,\"ok\":%d}\n",
         cc_base, (uint32_t)cc_paddr, r1, r2, r3, r4, r1 == 42 && r2 == 16 && r3 == 43 && r4 == 7);
}

/* ------------------------------------------------------------------ the RAM program of engine p4 */
#define P4_MAXBANKS 64
static gb_program p4_prog;
static gb_bank_blocks p4_bb[P4_MAXBANKS];
static gb_block_ent *p4_ents[P4_MAXBANKS];
static uint32_t p4_cap[P4_MAXBANKS];
static volatile int p4_ready;
static uint32_t p4_installed, p4_installed_blocks, p4_device_blocks;

typedef struct { uint16_t k, n; uint32_t fn; int32_t *ents; } p4_pending_t;
#define NPEND 512
static p4_pending_t pend[NPEND];
static volatile uint32_t pend_w, pend_r;
static portMUX_TYPE pend_mux = portMUX_INITIALIZER_UNLOCKED;

/* the dispatcher's misses, per region (a hint for the background compiler; races are harmless) */
static int32_t *bmap; /* [bank, pc, region] sorted by bank then pc */
static uint32_t bmap_n;
static uint16_t *miss_count;
static uint8_t *compiled;
static uint32_t nregions;

const gb_program *p4_program(uint32_t crc) { return p4_ready && p4_prog.rom_crc32 == crc ? &p4_prog : NULL; }

static volatile int p4_flush; /* the tables changed outside p4_drain ("p4 base"): the next drain clears the cache */
static uint32_t p4_base_blocks;
/* keep: an entry already there (a region compiled on the chip) is not replaced */
static void insert_ex(uint32_t bank, uint16_t pc, uint16_t maxcyc, uint16_t entry, gb_block_fn fn, int keep) {
  if (bank >= p4_prog.nbanks) return;
  gb_block_ent *e = p4_ents[bank];
  uint32_t n = p4_bb[bank].n, lo = 0, hi = n;
  while (lo < hi) {
    uint32_t mid = (lo + hi) >> 1;
    if (e[mid].pc < pc) lo = mid + 1;
    else hi = mid;
  }
  if (lo < n && e[lo].pc == pc) {
    if (!keep) { e[lo].maxcyc = maxcyc; e[lo].entry = entry; e[lo].fn = fn; }
    return;
  }
  if (n >= p4_cap[bank]) return;
  memmove(&e[lo + 1], &e[lo], (n - lo) * sizeof *e);
  e[lo].pc = pc;
  e[lo].maxcyc = maxcyc;
  e[lo].entry = entry;
  e[lo].fn = fn;
  p4_bb[bank].n = n + 1;
  p4_installed_blocks++;
}

static void insert(uint32_t bank, uint16_t pc, uint16_t maxcyc, uint16_t entry, gb_block_fn fn) {
  insert_ex(bank, pc, maxcyc, entry, fn, 0);
}

int p4_drain(gb_t *g) {
  if (pend_r == pend_w && !p4_flush) return 0;
  p4_flush = 0;
  int n = 0;
  for (;;) {
    taskENTER_CRITICAL(&pend_mux);
    int empty = pend_r == pend_w;
    p4_pending_t p = pend[pend_r % NPEND];
    taskEXIT_CRITICAL(&pend_mux);
    if (empty) break;
    for (uint32_t i = 0; i < p.n; i++) {
      const int32_t *x = &p.ents[4 * i];
      insert((uint32_t)x[0], (uint16_t)x[1], (uint16_t)x[2], (uint16_t)x[3], (gb_block_fn)p.fn);
    }
    if (p.k < nregions) compiled[p.k] = 1;
    p4_device_blocks += p.n;
    heap_caps_free(p.ents);
    p4_installed++;
    n++;
    taskENTER_CRITICAL(&pend_mux);
    pend_r++;
    taskEXIT_CRITICAL(&pend_mux);
  }
  /* the dispatcher's lookup cache holds entries (and misses) of the old tables */
  for (int i = 0; i < GB_LOOKUP_CACHE; i++) { g->lcache[i].key = 0; g->lcache[i].e = NULL; }
  return n;
}

void p4_on_miss(uint32_t bank, uint16_t pc) {
  if (!bmap || !p4_ready) return;
  int32_t b = pc < 0x4000 ? 0 : (int32_t)bank;
  uint32_t lo = 0, hi = bmap_n;
  while (lo < hi) {
    uint32_t mid = (lo + hi) >> 1;
    const int32_t *m = &bmap[3 * mid];
    if (m[0] < b || (m[0] == b && m[1] < pc)) lo = mid + 1;
    else hi = mid;
  }
  if (lo < bmap_n && bmap[3 * lo] == b && bmap[3 * lo + 1] == pc) {
    uint32_t k = (uint32_t)bmap[3 * lo + 2];
    if (k < nregions && miss_count[k] < 0xffff) miss_count[k]++;
  }
}

/* ------------------------------------------------------------------ the game */
static const char *game_name;
static const uint8_t *game_rom;
static const gb_program *game_ours;
static uint32_t game_rom_size, game_crc;
void p4_set_game(const char *name, const uint8_t *rom, uint32_t rom_size, uint32_t crc, const gb_program *ours) {
  game_ours = ours;
  game_name = name;
  game_rom = rom;
  game_rom_size = rom_size;
  game_crc = crc;
}

/* ------------------------------------------------------------------ QuickJS: allocator, runtime */
static size_t js_live, js_peak, js_gc_mark;
static size_t js_limit;
/* collect after this much growth (QuickJS's own rule lets garbage reach 1.5x the live heap); "js gcslack N" */
static size_t js_gc_slack = 2u << 20;
static uint32_t js_gcs;     /* collections run by on_interrupt */
static int64_t js_gc_us;    /* and their time */
static int64_t js_yield_at; /* the next time the compiler lets core 0's idle task run (task watchdog) */

static void *qm(JSMallocState *s, size_t n) {
  if (s->malloc_size + n > s->malloc_limit) return NULL;
  void *p = heap_caps_aligned_alloc(8, n, PSRAM_CAPS);
  if (!p) return NULL;
  size_t u = heap_caps_get_allocated_size(p);
  s->malloc_count++;
  s->malloc_size += u + 8;
  js_live += u;
  if (js_live > js_peak) js_peak = js_live;
  return p;
}
static void qf(JSMallocState *s, void *p) {
  if (!p) return;
  size_t u = heap_caps_get_allocated_size(p);
  s->malloc_count--;
  s->malloc_size -= u + 8;
  js_live -= u;
  heap_caps_free(p);
}
static void *qr(JSMallocState *s, void *p, size_t n) {
  if (!p) return n ? qm(s, n) : NULL;
  if (!n) { qf(s, p); return NULL; }
  size_t old = heap_caps_get_allocated_size(p);
  if (n <= old && n + 64 > old) return p; /* shrinking a little, or growing within the block (ds-js-os port_p4.c) */
  if (s->malloc_size + n > s->malloc_limit + old) return NULL;
  void *q = heap_caps_aligned_alloc(8, n, PSRAM_CAPS);
  if (!q) return NULL;
  memcpy(q, p, old < n ? old : n);
  size_t u = heap_caps_get_allocated_size(q);
  heap_caps_free(p);
  s->malloc_size = s->malloc_size - old + u;
  js_live = js_live - old + u;
  if (js_live > js_peak) js_peak = js_live;
  return q;
}
static size_t qu(const void *p) { return heap_caps_get_allocated_size((void *)p); }
static const JSMallocFunctions qmf = {qm, qf, qr, qu};

static JSRuntime *rt;
static JSContext *ctx;
static int bundle_loaded;
static volatile int p4_stop;

static int on_interrupt(JSRuntime *r, void *opaque) {
  if (js_gc_slack && js_live > js_gc_mark + js_gc_slack) {
    int64_t t0 = esp_timer_get_time();
    JS_RunGC(r);
    js_gc_us += esp_timer_get_time() - t0;
    js_gcs++;
    js_gc_mark = js_live;
  }
  if (esp_timer_get_time() >= js_yield_at) { /* every 500 ms one tick for core 0's idle task (the task watchdog) */
    vTaskDelay(1);
    js_yield_at = esp_timer_get_time() + 500000;
  }
  return 0;
}

static void dump_exception(const char *what) {
  JSValue e = JS_GetException(ctx);
  const char *s = JS_ToCString(ctx, e);
  JSValue st = JS_GetPropertyStr(ctx, e, "stack");
  const char *ss = JS_IsUndefined(st) ? NULL : JS_ToCString(ctx, st);
  printf("#P4ERR %s: %s\n%s\n", what, s ? s : "?", ss ? ss : "");
  if (ss) JS_FreeCString(ctx, ss);
  if (s) JS_FreeCString(ctx, s);
  JS_FreeValue(ctx, st);
  JS_FreeValue(ctx, e);
}

/* ---- the P4 object */
#define JSFN(name) static JSValue name(JSContext *c, JSValueConst this_val, int argc, JSValueConst *argv)
static uint32_t arg_u32(JSContext *c, JSValueConst v) {
  double d = 0;
  JS_ToFloat64(c, &d, v);
  return (uint32_t)(int64_t)d;
}
static uint8_t *typed_bytes(JSContext *c, JSValueConst v, size_t *len) {
  size_t off = 0, n = 0, bpe = 0, size = 0;
  JSValue ab = JS_GetTypedArrayBuffer(c, v, &off, &n, &bpe);
  if (JS_IsException(ab)) return NULL;
  uint8_t *p = JS_GetArrayBuffer(c, &size, ab);
  JS_FreeValue(c, ab);
  if (!p) return NULL;
  *len = n;
  return p + off;
}

JSFN(js_print) {
  for (int i = 0; i < argc; i++) {
    const char *s = JS_ToCString(c, argv[i]);
    fputs(s ? s : "?", stdout);
    if (s) JS_FreeCString(c, s);
  }
  fputc('\n', stdout);
  return JS_UNDEFINED;
}
JSFN(js_now) { return JS_NewFloat64(c, esp_timer_get_time() / 1000.0); }
JSFN(js_gc) {
  JS_RunGC(JS_GetRuntime(c));
  js_gc_mark = js_live;
  return JS_UNDEFINED;
}
JSFN(js_rom) {
  if (!game_rom) return JS_NULL;
  return JS_NewArrayBuffer(c, (uint8_t *)game_rom, game_rom_size, NULL, NULL, 0);
}
JSFN(js_records) {
  for (const p4_records_t *r = p4_records_tab; r->name; r++)
    if (game_name && !strcmp(r->name, game_name)) return JS_NewString(c, r->json);
  return JS_NULL;
}
JSFN(js_layout) {
  /* the fields of hir/ours/gbt.js FIELDS, as this firmware's compiler lays gb_t out */
  static const struct { const char *n; uint32_t off; } F[] = {
      {"a", offsetof(gb_t, a)}, {"b", offsetof(gb_t, b)}, {"c", offsetof(gb_t, c)}, {"d", offsetof(gb_t, d)},
      {"e", offsetof(gb_t, e)}, {"h", offsetof(gb_t, h)}, {"l", offsetof(gb_t, l)}, {"fz", offsetof(gb_t, fz)},
      {"fn", offsetof(gb_t, fn)}, {"fh", offsetof(gb_t, fh)}, {"fc", offsetof(gb_t, fc)}, {"sp", offsetof(gb_t, sp)},
      {"pc", offsetof(gb_t, pc)}, {"ime", offsetof(gb_t, ime)}, {"ei_pending", offsetof(gb_t, ei_pending)},
      {"halted", offsetof(gb_t, halted)}, {"stopped", offsetof(gb_t, stopped)}, {"cyc", offsetof(gb_t, cyc)},
      {"horizon", offsetof(gb_t, horizon)}, {"resync", offsetof(gb_t, resync)}, {"if_", offsetof(gb_t, if_)},
      {"hram", offsetof(gb_t, hram)}, {"wram", offsetof(gb_t, wram)}, {"rom_bank", offsetof(gb_t, rom_bank)},
      {"rmap", offsetof(gb_t, rmap)}, {"wmap", offsetof(gb_t, wmap)},
      {"region_blocks", offsetof(gb_t, stats.region_blocks)}, {"ptr", sizeof(void *)}, {"resync_all", GB_RESYNC_ALL},
  };
  JSValue o = JS_NewObject(c);
  for (size_t i = 0; i < sizeof F / sizeof F[0]; i++) JS_SetPropertyStr(c, o, F[i].n, JS_NewInt64(c, F[i].off));
  return o;
}
JSFN(js_syms) {
  JSValue o = JS_NewObject(c);
  JS_SetPropertyStr(c, o, "gb_read_slow", JS_NewInt64(c, (uint32_t)gb_read_slow));
  JS_SetPropertyStr(c, o, "gb_write_slow", JS_NewInt64(c, (uint32_t)gb_write_slow));
  return o;
}
JSFN(js_alloc) {
  uint32_t a = cc_alloc(arg_u32(c, argv[0]));
  return JS_NewInt64(c, a ? (int64_t)a : -1);
}
JSFN(js_place) {
  size_t n = 0;
  uint8_t *p = typed_bytes(c, argv[1], &n);
  if (!p) return JS_ThrowTypeError(c, "P4.place: bytes must be a Uint8Array");
  esp_err_t e = cc_place(arg_u32(c, argv[0]), p, n);
  if (e != ESP_OK) return JS_ThrowInternalError(c, "P4.place: %s", esp_err_to_name(e));
  return JS_TRUE;
}
JSFN(js_program) {
  uint32_t nb = arg_u32(c, argv[0]), crc = arg_u32(c, argv[1]);
  if (nb > P4_MAXBANKS) return JS_ThrowRangeError(c, "P4.program: %u banks", (unsigned)nb);
  if (p4_ready && p4_prog.rom_crc32 == crc && p4_prog.nbanks == nb) return JS_FALSE; /* kept: regions stay installed */
  p4_ready = 0;
  for (uint32_t b = 0; b < P4_MAXBANKS; b++) {
    heap_caps_free(p4_ents[b]);
    p4_ents[b] = NULL;
    p4_cap[b] = 0;
    p4_bb[b].ents = NULL;
    p4_bb[b].n = 0;
  }
  for (uint32_t b = 0; b < nb; b++) {
    JSValue v = JS_GetPropertyUint32(c, argv[2], b);
    uint32_t cap = arg_u32(c, v);
    JS_FreeValue(c, v);
    p4_cap[b] = cap;
    p4_ents[b] = heap_caps_calloc(cap ? cap : 1, sizeof(gb_block_ent), MALLOC_CAP_SPIRAM);
    p4_bb[b].ents = p4_ents[b];
  }
  p4_prog.name = "p4";
  p4_prog.nbanks = nb;
  p4_prog.banks = p4_bb;
  p4_prog.rom_crc32 = crc;
  /* the region of every block, for p4_on_miss; argv[3] = Int32Array [bank, pc, region]* sorted by bank, pc */
  size_t n = 0;
  int32_t *m = argc > 3 ? (int32_t *)typed_bytes(c, argv[3], &n) : NULL;
  free(bmap);
  free(miss_count);
  free(compiled);
  bmap = NULL;
  nregions = argc > 4 ? arg_u32(c, argv[4]) : 0;
  if (m && n && nregions) {
    bmap = heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
    memcpy(bmap, m, n);
    bmap_n = n / 12;
  }
  miss_count = heap_caps_calloc(nregions + 1, sizeof *miss_count, MALLOC_CAP_SPIRAM);
  compiled = heap_caps_calloc(nregions + 1, 1, MALLOC_CAP_SPIRAM);
  p4_installed = p4_installed_blocks = p4_device_blocks = p4_base_blocks = 0;
  __sync_synchronize();
  p4_ready = 1;
  return JS_TRUE;
}
JSFN(js_install) {
  uint32_t k = arg_u32(c, argv[0]), fn = arg_u32(c, argv[1]);
  size_t n = 0;
  int32_t *e = (int32_t *)typed_bytes(c, argv[2], &n);
  if (!e || n % 16) return JS_ThrowTypeError(c, "P4.install: blocks must be an Int32Array of [bank, pc, maxcyc, entry]");
  if (!cc_contains(fn, 4)) return JS_ThrowRangeError(c, "P4.install: 0x%08x is not in the code cache", (unsigned)fn);
  int32_t *copy = heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
  memcpy(copy, e, n);
  for (;;) {
    taskENTER_CRITICAL(&pend_mux);
    int ok = pend_w - pend_r < NPEND;
    if (ok) {
      pend[pend_w % NPEND] = (p4_pending_t){(uint16_t)k, (uint16_t)(n / 16), fn, copy};
      pend_w++;
    }
    taskEXIT_CRITICAL(&pend_mux);
    if (ok) break;
    vTaskDelay(pdMS_TO_TICKS(10)); /* the emulator drains between frames */
  }
  return JS_TRUE;
}
JSFN(js_wanted) {
  int best = -1;
  uint32_t most = 0;
  for (uint32_t k = 0; k < nregions; k++)
    if (!compiled[k] && miss_count[k] > most) { most = miss_count[k]; best = (int)k; }
  if (best >= 0) miss_count[best] = 0;
  return JS_NewInt32(c, best);
}
JSFN(js_stopped) { return JS_NewBool(c, p4_stop); }
JSFN(js_heap) {
  JSValue o = JS_NewObject(c);
  JS_SetPropertyStr(c, o, "live", JS_NewInt64(c, js_live));
  JS_SetPropertyStr(c, o, "peak", JS_NewInt64(c, js_peak));
  JS_SetPropertyStr(c, o, "limit", JS_NewInt64(c, js_limit));
  JS_SetPropertyStr(c, o, "psram_free", JS_NewInt64(c, heap_caps_get_free_size(MALLOC_CAP_SPIRAM)));
  JS_SetPropertyStr(c, o, "gcs", JS_NewInt64(c, js_gcs));
  JS_SetPropertyStr(c, o, "gc_ms", JS_NewFloat64(c, js_gc_us / 1000.0));
  return o;
}
JSFN(js_heap_reset) {
  js_peak = js_live;
  return JS_UNDEFINED;
}

static void js_init(void) {
  if (rt) return;
  int64_t t0 = esp_timer_get_time();
  rt = JS_NewRuntime2(&qmf, NULL);
  size_t freeb = heap_caps_get_free_size(MALLOC_CAP_SPIRAM);
  js_limit = freeb > (4u << 20) ? freeb - (3u << 20) : freeb / 2; /* leave 3 MB of PSRAM to the firmware */
  if (js_limit > (24u << 20)) js_limit = 24u << 20;
  JS_SetMemoryLimit(rt, js_limit);
  JS_SetMaxStackSize(rt, 56 * 1024);
  JS_SetInterruptHandler(rt, on_interrupt, NULL);
  ctx = JS_NewContext(rt);
  JSValue g = JS_GetGlobalObject(ctx), p4 = JS_NewObject(ctx);
  static const struct { const char *n; JSCFunction *f; int a; } F[] = {
      {"print", js_print, 1}, {"now", js_now, 0}, {"rom", js_rom, 0}, {"records", js_records, 0},
      {"layout", js_layout, 0}, {"syms", js_syms, 0}, {"alloc", js_alloc, 1}, {"place", js_place, 2},
      {"program", js_program, 5}, {"install", js_install, 3}, {"wanted", js_wanted, 0}, {"stopped", js_stopped, 0},
      {"heap", js_heap, 0}, {"heapReset", js_heap_reset, 0},
  };
  for (size_t i = 0; i < sizeof F / sizeof F[0]; i++) JS_SetPropertyStr(ctx, p4, F[i].n, JS_NewCFunction(ctx, F[i].f, F[i].n, F[i].a));
  JS_SetPropertyStr(ctx, g, "P4", p4);
  JS_SetPropertyStr(ctx, g, "gc", JS_NewCFunction(ctx, js_gc, "gc", 0));
  JS_SetPropertyStr(ctx, g, "print", JS_NewCFunction(ctx, js_print, "print", 1));
  JS_FreeValue(ctx, g);
  js_gc_mark = js_live;
  printf("#P4 {\"ev\":\"runtime\",\"us\":%" PRId64 ",\"heapKB\":%u,\"limitKB\":%u,\"psram_freeKB\":%u,\"stack_left\":%u}\n",
         esp_timer_get_time() - t0, (unsigned)(js_live / 1024), (unsigned)(js_limit / 1024),
         (unsigned)(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024), (unsigned)uxTaskGetStackHighWaterMark(NULL));
}

static int js_eval(const char *src, const char *name) {
  int64_t t0 = esp_timer_get_time();
  JSValue v = JS_Eval(ctx, src, strlen(src), name, JS_EVAL_TYPE_GLOBAL);
  int ok = !JS_IsException(v);
  if (!ok) dump_exception(name);
  JS_FreeValue(ctx, v);
  printf("#P4 {\"ev\":\"eval\",\"name\":\"%s\",\"ok\":%d,\"bytes\":%u,\"ms\":%.1f,\"heapKB\":%u,\"heapPeakKB\":%u}\n", name, ok,
         (unsigned)strlen(src), (esp_timer_get_time() - t0) / 1000.0, (unsigned)(js_live / 1024), (unsigned)(js_peak / 1024));
  return ok;
}

static int call_global(const char *obj, const char *fn, const char *arg) {
  JSValue g = JS_GetGlobalObject(ctx), o = JS_GetPropertyStr(ctx, g, obj), f = JS_GetPropertyStr(ctx, o, fn);
  JSValue a = JS_NewString(ctx, arg ? arg : "");
  JSValue r = JS_Call(ctx, f, o, 1, &a);
  int ok = !JS_IsException(r);
  if (!ok) dump_exception(fn);
  JS_FreeValue(ctx, r);
  JS_FreeValue(ctx, a);
  JS_FreeValue(ctx, f);
  JS_FreeValue(ctx, o);
  JS_FreeValue(ctx, g);
  return ok;
}

static void run_job(char *line) {
  js_init();
  if (!strncmp(line, "js bench", 8)) {
    if (!p4_bench_js) { puts("#P4ERR no benchmark in this firmware"); return; }
    if (js_eval(p4_bench_js, "p4bench.js")) call_global("P4Bench", "run", line + 8);
  } else if (!strncmp(line, "js eval ", 8)) {
    js_eval(line + 8, "console");
  } else if (!strncmp(line, "js gcslack ", 11)) {
    js_gc_slack = (size_t)strtoul(line + 11, NULL, 0);
    printf("#P4 {\"ev\":\"gcslack\",\"bytes\":%u}\n", (unsigned)js_gc_slack);
  } else if (!strncmp(line, "js gc", 5)) {
    JS_RunGC(rt);
    printf("#P4 {\"ev\":\"gc\",\"heapKB\":%u}\n", (unsigned)(js_live / 1024));
  } else if (!strncmp(line, "p4 ", 3)) {
    if (!bundle_loaded) {
      if (!p4_bundle_js) { puts("#P4ERR no compiler bundle in this firmware"); return; }
      bundle_loaded = js_eval(p4_bundle_js, "p4c.js");
      if (!bundle_loaded) return;
    }
    call_global("P4C", "job", line);
  }
}

/* ------------------------------------------------------------------ the p4c task and console commands */
typedef struct { char line[160]; uint8_t wait; } job_t;
static QueueHandle_t jobq;
static SemaphoreHandle_t job_done;

static void p4c_task(void *arg) {
  job_t j;
  for (;;) {
    if (xQueueReceive(jobq, &j, portMAX_DELAY) != pdTRUE) continue;
    run_job(j.line);
    printf("#P4 {\"ev\":\"job\",\"line\":\"%s\",\"stack_left\":%u}\n", j.line, (unsigned)uxTaskGetStackHighWaterMark(NULL));
    if (j.wait) xSemaphoreGive(job_done);
  }
}

void p4_start(void) {
  cc_err = cc_init();
  printf("p4jit: code cache %s: %u bytes at %p (heap block %p, paddr 0x%08" PRIx32 ")\n", esp_err_to_name(cc_err),
         (unsigned)CC_BYTES, cc_base, cc_back, (uint32_t)cc_paddr);
  jobq = xQueueCreate(4, sizeof(job_t));
  job_done = xSemaphoreCreateBinary();
}

/* The p4c task is created on first use, not at boot: the LCD's DMA buffers and the sound unit's take internal RAM
 * after app_main returns (with QuickJS's hot code in IRAM, GBRV_QJS_IRAM, an 80 KB stack taken at boot left the LCD
 * without its buffers: "assert failed: lcd_init lcd.c:100 (bounce[i])", a boot loop). The stack is internal if that
 * leaves 32 KB of internal heap, else in PSRAM. */
static void p4c_ensure(void) {
  static int started;
  if (started) return;
  started = 1;
  /* the JS interpreter recurses in C; 56 KB of JS stack (JS_SetMaxStackSize) plus the host functions' frames */
  const uint32_t stack = 80 * 1024;
  BaseType_t ok = pdFAIL;
  const char *where = "internal";
  if (heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) >= stack + 32 * 1024)
    ok = xTaskCreatePinnedToCore(p4c_task, "p4c", stack, NULL, 2, NULL, 0);
  if (ok != pdPASS) {
    ok = xTaskCreatePinnedToCoreWithCaps(p4c_task, "p4c", stack, NULL, 2, NULL, 0, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    where = "psram";
  }
  printf("#P4 {\"ev\":\"task\",\"ok\":%d,\"stack\":%u,\"where\":\"%s\",\"internal_free\":%u}\n", ok == pdPASS,
         (unsigned)stack, where, (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
}

void p4_command(int argc, char **argv) {
  if (!strcmp(argv[0], "xmem")) {
    xmem(argc > 1 ? argv[1] : "alias");
    return;
  }
  if (!strcmp(argv[0], "p4") && argc > 1 && !strcmp(argv[1], "stop")) {
    p4_stop = 1;
    printf("p4: stop requested (the compiler stops after its current region)\n");
    return;
  }
  if (!strcmp(argv[0], "p4") && argc > 2 && !strcmp(argv[1], "base") && !strcmp(argv[2], "ours")) {
    /* For a like-for-like bench: every block not compiled on the chip gets the AOT Stage 1 engine's entry (the same
     * regions and entries: the records come from the same discovery and grouping); regions compiled later replace
     * theirs. Runs on the emu task between frames; the caller's p4_drain clears the lookup cache. */
    if (!p4_ready || !game_ours || game_ours->rom_crc32 != p4_prog.rom_crc32 || game_ours->nbanks != p4_prog.nbanks) {
      printf("p4 base ours: needs \"p4 load\" first and the ours engine for this game\n");
      return;
    }
    uint32_t before = p4_installed_blocks;
    for (uint32_t b = 0; b < game_ours->nbanks; b++)
      for (uint32_t i = 0; i < game_ours->banks[b].n; i++) {
        const gb_block_ent *x = &game_ours->banks[b].ents[i];
        insert_ex(b, x->pc, x->maxcyc, x->entry, x->fn, 1);
      }
    p4_base_blocks += p4_installed_blocks - before;
    p4_flush = 1;
    printf("#P4 {\"ev\":\"base\",\"engine\":\"ours\",\"blocks\":%u}\n", (unsigned)(p4_installed_blocks - before));
    return;
  }
  if (!strcmp(argv[0], "p4") && argc > 1 && !strcmp(argv[1], "cache")) {
    printf("#P4 {\"ev\":\"cache\",\"base\":\"%p\",\"used\":%u,\"size\":%u,\"installed\":%u,\"blocks\":%u,\"aot_blocks\":%u,"
           "\"pending\":%u}\n",
           cc_base, (unsigned)cc_used, (unsigned)CC_BYTES, (unsigned)p4_installed,
           (unsigned)p4_device_blocks, (unsigned)p4_base_blocks, (unsigned)(pend_w - pend_r));
    return;
  }
  job_t j = {{0}, 1};
  int n = 0;
  for (int i = 0; i < argc && n < (int)sizeof j.line - 2; i++)
    n += snprintf(j.line + n, sizeof j.line - n, "%s%s", i ? " " : "", argv[i]);
  /* Only a new compile clears the stop flag (a "p4 status" right after "p4 stop" once cleared it, so the background
   * job ran on while the emulator waited for the status job queued behind it: the console hung). Jobs other than
   * "p4 compile" (ahead of play) do not make the emulator wait: their output arrives when the p4c task gets to them. */
  if (!strcmp(argv[0], "p4") && argc > 1 && (!strcmp(argv[1], "bg") || !strcmp(argv[1], "compile"))) p4_stop = 0;
  if (!strcmp(argv[0], "p4") && !(argc > 1 && !strcmp(argv[1], "compile"))) j.wait = 0;
  p4c_ensure();
  xQueueSend(jobq, &j, portMAX_DELAY);
  if (j.wait) xSemaphoreTake(job_done, portMAX_DELAY);
}
