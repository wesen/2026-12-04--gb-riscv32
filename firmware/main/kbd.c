/* kbd.c — the PicoCalc keyboard controller (GBRV-001 platform reference, section 2).
 * Every register read is: write the register number, wait 2 ms, read. Status 0x04 holds the FIFO count in
 * bits 0-4; the FIFO 0x09 gives (state, code) pairs, state 1 down, 2 hold, 3 up. Never touch register 0x08.
 *
 * Game Boy keys: arrows = D-pad, X/K/L = A, Z/J = B, Enter = START, Space or Backspace = SELECT.
 * Function keys: F1-F3 choose a game, F5 switches compiled/interpreted, F6 cycles the renderer, F10 (0x90 in the
 * keyboard firmware's keyboard.h) turns sound on and off, Esc resets. */
#include "kbd.h"

#include <ctype.h>

#include "driver/i2c_master.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "gb.h"

static const char *TAG = "kbd";
static i2c_master_dev_handle_t dev;
static volatile uint8_t keys;
static volatile int pending_cmd;
static volatile int held, ok;
static uint8_t down[256];

static int read_reg(uint8_t reg, uint8_t *dst, int n) {
  if (i2c_master_transmit(dev, &reg, 1, 50) != ESP_OK) return -1;
  vTaskDelay(pdMS_TO_TICKS(2));
  return i2c_master_receive(dev, dst, n, 50) == ESP_OK ? 0 : -1;
}

static uint8_t gb_bit(uint8_t code) {
  switch (code) {
  case 0xb4: return GB_LEFT;
  case 0xb5: return GB_UP;
  case 0xb6: return GB_DOWN;
  case 0xb7: return GB_RIGHT;
  case 0x0a: return GB_START;
  case 0x20: case 0x08: return GB_SELECT;
  case 'x': case 'k': case 'l': return GB_A;
  case 'z': case 'j': return GB_B;
  }
  return 0;
}

static void on_key(uint8_t state, uint8_t code) {
  if (code < 0x80) code = (uint8_t)tolower(code);
  if (state == 1) {
    down[code] = 1;
    switch (code) {
    case 0x81: pending_cmd = KBD_CMD_GAME1; break;
    case 0x82: pending_cmd = KBD_CMD_GAME2; break;
    case 0x83: pending_cmd = KBD_CMD_GAME3; break;
    case 0x84: pending_cmd = KBD_CMD_STATUS; break;
    case 0x85: pending_cmd = KBD_CMD_MODE; break;
    case 0x86: pending_cmd = KBD_CMD_RENDERER; break;
    case 0x87: pending_cmd = KBD_CMD_CLOCK; break;
    case 0x88: pending_cmd = KBD_CMD_PALETTE; break;
    case 0x89: pending_cmd = KBD_CMD_HELP; break;
    case 0x90: pending_cmd = KBD_CMD_SOUND; break; /* F10 */
    case 0xb1: pending_cmd = KBD_CMD_RESET; break;
    }
  } else if (state == 3) {
    down[code] = 0;
  }
  uint8_t k = 0;
  for (int c = 0; c < 256; c++)
    if (down[c]) k |= gb_bit((uint8_t)c);
  keys = k;
}

static i2c_master_bus_handle_t bus;

static void open_bus(void) {
  i2c_master_bus_config_t bc = {.clk_source = I2C_CLK_SRC_DEFAULT, .i2c_port = I2C_NUM_0, .scl_io_num = 49,
                                .sda_io_num = 50, .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true};
  if (i2c_new_master_bus(&bc, &bus) != ESP_OK) { ESP_LOGE(TAG, "no i2c0"); return; }
  i2c_device_config_t dc = {.dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = 0x1f, .scl_speed_hz = 10000};
  i2c_master_bus_add_device(bus, &dc, &dev);
}

static void task(void *arg) {
  esp_log_level_set("i2c.master", ESP_LOG_NONE); /* a missing or wedged controller would flood the console */
  open_bus();
  vTaskDelay(pdMS_TO_TICKS(100));
  int errors = 0, recoveries = 0;
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(20));
    if (held) continue;
    uint8_t st = 0;
    if (read_reg(0x04, &st, 1)) {
      ok = 0;
      if (++errors % 25 == 0) {
        /* A P4 reset in the middle of a transaction can leave the controller not acknowledging. Keep the bus
         * quiet for more than 3 s and recreate the master; if that does not help, the PicoCalc needs a power
         * cycle (GBRV-001 platform reference, section 2.5). */
        ESP_LOGW(TAG, "keyboard controller not answering; recovery %d", ++recoveries);
        i2c_master_bus_rm_device(dev);
        i2c_del_master_bus(bus);
        vTaskDelay(pdMS_TO_TICKS(3500));
        open_bus();
        vTaskDelay(pdMS_TO_TICKS(100));
      }
      continue;
    }
    if (!ok && errors) ESP_LOGI(TAG, "keyboard controller answering");
    errors = 0;
    ok = 1;
    int count = st & 0x1f;
    while (count-- > 0 && !held) {
      uint8_t ev[2];
      if (read_reg(0x09, ev, 2) || !ev[0]) break;
      on_key(ev[0], ev[1]);
    }
  }
}

void kbd_start(void) { xTaskCreatePinnedToCore(task, "kbd", 4096, NULL, 5, NULL, 0); }
uint8_t kbd_gb_keys(void) { return keys; }
int kbd_take_command(void) { int c = pending_cmd; pending_cmd = 0; return c; }
void kbd_hold(void) { held = 1; vTaskDelay(pdMS_TO_TICKS(60)); }
int kbd_ok(void) { return ok; }
