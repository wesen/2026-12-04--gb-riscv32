/* console.c — UART0 (GPIO37/38 through the CH343) at 115200 with a real driver, so input can be read and
 * output does not block on ROM routines. Lines end with CR or LF; each complete line goes to the handler. */
#include "console.h"

#include <stdio.h>

#include "driver/uart.h"
#include "driver/uart_vfs.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static console_handler handler;

static void task(void *arg) {
  static char line[512];
  int n = 0;
  for (;;) {
    uint8_t c;
    if (uart_read_bytes(UART_NUM_0, &c, 1, portMAX_DELAY) != 1) continue;
    if (c == '\r' || c == '\n') {
      if (n) { line[n] = 0; handler(line); n = 0; }
    } else if (c == 0 || n >= (int)sizeof line - 1) {
      n = 0;
    } else {
      line[n++] = (char)c;
    }
  }
}

void console_start(console_handler h) {
  handler = h;
  /* RX 8 KB: a whole recv block (4 KB and its CRC) fits even while the console task waits (GBRV-010); the FIFO
   * interrupt at 64 of 128 bytes leaves 0.2 ms to answer it at 3 Mbaud (the driver's default, 120, leaves 27 us) */
  ESP_ERROR_CHECK(uart_driver_install(UART_NUM_0, 8192, 16384, 0, NULL, 0));
  uart_set_rx_full_threshold(UART_NUM_0, 64);
  uart_vfs_dev_use_driver(UART_NUM_0);
  setvbuf(stdout, NULL, _IOLBF, 0);
  xTaskCreatePinnedToCore(task, "console", 8192, NULL, 3, NULL, 0); /* 8 KB: FAT and the SD drivers (GBRV-010) */
}
