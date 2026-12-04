/* sound.c — the PicoCalc's audio output: I2S0 PDM TX, two lines, 32,768 Hz (see sound.h; GBRV-005 design doc §7).
 *
 * Clock (design doc §7.2): the driver makes the PDM bit clock as rate x 64 x (fp / fs) with an integer-only divider
 * from its source. fs must divide fp = 960 exactly (fs = 480: the codec configuration's ratio 2, Fpdm = 128 x Fs), and
 * the default source, the 40 MHz XTAL, cannot reach 32,768 x 128 x 13 x 2 Hz; the APLL can: the driver sets it to
 * 2 x 54,525,952 Hz. bclk_div = 13 as in the DAC defaults.
 *
 * Buffers: 6 DMA buffers of 256 stereo samples (6 KB internal RAM), 47 ms. A waiting write blocks while all are full,
 * which paces the emulator by the audio clock; on_sent counts the buffers the hardware finished (the true rate),
 * on_send_q_ovf the times it found none written (an underrun: with auto_clear it plays zeros). Since GBRV-008 the
 * writer is the snd task on core 0 (snd0.c), and the emulator waits on it; with `sound path 1`, the emulator itself.
 */
#include "sound.h"

#include <string.h>

#include "driver/i2s_pdm.h"
#include "esp_attr.h"
#include "esp_log.h"
#include "esp_timer.h"

static const char *TAG = "sound";
#define RATE 32768
#define PIN_L GPIO_NUM_23 /* Pico GP26, PWM_L */
#define PIN_R GPIO_NUM_22 /* Pico GP27, PWM_R */
#define DMA_BUFS 6
#define DMA_FRAMES 256
#define CHUNK 1100 /* the most samples one call converts at a time (two frames' worth) */

static i2s_chan_handle_t tx;
static int ready, enabled, volume = 8;
static volatile uint32_t sent_bufs, underruns;
static uint32_t accepted, dropped, write_us_max;
static uint64_t conv_cyc, write_cyc; /* (GBRV-008) the calling core's cycles converting, and in i2s_channel_write */
static int16_t pcm[2 * CHUNK]; /* internal RAM: the driver copies it into the DMA buffers */
static inline uint32_t rd_cycle(void) { uint32_t v; __asm__ volatile("csrr %0, mcycle" : "=r"(v)); return v; }

static bool IRAM_ATTR on_sent(i2s_chan_handle_t h, i2s_event_data_t *e, void *u) {
  sent_bufs++;
  return false;
}
static bool IRAM_ATTR on_q_ovf(i2s_chan_handle_t h, i2s_event_data_t *e, void *u) {
  underruns++;
  return false;
}

int sound_init(void) {
  i2s_chan_config_t cc = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  cc.dma_desc_num = DMA_BUFS;
  cc.dma_frame_num = DMA_FRAMES;
  cc.auto_clear = true; /* an underrun plays zeros, not stale buffers */
  esp_err_t err = i2s_new_channel(&cc, &tx, NULL);
  if (err != ESP_OK) { ESP_LOGE(TAG, "i2s_new_channel: %s", esp_err_to_name(err)); return -1; }
  i2s_pdm_tx_config_t pc = {
      .clk_cfg = {.sample_rate_hz = RATE, .clk_src = I2S_CLK_SRC_APLL, .mclk_multiple = I2S_MCLK_MULTIPLE_256,
                  .up_sample_fp = 960, .up_sample_fs = 480, .bclk_div = 13},
      .slot_cfg = I2S_PDM_TX_SLOT_DAC_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
      .gpio_cfg = {.clk = GPIO_NUM_NC, .dout = PIN_L, .dout2 = PIN_R, .invert_flags = {.clk_inv = false}},
  };
  err = i2s_channel_init_pdm_tx_mode(tx, &pc);
  if (err != ESP_OK) {
    ESP_LOGE(TAG, "i2s_channel_init_pdm_tx_mode: %s", esp_err_to_name(err));
    i2s_del_channel(tx);
    tx = NULL;
    return -1;
  }
  const i2s_event_callbacks_t cb = {.on_sent = on_sent, .on_send_q_ovf = on_q_ovf};
  i2s_channel_register_event_callback(tx, &cb, NULL);
  ready = 1;
  sound_enable(1);
  ESP_LOGI(TAG, "I2S0 PDM TX: %d Hz from the APLL, L GPIO%d R GPIO%d, %d x %d samples", RATE, PIN_L, PIN_R, DMA_BUFS,
           DMA_FRAMES);
  return 0;
}

int sound_ready(void) { return ready; }
int sound_enabled(void) { return enabled; }
int sound_volume(void) { return volume; }
void sound_set_volume(int v) { volume = v < 0 ? 0 : v > 16 ? 16 : v; }

void sound_enable(int on) {
  if (!ready || on == enabled) return;
  esp_err_t err = on ? i2s_channel_enable(tx) : i2s_channel_disable(tx);
  if (err != ESP_OK) { ESP_LOGE(TAG, "i2s_channel_%s: %s", on ? "enable" : "disable", esp_err_to_name(err)); return; }
  enabled = on;
}

uint32_t sound_play(const uint32_t *s, uint32_t n, int wait) {
  if (!enabled) return 0;
  const int32_t gain = 4 * volume;
  uint32_t done = 0;
  while (done < n) {
    uint32_t k = n - done < CHUNK ? n - done : CHUNK;
    uint32_t c0 = rd_cycle();
    for (uint32_t i = 0; i < k; i++) { /* -480..480 x 64 at most: no clipping */
      uint32_t w = s[done + i];
      pcm[2 * i] = (int16_t)((int16_t)(w & 0xffff) * gain);
      pcm[2 * i + 1] = (int16_t)((int16_t)(w >> 16) * gain);
    }
    size_t bytes = 0;
    int64_t t0 = wait ? esp_timer_get_time() : 0;
    uint32_t c1 = rd_cycle();
    i2s_channel_write(tx, pcm, 4 * k, &bytes, wait ? 200 : 0);
    uint32_t c2 = rd_cycle();
    conv_cyc += c1 - c0;
    write_cyc += c2 - c1; /* waiting included when wait is set */
    if (wait) {
      uint32_t us = (uint32_t)(esp_timer_get_time() - t0);
      if (us > write_us_max) write_us_max = us;
    }
    accepted += (uint32_t)bytes / 4;
    if (bytes < 4 * k) { /* not waiting (or a 200 ms stall): the rest is dropped */
      dropped += n - done - (uint32_t)bytes / 4;
      return done + (uint32_t)bytes / 4;
    }
    done += k;
  }
  return done;
}

void sound_tone(int hz, int ms) {
  if (!ready) return;
  int was = enabled;
  sound_enable(1);
  static uint32_t w[256];
  uint32_t total = (uint32_t)((int64_t)RATE * ms / 1000), half = (uint32_t)(RATE / (2 * (hz > 0 ? hz : 440))), t = 0;
  while (t < total) {
    uint32_t k = total - t < 256 ? total - t : 256;
    for (uint32_t i = 0; i < k; i++) { /* +-240 a side, as a loud channel pair would be: half the unit's range */
      int16_t v = ((t + i) / (half ? half : 1)) & 1 ? 240 : -240;
      w[i] = (uint16_t)v | (uint32_t)(uint16_t)v << 16;
    }
    sound_play(w, k, 1);
    t += k;
  }
  if (!was) sound_enable(0);
}

void sound_get_stats(sound_stats_t *st) {
  st->rate_hz = RATE;
  st->accepted = accepted;
  st->dropped = dropped;
  st->sent_bufs = sent_bufs;
  st->buf_frames = DMA_FRAMES;
  st->underruns = underruns;
  st->write_us_max = write_us_max;
  st->conv_cyc = conv_cyc;
  st->write_cyc = write_cyc;
}

void sound_clear_stats(void) {
  accepted = dropped = write_us_max = 0;
  sent_bufs = underruns = 0;
  conv_cyc = write_cyc = 0;
}
