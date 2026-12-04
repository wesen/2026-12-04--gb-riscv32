/* gnuboy, as retro-go ships it, running the book's games for
 * tools/ppu/others.js, with its sound module swapped for gnuboy-sound.c.
 * Before this file come DRAW (1 to draw, 0 not), FRAMES, ROM, the cartridge,
 * and KEYS, the buttons held in each frame; and for tools/apu/others.js,
 * SOUND 1, which keeps gnuboy's own sound.c, mixing stereo at 32,768 samples
 * a second. Its reset works the sample period out in double precision, which
 * this freestanding build has no library for: SOUND replaces that function by
 * the same function with the period worked out in integers. All of gnuboy is
 * one translation unit here, so the tables sound.c includes a second time are
 * renamed. */
#ifndef SOUND
#define SOUND 0
#endif
#include "libc.c"
#include <gnuboy.c>
#include <hw.c>
#include <cpu.c>
#include <lcd.c>
#if SOUND
/* sound.c includes tables.h again, which lcd.c has: its second copy renamed */
#define colorization_palettes colorization_palettes_2
#define dmgwave dmgwave_2
#define cgbwave cgbwave_2
#define sqwave sqwave_2
#define freqtab freqtab_2
#define noise7 noise7_2
#define noise15 noise15_2
#define gb_sound_reset gb_sound_reset_double
#include <sound.c>
#undef gb_sound_reset
void gb_sound_reset(bool hard) {
  memset(&snd, 0, sizeof(snd));
  memcpy(snd.wave, IS_CGB ? cgbwave : dmgwave, 16);
  memcpy(GB.ioregs + 0x30, snd.wave, 16);
  snd.rate = ((1 << 21) + host.audio.samplerate / 2) / host.audio.samplerate;
  GB.audio.pos = 0;
  sound_off();
  R_NR52 = 0xF1;
}
/* what the double-precision original calls; it is never run */
double __floatsidf(int x) { __builtin_trap(); }
double __divdf3(double a, double b) { __builtin_trap(); }
double __adddf3(double a, double b) { __builtin_trap(); }
int __fixdfsi(double x) { __builtin_trap(); }
static int16_t STREAM[2 * 2048];
#else
#include "gnuboy-sound.c"
#endif

uint8_t FB[160 * 144];
static void video(void *b) { (void)b; }

uint32_t run(void) {
#if SOUND
  if (gnuboy_init(32768, GB_AUDIO_STEREO_S16, GB_PIXEL_PALETTED, video, 0) < 0)
    __builtin_trap();
#else
  if (gnuboy_init(32000, GB_AUDIO_MONO_S16, GB_PIXEL_PALETTED, video, 0) < 0)
    __builtin_trap();
#endif
  if (gnuboy_load_rom(ROM, sizeof ROM) < 0) __builtin_trap();
  gnuboy_set_framebuffer(FB);
#if SOUND
  gnuboy_set_soundbuffer(STREAM, sizeof STREAM / sizeof STREAM[0]);
#endif
  gnuboy_reset(true);
  for (int f = 0; f < FRAMES; f++) {
    gnuboy_set_pad(KEYS[f]);
    gnuboy_run(DRAW);
  }
  return 0;
}
