/* The PicoCalc keyboard: an STM32 at I2C 0x1F (SDA 50, SCL 49, 10 kHz), polled every 20 ms on its own task. */
#pragma once
#include <stdint.h>

void kbd_start(void);
uint8_t kbd_gb_keys(void);   /* GB_* bits currently held */
int kbd_take_command(void);  /* a function key pressed since the last call (KBD_CMD_*), or 0 */
void kbd_hold(void);         /* stop polling between transactions (before a reset or a flash) */
int kbd_ok(void);            /* 1 once the controller answered */

enum { KBD_CMD_GAME1 = 1, KBD_CMD_GAME2, KBD_CMD_GAME3, KBD_CMD_MODE, KBD_CMD_RESET, KBD_CMD_RENDERER,
       KBD_CMD_STATUS, KBD_CMD_CLOCK, KBD_CMD_PALETTE, KBD_CMD_HELP, KBD_CMD_SOUND };
