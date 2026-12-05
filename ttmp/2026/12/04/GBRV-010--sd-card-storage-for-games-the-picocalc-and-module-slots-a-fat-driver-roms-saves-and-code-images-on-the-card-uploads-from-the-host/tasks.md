# Tasks

## Done

- [x] Find the slot and the pins; mount the PicoCalc slot (LDO channel 4; 20 MHz cap)
- [x] Measure card speed (POSIX read 1,580 KB/s, write 970 KB/s)
- [x] Mount at boot; `sd` and `recv` on the console task (core 0)
- [x] Uploads: `recv` + `tools/gbrv.py put` (6 Mbaud default, block CRCs, retries, verify on the card)
- [x] Battery saves per ROM CRC: attach in play, detach in `run`; write when quiet / 30 s / on switch

## TODO

- [ ] Code images on the card: format, host writer, `images`, `image use` (GBRV-006 §3.5)
- [ ] `get`: download a file from the card (save backups)
- [ ] Find the cause of the occasional short upload block (about 1 in 1,000)
- [ ] The module's SDMMC slot, once a card is in it
- [ ] ROMs from the card (after more MBCs or images)
