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

/* What the unit does with time (a->mute). PLAY: samples. MUTE: every piece of state kept, the channels' timers clocked,
 * no samples (sound off). LAZY (GBRV-008): only what a read can see (registers, the channels' on flags, length
 * counters, sweep, envelopes), the frame sequencer run only when an access needs it, no timers: the emulator core's
 * access unit when another unit makes the samples from its log. A LAZY unit cannot become a full one by changing mute;
 * copy a full unit's state into it instead. */
#define GB_APU_PLAY 0
#define GB_APU_MUTE 1
#define GB_APU_LAZY 2
/* NONE (GBRV-008, a measurement only: the cost floor of any unit): writes stored, nothing else; NR52 reads show no
 * channel on, so a game that reads it may run differently. Leave it by a reset (gb_init). */
#define GB_APU_NONE 3

/* ---- the log (GBRV-008 design doc §9.1): every call that moves sound time, with the runtime time it was given, so that
 * another unit (on core 0) replays exactly the same calls. op 0x00-0x2f: a write of v to 0xFF10 + op. */
enum { GB_APU_EV_DIV = 0x30, /* DIV written */
       GB_APU_EV_READ,       /* NR52 read: the only read that brings the unit up to its time */
       GB_APU_EV_RUN,        /* frame end (gb_apu_run); v = the log's run_v: what the replaying side does with the samples */
       GB_APU_EV_RESET,      /* gb_apu_reset with first_seq = cyc (appended by the application) */
       GB_APU_EV_MUTE };     /* a->mute = v from here on (appended by the application) */
typedef struct {
  uint32_t cyc;
  uint32_t opv; /* op in bits 0-7, v in bits 8-15 */
} gb_apu_ev;
typedef struct gb_apu_log {
  gb_apu_ev *p, *end;                 /* the next event goes to *p; at p == end, full() is called first */
  void (*full)(struct gb_apu_log *l); /* hand the events before p over and set p and end to new room */
  uint32_t run_v;                     /* v of the RUN events appended from now on */
} gb_apu_log;
static inline void gb_apu_log_put(gb_apu_log *l, uint32_t cyc, uint32_t op, uint32_t v) {
  if (l->p == l->end) l->full(l);
  gb_apu_ev *e = l->p++;
  e->cyc = cyc;
  e->opv = op | v << 8;
}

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
  uint8_t mute;     /* GB_APU_PLAY, GB_APU_MUTE (sound off: state kept, no samples) or GB_APU_LAZY (above) */
  uint32_t n;       /* samples in out[] */
  uint32_t dropped; /* samples discarded because nobody took them before out[] filled */
  uint32_t out[GB_APU_OUT_MAX];
  gb_apu_log *log;  /* (GBRV-008) non-NULL: every call that moves time is appended here. After out: a reset keeps it */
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
/* (GBRV-008) the call that event e records, made on a (which has no log); returns 1 for RUN: a frame's samples are in
 * a->out, to be taken */
int gb_apu_apply(gb_apu *a, const gb_apu_ev *e);
/* FNV-1a of the samples as little-endian bytes, continuing from h (GB_APU_HASH0 to start): chain it over frames */
#define GB_APU_HASH0 2166136261u
uint32_t gb_apu_hash(uint32_t h, const uint32_t *s, uint32_t n);

#ifdef __cplusplus
}
#endif
#endif
