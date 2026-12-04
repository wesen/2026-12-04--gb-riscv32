/* Peanut-GB running the book's games for tools/ppu/others.js. Before this
 * file come DRAW (1 to draw, 0 not), FRAMES, ROM, the cartridge, and KEYS, the
 * buttons held in each frame; and for tools/apu/others.js, SOUND 1, which
 * builds Peanut-GB with minigb_apu, the sound unit its example ships, and
 * makes each frame's samples after the frame. */
#ifndef SOUND
#define SOUND 0
#endif
#define ENABLE_LCD DRAW
#define ENABLE_SOUND SOUND
#define PEANUT_GB_IS_LITTLE_ENDIAN 1
#include "libc.c"
#if SOUND
#define MINIGB_APU_AUDIO_FORMAT_S16SYS
#include "minigb_apu.c"
static struct minigb_apu_ctx apu;
int16_t STREAM[AUDIO_SAMPLES_TOTAL];
uint8_t audio_read(const uint16_t a) { return minigb_apu_audio_read(&apu, a); }
void audio_write(const uint16_t a, const uint8_t v) {
  minigb_apu_audio_write(&apu, a, v);
}
#endif
#include <peanut_gb.h>

static uint8_t CART[0x8000];
uint8_t FB[160 * 144];
static struct gb_s gb;

static uint8_t rom_read(struct gb_s *g, const uint_fast32_t a) {
  return ROM[a];
}
static uint8_t ram_read(struct gb_s *g, const uint_fast32_t a) {
  return CART[a & 0x7fff];
}
static void ram_write(struct gb_s *g, const uint_fast32_t a, const uint8_t v) {
  CART[a & 0x7fff] = v;
}
static void error(struct gb_s *g, const enum gb_error_e e, const uint16_t a) {
  __builtin_trap();
}
#if DRAW
static void line(struct gb_s *g, const uint8_t *px, const uint_fast8_t y) {
  for (int x = 0; x < 160; x++) FB[y * 160 + x] = px[x] & 3;
}
#endif

uint32_t run(void) {
#if SOUND
  minigb_apu_audio_init(&apu);
#endif
  if (gb_init(&gb, rom_read, ram_read, ram_write, error, 0) != GB_INIT_NO_ERROR)
    __builtin_trap();
#if DRAW
  gb_init_lcd(&gb, line);
#endif
  for (int f = 0; f < FRAMES; f++) {
    gb.direct.joypad = (uint8_t)~KEYS[f];
    gb_run_frame(&gb);
#if SOUND
    minigb_apu_audio_callback(&apu, STREAM);
#endif
  }
  return 0;
}
