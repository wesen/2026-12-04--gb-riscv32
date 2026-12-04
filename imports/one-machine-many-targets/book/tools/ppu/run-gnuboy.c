/* gnuboy, as retro-go ships it, running the book's games for
 * tools/ppu/others.js, with its sound module swapped for gnuboy-sound.c.
 * Before this file come DRAW (1 to draw, 0 not), FRAMES, ROM, the cartridge,
 * and KEYS, the buttons held in each frame. */
#include "libc.c"
#include <gnuboy.c>
#include <hw.c>
#include <cpu.c>
#include <lcd.c>
#include "gnuboy-sound.c"

uint8_t FB[160 * 144];
static void video(void *b) { (void)b; }

uint32_t run(void) {
  if (gnuboy_init(32000, GB_AUDIO_MONO_S16, GB_PIXEL_PALETTED, video, 0) < 0)
    __builtin_trap();
  if (gnuboy_load_rom(ROM, sizeof ROM) < 0) __builtin_trap();
  gnuboy_set_framebuffer(FB);
  gnuboy_reset(true);
  for (int f = 0; f < FRAMES; f++) {
    gnuboy_set_pad(KEYS[f]);
    gnuboy_run(DRAW);
  }
  return 0;
}
