/* ppu_span_pie.c: the background and the window sixteen pixels at a time with the ESP32-P4's PIE SIMD
 * instructions (GBRV-001). This is the real-hardware counterpart of the book's modelled ppu_span_vec (Chapter
 * 12.4, runtime/ppu_span.c under GBRV_BOOK_VECTOR_MODEL); it draws exactly what ppu_span_words draws.
 *
 * Sixteen pixels, two tiles, to a 128-bit register q:
 *   esp.vldbc.16.ip   a tile row's two bytes (low plane, high plane) broadcast to all eight halfwords, straight
 *                     from VRAM: byte 2i holds the low plane, byte 2i+1 the high plane
 *   esp.andq          with BITS = {80 80 40 40 20 20 .. 01 01}: pixel i's two bits, in bytes 2i and 2i+1
 *   esp.vcmp.eq.u8    against BITS again: 0xff where the bit is set, 0 where it is not
 *   esp.vunzip.8      two tiles' registers become one of sixteen low-plane masks and one of high-plane masks
 *   esp.andq/xorq     shade = S0 ^ (l & A) ^ (h & B) ^ (l & h & C), A = S0^S1, B = S0^S2, C = S0^S1^S2^S3,
 *                     the palette's constants broadcast once per span (esp.vldbc.8.ip); the terms in C and S0
 *                     are left out when they are zero (BGP 0xe4, the usual palette, needs neither)
 *   esp.src.q.qup     the fine scroll: 16 bytes from byte SAR_BYTES on of {previous, current}, then
 *                     previous = current (esp.movx.w.sar.bytes sets the shift once per row)
 *   esp.vst.128.ip    sixteen pixels into the frame buffer
 * A span's first and last 16-pixel blocks may stick out of it; the bytes outside the span are saved before and
 * put back after. The line's sprites are chosen with PIE too (choose_sprites_pie: OAM's forty y bytes gathered
 * and range-tested sixteen at a time) and drawn by ppu_span_words's own sprite pass (ppu_span_sprites).
 *
 * Measured on the board (console "pie bench", ESP32-P4 rev 1.3 at 360 MHz): an ALU operation (andq, vcmp,
 * vunzip, src.q) takes about 2.5 cycles whether or not it depends on the one before, vld.128/vldbc.16 about 3.3,
 * vst.128 2.0, and scalar instructions do not overlap with them; so the kernel is costed by its operation count.
 *
 * Registers: q0 = S0, q1 = A, q2 = B, q4 = BITS (or a temporary when C is used), q5-q7 work. q3 is never used:
 * ESP-IDF 5.4.2's lazy PIE context switch (freertos/.../riscv/portasm.S, pie_save_regs) saves q0-q2 and q4-q7
 * but not q3. PIE may not be used from interrupts; only the emulator task uses it here.
 * Alignment: esp.vld.128/esp.vst.128 need 16-byte addresses (struct ppu's fb is aligned(16) and a line is
 * 160 = 10 x 16 bytes; BITS is aligned); esp.vldbc.16 needs 2 (tile rows are at even offsets in VRAM). A struct
 * whose fb is not 16-byte aligned is drawn by ppu_span_words instead.
 *
 * Built only for the ESP32-P4 (firmware/main/CMakeLists.txt, which defines GBRV_PIE). The ticket script
 * scripts/08-pie-span-host-check.c compiles this same file on the host with PIE_EMULATE and the operations
 * emulated in C, and checks it against ppu_span_words there; ppu_span_pie_selftest checks it on the board.
 */
#include "ppu_span.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef PIE_EMULATE
#define PIE_R3(op, d, a, b) __asm__ volatile(op " q" #d ", q" #a ", q" #b)
#define PIE_AND(d, a, b) PIE_R3("esp.andq", d, a, b)
#define PIE_OR(d, a, b) PIE_R3("esp.orq", d, a, b)
#define PIE_XOR(d, a, b) PIE_R3("esp.xorq", d, a, b)
#define PIE_CMPEQ(d, a, b) PIE_R3("esp.vcmp.eq.u8", d, a, b)
#define PIE_CMPGT(d, a, b) PIE_R3("esp.vcmp.gt.u8", d, a, b)
#define PIE_CMPLT(d, a, b) PIE_R3("esp.vcmp.lt.u8", d, a, b)
#define PIE_SRCQUP(d, a, b) PIE_R3("esp.src.q.qup", d, a, b)
#define PIE_UNZIP(a, b) __asm__ volatile("esp.vunzip.8 q" #a ", q" #b)
/* PIE's address operand must be one of x8-x15 or x24-x31, a class GCC's constraints cannot name, so each
 * memory operation binds its pointer to a register of that class (t3-t6 are caller-saved temporaries) */
#define PIE_MEM(insn, q, ptr, reg)                                                                           \
  do {                                                                                                       \
    register const void *pr_ __asm__(reg) = (ptr);                                                            \
    __asm__ volatile(insn " q" #q ", %0, 0" ::"r"(pr_) : "memory");                                          \
  } while (0)
#define PIE_LD(q, ptr) PIE_MEM("esp.vld.128.ip", q, ptr, "t6")
#define PIE_ST(q, ptr) PIE_MEM("esp.vst.128.ip", q, ptr, "t5")
#define PIE_BC8(q, ptr) PIE_MEM("esp.vldbc.8.ip", q, ptr, "t6")
#define PIE_BC16A(q, ptr) PIE_MEM("esp.vldbc.16.ip", q, ptr, "t3")
#define PIE_BC16B(q, ptr) PIE_MEM("esp.vldbc.16.ip", q, ptr, "t4")
#define PIE_SAR(n)                                                                                           \
  do {                                                                                                       \
    register unsigned sr_ __asm__("t6") = (n);                                                                \
    __asm__ volatile("esp.movx.w.sar.bytes %0" ::"r"(sr_));                                                  \
  } while (0)
#endif
#ifndef PIE_BC16A
#define PIE_BC16A PIE_BC16
#define PIE_BC16B PIE_BC16
#endif

#ifdef PIE_EMULATE
#include <time.h>
static uint32_t cycles(void) { return (uint32_t)clock(); }
#else
#include "esp_cpu.h"
static uint32_t cycles(void) { return (uint32_t)esp_cpu_get_cycle_count(); }
#endif

#define W PPU_W
#define ALWAYS_INLINE static inline __attribute__((always_inline))

/* pixel i's bit in both of its bytes, leftmost pixel first */
static const uint8_t BITS[16] __attribute__((aligned(16))) = {0x80, 0x80, 0x40, 0x40, 0x20, 0x20, 0x10, 0x10,
                                                              0x08, 0x08, 0x04, 0x04, 0x02, 0x02, 0x01, 0x01};

/* q5 = the shades of the sixteen pixels of tile rows ra and rb (kc[3] = C, used when useC) */
ALWAYS_INLINE void shade16(const uint8_t *ra, const uint8_t *rb, const uint8_t *kc, int useC, int useS0) {
  if (useC) PIE_LD(4, BITS);
  PIE_BC16A(5, ra);
  PIE_BC16B(6, rb);
  PIE_AND(5, 5, 4);
  PIE_AND(6, 6, 4);
  PIE_CMPEQ(5, 5, 4);
  PIE_CMPEQ(6, 6, 4);
  PIE_UNZIP(5, 6); /* q5: the sixteen low-plane masks, q6: the high-plane masks */
  if (useC) {
    PIE_BC8(4, kc + 3);
    PIE_AND(4, 4, 5);
    PIE_AND(4, 4, 6);
  }
  PIE_AND(5, 5, 1);
  PIE_AND(6, 6, 2);
  PIE_XOR(5, 5, 6);
  if (useC) PIE_XOR(5, 5, 4);
  if (useS0) PIE_XOR(5, 5, 0);
}

/* pixels x..end-1 of a line (out) from one map row, starting at tile column col, fine pixels into it, the
 * tiles' row rowOff; the same arguments as ppu_span.c's row_words */
ALWAYS_INLINE void row_body(struct ppu *p, uint8_t *out, int x, int end, const uint8_t *map, int col, int fine,
                            int rowOff, const uint8_t *kc, int useC, int useS0) {
  uint8_t lcdc = p->lcdc;
  /* a tile's row: base + (index ^ flip) * 16, for either addressing */
  const uint8_t *base = p->vram + rowOff + (lcdc & 0x10 ? 0 : 0x800);
  unsigned flip = lcdc & 0x10 ? 0 : 0x80;
  /* blocks of 16 from first; the stream of shades starts two tiles before the tile at x, or at it, so that
   * block j is bytes s&15.. of the stream's vectors j-1 and j */
  int first = x & ~15, s = fine - (x & 15) + 16, last = (end + 15) & ~15;
  int nb = (last - first) >> 4, nh = x - first, nt = last - end;
  uint8_t head[16], tail[16];
  for (int i = 0; i < nh; i++) head[i] = out[first + i];
  for (int i = 0; i < nt; i++) tail[i] = out[end + i];
  PIE_SAR(s & 15);
  if (!useC) PIE_LD(4, BITS);
  col = (col - 2 + 2 * (s >> 4)) & 31;
  shade16(base + ((map[col] ^ flip) << 4), base + ((map[(col + 1) & 31] ^ flip) << 4), kc, useC, useS0);
  PIE_OR(7, 5, 5);
  uint8_t *dst = out + first;
  for (int j = 0; j < nb; j++, dst += 16) {
    col = (col + 2) & 31;
    shade16(base + ((map[col] ^ flip) << 4), base + ((map[(col + 1) & 31] ^ flip) << 4), kc, useC, useS0);
    PIE_SRCQUP(6, 7, 5); /* q6: the block's sixteen shades; q7 = q5 */
    PIE_ST(6, dst);
  }
  for (int i = 0; i < nh; i++) out[first + i] = head[i];
  for (int i = 0; i < nt; i++) out[end + i] = tail[i];
}

static void row_pie(struct ppu *p, uint8_t *out, int x, int end, const uint8_t *map, int col, int fine,
                    int rowOff, const uint8_t *kc) {
  if (kc[3]) {
    if (kc[0]) row_body(p, out, x, end, map, col, fine, rowOff, kc, 1, 1);
    else row_body(p, out, x, end, map, col, fine, rowOff, kc, 1, 0);
  } else {
    if (kc[0]) row_body(p, out, x, end, map, col, fine, rowOff, kc, 0, 1);
    else row_body(p, out, x, end, map, col, fine, rowOff, kc, 0, 0);
  }
}

/* the sprites on line y, as ppu_span.c's choose_sprites picks them (the first ten in OAM order that cover the
 * line, then smaller x first, OAM order kept between equal x), but with the forty y tests done sixteen at a time:
 * the y bytes, every fourth byte of OAM, gathered by two rounds of esp.vunzip.8, then sy <= y < sy + tall, i.e.
 * y + 16 - tall < oam_y < y + 17 (no byte wraps: y + 17 <= 160), with esp.vcmp.gt.u8 and esp.vcmp.lt.u8. The
 * third group's last 32 bytes lie past OAM in struct ppu and are ignored. Uses q0, q1, q4-q7. */
static void choose_sprites_pie(struct ppu *p, int y) {
  if (p->lineOf == y) return;
  int tall = p->lcdc & 0x04 ? 16 : 8, n = 0;
  uint8_t k[2] = {(uint8_t)(y + 16 - tall), (uint8_t)(y + 17)};
  uint8_t hit[48] __attribute__((aligned(16)));
  PIE_BC8(0, k);
  PIE_BC8(1, k + 1);
  for (int g = 0; g < 3; g++) {
    const uint8_t *o = p->oam + 64 * g;
    PIE_LD(4, o);
    PIE_LD(5, o + 16);
    PIE_LD(6, o + 32);
    PIE_LD(7, o + 48);
    PIE_UNZIP(4, 5);
    PIE_UNZIP(6, 7);
    PIE_UNZIP(4, 6); /* q4: the y bytes of entries 16g..16g+15 */
    PIE_CMPGT(5, 4, 0);
    PIE_CMPLT(4, 4, 1);
    PIE_AND(4, 4, 5);
    PIE_ST(4, hit + 16 * g);
  }
  for (int w = 0; w < 10 && n < 10; w++) {
    uint32_t m;
    memcpy(&m, hit + 4 * w, 4);
    for (int i = 4 * w; m && n < 10; i++, m >>= 8) {
      if (!(m & 0xff)) continue;
      struct sprite s = {(int16_t)(p->oam[i * 4 + 1] - 8), (int16_t)(p->oam[i * 4] - 16), p->oam[i * 4 + 2],
                         p->oam[i * 4 + 3]};
      int j = n++;
      while (j > 0 && p->spr[j - 1].x > s.x) {
        p->spr[j] = p->spr[j - 1];
        j--;
      }
      p->spr[j] = s;
    }
  }
  p->nspr = (uint8_t)n;
  p->lineOf = (int16_t)y;
}

void ppu_span_pie(struct ppu *p, int y, int p0, int p1) {
  if (p0 >= p1) return;
  if ((uintptr_t)p->fb & 15) {
    ppu_span_words(p, y, p0, p1);
    return;
  }
  const uint8_t *v = p->vram;
  uint8_t lcdc = p->lcdc;
  uint8_t *out = p->fb + y * W;
  int winOn = (lcdc & 0x21) == 0x21 && y >= p->wy && p->wx <= 166;
  int wx0 = p->wx - 7, wl = winOn ? ppu_window_line(p, y) : 0;
  int x = p0;
  unsigned s0 = p->bgp & 3, s1 = (p->bgp >> 2) & 3, s2 = (p->bgp >> 4) & 3, s3 = (p->bgp >> 6) & 3;
  if (!(lcdc & 1)) {
    for (; x < p1; x++) out[x] = (uint8_t)s0;
  } else {
    /* the palette's constants: S0, A, B, C */
    uint8_t kc[4] = {(uint8_t)s0, (uint8_t)(s0 ^ s1), (uint8_t)(s0 ^ s2), (uint8_t)(s0 ^ s1 ^ s2 ^ s3)};
    if (kc[0]) PIE_BC8(0, kc);
    PIE_BC8(1, kc + 1);
    PIE_BC8(2, kc + 2);
    int bgEnd = winOn ? (wx0 < p0 ? p0 : wx0 > p1 ? p1 : wx0) : p1;
    if (x < bgEnd) {
      int my = (y + p->scy) & 255, mx = (x + p->scx) & 255;
      const uint8_t *map = v + (lcdc & 0x08 ? 0x1c00 : 0x1800) + (my >> 3) * 32;
      row_pie(p, out, x, bgEnd, map, mx >> 3, mx & 7, (my & 7) * 2, kc);
      x = bgEnd;
    }
    if (x < p1) {
      p->wused = 1;
      int mx = x - wx0;
      const uint8_t *map = v + (lcdc & 0x40 ? 0x1c00 : 0x1800) + (wl >> 3) * 32;
      row_pie(p, out, x, p1, map, mx >> 3, mx & 7, (wl & 7) * 2, kc);
    }
  }
  if (lcdc & 0x02) {
    choose_sprites_pie(p, y);
    ppu_span_sprites(p, y, p0, p1, winOn, wl); /* its own choice is then already made for line y */
  }
}

/* ------------------------------------------------------------------ timing (console: pie bench) */

typedef void (*span_fn)(struct ppu *p, int y, int p0, int p1);

static uint32_t time_frames(struct ppu *p, span_fn fn, int frames) {
  uint32_t t0 = cycles();
  for (int f = 0; f < frames; f++) {
    ppu_frame_start(p);
    for (int y = 0; y < PPU_H; y++) fn(p, y, 0, PPU_W);
  }
  return cycles() - t0;
}

/* cycles per operation, 16 in a row, dependent (each uses the one before) or not */
#define X4(...) __VA_ARGS__; __VA_ARGS__; __VA_ARGS__; __VA_ARGS__
#define X16(...) X4(__VA_ARGS__); X4(__VA_ARGS__); X4(__VA_ARGS__); X4(__VA_ARGS__)
#define OPTIME(label, nops, setup, ...)                                                                     \
  do {                                                                                                       \
    setup;                                                                                                   \
    uint32_t t0_ = cycles();                                                                                 \
    for (int i_ = 0; i_ < 64; i_++) { __VA_ARGS__; }                                                         \
    uint32_t t1_ = cycles();                                                                                 \
    printf("#PIEOPS %-30s %.2f cycles/op\n", label, (t1_ - t0_) / (64.0 * (nops)));                       \
  } while (0)

static void time_ops(const struct ppu *p) {
  static uint8_t buf[64] __attribute__((aligned(16)));
  const uint8_t *v = p->vram;
  OPTIME("andq dependent", 16, , X16(PIE_AND(5, 5, 6)));
  OPTIME("andq independent", 16, , X4(PIE_AND(4, 0, 1); PIE_AND(5, 0, 1); PIE_AND(6, 0, 1); PIE_AND(7, 0, 1)));
  OPTIME("vcmp.eq.u8 dependent", 16, , X16(PIE_CMPEQ(5, 5, 6)));
  OPTIME("vunzip.8 dependent", 16, , X16(PIE_UNZIP(5, 6)));
  OPTIME("src.q.qup dependent", 16, PIE_SAR(3), X16(PIE_SRCQUP(6, 7, 5)));
  OPTIME("vld.128", 16, , X16(PIE_LD(5, buf)));
  OPTIME("vldbc.16", 16, , X16(PIE_BC16A(5, v)));
  OPTIME("vst.128", 16, , X16(PIE_ST(5, buf)));
  OPTIME("vldbc.16 + andq on it (pair)", 16, , X16(PIE_BC16A(5, v); PIE_AND(6, 5, 4)));
  OPTIME("vld.128 + andq on it (pair)", 16, , X16(PIE_LD(5, buf); PIE_AND(6, 5, 4)));
  OPTIME("andq + vst.128 of it (pair)", 16, , X16(PIE_AND(5, 6, 4); PIE_ST(5, buf)));
#ifndef PIE_EMULATE
  /* do scalar instructions run while a PIE operation is in flight? */
  OPTIME("2 scalar adds (group)", 16, , X16(__asm__ volatile("addi t0, t0, 1\n addi t1, t1, 1" ::: "t0", "t1")));
  OPTIME("andq + 2 scalar adds (group)", 16, ,
         X16(PIE_AND(5, 6, 4); __asm__ volatile("addi t0, t0, 1\n addi t1, t1, 1" ::: "t0", "t1")));
  OPTIME("andq + 4 scalar adds (group)", 16, ,
         X16(PIE_AND(5, 6, 4); __asm__ volatile("addi t0, t0, 1\n addi t1, t1, 1\n addi t2, t2, 1\n"
                                                "addi a7, a7, 1" ::: "t0", "t1", "t2", "a7")));
  OPTIME("vldbc.16 + 2 scalar adds (group)", 16, ,
         X16(PIE_BC16A(5, v); __asm__ volatile("addi t0, t0, 1\n addi t1, t1, 1" ::: "t0", "t1")));
#endif
}

/* the renderers alone on p's VRAM, OAM and registers: frames of 144 whole-line spans, with the sprites as the
 * registers say and without them; then the sprite choice alone (ppu_span.c's, through ppu_span_sprites with an
 * empty span, and choose_sprites_pie); then the PIE operations one by one. p is put back as it was. */
void ppu_span_pie_bench(struct ppu *p, int frames) {
  struct ppu *keep = malloc(sizeof *keep);
  if (!keep || frames <= 0) {
    free(keep);
    return;
  }
  memcpy(keep, p, sizeof *keep);
  static const struct { const char *name; span_fn fn; } R[] = {{"words", ppu_span_words}, {"pie", ppu_span_pie}};
  for (int spr = 1; spr >= 0; spr--) {
    for (int r = 0; r < 2; r++) {
      p->lcdc = spr ? keep->lcdc : keep->lcdc & ~2;
      p->lineOf = -1;
      time_frames(p, R[r].fn, 1); /* warm the caches */
      uint32_t c = time_frames(p, R[r].fn, frames);
      printf("#PIEBENCH renderer=%s sprites=%s lcdc=%02x cycles/frame=%lu cycles/pixel=%.2f\n", R[r].name,
             spr ? "as-is" : "off", p->lcdc, (unsigned long)(c / (uint32_t)frames),
             c / (double)frames / (PPU_W * PPU_H));
    }
  }
  p->lcdc = keep->lcdc | 0x02;
  for (int r = 0; r < 2; r++) {
    uint32_t t0 = cycles();
    for (int f = 0; f < frames; f++)
      for (int y = 0; y < PPU_H; y++) {
        p->lineOf = -1;
        if (r) choose_sprites_pie(p, y);
        else ppu_span_sprites(p, y, 0, 0, 0, 0);
      }
    uint32_t c = cycles() - t0;
    printf("#PIEBENCH choose_sprites=%s cycles/line=%.1f\n", r ? "pie" : "scalar", c / (double)frames / PPU_H);
  }
  time_ops(p);
  memcpy(p, keep, sizeof *keep);
  free(keep);
}

/* ------------------------------------------------------------------ self-test (console: pie test) */

/* each PIE operation the renderer relies on, against the meaning assumed above; prints what differs */
static int check(const char *what, const uint8_t *got, const uint8_t *want) {
  if (!memcmp(got, want, 16)) return 0;
  printf("pie: %s differs\n  got ", what);
  for (int i = 0; i < 16; i++) printf(" %02x", got[i]);
  printf("\n  want");
  for (int i = 0; i < 16; i++) printf(" %02x", want[i]);
  printf("\n");
  return 1;
}

static int check_ops(void) {
  static uint8_t a[16] __attribute__((aligned(16))), b[16] __attribute__((aligned(16))),
      r[16] __attribute__((aligned(16))), r2[16] __attribute__((aligned(16)));
  uint8_t want[16], want2[16];
  int bad = 0;
  for (int i = 0; i < 16; i++) a[i] = (uint8_t)i, b[i] = (uint8_t)(16 + i);
  /* vldbc.16: a halfword in every lane, little-endian */
  PIE_BC16A(5, a + 6);
  PIE_ST(5, r);
  for (int i = 0; i < 16; i++) want[i] = a[6 + (i & 1)];
  bad += check("esp.vldbc.16.ip", r, want);
  /* vldbc.8 */
  PIE_BC8(5, a + 9);
  PIE_ST(5, r);
  memset(want, 9, 16);
  bad += check("esp.vldbc.8.ip", r, want);
  /* andq, orq, xorq */
  PIE_LD(5, a);
  PIE_LD(6, b);
  PIE_AND(7, 5, 6);
  PIE_ST(7, r);
  for (int i = 0; i < 16; i++) want[i] = a[i] & b[i];
  bad += check("esp.andq", r, want);
  PIE_OR(7, 5, 6);
  PIE_ST(7, r);
  for (int i = 0; i < 16; i++) want[i] = a[i] | b[i];
  bad += check("esp.orq", r, want);
  PIE_XOR(7, 5, 6);
  PIE_ST(7, r);
  for (int i = 0; i < 16; i++) want[i] = a[i] ^ b[i];
  bad += check("esp.xorq", r, want);
  /* vcmp.eq.u8 */
  for (int i = 0; i < 16; i++) r2[i] = (uint8_t)(i % 3 ? i : 99);
  PIE_LD(6, r2);
  PIE_CMPEQ(7, 5, 6);
  PIE_ST(7, r);
  for (int i = 0; i < 16; i++) want[i] = a[i] == r2[i] ? 0xff : 0;
  bad += check("esp.vcmp.eq.u8", r, want);
  /* vcmp.gt.u8, vcmp.lt.u8: unsigned, first operand against second */
  for (int i = 0; i < 16; i++) r2[i] = (uint8_t)(i * 37 + 200);
  PIE_LD(5, a);
  PIE_LD(6, r2);
  PIE_CMPGT(7, 5, 6);
  PIE_ST(7, r);
  for (int i = 0; i < 16; i++) want[i] = a[i] > r2[i] ? 0xff : 0;
  bad += check("esp.vcmp.gt.u8", r, want);
  PIE_CMPLT(7, 5, 6);
  PIE_ST(7, r);
  for (int i = 0; i < 16; i++) want[i] = a[i] < r2[i] ? 0xff : 0;
  bad += check("esp.vcmp.lt.u8", r, want);
  /* vunzip.8: even bytes of {b:a} into the first, odd ones into the second */
  PIE_LD(5, a);
  PIE_LD(6, b);
  PIE_UNZIP(5, 6);
  PIE_ST(5, r);
  PIE_ST(6, r2);
  for (int i = 0; i < 16; i++) want[i] = (uint8_t)(2 * i), want2[i] = (uint8_t)(2 * i + 1);
  bad += check("esp.vunzip.8 (first)", r, want);
  bad += check("esp.vunzip.8 (second)", r2, want2);
  /* src.q.qup: bytes n.. of {b:a}, then a = b; for every shift */
  for (int n = 0; n < 16; n++) {
    char what[40];
    PIE_LD(5, a);
    PIE_LD(6, b);
    PIE_SAR(n);
    PIE_SRCQUP(7, 5, 6);
    PIE_ST(7, r);
    PIE_ST(5, r2);
    for (int i = 0; i < 16; i++) want[i] = (uint8_t)(n + i);
    snprintf(what, sizeof what, "esp.src.q.qup sar=%d", n);
    bad += check(what, r, want);
    snprintf(what, sizeof what, "esp.src.q.qup sar=%d (update)", n);
    bad += check(what, r2, b);
  }
  return bad;
}

static uint32_t rnd_state;
static uint32_t rnd(void) {
  uint32_t x = rnd_state;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  return rnd_state = x;
}

/* random machine state, as two identical copies */
static void random_ppu(struct ppu *a, struct ppu *b) {
  for (int i = 0; i < (int)sizeof a->vram; i++) a->vram[i] = (uint8_t)rnd();
  for (int i = 0; i < (int)sizeof a->oam; i++) a->oam[i] = (uint8_t)rnd();
  /* half the sprites near the screen's lines */
  for (int i = 0; i < 40; i += 2) a->oam[i * 4] = (uint8_t)(rnd() % 160), a->oam[i * 4 + 1] = (uint8_t)(rnd() % 176);
  /* or a crowd: all forty in a band of 24 lines, few distinct x (more than ten to a line, equal x) */
  if (rnd() % 4 == 0) {
    int band = (int)(rnd() % 150);
    for (int i = 0; i < 40; i++)
      a->oam[i * 4] = (uint8_t)(band + rnd() % 24), a->oam[i * 4 + 1] = (uint8_t)(8 * (rnd() % 8) + rnd() % 3);
  }
  for (int i = 0; i < PPU_W * PPU_H; i++) a->fb[i] = (uint8_t)(rnd() & 3);
  a->lcdc = (uint8_t)(rnd() | 0x80);
  a->scy = (uint8_t)rnd(), a->scx = (uint8_t)rnd(), a->bgp = (uint8_t)rnd();
  if (rnd() & 1) a->bgp = 0xe4;
  a->obp0 = (uint8_t)rnd(), a->obp1 = (uint8_t)rnd();
  a->wy = (uint8_t)(rnd() % 150), a->wx = (uint8_t)(rnd() % 176);
  a->lineOf = -1;
  ppu_frame_start(a);
  memcpy(b, a, sizeof *a);
}

/* the same change to a register in both copies, between two spans */
static void poke(struct ppu *a, struct ppu *b) {
  uint8_t v = (uint8_t)rnd();
  switch (rnd() % 6) {
  case 0: a->scx = b->scx = v; break;
  case 1: a->scy = b->scy = v; break;
  case 2: a->bgp = b->bgp = v; break;
  case 3: a->wx = b->wx = (uint8_t)(v % 176); break;
  case 4: a->lcdc = b->lcdc = (uint8_t)(v | 0x80); break;
  default: a->obp0 = b->obp0 = v; break;
  }
}

int ppu_span_pie_selftest(unsigned seed, int n) {
  int bad = check_ops();
  printf("pie: operations %s\n", bad ? "DIFFER" : "ok");
  struct ppu *a = aligned_alloc(16, sizeof(struct ppu)), *b = aligned_alloc(16, sizeof(struct ppu));
  if (!a || !b) {
    printf("pie: no memory for the span test\n");
    free(a);
    free(b);
    return -1;
  }
  rnd_state = seed ? seed : 1;
  int spans = 0, badCases = 0;
  for (int t = 0; t < n; t++) {
    random_ppu(a, b);
    /* a few lines, each cut into spans at random points, registers changed between spans */
    for (int y = (int)(rnd() % 8); y < PPU_H; y += 1 + (int)(rnd() % 40)) {
      int cuts = (int)(rnd() % 5), x = 0;
      while (x < PPU_W) {
        int e = cuts-- > 0 ? x + 1 + (int)(rnd() % 60) : PPU_W;
        if (e > PPU_W) e = PPU_W;
        ppu_span_words(a, y, x, e);
        ppu_span_pie(b, y, x, e);
        spans++;
        if (rnd() % 3 == 0) poke(a, b);
        x = e;
      }
    }
    int same = !memcmp(a->fb, b->fb, sizeof a->fb) && a->wline == b->wline && a->wused == b->wused &&
               a->wlineOf == b->wlineOf && a->lineOf == b->lineOf && a->nspr == b->nspr &&
               !memcmp(a->spr, b->spr, a->nspr * sizeof a->spr[0]);
    if (!same) {
      if (badCases++ < 3) {
        int i = 0;
        while (i < PPU_W * PPU_H && a->fb[i] == b->fb[i]) i++;
        printf("pie: case %d differs: first pixel (%d,%d) words=%d pie=%d; lcdc=%02x scx=%d bgp=%02x wx=%d wy=%d\n",
               t, i % PPU_W, i / PPU_W, i < PPU_W * PPU_H ? a->fb[i] : -1, i < PPU_W * PPU_H ? b->fb[i] : -1,
               a->lcdc, a->scx, a->bgp, a->wx, a->wy);
      }
    }
  }
  printf("pie: %d random cases, %d spans, %d cases differ\n", n, spans, badCases);
  free(a);
  free(b);
  return bad + badCases;
}
