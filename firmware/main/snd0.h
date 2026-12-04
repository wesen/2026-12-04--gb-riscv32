/* snd0.h — the sound unit on core 0 (GBRV-008 design doc §9).
 *
 * The emulator core (core 1) keeps only an access unit (gb_apu in LAZY mode): it answers the game's reads of the sound
 * registers and appends every call that moves sound time to snd0_log, which lies in a ring of slots in internal RAM.
 * The `snd` task on core 0 replays the published slots into its own unit, which makes the samples, and hands them to
 * the driver (sound.c): synthesis and the driver are off the emulator core. Pacing stays with the audio clock: core
 * 0's waiting i2s_channel_write blocks on the DMA, and core 1, after a paced frame, waits until core 0 is at most one
 * frame behind.
 *
 * Everything here except the task itself is called on core 1 (the emu task), between frames unless said otherwise.
 */
#pragma once
#include <stdint.h>

#include "gb_apu.h"

/* what core 0 does with a frame's samples: the v of the frame's RUN event (snd0_frame_begin) */
#define SND0_PLAY 1  /* hand them to the driver */
#define SND0_WAIT 2  /* ... waiting while the DMA buffers are full (paced play) */
#define SND0_HASH 4  /* chain them into the hash of every sample since the last reset */
#define SND0_PRINT 8 /* print "#SND frame hash cumulative-hash samples" (frames counted from the last reset) */

extern gb_apu_log snd0_log; /* the access unit's log (a->log) */

void snd0_start(uint8_t mute);   /* (app_main) the ring, core 0's unit (GB_APU_PLAY or GB_APU_MUTE), the task */
void snd0_attach(gb_apu *a);     /* after gb_init: a becomes the LAZY access unit with the log; core 0's unit is reset */
void snd0_adopt(gb_apu *a);      /* a is a full unit (sound path 1): core 0's unit takes its state, a becomes LAZY */
static inline void snd0_frame_begin(uint32_t flags) { snd0_log.run_v = flags; }
void snd0_frame_end(int paced);  /* after the frame: publish it; paced: wait until core 0 is at most one frame behind */
void snd0_mute(uint8_t mute);    /* core 0's unit makes samples (GB_APU_PLAY) or keeps its state (GB_APU_MUTE) from now */
void snd0_drain(void);           /* publish what is logged and wait until core 0 has done all of it (then it is idle) */
gb_apu *snd0_unit(void);         /* core 0's unit; only after snd0_drain */
uint32_t snd0_cum(void);         /* the chained sample hash since the last reset; only after snd0_drain */

typedef struct {
  uint32_t frames, events, slots, samples; /* core 0: frames finished, events replayed, slots taken, samples made */
  uint64_t unit_cyc, unit_ins;             /* core 0's cycles and instructions replaying (synthesis included) */
  uint64_t hash_cyc, play_cyc;             /* core 0's cycles hashing; in sound_play (waiting included when paced) */
  uint32_t sleeps, wakes;                  /* core 0 went to sleep on an empty ring; core 1 woke it */
  uint32_t full;                           /* slots handed over because they filled (unpaced frames, bursts) */
  uint32_t c1_waits;                       /* core 1 waited (ring full, paced frame, drain) ... */
  uint64_t c1_wait_us;                     /* ... this long in all */
  uint32_t c1_paced, c1_drains;            /* of which: paced-frame waits, drains */
} snd0_stats_t;
void snd0_get_stats(snd0_stats_t *st);
void snd0_clear_stats(void);
