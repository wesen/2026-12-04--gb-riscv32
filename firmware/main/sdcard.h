/* sdcard.h — the SD cards (GBRV-010; see sdcard.c) */
#ifndef SDCARD_H
#define SDCARD_H

/* console: sd [info] | sd cd | sd ldo on|off | sd mount pc|mod [KHZ] | sd umount | sd ls [PATH] | sd bench [MB] [raw] */
void sd_command(int argc, char **argv);
/* "/sd" or "/sdm" while a card is mounted, else NULL */
const char *sd_mount_point(void);

#endif
