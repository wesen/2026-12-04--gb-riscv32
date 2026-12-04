/* gb_script.h — deterministic input for a run: a key script plus an optional seeded "monkey".
 * Shared by the host harness and the firmware so both can replay exactly the same input, frame by frame,
 * and their frame hashes can be compared across machines.
 *   script: "FRAME:KEYS:DURATION,..." with KEYS like start or a+right
 *   monkey: from frame START on, seeded random key segments of 4 to 60 frames (xorshift32) */
#ifndef GB_SCRIPT_H
#define GB_SCRIPT_H
#include <stdint.h>

#define GB_SCRIPT_MAX 64
typedef struct {
  struct { uint32_t frame, dur; uint8_t keys; } press[GB_SCRIPT_MAX];
  int n;
  uint32_t monkey_seed, monkey_start; /* monkey_start 0: no monkey */
  /* the monkey's current segment */
  uint32_t m_state, m_frame, m_left;
  uint8_t m_keys;
} gb_script;

uint8_t gb_key_bits(const char *names);                 /* "a+right" -> GB_A | GB_RIGHT */
void gb_script_init(gb_script *s, const char *script, uint32_t monkey_seed, uint32_t monkey_start);
/* the keys for frame f; must be called for f = 1, 2, 3, ... in order */
uint8_t gb_script_keys(gb_script *s, uint32_t f);
#endif
