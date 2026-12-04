/* calibrate.c — the `cal` console command: micro-benchmarks for the P4 cycle model (GBRV-003), and the hardware
 * counters around them and around `run`.
 *
 * Counters (ESP32-P4 TRM v1.0, CSR table and Registers 2.34-2.36; IDF soc/esp32p4/register/soc/cache_reg.h):
 *   mcycle 0xB00, minstret 0xB02 (with their high halves 0xB80, 0xB82),
 *   mhpmcounter8 0xB08 / mhpmevent8 0x328 = 0x6: conditional-branch mispredictions,
 *   mhpmcounter9 0xB09 / mhpmevent9 0x329 = 0x7: conditional branches,
 *   mhpmcounter13 0xB0D / mhpmevent13 0x32D = 0xB: stores,
 *   mcountinhibit 0x320; and the cache controller's per-bus access counters (L1 I bus 1, L1 D bus 1, L2 I/D bus 1).
 *
 * Every kernel (calibrate_k.S, or a C function here) is run once to warm up and then CAL_RUNS times with interrupts
 * masked; the run with the fewest cycles is reported, with the median and maximum cycles. The cost model runs the same
 * kernels from the firmware ELF with the same arguments and buffers (costmodel/calrun.js), so every address a kernel
 * touches is printed. Output: one "#CAL {json}" line per run.
 */
#include "calibrate.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "esp_heap_caps.h"
#include "esp_private/esp_clk.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "gbrv_games.h"
#include "hal/cache_ll.h"
#include "soc/cache_reg.h"
#include "soc/soc.h"

#define CAL_RUNS 5

/* ------------------------------------------------------------------ counters */
#define CSR_READ(n) ({ uint32_t v_; __asm__ volatile("csrr %0, " #n : "=r"(v_)); v_; })
#define CSR_WRITE(n, v) __asm__ volatile("csrw " #n ", %0" ::"r"((uint32_t)(v)))

static uint64_t read64_cycle(void) {
  uint32_t hi, lo, hi2;
  do { hi = CSR_READ(0xB80); lo = CSR_READ(0xB00); hi2 = CSR_READ(0xB80); } while (hi != hi2);
  return (uint64_t)hi << 32 | lo;
}
static uint64_t read64_instret(void) {
  uint32_t hi, lo, hi2;
  do { hi = CSR_READ(0xB82); lo = CSR_READ(0xB02); hi2 = CSR_READ(0xB82); } while (hi != hi2);
  return (uint64_t)hi << 32 | lo;
}

void cal_perf_init(void) {
  CSR_WRITE(0x328, 0x6);
  CSR_WRITE(0x329, 0x7);
  CSR_WRITE(0x32D, 0xB);
  CSR_WRITE(0x320, 0); /* nothing inhibited */
  /* cache access counters: enable core 1's buses (L1: IBUS1 bit 1, DBUS1 bit 5; L2: IBUS1 bit 9, DBUS1 bit 13) and
   * core 0's too (bits 0, 4, 8, 12), so the totals can be compared */
  REG_SET_BIT(CACHE_L1_CACHE_ACS_CNT_CTRL_REG, BIT(0) | BIT(1) | BIT(4) | BIT(5));
  REG_SET_BIT(CACHE_L2_CACHE_ACS_CNT_CTRL_REG, BIT(8) | BIT(9) | BIT(12) | BIT(13));
}

/* GBRV-007 item 3: the access counters saturate at 0xFFFFFFFF (a difference of two saturated reads is 0) and the
 * "miss" counters count stall cycles, so they reach 2^32 after about 30 game runs. The clear bits are write-trigger
 * (L1: IBUS0/1 bits 16/17, DBUS0/1 bits 20/21; L2: IBUS0/1 bits 24/25, DBUS0/1 bits 28/29). */
void cal_perf_clear(void) {
  REG_SET_BIT(CACHE_L1_CACHE_ACS_CNT_CTRL_REG, BIT(16) | BIT(17) | BIT(20) | BIT(21));
  REG_SET_BIT(CACHE_L2_CACHE_ACS_CNT_CTRL_REG, BIT(24) | BIT(25) | BIT(28) | BIT(29));
}

void cal_perf_read(cal_perf *p) {
  p->cyc = read64_cycle();
  p->ins = read64_instret();
  p->mis = CSR_READ(0xB08);
  p->br = CSR_READ(0xB09);
  p->st = CSR_READ(0xB0D);
  p->l1i_h = REG_READ(CACHE_L1_IBUS1_ACS_HIT_CNT_REG);
  p->l1i_m = REG_READ(CACHE_L1_IBUS1_ACS_MISS_CNT_REG);
  p->l1d_h = REG_READ(CACHE_L1_DBUS1_ACS_HIT_CNT_REG);
  p->l1d_m = REG_READ(CACHE_L1_DBUS1_ACS_MISS_CNT_REG);
  p->l2i_h = REG_READ(CACHE_L2_IBUS1_ACS_HIT_CNT_REG);
  p->l2i_m = REG_READ(CACHE_L2_IBUS1_ACS_MISS_CNT_REG);
  p->l2d_h = REG_READ(CACHE_L2_DBUS1_ACS_HIT_CNT_REG);
  p->l2d_m = REG_READ(CACHE_L2_DBUS1_ACS_MISS_CNT_REG);
}

static int perf_json(char *o, size_t n, const cal_perf *a, const cal_perf *b) {
  return snprintf(o, n,
                  "\"cyc\":%" PRIu64 ",\"ins\":%" PRIu64 ",\"mis\":%" PRIu32 ",\"br\":%" PRIu32 ",\"st\":%" PRIu32
                  ",\"l1i_h\":%" PRIu32 ",\"l1i_m\":%" PRIu32 ",\"l1d_h\":%" PRIu32 ",\"l1d_m\":%" PRIu32
                  ",\"l2i_h\":%" PRIu32 ",\"l2i_m\":%" PRIu32 ",\"l2d_h\":%" PRIu32 ",\"l2d_m\":%" PRIu32,
                  b->cyc - a->cyc, b->ins - a->ins, b->mis - a->mis, b->br - a->br, b->st - a->st, b->l1i_h - a->l1i_h,
                  b->l1i_m - a->l1i_m, b->l1d_h - a->l1d_h, b->l1d_m - a->l1d_m, b->l2i_h - a->l2i_h,
                  b->l2i_m - a->l2i_m, b->l2d_h - a->l2d_h, b->l2d_m - a->l2d_m);
}

void cal_perf_print(const char *tag, const cal_perf *a, const cal_perf *b) {
  char buf[400];
  perf_json(buf, sizeof buf, a, b);
  printf("#PERF {\"ev\":\"%s\",%s}\n", tag, buf);
}

/* ------------------------------------------------------------------ kernels */
typedef void (*cal_fn)(uint32_t iters, void *arg);
#define K(n) extern void cal_k_##n(uint32_t, void *);
K(loop) K(alu_dep) K(alu_ind) K(lw_chain) K(lw_ind) K(lw_use2) K(lw_use3) K(lw_add) K(lbu_add) K(lb_add) K(lhu_add)
K(sw_seq) K(sw_same) K(sb_seq) K(sw_lw) K(sw_alu) K(mul_dep) K(mul_ind) K(mul_use1) K(div_x) K(divu_x) K(rem_x)
K(remu_x) K(mulx_x) K(divu_ind) K(br_nt) K(br_t4) K(br_t8) K(br_t12) K(br_t14) K(br_t16) K(br_t24) K(br_t32)
K(br_t64) K(j_4) K(j_8) K(j_16) K(j_32) K(j_64) K(br_t64_gap) K(br_base) K(br_alt) K(br_pat4) K(br_pat16)
K(lfsr_base) K(br_rand) K(call8) K(depth1) K(depth2) K(depth3) K(depth4) K(depth5) K(depth6) K(depth8) K(jalr1)
K(jr_tab) K(c_add) K(c_mix) K(w32_mis) K(tgt_al) K(tgt_mis) K(chase) K(dstride) K(sstride) K(code)
K(divu_chain) K(ld_st) K(st_ld_same) K(st_ld_diff) K(br_g1) K(br_g2) K(br_g3) K(br_g5) K(j_g1) K(j_g2) K(j_g3)
K(callfar8) K(call_leaf3)
#undef K
extern const uint8_t cal_code_block[], cal_code_block_end[];
#ifdef GBRV_CAL_IRAM
extern const uint8_t cal_code_iram[], cal_code_iram_end[]; /* GBRV-007 item 3: the same code in internal RAM */
#endif
extern void cal_jt_a(void), cal_jt_b(void);

/* C kernels: the ROM's memcpy and memset (the cost model replaces them with stubs, calibrated here) */
typedef struct { void *dst; const void *src; uint32_t n; } cal_mc_arg;
void cal_k_memcpy(uint32_t iters, void *arg) {
  cal_mc_arg *a = arg;
  for (uint32_t i = 0; i < iters; i++) memcpy(a->dst, a->src, a->n);
}
/* rev. 3: calls of the ROM's __ctzsi2 (gb_service_interrupt uses __builtin_ctz); the argument cycles through bits */
void cal_k_ctz(uint32_t iters, void *arg) {
  volatile uint32_t *cell = arg;
  uint32_t acc = 0;
  for (uint32_t i = 0; i < iters; i++) acc += (uint32_t)__builtin_ctz(cell[i & 7]);
  cell[8] = acc;
}
void cal_k_memset(uint32_t iters, void *arg) {
  cal_mc_arg *a = arg;
  for (uint32_t i = 0; i < iters; i++) memset(a->dst, (int)i, a->n);
}

enum { A_NONE, A_CELL, A_DIV, A_JT, A_CHASE, A_STRIDE, A_CODE, A_MEMCPY, A_MEMSET, A_CTZ };
typedef struct {
  const char *name;
  cal_fn fn;
  uint8_t arg;
  uint32_t iters; /* default; memory kernels compute theirs from the footprint */
} cal_kernel;

#define KE(n, a, it) {#n, cal_k_##n, a, it}
static const cal_kernel kernels[] = {
    KE(loop, A_NONE, 100000), KE(alu_dep, A_NONE, 10000), KE(alu_ind, A_NONE, 10000),
    KE(lw_chain, A_CELL, 10000), KE(lw_ind, A_CELL, 10000), KE(lw_use2, A_CELL, 10000), KE(lw_use3, A_CELL, 10000),
    KE(lw_add, A_CELL, 10000), KE(lbu_add, A_CELL, 10000), KE(lb_add, A_CELL, 10000), KE(lhu_add, A_CELL, 10000),
    KE(sw_seq, A_CELL, 10000), KE(sw_same, A_CELL, 10000), KE(sb_seq, A_CELL, 10000), KE(sw_lw, A_CELL, 10000),
    KE(sw_alu, A_CELL, 10000), KE(mul_dep, A_NONE, 10000), KE(mul_ind, A_NONE, 10000), KE(mul_use1, A_NONE, 10000),
    KE(div_x, A_DIV, 2000), KE(divu_x, A_DIV, 2000), KE(rem_x, A_DIV, 2000), KE(remu_x, A_DIV, 2000),
    KE(mulx_x, A_DIV, 2000), KE(divu_ind, A_DIV, 2000), KE(br_nt, A_NONE, 10000), KE(br_t4, A_NONE, 20000),
    KE(br_t8, A_NONE, 20000), KE(br_t12, A_NONE, 20000), KE(br_t14, A_NONE, 20000), KE(br_t16, A_NONE, 20000),
    KE(br_t24, A_NONE, 10000), KE(br_t32, A_NONE, 10000), KE(br_t64, A_NONE, 5000), KE(j_4, A_NONE, 20000),
    KE(j_8, A_NONE, 20000), KE(j_16, A_NONE, 20000), KE(j_32, A_NONE, 10000), KE(j_64, A_NONE, 5000),
    KE(br_t64_gap, A_NONE, 2000), KE(br_base, A_NONE, 100000), KE(br_alt, A_NONE, 100000),
    KE(br_pat4, A_NONE, 100000), KE(br_pat16, A_NONE, 100000), KE(lfsr_base, A_NONE, 50000),
    KE(br_rand, A_NONE, 50000), KE(call8, A_NONE, 20000), KE(depth1, A_NONE, 50000), KE(depth2, A_NONE, 50000),
    KE(depth3, A_NONE, 50000), KE(depth4, A_NONE, 50000), KE(depth5, A_NONE, 50000), KE(depth6, A_NONE, 50000),
    KE(depth8, A_NONE, 50000), KE(jalr1, A_NONE, 20000), KE(jr_tab, A_JT, 50000), KE(c_add, A_NONE, 10000),
    KE(c_mix, A_NONE, 10000), KE(w32_mis, A_NONE, 10000), KE(tgt_al, A_NONE, 20000), KE(tgt_mis, A_NONE, 20000),
    KE(chase, A_CHASE, 0), KE(dstride, A_STRIDE, 0), KE(sstride, A_STRIDE, 0), KE(code, A_CODE, 0),
    KE(memcpy, A_MEMCPY, 0), KE(memset, A_MEMSET, 0),
    /* second revision */
    KE(divu_chain, A_DIV, 2000), KE(ld_st, A_CELL, 10000), KE(st_ld_same, A_CELL, 10000), KE(st_ld_diff, A_CELL, 10000),
    KE(br_g1, A_NONE, 20000), KE(br_g2, A_NONE, 20000), KE(br_g3, A_NONE, 20000), KE(br_g5, A_NONE, 10000),
    KE(j_g1, A_NONE, 20000), KE(j_g2, A_NONE, 20000), KE(j_g3, A_NONE, 20000), KE(callfar8, A_NONE, 20000),
    KE(call_leaf3, A_NONE, 20000),
    /* third revision */
    KE(ctz, A_CTZ, 20000),
};
#define NKERNELS (sizeof kernels / sizeof kernels[0])

/* ------------------------------------------------------------------ buffers */
uint32_t cal_cell[32] __attribute__((aligned(64))); /* internal SRAM (.bss) */
uint32_t cal_args[8] __attribute__((aligned(16)));  /* argument blocks handed to kernels */
static uint8_t *psram_buf;                          /* 4 MB, kept */
#define PSRAM_BUF (4u << 20)
#define SRAM_MAX (96u << 10)

/* The pointer chain of `chase`: `bytes / 64` lines, line i's first word points at line (i + step) mod n, where step
 * is near 0.618 n and coprime with n, so the walk visits every line in a scrambled order. Called by the cost model
 * too, so that its memory holds the same chain. */
void cal_chain_build(uint8_t *buf, uint32_t bytes) {
  uint32_t n = bytes / 64, step = (uint32_t)(n * 0.618) | 1;
  if (n < 2) step = 0;
  for (;;) { /* gcd(step, n) == 1 */
    uint32_t a = n, b = step;
    while (b) { uint32_t t = a % b; a = b; b = t; }
    if (a == 1 || n < 2) break;
    step += 2;
  }
  for (uint32_t i = 0; i < n; i++) *(uint32_t *)(buf + i * 64) = (uint32_t)(uintptr_t)(buf + ((i + step) % n) * 64);
}

static uint32_t stride_for(uint32_t bytes) { /* an odd number of lines near 0.618 of the footprint (a power of 2) */
  uint32_t n = bytes / 64;
  return n < 2 ? 64 : (((uint32_t)(n * 0.618)) | 1) * 64;
}

static const uint8_t *largest_rom(uint32_t *size) {
  const uint8_t *best = NULL;
  uint32_t bs = 0;
  for (int i = 0; i < gbrv_ngames; i++) {
    uint32_t s = (uint32_t)(gbrv_games[i].rom_end - gbrv_games[i].rom_start);
    if (s > bs) { bs = s; best = gbrv_games[i].rom_start; }
  }
  *size = bs;
  return best;
}

/* ------------------------------------------------------------------ measurement */
static int cmp_u64(const void *a, const void *b) {
  uint64_t x = *(const uint64_t *)a, y = *(const uint64_t *)b;
  return x < y ? -1 : x > y;
}

/* run fn(iters, arg) once to warm up, then CAL_RUNS times; print the best run's counters */
static void measure(const cal_kernel *k, uint32_t iters, void *arg, const char *mem, uint32_t size, const char *extra) {
  cal_perf a, b, best_a = {0}, best_b = {0};
  uint64_t cyc[CAL_RUNS];
  UBaseType_t m = portSET_INTERRUPT_MASK_FROM_ISR();
  k->fn(iters, arg);
  portCLEAR_INTERRUPT_MASK_FROM_ISR(m);
  cal_perf_clear(); /* GBRV-007: far from saturation for this kernel's runs */
  for (int r = 0; r < CAL_RUNS; r++) {
    vTaskDelay(1); /* let the tick and the other tasks run between measured runs */
    m = portSET_INTERRUPT_MASK_FROM_ISR();
    cal_perf_read(&a);
    k->fn(iters, arg);
    cal_perf_read(&b);
    portCLEAR_INTERRUPT_MASK_FROM_ISR(m);
    cyc[r] = b.cyc - a.cyc;
    if (r == 0 || cyc[r] < best_b.cyc - best_a.cyc) { best_a = a; best_b = b; }
  }
  qsort(cyc, CAL_RUNS, sizeof cyc[0], cmp_u64);
  char pj[400];
  perf_json(pj, sizeof pj, &best_a, &best_b);
  printf("#CAL {\"k\":\"%s\",\"fn\":\"0x%08" PRIx32 "\",\"iters\":%" PRIu32 ",\"a1\":\"0x%08" PRIx32
         "\",\"mem\":\"%s\",\"size\":%" PRIu32 "%s,\"med\":%" PRIu64 ",\"max\":%" PRIu64 ",%s}\n",
         k->name, (uint32_t)(uintptr_t)k->fn, iters, (uint32_t)(uintptr_t)arg, mem, size, extra, cyc[CAL_RUNS / 2],
         cyc[CAL_RUNS - 1], pj);
}

static const cal_kernel *find_kernel(const char *name) {
  for (size_t i = 0; i < NKERNELS; i++)
    if (!strcmp(kernels[i].name, name)) return &kernels[i];
  return NULL;
}

/* where a memory kernel's footprint lives: sram (internal heap), psram (heap), rodata (the largest embedded ROM) */
static uint8_t *mem_buffer(const char *mem, uint32_t size, uint8_t **to_free) {
  *to_free = NULL;
  if (!strcmp(mem, "psram")) {
    if (!psram_buf) psram_buf = heap_caps_aligned_alloc(64, PSRAM_BUF, MALLOC_CAP_SPIRAM);
    return size <= PSRAM_BUF ? psram_buf : NULL;
  }
  if (!strcmp(mem, "sram")) {
    if (size > SRAM_MAX) return NULL;
    *to_free = heap_caps_aligned_alloc(64, size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    return *to_free;
  }
  if (!strcmp(mem, "rodata")) {
    uint32_t rs;
    const uint8_t *r = largest_rom(&rs);
    return size <= rs ? (uint8_t *)r : NULL; /* read-only: only dstride may use it */
  }
  if (!strcmp(mem, "sramro")) /* read-only: internal SRAM from its start (code, data, heap), up to 256 KB */
    return size <= (256u << 10) ? (uint8_t *)SOC_DRAM_LOW : NULL;
  return NULL;
}

/* one kernel; size and mem apply to memory kernels, xarg to div (x:y) and jr_tab (same|two) */
static void run_one(const cal_kernel *k, uint32_t iters, uint32_t size, const char *xarg, const char *mem) {
  char extra[160] = "";
  void *arg = NULL;
  uint8_t *to_free = NULL;
  switch (k->arg) {
  case A_NONE: break;
  case A_CTZ: /* cell[i] = 1 << (i % 5): the interrupt bits gb_service_interrupt looks at */
    memset(cal_cell, 0, sizeof cal_cell);
    for (int i = 0; i < 8; i++) cal_cell[i] = 1u << (i % 5);
    arg = cal_cell;
    break;
  case A_CELL:
    memset(cal_cell, 0, sizeof cal_cell);
    cal_cell[0] = (uint32_t)(uintptr_t)cal_cell;
    arg = cal_cell;
    break;
  case A_DIV: {
    uint32_t x = 0x7fffffff, y = 3;
    if (xarg && *xarg && strcmp(xarg, "-")) sscanf(xarg, "%" SCNi32 ":%" SCNi32, (int32_t *)&x, (int32_t *)&y);
    cal_args[0] = x;
    cal_args[1] = y;
    arg = cal_args;
    snprintf(extra, sizeof extra, ",\"x\":%" PRIu32 ",\"y\":%" PRIu32, x, y);
    break;
  }
  case A_JT: {
    int same = xarg && !strcmp(xarg, "same");
    cal_args[0] = (uint32_t)(uintptr_t)cal_jt_a;
    cal_args[1] = (uint32_t)(uintptr_t)(same ? cal_jt_a : cal_jt_b);
    arg = cal_args;
    snprintf(extra, sizeof extra, ",\"x\":\"%s\"", same ? "same" : "two");
    break;
  }
  case A_CHASE: {
    if (!mem || !strcmp(mem, "rodata") || !strcmp(mem, "sramro")) { printf("chase needs mem sram|psram\n"); return; }
    uint8_t *buf = mem_buffer(mem, size, &to_free);
    if (!buf || size < 128) { printf("no buffer for %s %" PRIu32 "\n", mem, size); return; }
    cal_chain_build(buf, size);
    arg = buf;
    uint32_t lines = size / 64, passes = lines >= 16384 ? 2 : lines >= 1024 ? 4 : 16;
    if (!iters) iters = (lines * passes + 15) / 16;
    snprintf(extra, sizeof extra, ",\"buf\":\"0x%08" PRIx32 "\"", (uint32_t)(uintptr_t)buf);
    break;
  }
  case A_STRIDE: {
    uint8_t *buf = mem_buffer(mem ? mem : "psram", size, &to_free);
    if (!buf || (size & (size - 1)) || size < 128) { printf("no buffer for %s %" PRIu32 " (power of 2)\n", mem, size); return; }
    if (k->fn == cal_k_sstride && (!strcmp(mem, "rodata") || !strcmp(mem, "sramro"))) { printf("sstride cannot write %s\n", mem); return; }
    cal_args[0] = (uint32_t)(uintptr_t)buf;
    cal_args[1] = size - 1;
    cal_args[2] = stride_for(size);
    cal_args[3] = 0;
    arg = cal_args;
    uint32_t lines = size / 64, passes = lines >= 16384 ? 2 : lines >= 1024 ? 4 : 16;
    if (!iters) iters = (lines * passes + 7) / 8;
    snprintf(extra, sizeof extra, ",\"buf\":\"0x%08" PRIx32 "\",\"stride\":%" PRIu32, (uint32_t)(uintptr_t)buf,
             cal_args[2]);
    break;
  }
  case A_CODE: {
    const uint8_t *blk = cal_code_block, *blk_end = cal_code_block_end;
#ifdef GBRV_CAL_IRAM
    if (mem && !strcmp(mem, "iram")) { blk = cal_code_iram; blk_end = cal_code_iram_end; } /* GBRV-007: in HP SRAM */
#endif
    uint32_t max = (uint32_t)(blk_end - blk);
    if (size > max || size < 64 || (size & 3)) { printf("code size 64..%" PRIu32 "\n", max); return; }
    arg = (void *)(blk_end - size);
    uint32_t lines = size / 64, passes = lines >= 4096 ? 2 : lines >= 256 ? 8 : 64;
    if (!iters) iters = passes;
    snprintf(extra, sizeof extra, ",\"entry\":\"0x%08" PRIx32 "\"", (uint32_t)(uintptr_t)arg);
    break;
  }
  case A_MEMCPY:
  case A_MEMSET: {
    /* mem: "sram" (both buffers internal), "psram" (both in PSRAM), "s2p", "p2s" */
    static cal_mc_arg mc;
    const char *mm = mem ? mem : "sram";
    uint8_t *s = NULL, *d = NULL, *f1 = NULL, *f2 = NULL;
    int src_ps = !strcmp(mm, "psram") || !strcmp(mm, "p2s"), dst_ps = !strcmp(mm, "psram") || !strcmp(mm, "s2p");
    if (size > 32768 || size < 1) { printf("memcpy size 1..32768\n"); return; }
    if (!psram_buf) psram_buf = heap_caps_aligned_alloc(64, PSRAM_BUF, MALLOC_CAP_SPIRAM);
    s = src_ps ? psram_buf : (f1 = heap_caps_aligned_alloc(64, size + 64, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
    d = dst_ps ? psram_buf + (1u << 20) : (f2 = heap_caps_aligned_alloc(64, size + 64, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
    if (!s || !d) { free(f1); free(f2); printf("no memory\n"); return; }
    /* ARG "DOFF:SOFF": byte offsets of destination and source from their 64-byte aligned buffers (rev. 3: the HRAM
     * copies of hir/gbx.c have the source or destination at an odd address) */
    uint32_t doff = 0, soff = 0;
    if (xarg && strchr(xarg, ':')) sscanf(xarg, "%" SCNu32 ":%" SCNu32, &doff, &soff);
    mc.dst = d + (doff & 63);
    mc.src = s + (soff & 63);
    mc.n = size;
    arg = &mc;
    if (!iters) iters = 64;
    snprintf(extra, sizeof extra, ",\"src\":\"0x%08" PRIx32 "\",\"dst\":\"0x%08" PRIx32 "\",\"argp\":\"0x%08" PRIx32 "\"",
             (uint32_t)(uintptr_t)mc.src, (uint32_t)(uintptr_t)mc.dst, (uint32_t)(uintptr_t)&mc);
    measure(k, iters, arg, mm, size, extra);
    free(f1);
    free(f2);
    return;
  }
  }
  if (!iters) iters = k->iters;
  measure(k, iters, arg, mem ? mem : "-", size, extra);
  free(to_free);
}

static const uint32_t sweep_sizes[] = {4096,    8192,    16384,   24576,   32768,   49152,    65536,    98304,
                                       131072,  196608,  262144,  393216,  524288,  1048576,  2097152,  4194304};

static void sweep(const cal_kernel *k, const char *mem) {
  for (size_t i = 0; i < sizeof sweep_sizes / sizeof sweep_sizes[0]; i++) {
    uint32_t s = sweep_sizes[i];
    if (k->arg == A_STRIDE && (s & (s - 1))) continue;
    if (!strcmp(mem, "sram") && s > SRAM_MAX) break;
    if (k->arg == A_CODE && s > (uint32_t)(cal_code_block_end - cal_code_block)) break;
    if (!strcmp(mem, "rodata")) {
      uint32_t rs;
      largest_rom(&rs);
      if (s > rs) break;
    }
    if (!strcmp(mem, "sramro") && s > (256u << 10)) break;
    run_one(k, 0, s, NULL, mem);
  }
}

static void info(const cal_app_info *ai) {
  uint32_t rs;
  const uint8_t *r = largest_rom(&rs);
  printf("#CALINFO {\"cpu_hz\":%d,\"mhcr\":\"0x%08" PRIx32 "\",\"mcountinhibit\":\"0x%08" PRIx32
         "\",\"l1i_autoload\":%d,\"l1d_autoload\":%d,\"l2i_autoload\":%d,\"l2d_autoload\":%d,\"l1i_line\":%" PRIu32
         ",\"l1d_line\":%" PRIu32 ",\"l2_line\":%" PRIu32 ",\"l2_size\":%d,\"xip_psram\":%d,"
         "\"G\":\"0x%08" PRIx32 "\",\"gb_size\":%" PRIu32 ",\"rom_copy\":\"0x%08" PRIx32 "\",\"miss_bits\":\"0x%08" PRIx32
         "\",\"tb\":\"0x%08" PRIx32 "\",\"stack\":\"0x%08" PRIx32 "\",\"cal_cell\":\"0x%08" PRIx32
         "\",\"cal_args\":\"0x%08" PRIx32 "\",\"psram_buf\":\"0x%08" PRIx32 "\",\"rodata_rom\":\"0x%08" PRIx32
         "\",\"rodata_rom_size\":%" PRIu32 ",\"code_block\":\"0x%08" PRIx32 "\",\"code_block_end\":\"0x%08" PRIx32
         "\",\"off\":{\"use_blocks\":%" PRIu32 ",\"span\":%" PRIu32 ",\"on_miss\":%" PRIu32 ",\"slice\":%" PRIu32
         ",\"fb\":%" PRIu32 ",\"lcd_on\":%" PRIu32 ",\"cyc\":%" PRIu32 ",\"frames\":%" PRIu32 "},"
         "\"heap_int\":%u,\"heap_psram\":%u}\n",
         esp_clk_cpu_freq(), CSR_READ(0x7C1), CSR_READ(0x320),
         cache_ll_is_cache_autoload_enabled(1, CACHE_TYPE_INSTRUCTION, CACHE_LL_ID_ALL),
         cache_ll_is_cache_autoload_enabled(1, CACHE_TYPE_DATA, CACHE_LL_ID_ALL),
         cache_ll_is_cache_autoload_enabled(2, CACHE_TYPE_INSTRUCTION, CACHE_LL_ID_ALL),
         cache_ll_is_cache_autoload_enabled(2, CACHE_TYPE_DATA, CACHE_LL_ID_ALL),
         cache_ll_get_line_size(1, CACHE_TYPE_INSTRUCTION, 1), cache_ll_get_line_size(1, CACHE_TYPE_DATA, 0),
         cache_ll_get_line_size(2, CACHE_TYPE_ALL, 0), CONFIG_CACHE_L2_CACHE_SIZE,
#if CONFIG_SPIRAM_XIP_FROM_PSRAM
         1,
#else
         0,
#endif
         (uint32_t)(uintptr_t)ai->g, ai->gb_size, (uint32_t)(uintptr_t)ai->rom_copy, (uint32_t)(uintptr_t)ai->miss_bits,
         (uint32_t)(uintptr_t)ai->tb, (uint32_t)(uintptr_t)__builtin_frame_address(0), (uint32_t)(uintptr_t)cal_cell,
         (uint32_t)(uintptr_t)cal_args, (uint32_t)(uintptr_t)psram_buf, (uint32_t)(uintptr_t)r, rs,
         (uint32_t)(uintptr_t)cal_code_block, (uint32_t)(uintptr_t)cal_code_block_end, ai->off_use_blocks,
         ai->off_span, ai->off_on_miss, ai->off_slice, ai->off_fb, ai->off_lcd_on, ai->off_cyc, ai->off_frames,
         (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL), (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM));
}

static uint32_t num(const char *s) { return s && strcmp(s, "-") ? (uint32_t)strtoul(s, NULL, 0) : 0; }

void cal_command(int argc, char **argv, const cal_app_info *ai) {
  const char *op = argc > 1 ? argv[1] : "list";
  if (!psram_buf) psram_buf = heap_caps_aligned_alloc(64, PSRAM_BUF, MALLOC_CAP_SPIRAM);
  if (!strcmp(op, "info")) {
    info(ai);
  } else if (!strcmp(op, "list")) {
    for (size_t i = 0; i < NKERNELS; i++) printf("%s%s", kernels[i].name, i + 1 < NKERNELS ? " " : "\n");
  } else if (!strcmp(op, "run") && argc > 2) {
    /* cal run NAME [ITERS] [SIZE] [ARG] [MEM] */
    const cal_kernel *k = find_kernel(argv[2]);
    if (!k) { printf("no kernel %s\n", argv[2]); return; }
    run_one(k, num(argc > 3 ? argv[3] : NULL), num(argc > 4 ? argv[4] : NULL), argc > 5 ? argv[5] : NULL,
            argc > 6 ? argv[6] : NULL);
  } else if (!strcmp(op, "sweep") && argc > 3) {
    /* cal sweep NAME MEM */
    const cal_kernel *k = find_kernel(argv[2]);
    if (!k) { printf("no kernel %s\n", argv[2]); return; }
    sweep(k, argv[3]);
  } else if (!strcmp(op, "pipe")) {
    /* every kernel that needs no footprint, with its defaults */
    for (size_t i = 0; i < NKERNELS; i++)
      if (kernels[i].arg <= A_JT) run_one(&kernels[i], 0, 0, NULL, NULL);
  } else {
    printf("cal info | cal list | cal run NAME [ITERS] [SIZE] [ARG] [MEM] | cal sweep NAME MEM | cal pipe\n");
  }
}
