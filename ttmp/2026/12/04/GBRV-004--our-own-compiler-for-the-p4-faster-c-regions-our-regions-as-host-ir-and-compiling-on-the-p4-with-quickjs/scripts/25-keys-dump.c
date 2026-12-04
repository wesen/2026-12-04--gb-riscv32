/* 25-keys-dump.c KEYS SEED START FRAMES — the joypad byte of frames 0..FRAMES as host/main.c's --keys KEYS
 * --monkey SEED:START gives them (runtime/gb_script.c, run natively), written to stdout as FRAMES+1 raw bytes, for the
 * bare-metal RV32 run of 27-ours-rv32-check.js (GBRV-004 B1.2), which has no sscanf. */
#include <stdio.h>
#include <stdlib.h>
#include "gb_script.h"

int main(int argc, char **argv) {
  if (argc != 5) {
    fprintf(stderr, "usage: %s KEYS SEED START FRAMES\n", argv[0]);
    return 2;
  }
  static gb_script s;
  gb_script_init(&s, argv[1], (uint32_t)strtoul(argv[2], 0, 10), (uint32_t)strtoul(argv[3], 0, 10));
  uint32_t n = (uint32_t)strtoul(argv[4], 0, 10);
  putchar(0);
  for (uint32_t f = 1; f <= n; f++) putchar(gb_script_keys(&s, f));
  return 0;
}
