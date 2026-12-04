/* gb_apu.h — the DMG's sound unit (APU), forked from the book's lib/apu/apu.c (Chapter 14); see gb_apu.c.
 *
 * The unit is a lazy device: the runtime calls it when the program writes a sound register or DIV, when it reads a
 * sound register, and at the end of each frame (gb_run_frame). It makes a stereo sample every 128 T-cycles, at
 * runtime times that are multiples of 128: 32,768 a second, 548-549 a frame, each side an integer in -480..480.
 * A sample is a word: left int16 in the low half, right int16 in the high half (in memory, left first).
 *
 * Every `cyc` below is the runtime's time (g->cyc at the access), a wrapping uint32_t.
 */
#ifndef GB_APU_H
#define GB_APU_H
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define GB_APU_SAMPLE 128u /* T-cycles per stereo sample */
#define GB_APU_SEQ 8192u   /* T-cycles per frame-sequencer step (the falling edge of DIV's bit 4) */
#ifndef GB_APU_OUT_MAX
#define GB_APU_OUT_MAX 1100u /* samples held until taken: two frames' worth */
#endif

struct gb_apu_chan {
  uint32_t next; /* time of the timer's next clock */
  uint32_t len;  /* the length counter */
  uint8_t on, pos, vol, up, pace, env;
};

typedef struct gb_apu {
  /* ---- the book's struct apu, field for field */
  uint8_t r[0x30]; /* 0xFF10-0xFF3F as written; NR52 keeps bit 7 only */
  uint32_t now, seq_at, sample_at, step;
  struct gb_apu_chan ch[4];
  uint32_t shadow, sweep_t, sweep_on; /* channel 1's sweep */
  uint32_t buf;                       /* channel 3's sample buffer */
  uint32_t lfsr;                      /* channel 4's shift register */
  /* ---- ours */
  uint32_t base;    /* the runtime time of the unit's time 0; moved forward so unit times stay below 2^30 + a frame */
  uint8_t mute;     /* 1: keep every piece of state, make no samples (sound off) */
  uint32_t n;       /* samples in out[] */
  uint32_t dropped; /* samples discarded because nobody took them before out[] filled */
  uint32_t out[GB_APU_OUT_MAX];
} gb_apu;

/* the state the DMG boot ROM leaves; first_seq: the runtime time of the first frame-sequencer step */
void gb_apu_reset(gb_apu *a, uint32_t first_seq);
uint8_t gb_apu_read(gb_apu *a, uint32_t cyc, uint16_t addr); /* 0xFF10-0xFF3F; NR52 brings the unit up to cyc */
void gb_apu_write(gb_apu *a, uint32_t cyc, uint16_t addr, uint8_t v); /* 0xFF10-0xFF3F */
void gb_apu_div(gb_apu *a, uint32_t cyc);                             /* DIV was written at cyc */
void gb_apu_run(gb_apu *a, uint32_t cyc);                             /* make every sample before cyc */
/* the samples made since the last take; valid until the unit runs again */
static inline const uint32_t *gb_apu_take(gb_apu *a, uint32_t *n) {
  *n = a->n;
  a->n = 0;
  return a->out;
}
/* FNV-1a of the samples as little-endian bytes, continuing from h (GB_APU_HASH0 to start): chain it over frames */
#define GB_APU_HASH0 2166136261u
uint32_t gb_apu_hash(uint32_t h, const uint32_t *s, uint32_t n);

#ifdef __cplusplus
}
#endif
#endif
