/* gb_apu.c — the DMG's sound unit for our runtime.
 *
 * PROVENANCE. Forked from the book "One Machine, Many Targets", workspace v4, lib/apu/apu.c (Chapter 14, "Making the
 * sound"; imported in this repository at imports/one-machine-many-targets/book/lib/apu/apu.c, commit 85003ee). The
 * channels, the frame sequencer, the mixer, the four stages and their order of events are the book's, line for line;
 * so are the samples, which ticket GBRV-005's scripts (ttmp/2026/12/04/GBRV-005-.../scripts) check against the
 * book's JavaScript unit (lib/gb/apu.js) sample for sample. What changed, and why:
 *
 *   1. State. The book keeps one unit in globals (A, OUT, NOUT, LOG). Here the whole unit, sample buffer included,
 *      is a gb_apu inside gb_t: host/main.c --lockstep copies the machine and replays a block on the copy, whose
 *      writes must not reach the real unit. The jump tables (stage 4) and FLIP stay global: they are caches of pure
 *      functions, correct for any number of units.
 *   2. Time. The book compares uint32_t times with <; our g->cyc wraps every 2^32 T-cycles. The unit works in its own
 *      time, cyc - base, and gb_apu_run moves base forward by a multiple of 128 once unit time passes GB_APU_REBASE,
 *      so the book's comparisons stay valid and samples stay at runtime times 128k.
 *   3. The first frame-sequencer step is a parameter: the book's timer starts DIV's counter at 0 (first step at
 *      8192), ours at 0xABCC (first step at 5172); gb_reset passes it.
 *   4. No trap on a full buffer: the entry points advance in pieces that fit out[] and drop a full buffer
 *      (`dropped`); advancing to T1 then T2 makes the same samples as advancing to T2 (the book's lazy() check).
 *   5. Mute: with a->mute the spans clock the channels (clocks_to, what every stage does after its samples) and
 *      store nothing. The state, and so what the CPU reads, is the same with sound on or off.
 *   6. Dropped: apu_start/apu_log/LOG (the compiled machine's write log; we call the unit at write time) and the
 *      __builtin_trap of stage 1's sample(). APU_STAGE is GB_APU_STAGE, APU_COUNT is GB_APU_COUNT.
 *   7. (GBRV-008) A log again, of our own: with a->log set, every call that moves time is appended to it with the
 *      runtime time it was given (gb_apu_write, gb_apu_div, gb_apu_read of NR52, gb_apu_run), and gb_apu_apply makes
 *      the same call on another unit, so that unit's samples are this one's. And a LAZY mode for the unit that only
 *      answers reads: catching up runs the frame sequencer's steps alone (seq_to), never the spans, which only clock
 *      the timers that shape samples; a frame end does nothing unless the sequencer fell 32 steps behind or a rebase
 *      is due. What a read sees (registers, on flags, length, sweep) changes only at accesses and sequencer steps.
 *
 * The book's own description follows.
 *
 * Chapter 14: the sound unit in C.
 *
 * The full machine's APU (lib/gb/apu.js) again, for RV32: the same registers,
 * channels, frame sequencer and mixer, the same order of things at the same T,
 * and the same samples, a stereo pair every 128 T-cycles at T = 128k. Four
 * ways to make the samples, chosen when the file is compiled by APU_STAGE:
 *
 *   1  the JavaScript loop, line for line: find the earliest of the next
 *      sample, the next frame-sequencer step and each channel's next clock,
 *      do what happens then, and again
 *   2  spans: between two steps of the frame sequencer, and between two
 *      writes, nothing changes a channel but its own timer, so the span's
 *      samples are made in one loop that keeps each channel's timer as a
 *      countdown; a channel's output is one of a few levels, made once per
 *      span with its volume, its DAC, NR51 and NR50 folded in, left and
 *      right packed in one word; channels that are off add a constant
 *   3  runs: the sum of the channels changes only where one channel's output
 *      does, so a span is filled a run of equal samples at a time; and a
 *      frame-sequencer step that changes nothing a span reads does not end
 *      the span
 *   4  (the default) the noise as linear algebra: the shift register's next
 *      outputs are its own low bits, and k of its clocks are two table
 *      lookups
 */
#include "gb_apu.h"

#include <stddef.h>

#ifndef GB_APU_STAGE
#define GB_APU_STAGE 4
#endif
#ifndef GB_APU_REBASE
#define GB_APU_REBASE (1u << 30)
#endif
#define APU_STAGE GB_APU_STAGE
#define SAMPLE GB_APU_SAMPLE
#define SEQ GB_APU_SEQ
#define NR52 0x16
#define OUT_MAX GB_APU_OUT_MAX

#define chan gb_apu_chan
typedef gb_apu apu_t;

/* with -DGB_APU_COUNT, what the stages did, for the chapter: spans with samples,
 * runs, samples made a sample at a time (stage 3 on), frame-sequencer steps
 * that ended a span, and quiet ones */
#ifdef GB_APU_COUNT
uint32_t GB_APU_STATS[5];
#define COUNT(i, n) (GB_APU_STATS[i] += (n))
#else
#define COUNT(i, n) ((void)0)
#endif

static const uint8_t BASE[4] = {0x00, 0x05, 0x0a, 0x0f};
static const uint8_t DUTY[4] = {0x80, 0x81, 0xe1, 0x7e};
static const uint8_t NOISE[8] = {8, 16, 32, 48, 64, 80, 96, 112};
static const uint8_t WAVE_SHIFT[4] = {4, 0, 1, 2};
static const uint8_t MASK[0x20] = {
    0x80, 0x3f, 0x00, 0xff, 0xbf, 0xff, 0x3f, 0x00, 0xff, 0xbf, 0x7f,
    0xff, 0x9f, 0xff, 0xbf, 0xff, 0xff, 0x00, 0x00, 0xbf, 0x00, 0x00,
    0x70, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff};

/* ------------------------------------------------------------ the channels */
static uint32_t freq(const apu_t *a, int i) {
  return ((a->r[BASE[i] + 4] & 7u) << 8) | a->r[BASE[i] + 3];
}
static uint32_t period(const apu_t *a, int i) {
  if (i == 3) {
    uint32_t v = a->r[0x12];
    return (uint32_t)NOISE[v & 7] << (v >> 4);
  }
  return (2048 - freq(a, i)) * (i == 2 ? 2u : 4u);
}
static uint32_t dac(const apu_t *a, int i) {
  return i == 2 ? a->r[0x0a] & 0x80 : a->r[BASE[i] + 2] & 0xf8;
}
static uint32_t lfsr_step(uint32_t l, uint32_t narrow) {
  uint32_t x = (l ^ (l >> 1)) & 1;
  l = (l >> 1) | (x << 14);
  if (narrow) l = (l & ~0x40u) | (x << 6);
  return l;
}
/* m clocks of the shift register at once, m <= 14 (m <= 6 if narrow): the
 * feedback of clock j is bits j and j + 1 of the register as it is now */
static uint32_t lfsr_jump(uint32_t l, uint32_t m, uint32_t narrow) {
  uint32_t mask = (1u << m) - 1, f = (l ^ (l >> 1)) & mask;
  l = (l >> m) | (f << (15 - m));
  if (narrow) l = (l & ~(mask << (7 - m))) | (f << (7 - m));
  return l;
}
static uint32_t lfsr_clocks(uint32_t l, uint32_t n, uint32_t narrow) {
  uint32_t most = narrow ? 6 : 14;
  for (; n > most; n -= most) l = lfsr_jump(l, most, narrow);
  return n ? lfsr_jump(l, n, narrow) : l;
}
static uint32_t sweep_next(const apu_t *a) {
  uint32_t d = a->shadow >> (a->r[0] & 7);
  return a->r[0] & 8 ? a->shadow - d : a->shadow + d;
}
static void trigger(apu_t *a, int i, uint32_t T) {
  struct chan *c = &a->ch[i];
  c->on = 1;
  if (!c->len) c->len = i == 2 ? 256 : 64;
  c->next = T + period(a, i);
  if (i == 2)
    c->pos = 0;
  else {
    uint32_t e = a->r[BASE[i] + 2];
    c->vol = e >> 4;
    c->up = (e >> 3) & 1;
    c->pace = e & 7;
    c->env = c->pace;
  }
  if (i == 3) a->lfsr = 0x7fff;
  if (i == 0) {
    uint32_t pace = (a->r[0] >> 4) & 7, shift = a->r[0] & 7;
    a->shadow = freq(a, 0);
    a->sweep_t = pace ? pace : 8;
    a->sweep_on = pace || shift;
    if (shift && sweep_next(a) > 2047) c->on = 0;
  }
  if (!dac(a, i)) c->on = 0;
}

/* ------------------------------------------------------ the frame sequencer */
/* (the book's sequence(), its sweep part taken out so that seq_lazy can share it) */
static inline void sweep_clock(apu_t *a) {
  struct chan *c = &a->ch[0];
  uint32_t pace = (a->r[0] >> 4) & 7;
  if (c->on && --a->sweep_t == 0) {
    a->sweep_t = pace ? pace : 8;
    if (a->sweep_on && pace) {
      uint32_t n = sweep_next(a);
      if (n > 2047)
        c->on = 0;
      else if (a->r[0] & 7) {
        a->shadow = n;
        a->r[0x03] = n & 0xff;
        a->r[0x04] = (a->r[0x04] & 0xf8) | (n >> 8);
        if (sweep_next(a) > 2047) c->on = 0;
      }
    }
  }
}
static void sequence(apu_t *a) {
  uint32_t s = a->step;
  if (!(s & 1))
    for (int i = 0; i < 4; i++) {
      struct chan *c = &a->ch[i];
      if (a->r[BASE[i] + 4] & 0x40 && c->len > 0 && --c->len == 0) c->on = 0;
    }
  if (s == 2 || s == 6) sweep_clock(a);
  if (s == 7)
    for (int i = 0; i < 4; i++) {
      struct chan *c = &a->ch[i];
      if (i == 2 || !c->on || !c->pace || --c->env > 0) continue;
      c->env = c->pace;
      if (c->up && c->vol < 15)
        c->vol++;
      else if (!c->up && c->vol > 0)
        c->vol--;
    }
  a->step = (s + 1) & 7;
}

/* ------------------------------------------------- the samples, one by one */
#if APU_STAGE == 1
static uint32_t digital(const apu_t *a, int i) {
  const struct chan *c = &a->ch[i];
  if (!c->on) return 0;
  if (i < 2) return ((DUTY[a->r[BASE[i] + 1] >> 6] >> c->pos) & 1) * c->vol;
  if (i == 2) return a->buf >> WAVE_SHIFT[(a->r[0x0c] >> 5) & 3];
  return (~a->lfsr & 1) * c->vol;
}
static void clock(apu_t *a, int i, uint32_t t) {
  struct chan *c = &a->ch[i];
  if (i < 2)
    c->pos = (c->pos + 1) & 7;
  else if (i == 2) {
    c->pos = (c->pos + 1) & 31;
    uint32_t b = a->r[0x20 + (c->pos >> 1)];
    a->buf = c->pos & 1 ? b & 15 : b >> 4;
  } else if (a->r[0x12] >> 4 < 14)
    a->lfsr = lfsr_step(a->lfsr, a->r[0x12] & 8);
  c->next = t + period(a, i);
}
static void sample(apu_t *a) {
  uint32_t nr50 = a->r[0x14], nr51 = a->r[0x15];
  int32_t left = 0, right = 0;
  for (int i = 0; i < 4; i++) {
    if (!dac(a, i)) continue;
    int32_t v = 2 * (int32_t)digital(a, i) - 15;
    if (nr51 & (0x10u << i)) left += v;
    if (nr51 & (1u << i)) right += v;
  }
  /* (the caller, catch_up, guarantees room in out[]) */
  left *= (int32_t)(((nr50 >> 4) & 7) + 1);
  right *= (int32_t)((nr50 & 7) + 1);
  a->out[a->n++] = (uint16_t)left | (uint32_t)(uint16_t)right << 16;
}
static void advance(apu_t *a, uint32_t T) {
  for (;;) {
    uint32_t t = a->sample_at < a->seq_at ? a->sample_at : a->seq_at;
    for (int i = 0; i < 4; i++)
      if (a->ch[i].on && a->ch[i].next < t) t = a->ch[i].next;
    if (t >= T) break;
    if (a->seq_at == t) {
      if (a->r[NR52]) sequence(a);
      a->seq_at += SEQ;
    }
    for (int i = 0; i < 4; i++)
      if (a->ch[i].on && a->ch[i].next == t) clock(a, i, t);
    if (a->sample_at == t) {
      if (!a->mute) sample(a);
      a->sample_at += SAMPLE;
    }
  }
  if (T > a->now) a->now = T;
}

#else
/* ---------------------------------------------------- the samples in spans */
/* a channel's timer clocked until just before `end`: its clocks in time order
 * are what clock() does in the reference */
static void clocks_to(apu_t *a, int i, uint32_t end) {
  struct chan *c = &a->ch[i];
  if (!c->on || c->next >= end) return;
  uint32_t p = period(a, i), n = (end - 1 - c->next) / p + 1;
  if (i < 2)
    c->pos = (c->pos + n) & 7;
  else if (i == 2) {
    c->pos = (c->pos + n) & 31;
    uint32_t b = a->r[0x20 + (c->pos >> 1)];
    a->buf = c->pos & 1 ? b & 15 : b >> 4;
  } else if (a->r[0x12] >> 4 < 14)
    a->lfsr = lfsr_clocks(a->lfsr, n, a->r[0x12] & 8);
  c->next += n * p;
}

/* What a span needs: each channel's levels, left and right packed in a word
 * (a channel at level x adds x * its gain, the gain NR50's volume + 1 on each
 * side NR51 sends it to), with its DAC folded in; the constant that the
 * channels that are off add; and which channels are live, on and heard. */
struct levels {
  uint32_t k, live;
  uint32_t l1[2], l2[2], l4[2];
  int32_t g3;
  uint32_t sh3; /* the wave channel's gain, and its output level's shift */
};
static void levels(const apu_t *a, struct levels *v) {
  uint32_t nr50 = a->r[0x14], nr51 = a->r[0x15];
  int32_t gl = ((nr50 >> 4) & 7) + 1, gr = (nr50 & 7) + 1, g[4];
  v->k = 0x80008000u; /* a bias that keeps each half >= 0 */
  v->live = 0;
  for (int i = 0; i < 4; i++) {
    g[i] = ((nr51 >> (4 + i)) & 1 ? gl : 0) + ((nr51 >> i) & 1 ? gr : 0) * 65536;
    if (!dac(a, i)) continue;
    if (!a->ch[i].on || !g[i])
      v->k += (uint32_t)(-15 * g[i]);
    else
      v->live |= 1u << i;
  }
  v->l1[0] = (uint32_t)(-15 * g[0]), v->l1[1] = (uint32_t)((2 * a->ch[0].vol - 15) * g[0]);
  v->l2[0] = (uint32_t)(-15 * g[1]), v->l2[1] = (uint32_t)((2 * a->ch[1].vol - 15) * g[1]);
  v->l4[0] = (uint32_t)((2 * a->ch[3].vol - 15) * g[3]), v->l4[1] = (uint32_t)(-15 * g[3]);
  v->g3 = g[2], v->sh3 = WAVE_SHIFT[(a->r[0x0c] >> 5) & 3];
}
/* the wave channel's level for a sample b from wave RAM */
static inline uint32_t wave_level(const struct levels *v, uint32_t b) {
  return (uint32_t)((2 * (int32_t)(b >> v->sh3) - 15) * v->g3);
}

/* k clocks of the noise's shift register as two lookups: a clock is linear
 * over GF(2), so k clocks of a register are k clocks of its low byte xor k
 * clocks of its high bits. Made again when k or the width changes. */
static uint16_t JUMP_LO[256], JUMP_HI[128];
static uint32_t jump_k, jump_narrow;
static void jump_tables(uint32_t k, uint32_t narrow) {
  if (k == jump_k && narrow == jump_narrow) return;
  for (uint32_t b = 0; b < 256; b++) JUMP_LO[b] = lfsr_clocks(b, k, narrow);
  for (uint32_t b = 0; b < 128; b++) JUMP_HI[b] = lfsr_clocks(b << 8, k, narrow);
  jump_k = k, jump_narrow = narrow;
}

/* The samples from s to end of the channels in `mask`, one by one, each
 * channel's timer a countdown: stored with the constant k (add 0), or added
 * to what o holds (add 1); then the bias is taken off. From stage 4 the noise
 * is clocked as many times as it must be before a sample at once, by tables
 * when its period divides the sample's. */
static inline void each(apu_t *a, const struct levels *v, uint32_t mask, uint32_t s,
                        uint32_t end, uint32_t *o, int add) {
  const int jumps = APU_STAGE >= 4;
  struct chan *c1 = &a->ch[0], *c2 = &a->ch[1], *c3 = &a->ch[2], *c4 = &a->ch[3];
  uint32_t n1 = c1->next, p1 = period(a, 0), d1 = DUTY[a->r[0x01] >> 6], q1 = c1->pos;
  uint32_t n2 = c2->next, p2 = period(a, 1), d2 = DUTY[a->r[0x06] >> 6], q2 = c2->pos;
  uint32_t n3 = c3->next, p3 = period(a, 2), q3 = c3->pos, b3 = a->buf;
  uint32_t n4 = c4->next, p4 = period(a, 3), x4 = a->lfsr;
  uint32_t narrow = a->r[0x12] & 8, moves = a->r[0x12] >> 4 < 14;
  uint32_t kc = jumps && mask & 8 && moves && SAMPLE % p4 == 0 ? SAMPLE / p4 : 0;
  if (kc) jump_tables(kc, narrow);
  for (; s < end; s += SAMPLE) {
    uint32_t acc = add ? *o : v->k;
    if (mask & 1) {
      while (n1 <= s) q1 = (q1 + 1) & 7, n1 += p1;
      acc += v->l1[(d1 >> q1) & 1];
    }
    if (mask & 2) {
      while (n2 <= s) q2 = (q2 + 1) & 7, n2 += p2;
      acc += v->l2[(d2 >> q2) & 1];
    }
    if (mask & 4) {
      while (n3 <= s) {
        q3 = (q3 + 1) & 31, n3 += p3;
        uint32_t b = a->r[0x20 + (q3 >> 1)];
        b3 = q3 & 1 ? b & 15 : b >> 4;
      }
      acc += wave_level(v, b3);
    }
    if (mask & 8) {
      if (!jumps)
        for (; n4 <= s; n4 += p4)
          if (moves) x4 = lfsr_step(x4, narrow);
      if (jumps && n4 <= s) {
        uint32_t k = (s - n4) / p4 + 1;
        n4 += k * p4;
        if (k == kc)
          x4 = JUMP_LO[x4 & 255] ^ JUMP_HI[x4 >> 8];
        else if (moves)
          x4 = lfsr_clocks(x4, k, narrow);
      }
      acc += v->l4[x4 & 1];
    }
    *o++ = acc ^ 0x80008000u;
  }
  if (mask & 1) c1->next = n1, c1->pos = q1;
  if (mask & 2) c2->next = n2, c2->pos = q2;
  if (mask & 4) c3->next = n3, c3->pos = q3, a->buf = b3;
  if (mask & 8) c4->next = n4, a->lfsr = x4;
}

/* (ours) a span with the sound off: no samples; every channel clocked to `end`, as each stage's span leaves them */
static void span_mute(apu_t *a, uint32_t end) {
  uint32_t s = a->sample_at;
  if (s < end) a->sample_at = s + ((end - 1 - s) / SAMPLE + 1) * SAMPLE;
  for (int i = 0; i < 4; i++) clocks_to(a, i, end);
}

#if APU_STAGE == 2
/* the samples before `end`, and every channel's clocks before it */
static void span(apu_t *a, uint32_t end) {
  uint32_t s = a->sample_at;
  if (s < end) {
    struct levels v;
    levels(a, &v);
    uint32_t count = (end - 1 - s) / SAMPLE + 1;
    /* (the caller, catch_up, guarantees room in out[]) */
    each(a, &v, v.live, s, end, &a->out[a->n], 0);
    COUNT(0, 1);
    a->n += count;
    a->sample_at = s + count * SAMPLE;
  }
  for (int i = 0; i < 4; i++) clocks_to(a, i, end);
}

#else
/* ----------------------------------------------------- the samples in runs */
/* FLIP[d][q]: from step q of duty d, the clocks until the output changes;
 * HIGH[d]: how many of the eight steps are high, all of them in one run */
static uint8_t FLIP[4][8];
static const uint8_t HIGH[4] = {1, 2, 4, 6};
static void flips(void) {
  for (int d = 0; d < 4; d++)
    for (int q = 0; q < 8; q++) {
      int m = 1;
      while (((DUTY[d] >> ((q + m) & 7)) & 1) == ((DUTY[d] >> q) & 1)) m++;
      FLIP[d][q] = m;
    }
}
/* the noise's next outputs are its register's low bits: the clocks until the
 * output changes, or as many as are known if it does not change within them */
static uint32_t noise_run(uint32_t l, uint32_t narrow) {
  uint32_t y = (l ^ (l >> 1)) & (narrow ? 0x3f : 0x3fff);
  return y ? (uint32_t)__builtin_ctz(y) + 1 : narrow ? 6 : 14;
}

/* The samples before `end`, a run at a time. Between two changes of any
 * channel's output the sum is the same, and its samples are stored with no
 * look at the channels. A pulse's output changes twice a duty cycle, at times
 * a run of high steps and a run of low steps apart; the wave channel's at
 * most once a clock; the noise's where its register's low bits say. A channel
 * whose timer clocks more often than samples are taken is added afterwards,
 * a sample at a time. The channels' own state is left for clocks_to to bring
 * to `end`, except the noise's register, which the runs have clocked. */
#define NEVER 0xffffffffu
static void span(apu_t *a, uint32_t end) {
  uint32_t s = a->sample_at;
  if (s < end) {
    struct levels v;
    levels(a, &v);
    uint32_t count = (end - 1 - s) / SAMPLE + 1;
    /* (the caller, catch_up, guarantees room in out[]) */
    uint32_t *o = &a->out[a->n], *o0 = o, s0 = s;
    a->n += count;
    a->sample_at = s + count * SAMPLE;
    COUNT(0, 1);
    uint32_t fast = 0;
    for (int i = 0; i < 4; i++)
      if (v.live >> i & 1 && period(a, i) < SAMPLE) fast |= 1u << i;
    uint32_t slow = v.live & ~fast, mix = v.k, x = fast ? 0 : 0x80008000u;
    /* each pulse: the time of its next change, the level it adds then (the
     * sign flips at each change), the run after that change, and the xor of
     * the two runs, which turns one into the other */
    uint32_t t1 = NEVER, d1 = 0, r1 = 0, f1 = 0, t2 = NEVER, d2 = 0, r2 = 0, f2 = 0;
    for (int i = 0; i < 2; i++) {
      if (!(slow >> i & 1)) continue;
      const struct chan *c = &a->ch[i];
      const uint32_t *l = i ? v.l2 : v.l1;
      uint32_t e = a->r[BASE[i] + 1] >> 6, p = period(a, i), on = (DUTY[e] >> c->pos) & 1;
      uint32_t hi = HIGH[e] * p, lo = (8 - HIGH[e]) * p;
      uint32_t t = c->next + (FLIP[e][c->pos] - 1) * p, d = on ? l[0] - l[1] : l[1] - l[0];
      mix += l[on];
      if (i) t2 = t, d2 = d, r2 = on ? lo : hi, f2 = hi ^ lo;
      else t1 = t, d1 = d, r1 = on ? lo : hi, f1 = hi ^ lo;
    }
    /* the wave: its step, and the level it adds */
    uint32_t t3 = NEVER, q3 = a->ch[2].pos, p3 = period(a, 2), w3 = 0;
    if (slow & 4) w3 = wave_level(&v, a->buf), t3 = a->ch[2].next, mix += w3;
    /* the noise: its register, its next clock, and the clocks to its next
     * change, kept as the runs go */
    uint32_t t4 = NEVER, x4 = a->lfsr, n4 = a->ch[3].next, p4 = period(a, 3), m4 = 0;
    uint32_t narrow = a->r[0x12] & 8, moves = a->r[0x12] >> 4 < 14;
    if (slow & 8) {
      mix += v.l4[x4 & 1];
#if APU_STAGE >= 4
      if (moves) m4 = noise_run(x4, narrow), t4 = n4 + (m4 - 1) * p4;
#else
      t4 = n4;
#endif
    }
    for (;;) {
      uint32_t t = end;
      if (t1 < t) t = t1;
      if (t2 < t) t = t2;
      if (t3 < t) t = t3;
      if (t4 < t) t = t4;
      if (t > s) {
        COUNT(1, 1);
        uint32_t *e = o + (t - s + SAMPLE - 1) / SAMPLE, y = mix ^ x;
        s += (uint32_t)(e - o) * SAMPLE;
        for (; o + 4 <= e; o += 4) o[0] = y, o[1] = y, o[2] = y, o[3] = y;
        while (o < e) *o++ = y;
      }
      if (t == end) break;
      if (t1 == t) mix += d1, d1 = -d1, t1 += r1, r1 ^= f1;
      if (t2 == t) mix += d2, d2 = -d2, t2 += r2, r2 ^= f2;
      if (t3 == t) {
        q3 = (q3 + 1) & 31, t3 += p3;
        uint32_t b = a->r[0x20 + (q3 >> 1)], w = wave_level(&v, q3 & 1 ? b & 15 : b >> 4);
        mix += w - w3, w3 = w;
      }
      if (t4 == t) {
        uint32_t was = v.l4[x4 & 1];
#if APU_STAGE >= 4
        x4 = lfsr_jump(x4, m4, narrow), n4 = t + p4;
        m4 = noise_run(x4, narrow), t4 = n4 + (m4 - 1) * p4;
#else
        if (moves) x4 = lfsr_step(x4, narrow);
        n4 = t4 = t + p4;
#endif
        mix += v.l4[x4 & 1] - was;
      }
    }
    if (slow & 8) a->lfsr = x4, a->ch[3].next = n4;
    if (fast) each(a, &v, fast, s0, end, o0, 1), COUNT(2, count);
  }
  for (int i = 0; i < 4; i++) clocks_to(a, i, end);
}
#endif

#if APU_STAGE == 2
#define quiet(a) 0
#else
/* Whether the next frame-sequencer step changes nothing a span reads: no
 * length counter ends a channel, no sweep runs, no envelope moves a volume. A
 * quiet step is taken where the span it falls in begins, and does not end it. */
static int quiet(const apu_t *a) {
  uint32_t s = a->step;
  if (!a->r[NR52]) return 1;
  if (!(s & 1))
    for (int i = 0; i < 4; i++)
      if (a->ch[i].on && a->r[BASE[i] + 4] & 0x40 && a->ch[i].len == 1) return 0;
  if ((s == 2 || s == 6) && a->ch[0].on && a->sweep_t == 1) return 0;
  if (s == 7)
    for (int i = 0; i < 4; i++) {
      const struct chan *c = &a->ch[i];
      if (i != 2 && c->on && c->pace && c->env == 1 && (c->up ? c->vol < 15 : c->vol > 0))
        return 0;
    }
  return 1;
}
#endif

static void advance(apu_t *a, uint32_t T) {
  for (;;) {
    while (a->seq_at < T && quiet(a)) {
      if (a->r[NR52]) sequence(a);
      a->seq_at += SEQ;
      COUNT(4, 1);
    }
    uint32_t end = a->seq_at < T ? a->seq_at : T;
    if (a->mute) span_mute(a, end); /* (ours) */
    else span(a, end);
    if (end == T) break;
    COUNT(3, 1);
    if (a->r[NR52]) sequence(a);
    a->seq_at += SEQ;
  }
  if (T > a->now) a->now = T;
}
#endif

/* ------------------------------------------------- (ours) time and the buffer */
/* (GBRV-008) n frame-sequencer steps of a LAZY unit with the sound on: sequence() without the envelopes, which only
 * shape samples. No register changes during the steps (the sweep writes NR13 and NR14's low bits, not the length
 * enable), so the length counters that run are found once; when none runs and channel 1 is off (so its sweep is
 * idle), a step changes nothing but the step counter. */
static void seq_lazy(apu_t *a, uint32_t n) {
  uint32_t lm = 0, s = a->step;
  for (int i = 0; i < 4; i++)
    if (a->r[BASE[i] + 4] & 0x40 && a->ch[i].len > 0) lm |= 1u << i;
  if (!lm && !a->ch[0].on) {
    a->step = (s + n) & 7;
    return;
  }
  for (; n; n--, s = (s + 1) & 7) {
    if (!(s & 1))
      for (uint32_t m = lm; m; m &= m - 1) {
        int i = __builtin_ctz(m);
        if (--a->ch[i].len == 0) a->ch[i].on = 0, lm &= ~(1u << i);
      }
    if ((s == 2 || s == 6) && a->ch[0].on) sweep_clock(a);
  }
  a->step = s;
}

/* (GBRV-008) a LAZY unit brought to T: the frame sequencer's steps before T, as advance() takes them, and no spans */
static void seq_to(apu_t *a, uint32_t T) {
  if (a->seq_at < T) {
    uint32_t n = (T - 1 - a->seq_at) / SEQ + 1;
    a->seq_at += n * SEQ;
    if (a->r[NR52]) seq_lazy(a, n);
  }
  if (T > a->now) a->now = T;
}

/* advance(T) in pieces that fit out[]: when a piece fills it, the buffer's samples are dropped (nobody took them) */
static void catch_up(apu_t *a, uint32_t T) {
  if (a->mute == GB_APU_LAZY) {
    seq_to(a, T);
    return;
  }
  for (;;) {
    uint32_t room = OUT_MAX - a->n;
    uint32_t need = (a->mute || T <= a->sample_at) ? 0 : (T - 1 - a->sample_at) / SAMPLE + 1;
    if (need <= room) {
      advance(a, T);
      return;
    }
    if (room) advance(a, a->sample_at + room * SAMPLE); /* exactly `room` samples */
    a->dropped += a->n;
    a->n = 0;
  }
}

/* the unit's time for a runtime time. Callers never go back in time (the book's contract); if one did, after a
 * rebase its time would wrap to about 2^32 and the unit would run for an hour of samples: it is taken as "now". */
static inline uint32_t unit_time(const apu_t *a, uint32_t cyc) {
  uint32_t T = cyc - a->base;
  return (int32_t)(T - a->now) < 0 ? a->now : T;
}

/* ----------------------------------------------------------------- the bus */
static void power_up(apu_t *a, uint32_t first_seq) {
  uint8_t mute = a->mute;
  for (unsigned i = 0; i < offsetof(apu_t, out); i++) ((uint8_t *)a)[i] = 0; /* (ours) not the sample buffer */
  a->mute = mute; /* (ours) a reset keeps the user's sound setting */
  a->seq_at = first_seq; /* (ours) the book: SEQ */
  a->sweep_t = 8;
  a->lfsr = 0x7fff;
  /* the state the boot ROM leaves: on, channel 1 on, its beep faded out */
  a->r[NR52] = 0x80, a->r[0x01] = 0x80, a->r[0x02] = 0xf3, a->r[0x03] = 0xc1;
  a->r[0x04] = 0x07, a->r[0x14] = 0x77, a->r[0x15] = 0xf3;
  a->ch[0].on = 1;
  a->ch[0].next = period(a, 0);
}

void gb_apu_reset(gb_apu *a, uint32_t first_seq) {
#if APU_STAGE >= 3
  static int flipped;
  if (!flipped) flips(), flipped = 1;
#endif
  power_up(a, first_seq); /* unit time = runtime time - base, and base is 0: gb_reset starts the runtime at 0 */
}

uint8_t gb_apu_read(gb_apu *a, uint32_t cyc, uint16_t addr) {
  uint32_t T = unit_time(a, cyc);
  uint32_t i = addr - 0xff10u;
  if (i >= 0x20) return a->r[i];
  if (i == NR52) {
    if (a->mute == GB_APU_NONE) return (uint8_t)(0x70 | a->r[NR52]); /* (GBRV-008) a measurement: no unit */
    if (a->log) gb_apu_log_put(a->log, cyc, GB_APU_EV_READ, 0);
    catch_up(a, T);
    uint32_t v = 0x70 | a->r[NR52];
    for (int k = 0; k < 4; k++)
      if (a->ch[k].on) v |= 1u << k;
    return (uint8_t)v;
  }
  return (uint8_t)(a->r[i] | MASK[i]);
}

void gb_apu_write(gb_apu *a, uint32_t cyc, uint16_t addr, uint8_t v) {
  uint32_t T = unit_time(a, cyc);
  uint32_t i = addr - 0xff10u;
  if (a->mute == GB_APU_NONE) { /* (GBRV-008) a measurement: no unit, the register stored */
    a->r[i] = i == NR52 ? v & 0x80 : v;
    return;
  }
  if (a->log) gb_apu_log_put(a->log, cyc, i, v);
  catch_up(a, T);
  if (i >= 0x20) {
    a->r[i] = v;
    return;
  }
  if (i == NR52) {
    if (a->r[NR52] && !(v & 0x80)) {
      for (int k = 0; k <= NR52; k++) a->r[k] = 0;
      for (int k = 0; k < 4; k++) a->ch[k].on = 0;
    } else if (!a->r[NR52] && v & 0x80) {
      a->r[NR52] = 0x80;
      a->step = 0;
      a->ch[0].pos = a->ch[1].pos = 0;
      a->buf = 0;
    }
    return;
  }
  if (i > NR52) return;
  if (a->r[NR52]) a->r[i] = v;
  switch (i) {
  case 0x01: case 0x06: case 0x10:
    a->ch[i / 5].len = 64 - (v & 63);
    break;
  case 0x0b:
    a->ch[2].len = 256 - v;
    break;
  case 0x02: case 0x07: case 0x11: case 0x0a:
    if (a->r[NR52] && !dac(a, i / 5)) a->ch[i / 5].on = 0;
    break;
  case 0x04: case 0x09: case 0x0e: case 0x13:
    if (a->r[NR52] && v & 0x80) trigger(a, i / 5, T);
    break;
  }
}

/* a write to DIV at T: a frame-sequencer step if DIV's bit 4 was set */
void gb_apu_div(gb_apu *a, uint32_t cyc) {
  if (a->mute == GB_APU_NONE) return;
  uint32_t T = unit_time(a, cyc);
  if (a->log) gb_apu_log_put(a->log, cyc, GB_APU_EV_DIV, 0);
  catch_up(a, T);
  uint32_t d = a->seq_at - T;
  if (d >= 1 && d <= SEQ / 2 && a->r[NR52]) sequence(a);
  a->seq_at = T + SEQ;
}

void gb_apu_run(gb_apu *a, uint32_t cyc) {
  if (a->log) gb_apu_log_put(a->log, cyc, GB_APU_EV_RUN, a->log->run_v);
  uint32_t T = unit_time(a, cyc);
  if (a->mute >= GB_APU_LAZY) {
    if (a->mute == GB_APU_NONE) return;
    /* (GBRV-008) nothing to make: the sequencer runs at the next access, unless it fell 32 steps behind (so that no
     * single access pays for minutes of steps) or the rebase is due (it moves seq_at, which must be current) */
    if (T < GB_APU_REBASE && (int32_t)(T - a->seq_at) < (int32_t)(32 * SEQ)) return;
    seq_to(a, T);
  } else {
    catch_up(a, T);
  }
  if (a->now >= GB_APU_REBASE) { /* (ours) keep unit times far below 2^32: move time 0 forward */
    uint32_t d = a->now & ~(SAMPLE - 1);
    a->base += d, a->now -= d, a->seq_at -= d, a->sample_at -= d;
    for (int i = 0; i < 4; i++) a->ch[i].next -= d; /* read only while a channel is on */
  }
}

int gb_apu_apply(gb_apu *a, const gb_apu_ev *e) {
  uint32_t op = e->opv & 0xff, v = (e->opv >> 8) & 0xff;
  if (op < 0x30) gb_apu_write(a, e->cyc, (uint16_t)(0xff10 + op), (uint8_t)v);
  else if (op == GB_APU_EV_DIV) gb_apu_div(a, e->cyc);
  else if (op == GB_APU_EV_READ) (void)gb_apu_read(a, e->cyc, 0xff26);
  else if (op == GB_APU_EV_RUN) { gb_apu_run(a, e->cyc); return 1; }
  else if (op == GB_APU_EV_RESET) gb_apu_reset(a, e->cyc);
  else if (op == GB_APU_EV_MUTE) a->mute = (uint8_t)v;
  return 0;
}

uint32_t gb_apu_hash(uint32_t h, const uint32_t *s, uint32_t n) {
  /* h: GB_APU_HASH0, or the hash of the samples before these */
  for (uint32_t i = 0; i < n; i++)
    for (int k = 0; k < 32; k += 8) h = (h ^ ((s[i] >> k) & 0xff)) * 16777619u;
  return h;
}
