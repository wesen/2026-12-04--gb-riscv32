/* sdcard.h — the SD card (GBRV-010; see sdcard.c) */
#ifndef SDCARD_H
#define SDCARD_H

#include <stdint.h>

/* at boot, on core 0: LDO channel 4 on, mount the PicoCalc's slot at /sd, start the save writer */
void sd_init(void);
/* on the console task: handles `sd ...` and `recv ...` there (core 0; recv reads binary from the UART) and prints
 * "#OK sd"/"#OK recv"; returns 0 for every other line */
int sd_console_line(const char *line);
/* console: sd [info] | sd cd | sd ldo on|off | sd mount pc|mod [KHZ] | sd umount | sd ls [PATH] | sd rm REL |
 *          sd crc REL | sd bench [MB] [raw];   recv REL SIZE CRCHEX [BAUD]   (REL: relative to <mount>/gbrv/) */
void sd_command(int argc, char **argv);
/* "/sd" or "/sdm" while a card is mounted, else NULL */
const char *sd_mount_point(void);

/* battery saves at <mount>/gbrv/<rom crc32>/save.sav. post: copy ERAM for the writer task (core 0); waits at most
 * WAIT_MS for the buffer (0 in play), returns 1 when taken. load: read the save into ERAM (waits for a pending
 * write first); returns the bytes read, or -1 */
int sd_save_post(uint32_t rom_crc, const char *title, const uint8_t *eram, uint32_t n, int wait_ms);
int sd_save_load(uint32_t rom_crc, uint8_t *eram, uint32_t n);

#endif
