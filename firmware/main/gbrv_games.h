/* The games embedded in the firmware (the table is written by main/CMakeLists.txt into the build). */
#pragma once
#include <stdint.h>

#include "gb.h"

typedef struct {
  const char *name, *title;
  const uint8_t *rom_start, *rom_end;
  const gb_program *prog; /* NULL: interpreted only */
  const void *hir;        /* GBRV-002 Phase B: the book's RV32 image (a gbx_program, hir/gbx.h), or NULL */
  const void *hirc;       /* the same Host IR module through the book's toC and gcc (step 5), or NULL */
  const gb_program *ours;  /* GBRV-004 Stage 1: our regions through the book's RV32 backend (engine ours), or NULL */
  const gb_program *oursc; /* GBRV-004 Stage 0: the same regions as C for gcc (engine oursc), or NULL */
} gbrv_game;

extern const gbrv_game gbrv_games[];
extern const int gbrv_ngames;
