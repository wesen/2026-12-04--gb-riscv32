/* calibrate.h — micro-benchmarks and hardware counters for the P4 cycle model (GBRV-003). */
#pragma once
#include <stdint.h>

/* A snapshot of core 1's counters (mcycle, minstret, the three HPM events) and the cache controller's access counters
 * for core 1's buses. Deltas of two snapshots describe what happened in between. */
typedef struct {
  uint64_t cyc, ins;
  uint32_t mis, br, st;                    /* conditional-branch mispredictions, conditional branches, stores */
  uint32_t l1i_h, l1i_m, l1d_h, l1d_m;     /* L1 I-cache (core 1 bus), L1 D-cache (core 1 bus): hits, misses */
  uint32_t l2i_h, l2i_m, l2d_h, l2d_m;     /* L2: instruction and data bus of core 1 */
} cal_perf;

/* What the cal command needs from the application (addresses the cost model must reproduce). */
typedef struct {
  const void *g;                 /* the gb_t */
  const void *rom_copy, *miss_bits, *tb;
  uint32_t gb_size;
  uint32_t off_use_blocks, off_span, off_on_miss, off_slice, off_fb, off_lcd_on, off_cyc, off_frames;
} cal_app_info;

void cal_perf_init(void);                 /* on the core whose counters are read (core 1) */
void cal_perf_read(cal_perf *p);
/* GBRV-007: zero the cache access counters (they saturate at 2^32 instead of wrapping; the stall-cycle counters reach
 * that within minutes of runs); call before the first cal_perf_read of a measured span */
void cal_perf_clear(void);
/* prints "#PERF {...}" with the deltas b - a */
void cal_perf_print(const char *tag, const cal_perf *a, const cal_perf *b);
/* the console command: cal info | cal list | cal run NAME [ITERS] [SIZE] [ARG] [MEM] | cal sweep NAME MEM | cal all */
void cal_command(int argc, char **argv, const cal_app_info *info);
