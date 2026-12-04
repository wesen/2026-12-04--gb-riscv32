/* 02-apu-replay.c — V1, second half (GBRV-005 design doc §9): replay a sound-unit trace (01-fullmachine-trace.js,
 * or our host's --sound-trace) through runtime/gb_apu.c and compare every sample and every value read with the
 * samples recorded beside the trace.
 *
 *   cc -O2 -Iruntime runtime/gb_apu.c 02-apu-replay.c -o replay [-DGB_APU_STAGE=1..4] [-DGB_APU_REBASE=...]
 *   ./replay PREFIX            reads PREFIX.trace and PREFIX.s16
 *
 * A second unit, muted, replays the same accesses: its state (everything but the samples) must equal the first's at
 * every frame end, and so must every value it reads (design doc §4.6: sound off keeps the state).
 * T in the trace is unwrapped; the unit is given T mod 2^32, as the runtime gives it g->cyc.
 */
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gb_apu.h"

static gb_apu A, M; /* the unit, and its muted twin */

static int same_state(const gb_apu *a, const gb_apu *b) {
  return !memcmp(a, b, offsetof(gb_apu, mute)); /* r .. lfsr, base: everything before the output fields */
}

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: replay PREFIX\n"); return 2; }
  char path[1024];
  snprintf(path, sizeof path, "%s.trace", argv[1]);
  FILE *t = fopen(path, "r");
  snprintf(path, sizeof path, "%s.s16", argv[1]);
  FILE *s = fopen(path, "rb");
  if (!t || !s) { fprintf(stderr, "cannot open %s.trace/.s16\n", argv[1]); return 2; }
  M.mute = 1;
  char line[256];
  unsigned long long T, frames = 0, samples = 0, writes = 0, reads = 0, lineno = 0, prev_f = 0;
  unsigned addr, v, n;
  static uint32_t want[1 << 16];
  int bad = 0;
  while (fgets(line, sizeof line, t) && !bad) {
    lineno++;
    switch (line[0]) {
    case 'P':
      sscanf(line + 2, "%llu", &T);
      gb_apu_reset(&A, (uint32_t)T);
      gb_apu_reset(&M, (uint32_t)T);
      break;
    case 'W':
      sscanf(line + 2, "%llu %u %u", &T, &addr, &v);
      gb_apu_write(&A, (uint32_t)T, (uint16_t)addr, (uint8_t)v);
      gb_apu_write(&M, (uint32_t)T, (uint16_t)addr, (uint8_t)v);
      writes++;
      break;
    case 'D':
      sscanf(line + 2, "%llu", &T);
      gb_apu_div(&A, (uint32_t)T);
      gb_apu_div(&M, (uint32_t)T);
      writes++;
      break;
    case 'R': {
      sscanf(line + 2, "%llu %u %u", &T, &addr, &v);
      unsigned x = gb_apu_read(&A, (uint32_t)T, (uint16_t)addr), y = gb_apu_read(&M, (uint32_t)T, (uint16_t)addr);
      if (x != v || y != v) {
        printf("line %llu: read of %04x at %llu: trace %02x, unit %02x, muted unit %02x\n", lineno, addr, T, v, x, y);
        bad = 1;
      }
      reads++;
      break;
    }
    case 'F': {
      sscanf(line + 2, "%llu %u", &T, &n);
      if (n > sizeof want / 4 || fread(want, 4, n, s) != n) { printf("line %llu: samples file too short\n", lineno); bad = 1; break; }
      /* the trace's frame may hold more samples than the unit's buffer (FullMachine with the LCD off takes none):
         run up to T in steps the buffer holds, taking as we go */
      uint32_t got = 0, k;
      static uint32_t mine[1 << 16];
      uint32_t to = (uint32_t)T, step = 500 * GB_APU_SAMPLE;
      /* both units step alike, so that they rebase at the same calls and their states compare word for word; the
         steps start at the previous frame's end (writes since then may have taken the unit past some: no-ops) */
      uint32_t mk = 0;
      if (got + n > sizeof mine / 4) { printf("line %llu: frame too long\n", lineno); bad = 1; break; }
      for (uint64_t u = prev_f + step; u < T; u += step) {
        gb_apu_run(&A, (uint32_t)u);
        const uint32_t *p = gb_apu_take(&A, &k);
        if (got + k > sizeof mine / 4) break;
        memcpy(mine + got, p, 4 * k), got += k;
        gb_apu_run(&M, (uint32_t)u);
        gb_apu_take(&M, &k), mk += k;
      }
      gb_apu_run(&A, to);
      const uint32_t *p = gb_apu_take(&A, &k);
      if (got + k <= sizeof mine / 4) memcpy(mine + got, p, 4 * k);
      got += k;
      gb_apu_run(&M, to);
      gb_apu_take(&M, &k), mk += k;
      if (mk) { printf("line %llu: the muted unit made %u samples\n", lineno, mk); bad = 1; }
      if (got != n) { printf("line %llu (frame %llu): %u samples, trace %u\n", lineno, frames, got, n); bad = 1; }
      for (uint32_t i = 0; i < got && i < n && !bad; i++)
        if (mine[i] != want[i]) {
          printf("frame %llu sample %u (T %llu): unit %08x, trace %08x\n", frames, i,
                 (unsigned long long)(T - (uint64_t)(n - i) * GB_APU_SAMPLE), mine[i], want[i]);
          bad = 1;
        }
      if (!bad && !same_state(&A, &M)) { printf("frame %llu: the muted unit's state differs\n", frames); bad = 1; }
      if (A.dropped) { printf("frame %llu: %u samples dropped\n", frames, A.dropped); bad = 1; }
      samples += got;
      prev_f = T;
      frames++;
      break;
    }
    default: break;
    }
  }
  printf("{\"trace\":\"%s\",\"frames\":%llu,\"samples\":%llu,\"writes\":%llu,\"reads\":%llu,\"base\":%u,\"result\":\"%s\"}\n",
         argv[1], frames, samples, writes, reads, A.base, bad ? "DIFFERENT" : "identical");
  return bad;
}
