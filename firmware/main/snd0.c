/* snd0.c — the sound unit on core 0, fed by the emulator core's log (GBRV-008 design doc §9; see snd0.h).
 *
 * The ring: SLOTS slots of EVS events in internal RAM, one producer (core 1 writes the events straight into the slot
 * at `pub`), one consumer (core 0 replays the slots from `con` to `pub`). `pub` and `fpub` (frames published) are
 * written by core 1 only, `con` and `fdone` (frames finished) by core 0 only; each is stored with release and loaded
 * with acquire by the other core. The P4's L1 data cache is shared by both cores, so ordering is all the ring needs.
 *
 * Hand-over: a paced frame (sound on, not turbo) is handed over at its end; unpaced frames are handed over a slot at a
 * time (when it fills, or at snd0_drain), so core 1 pays almost nothing per frame and core 0 replays them in batches.
 *
 * Sleeping: core 0 sleeps on a task notification (10 ms timeout) when the ring is empty, after setting c0_idle, a full
 * fence and a second look; core 1 notifies it, after a full fence, if c0_idle is set, at every hand-over and before it
 * waits itself. Core 1 waits the same way (c1_waiting) and core 0 notifies it after each frame and slot while it
 * waits. Notifications are counted, so one given before the other side sleeps is not lost.
 */
#include "snd0.h"

#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sound.h"

#define SLOTS 8
#define EVS 127 /* events per slot: a frame needs 2-6 (1-3 writes, DIV, the RUN); 1 KB a slot with the header */

typedef struct {
  uint32_t n, pad;
  gb_apu_ev ev[EVS];
} slot_t;

static slot_t ring[SLOTS];                  /* internal RAM */
static volatile uint32_t pub, con, fdone;   /* see above */
static uint32_t fpub, fslot;                /* core 1 only: frames handed over; frames ended in the slot being written */
static volatile int c0_idle, c1_waiting;
static TaskHandle_t c0_h, c1_h;
static gb_apu U;                            /* core 0's unit: internal RAM */
static uint32_t frame, cum = GB_APU_HASH0;  /* core 0: frames and chained sample hash since the last reset */
static snd0_stats_t st;
gb_apu_log snd0_log;

static inline uint32_t ld_acq(volatile uint32_t *p) { return __atomic_load_n(p, __ATOMIC_ACQUIRE); }
static inline void st_rel(volatile uint32_t *p, uint32_t v) { __atomic_store_n(p, v, __ATOMIC_RELEASE); }
static inline void fence(void) { __atomic_thread_fence(__ATOMIC_SEQ_CST); }
static inline uint32_t rd_cycle(void) { uint32_t v; __asm__ volatile("csrr %0, mcycle" : "=r"(v)); return v; }
static inline uint32_t rd_instret(void) { uint32_t v; __asm__ volatile("csrr %0, minstret" : "=r"(v)); return v; }

/* ------------------------------------------------------------------ core 1 */
static void wake_c0(void) {
  fence();
  if (c0_idle) {
    st.wakes++;
    xTaskNotifyGive(c0_h);
  }
}

enum { W_ROOM, W_PACED, W_DRAIN };
static int c1_ok(int w) {
  if (w == W_ROOM) return pub - ld_acq(&con) < SLOTS;
  if (w == W_PACED) return (int32_t)(fpub - ld_acq(&fdone)) <= 1;
  return ld_acq(&con) == pub;
}
static void c1_wait(int w) {
  if (c1_ok(w)) return;
  int64_t t0 = esp_timer_get_time();
  st.c1_waits++;
  if (w == W_PACED) st.c1_paced++;
  if (w == W_DRAIN) st.c1_drains++;
  c1_h = xTaskGetCurrentTaskHandle();
  for (;;) {
    c1_waiting = 1;
    fence();
    if (c1_ok(w)) break;
    wake_c0(); /* what core 1 waits for is queued: core 0 must not sleep on it */
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(10));
  }
  c1_waiting = 0;
  st.c1_wait_us += (uint64_t)(esp_timer_get_time() - t0);
}

/* the slot being written, with the fslot frames that ended in it, becomes core 0's; core 0 is woken if it sleeps; the
 * next slot is taken once core 0 has freed it */
static void hand_over(void) {
  slot_t *s = &ring[pub % SLOTS];
  s->n = (uint32_t)(snd0_log.p - s->ev);
  st_rel(&pub, pub + 1);
  fpub += fslot;
  fslot = 0;
  wake_c0();
  c1_wait(W_ROOM);
  s = &ring[pub % SLOTS];
  snd0_log.p = s->ev;
  snd0_log.end = s->ev + EVS;
}
/* a slot filled (gb_apu_log_put), maybe mid-frame: hand it over as it is; the frame goes on in the next */
static void on_full(gb_apu_log *l) {
  st.full++;
  hand_over();
}

/* A paced frame goes to core 0 at once, and core 1 waits until core 0 is at most one frame behind. Unpaced frames
 * (`run`, turbo, sound off) go a slot at a time, about 40 frames: core 1 then pays almost nothing per frame, and core 0
 * replays them in a batch. */
void snd0_frame_end(int paced) {
  fslot++;
  if (!paced) return;
  hand_over();
  c1_wait(W_PACED); /* core 0 writes the frame before this one: the audio clock paces both */
}

void snd0_drain(void) {
  if (snd0_log.p != ring[pub % SLOTS].ev) hand_over(); /* the frames and events not handed over yet */
  wake_c0();
  c1_wait(W_DRAIN);
}

void snd0_attach(gb_apu *a) {
  c1_h = xTaskGetCurrentTaskHandle();
  a->mute = GB_APU_LAZY;
  a->log = &snd0_log;
  gb_apu_log_put(&snd0_log, a->base + a->seq_at, GB_APU_EV_RESET, 0); /* the runtime time of the first sequencer step */
}

void snd0_adopt(gb_apu *a) {
  snd0_drain();
  U = *a; /* a full unit, current to the end of the last frame, its samples taken */
  U.log = NULL;
  U.n = 0;
  c1_h = xTaskGetCurrentTaskHandle();
  a->mute = GB_APU_LAZY;
  a->log = &snd0_log;
}

void snd0_mute(uint8_t mute) { gb_apu_log_put(&snd0_log, 0, GB_APU_EV_MUTE, mute); }
gb_apu *snd0_unit(void) { return &U; }
uint32_t snd0_cum(void) { return cum; }
void snd0_get_stats(snd0_stats_t *s) { *s = st; }
void snd0_clear_stats(void) { memset(&st, 0, sizeof st); }

/* ------------------------------------------------------------------ core 0 */
static void frame_done(uint32_t flags) {
  uint32_t n;
  const uint32_t *s = gb_apu_take(&U, &n);
  frame++;
  st.samples += n;
  if (flags & SND0_HASH) {
    uint32_t t = rd_cycle();
    cum = gb_apu_hash(cum, s, n);
    if (flags & SND0_PRINT)
      printf("#SND %" PRIu32 " %08" PRIx32 " %08" PRIx32 " %" PRIu32 "\n", frame, gb_apu_hash(GB_APU_HASH0, s, n), cum, n);
    st.hash_cyc += rd_cycle() - t;
  }
  if (flags & SND0_PLAY) {
    uint32_t t = rd_cycle();
    sound_play(s, n, flags & SND0_WAIT);
    st.play_cyc += rd_cycle() - t;
  }
  st.frames++;
  st_rel(&fdone, fdone + 1);
  fence();
  if (c1_waiting) xTaskNotifyGive(c1_h);
}

static void task(void *arg) {
  __asm__ volatile("csrw 0x320, zero"); /* mcountinhibit: count this core's cycles and instructions */
  uint32_t c = 0;
  for (;;) {
    if (c == ld_acq(&pub)) {
      c0_idle = 1;
      fence();
      if (c == ld_acq(&pub)) {
        st.sleeps++;
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(10));
      }
      c0_idle = 0;
      continue;
    }
    const slot_t *s = &ring[c % SLOTS];
    uint32_t n = s->n, t = rd_cycle(), i = rd_instret();
    for (uint32_t k = 0; k < n; k++) {
      const gb_apu_ev *e = &s->ev[k];
      if ((e->opv & 0xff) == GB_APU_EV_RESET) frame = 0, cum = GB_APU_HASH0;
      if (gb_apu_apply(&U, e)) { /* a RUN: the frame's samples are made */
        st.unit_cyc += rd_cycle() - t;
        st.unit_ins += rd_instret() - i;
        frame_done((e->opv >> 8) & 0xff);
        t = rd_cycle(), i = rd_instret();
      }
    }
    st.unit_cyc += rd_cycle() - t;
    st.unit_ins += rd_instret() - i;
    st.events += n;
    st.slots++;
    st_rel(&con, ++c);
    fence();
    if (c1_waiting) xTaskNotifyGive(c1_h);
  }
}

void snd0_start(uint8_t mute) {
  U.mute = mute; /* the first snd0_attach (load_game) resets it */
  snd0_log.full = on_full;
  snd0_log.p = ring[0].ev;
  snd0_log.end = ring[0].ev + EVS;
  /* priority 6: above kbd (5), lcd (4), console (3) and the P4 compiler (2), so the audio never waits behind them */
  xTaskCreatePinnedToCore(task, "snd", 6144, NULL, 6, &c0_h, 0);
}
