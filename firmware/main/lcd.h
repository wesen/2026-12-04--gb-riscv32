/* The PicoCalc's 320x320 ST7365P panel on SPI2: RGB565 big-endian, raw spi_master with internal bounce buffers. */
#pragma once
#include <stdint.h>

void lcd_init(int hz);
void lcd_fill(uint16_t rgb565);
/* Draws a 160x144 picture of shades 0-3 scaled 2x (320x288) at rows 16-303, through a 4-entry palette.
 * Only the Game Boy lines that differ from the last picture drawn are sent (all of them after lcd_invalidate or a
 * palette change). Returns the number of Game Boy lines sent. */
int lcd_draw_gb(const uint8_t *shades, const uint16_t palette[4]);
void lcd_invalidate(void);
/* Changes the SPI clock (re-adds the device); returns the actual clock in kHz. */
uint32_t lcd_set_hz(int hz);
uint32_t lcd_actual_khz(void);
