/* host_hook.c — host/main.c with the book's image (hir/gbx.c) in place of our compiled blocks, for host checks.
 * Build host/main.c with -Dgb_run_frame=gbx_host_run_frame and link this file and the generated program
 * (hir/build.js writes build/games/GAME/hir/). GBX_OFF=1 in the environment runs gb_run_frame instead. */
#include <stdio.h>
#include <stdlib.h>

#include "gbx.h"

extern const gbx_program *const gbx_programs[];

static void report(void) {
  fprintf(stderr, "{\"gbx\":{\"slices\":%llu,\"empty\":%llu,\"mcycles\":%llu}}\n", (unsigned long long)gbx_stat.slices,
          (unsigned long long)gbx_stat.empty, (unsigned long long)gbx_stat.mcycles);
}

int gbx_host_run_frame(gb_t *g) {
  static const gbx_program *p;
  static int looked;
  if (!looked) {
    looked = 1;
    uint32_t crc = gb_crc32(g->rom, g->rom_size);
    for (int i = 0; gbx_programs[i]; i++)
      if (gbx_programs[i]->rom_crc32 == crc) p = gbx_programs[i];
    if (!p) fprintf(stderr, "gbx: no image for this ROM (crc %08x); running gb_run_frame\n", crc);
    const char *off = getenv("GBX_OFF");
    if (off && *off == '1') p = NULL;
    if (p) atexit(report);
  }
  return p ? gbx_run_frame(g, p) : gb_run_frame(g);
}
