/* sound.h — the PicoCalc's audio output from the ESP32-P4 (GBRV-005 design doc §6-§7).
 *
 * I2S0 in PDM TX, two-line DAC mode: 16-bit stereo PCM from DMA, up-sampled and sigma-delta modulated in hardware,
 * left on GPIO23 (the Pico socket's GP26, PWM_L) and right on GPIO22 (GP27, PWM_R); the mainboard filters, buffers and
 * amplifies it (two AW8010s, enabled by the keyboard controller unless headphones are in). 32,768 samples a second
 * from the APLL: the Game Boy's own rate, so the sound unit's samples are played as they are, with no resampling.
 */
#pragma once
#include <stdint.h>

int sound_init(void);            /* 0 if the channel is ready (and enabled); logs the error otherwise */
int sound_ready(void);           /* sound_init succeeded */
void sound_enable(int on);       /* start or stop the I2S channel (stopped: the pins stay idle, silence) */
int sound_enabled(void);
void sound_set_volume(int v);    /* 0..16: the unit's -480..480 times 4 v (16: +-30,720) */
int sound_volume(void);
/* One frame's samples from the unit (left int16 in the low half of each word, right in the high half), scaled by the
 * volume and handed to the DMA. wait: block while the DMA buffers are full (this paces the emulator by the audio
 * clock); otherwise copy what fits and drop the rest. Returns the samples accepted. */
uint32_t sound_play(const uint32_t *s, uint32_t n, int wait);
void sound_tone(int hz, int ms); /* a square wave, for checking the pins and the amplifiers */

typedef struct {
  uint32_t rate_hz;            /* the rate asked of the driver */
  uint32_t accepted, dropped;  /* samples handed to the DMA, samples dropped (non-waiting writes) */
  uint32_t sent_bufs, buf_frames; /* DMA buffers the hardware finished, samples per buffer */
  uint32_t underruns;          /* times the hardware ran out of written buffers (it then plays zeros) */
  uint32_t write_us_max;       /* the longest a waiting write blocked */
  uint64_t conv_cyc, write_cyc; /* (GBRV-008) cycles of the calling core converting, and in i2s_channel_write (copy,
                                   and waiting for room when the write waits) */
} sound_stats_t;
void sound_get_stats(sound_stats_t *st);
void sound_clear_stats(void);
