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
/* One 320x16 strip of text at panel row y: up to 26 characters of the 5x7 font at scale 2 (12x16 per character).
 * Characters from index `split` on use fg2 (pass split = -1 for one colour). */
void lcd_text_line(int y, const char *s, uint16_t fg, int split, uint16_t fg2, uint16_t bg);
/* The same with one colour per character (fg[i] for s[i]). */
void lcd_text_colors(int y, const char *s, const uint16_t *fg, uint16_t bg);
/* Changes the SPI clock (re-adds the device); returns the actual clock in kHz. */
uint32_t lcd_set_hz(int hz);
uint32_t lcd_actual_khz(void);
