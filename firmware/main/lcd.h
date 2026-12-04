/* The PicoCalc's 320x320 ST7365P panel on SPI2: RGB565 big-endian, raw spi_master with internal bounce buffers. */
#pragma once
#include <stdint.h>

void lcd_init(int hz);
void lcd_fill(uint16_t rgb565);
/* Draws a 160x144 picture of shades 0-3 scaled 2x (320x288) at rows 16-303, through a 4-entry palette. */
void lcd_draw_gb(const uint8_t *shades, const uint16_t palette[4]);
uint32_t lcd_actual_khz(void);
