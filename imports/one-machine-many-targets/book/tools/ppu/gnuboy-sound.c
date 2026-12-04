/* gnuboy's sound module, compiled out: the registers are stored, nothing is
 * mixed. Included after gnuboy's own files, in place of its sound.c. */
static gb_snd_t snd;
gb_snd_t *gb_sound_init(void) { return &snd; }
void gb_sound_dirty(void) {}
void gb_sound_reset(bool hard) {
  (void)hard;
  snd.rate = 0;
  snd.cycles = 0;
}
void gb_sound_emulate(void) { snd.cycles = 0; }
void gb_sound_write(byte r, byte b) { GB.ioregs[r] = b; }
