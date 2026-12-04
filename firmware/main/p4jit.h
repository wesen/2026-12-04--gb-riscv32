/* p4jit.h — GBRV-004 Stage 3: code generated on the P4 (design doc 03). Built only with -D GBRV_P4JIT=1.
 *
 *   p4_start()                 at boot: the code cache (an executable MMU alias of PSRAM) and the p4c task (QuickJS,
 *                              core 0, priority 2); the JS runtime itself is created on first use
 *   p4_set_game(...)           the running game: its ROM (for P4.rom), name (to find its region records) and its AOT
 *                              Stage 1 program (for "p4 base ours": the blocks not compiled on the chip run that code)
 *   p4_command(argc, argv)     console commands xmem | js ... | p4 ... (on the emu task; most wait for the JS job)
 *   p4_program(crc)            engine p4's program (a gb_program in RAM), or NULL if it is not for this ROM
 *   p4_drain(g)                install the regions the compiler finished; call between frames on the emu task
 *   p4_on_miss(bank, pc)       the dispatcher found no block at (bank, pc): compile its region sooner
 */
#pragma once
#include <stdint.h>

#include "gb.h"

void p4_start(void);
void p4_set_game(const char *name, const uint8_t *rom, uint32_t rom_size, uint32_t crc, const gb_program *ours);
void p4_command(int argc, char **argv);
const gb_program *p4_program(uint32_t crc);
int p4_drain(gb_t *g);
void p4_on_miss(uint32_t bank, uint16_t pc);
