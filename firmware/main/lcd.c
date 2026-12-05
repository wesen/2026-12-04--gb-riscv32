/* lcd.c — the ST7365P on SPI2 (GBRV-001 platform reference, section 1).
 * Pins: SCK 3, MOSI 2, CS 7 (driver), D/C 24 (by hand), RST 25. No MISO, no tearing-effect line.
 * The clock source must be SPI_CLK_SRC_SPLL (the default XTAL source rejects more than 20 MHz on these pins).
 * Pixels go out of two DMA-capable internal bounce buffers, filled by the CPU while the other is on the wire. */
#include "lcd.h"

#include <ctype.h>
#include "font5x7.h"

#include <string.h>

#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "esp_private/esp_cache_private.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define PIN_SCK 3
#define PIN_MOSI 2
#define PIN_CS 7
#define PIN_DC 24
#define PIN_RST 25
/* A bounce buffer holds one transaction: 16 Game Boy lines = 32 panel rows of 320 pixels = 20480 bytes (a multiple of
 * the 64-byte cache line). It was 32 KB; internal DMA-capable RAM is scarce once the L2 cache is 256 KB and an RV32
 * image keeps its state in internal RAM (GBRV-002: "assert failed: lcd_init lcd.c:97 (bounce[i])" boot loop). */
#ifdef GBRV_G_PSRAM
/* GBRV-007 item 3 (L2 512 KB variant): with sram_high gone, two 20 KB bounce buffers no longer fit (the same boot loop
 * at lcd.c:100); 8 Game Boy lines per transaction, 10 KB each (lcd_text_colors needs 10240 bytes). Core 0 only. */
#define GB_ROWS_PER_CHUNK 8
#else
#define GB_ROWS_PER_CHUNK 16
#endif
#define CHUNK (GB_ROWS_PER_CHUNK * 1280)

static const char *TAG = "lcd";
static spi_device_handle_t dev;
static uint8_t *bounce[2];
static uint32_t khz;

static void cmd(uint8_t c, const uint8_t *data, int n) {
  spi_transaction_t t = {0};
  gpio_set_level(PIN_DC, 0);
  t.length = 8;
  t.flags = SPI_TRANS_USE_TXDATA;
  t.tx_data[0] = c;
  ESP_ERROR_CHECK(spi_device_polling_transmit(dev, &t));
  if (n > 0) {
    gpio_set_level(PIN_DC, 1);
    memset(&t, 0, sizeof t);
    t.length = 8 * n;
    if (n <= 4) {
      t.flags = SPI_TRANS_USE_TXDATA;
      memcpy(t.tx_data, data, n);
    } else {
      t.tx_buffer = data;
    }
    ESP_ERROR_CHECK(spi_device_polling_transmit(dev, &t));
  }
}

static void window(int x0, int y0, int x1, int y1) {
  uint8_t c[4] = {x0 >> 8, x0 & 0xff, x1 >> 8, x1 & 0xff};
  uint8_t r[4] = {y0 >> 8, y0 & 0xff, y1 >> 8, y1 & 0xff};
  cmd(0x2a, c, 4); /* CASET */
  cmd(0x2b, r, 4); /* RASET */
  cmd(0x2c, NULL, 0); /* RAMWR */
  gpio_set_level(PIN_DC, 1);
}

static void add_device(int hz) {
  spi_device_interface_config_t cfg = {.clock_source = SPI_CLK_SRC_SPLL, .clock_speed_hz = hz, .mode = 0,
                                       .spics_io_num = PIN_CS, .queue_size = 4};
  ESP_ERROR_CHECK(spi_bus_add_device(SPI2_HOST, &cfg, &dev));
  int k = 0;
  spi_device_get_actual_freq(dev, &k);
  khz = (uint32_t)k;
}

uint32_t lcd_set_hz(int hz) {
  spi_bus_remove_device(dev);
  add_device(hz);
  ESP_LOGI(TAG, "spi2 now at %u kHz", (unsigned)khz);
  return khz;
}

void lcd_init(int hz) {
  gpio_config_t io = {.pin_bit_mask = (1ULL << PIN_DC) | (1ULL << PIN_RST), .mode = GPIO_MODE_OUTPUT};
  ESP_ERROR_CHECK(gpio_config(&io));
  gpio_set_level(PIN_RST, 1);
  vTaskDelay(pdMS_TO_TICKS(10));
  gpio_set_level(PIN_RST, 0);
  vTaskDelay(pdMS_TO_TICKS(30));
  gpio_set_level(PIN_RST, 1);
  vTaskDelay(pdMS_TO_TICKS(150));
  spi_bus_config_t bus = {.mosi_io_num = PIN_MOSI, .miso_io_num = -1, .sclk_io_num = PIN_SCK,
                          .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = CHUNK};
  ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
  add_device(hz);
  size_t align = 0;
  esp_cache_get_alignment(MALLOC_CAP_DMA, &align);
  if (align < 4) align = 4;
#ifdef GBRV_G_PSRAM
  ESP_LOGI(TAG, "internal DMA heap before the bounce buffers: %u free, largest block %u",
           (unsigned)heap_caps_get_free_size(MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL),
           (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL));
#endif
  for (int i = 0; i < 2; i++) {
    bounce[i] = heap_caps_aligned_alloc(align, CHUNK, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    assert(bounce[i]);
  }
  cmd(0x01, NULL, 0); /* SWRESET */
  vTaskDelay(pdMS_TO_TICKS(150));
  cmd(0x11, NULL, 0); /* SLPOUT */
  vTaskDelay(pdMS_TO_TICKS(150));
  const uint8_t colmod = 0x55, madctl = 0x48;
  cmd(0x3a, &colmod, 1); /* 16 bits per pixel */
  vTaskDelay(pdMS_TO_TICKS(10));
  cmd(0x36, &madctl, 1); /* columns mirrored (MX), BGR panel */
  cmd(0x21, NULL, 0);    /* inversion on: this panel shows true colours with it */
  vTaskDelay(pdMS_TO_TICKS(10));
  cmd(0x29, NULL, 0); /* DISPON */
  vTaskDelay(pdMS_TO_TICKS(50));
  ESP_LOGI(TAG, "ST7365P on spi2 at %u kHz", (unsigned)khz);
}

uint32_t lcd_actual_khz(void) { return khz; }

/* queue `len` bytes of bounce[b]; spi_master needs whole cache lines, so lengths here are multiples of 64 */
static void queue(spi_transaction_t *t, int b, int len) {
  memset(t, 0, sizeof *t);
  t->length = 8 * len;
  t->tx_buffer = bounce[b];
  ESP_ERROR_CHECK(spi_device_queue_trans(dev, t, portMAX_DELAY));
}

void lcd_fill(uint16_t c) {
  window(0, 0, 319, 319);
  uint8_t hi = c >> 8, lo = c & 0xff;
  for (int i = 0; i < CHUNK; i += 2) { bounce[0][i] = hi; bounce[0][i + 1] = lo; }
  spi_transaction_t t[2];
  int left = 320 * 320 * 2, k = 0, inflight = 0;
  while (left > 0) {
    int n = left > CHUNK ? CHUNK : left;
    if (inflight == 2) { /* t[k & 1] was queued two transactions ago */
      spi_transaction_t *r;
      spi_device_get_trans_result(dev, &r, portMAX_DELAY);
      inflight--;
    }
    queue(&t[k & 1], 0, n); /* both read bounce[0], which does not change */
    inflight++;
    k++;
    left -= n;
  }
  while (inflight--) {
    spi_transaction_t *r;
    spi_device_get_trans_result(dev, &r, portMAX_DELAY);
  }
}

void lcd_text_colors(int y, const char *s, const uint16_t *fg, uint16_t bg) {
  uint16_t *px = (uint16_t *)bounce[0]; /* 320 x 16, big-endian RGB565 */
  uint16_t bgw = (uint16_t)((bg >> 8) | (bg << 8));
  for (int i = 0; i < 320 * 16; i++) px[i] = bgw;
  for (int i = 0; s[i] && i < 26; i++) {
    int c = toupper((unsigned char)s[i]);
    if (c < 32 || c > 95) c = '?';
    uint16_t w = (uint16_t)((fg[i] >> 8) | (fg[i] << 8));
    const uint8_t *g = font5x7[c - 32];
    int x0 = 4 + i * 12;
    for (int gx = 0; gx < 5; gx++)
      for (int gy = 0; gy < 7; gy++)
        if (g[gx] >> gy & 1)
          for (int d = 0; d < 4; d++) px[(1 + gy * 2 + (d >> 1)) * 320 + x0 + gx * 2 + (d & 1)] = w;
  }
  window(0, y, 319, y + 15);
  spi_transaction_t t, *r;
  queue(&t, 0, 320 * 16 * 2); /* 10240 bytes: whole cache lines */
  spi_device_get_trans_result(dev, &r, portMAX_DELAY);
}

void lcd_text_line(int y, const char *s, uint16_t fg, int split, uint16_t fg2, uint16_t bg) {
  uint16_t col[26];
  for (int i = 0; i < 26; i++) col[i] = split >= 0 && i >= split ? fg2 : fg;
  lcd_text_colors(y, s, col, bg);
}

#ifdef GBRV_G_PSRAM
#include "esp_attr.h"
EXT_RAM_BSS_ATTR /* GBRV-007 item 3 (L2 512 KB variant): internal RAM for the heap */
#endif
static uint8_t last[160 * 144]; /* the picture on the panel */
static uint16_t last_pal[4];
static int last_valid;

void lcd_invalidate(void) { last_valid = 0; }

/* send Game Boy lines [y0, y1) */
static void send_lines(const uint8_t *shades, const uint32_t pal2[4], int y0, int y1) {
  window(0, 16 + 2 * y0, 319, 16 + 2 * y1 - 1);
  spi_transaction_t t[2];
  int inflight = 0, k = 0;
  for (int y = y0; y < y1; k++) {
    int b = k & 1, n = y1 - y > GB_ROWS_PER_CHUNK ? GB_ROWS_PER_CHUNK : y1 - y;
    if (inflight == 2) { /* the buffer we are about to fill was queued two chunks ago */
      spi_transaction_t *r;
      spi_device_get_trans_result(dev, &r, portMAX_DELAY);
      inflight--;
    }
    uint32_t *out = (uint32_t *)bounce[b];
    for (int i = 0; i < n; i++) {
      const uint8_t *src = shades + (y + i) * 160;
      uint32_t *row = out + i * 320; /* two panel rows of 160 words each */
      for (int x = 0; x < 160; x++) row[x] = pal2[src[x] & 3];
      memcpy(row + 160, row, 640);
    }
    queue(&t[b], b, n * 2 * 320 * 2); /* 1280 bytes per line: whole 64-byte cache lines */
    inflight++;
    y += n;
  }
  while (inflight--) {
    spi_transaction_t *r;
    spi_device_get_trans_result(dev, &r, portMAX_DELAY);
  }
}

int lcd_draw_gb(const uint8_t *shades, const uint16_t palette[4]) {
  uint32_t pal2[4]; /* two panel pixels per Game Boy pixel, already in wire byte order */
  for (int i = 0; i < 4; i++) {
    uint16_t be = (uint16_t)((palette[i] >> 8) | (palette[i] << 8));
    pal2[i] = ((uint32_t)be << 16) | be;
  }
  if (memcmp(palette, last_pal, sizeof last_pal)) { memcpy(last_pal, palette, sizeof last_pal); last_valid = 0; }
  int sent = 0;
  for (int y = 0; y < 144;) {
    if (last_valid && !memcmp(shades + y * 160, last + y * 160, 160)) { y++; continue; }
    /* a run of changed lines; a single unchanged line inside it is sent too: a new window costs about 0.15 ms
     * (esp32-s3-m5 0099, see GBRV-001 reference/03), one doubled line 0.13 ms at 80 MHz */
    int end = y + 1, gap = 0;
    for (int k = end; k < 144 && gap <= 1; k++) {
      if (!last_valid || memcmp(shades + k * 160, last + k * 160, 160)) { end = k + 1; gap = 0; }
      else gap++;
    }
    send_lines(shades, pal2, y, end);
    sent += end - y;
    y = end;
  }
  memcpy(last, shades, sizeof last);
  last_valid = 1;
  return sent;
}
