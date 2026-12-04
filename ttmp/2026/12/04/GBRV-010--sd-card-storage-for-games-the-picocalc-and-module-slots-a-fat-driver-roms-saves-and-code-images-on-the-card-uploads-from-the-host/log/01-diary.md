---
Title: Diary
Ticket: GBRV-010
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T18:38:23.152681299-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Which slot, which pins: the PicoCalc's slot works once LDO channel 4 powers GPIO39-48

I added an SD module to the firmware (`firmware/main/sdcard.c`) with console commands to probe both card slots,
mount without formatting, list and measure. On the board, the PicoCalc's own slot (SPI) works once the P4's on-chip
LDO channel 4 is on at 3.3 V: GPIO46-48 are in the I/O domain it feeds. It holds the PicoCalc's stock 32 GB card. The
Waveshare module's own slot has no card.

### Prompt Context
**User prompt (verbatim):** "ok, let's work out sdcard storage for games"
**Assistant interpretation:** Make the SD card usable from our firmware for game storage (ROMs, saves, code images),
starting with the hardware: which slot, which bus, how fast.
**Inferred user intent:** Storage on the card for many game and code variants without reflashing (GBRV-006/007).
**Commit (code):** see the commit after Step 2

### What I did
- Pins from `~/code/wesen/go-go-golems/esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/design-doc/03-full-rpico-socket-to-waveshare-esp32-p4-pin-map.md:165-175`:
  PicoCalc SD MISO GP16 -> GPIO48, CS GP17 -> GPIO47, SCK GP18 -> GPIO46, MOSI GP19 -> GPIO33, CD GP22 -> GPIO26. The
  same document's keyboard, LCD and sound mappings are proven on this board. The module's own slot: SDMMC 4-bit on
  GPIO39-44 (`.../design-doc/01-esp32-p4-picocalc-adapter-design.md:202,214`).
- `firmware/main/sdcard.c/.h`: `sd cd | sd ldo on|off | sd mount pc|mod [KHZ] | sd umount | sd ls | sd bench [MB]`;
  `format_if_mount_failed = false`; writes only under `<mount>/gbrv/`. The pc slot is on SPI3 (the LCD has SPI2).
- CMakeLists: `fatfs sdmmc esp_driver_sdspi esp_driver_sdmmc`; sdkconfig.defaults: `CONFIG_FATFS_LFN_HEAP=y`,
  `CONFIG_FATFS_MAX_LFN=255`, `CONFIG_FATFS_VOLUME_COUNT=2` (and the same edited into `build/fw/sdkconfig`); the
  console task's stack 4096 -> 8192.
- Board (lease `sd`): `sd cd` -> "pc slot card-detect GPIO26 = 0 (pull-up on)".

### Why
- Two slots; the pin map and the P4's power domains decide which works.

### What worked
- After `sd ldo on` ("LDO channel 4 at 3300 mV: ESP_OK"): `sd mount pc 400` -> ESP_OK,
  `#SD {"mount":"/sd","name":"SD32G","type":"sdhc/sdxc","mb":30448,"khz":400,"fat_mb":30388,"free_mb":30336}`.
- `sd ls /sd`: the PicoCalc's stock card (`ULISP.IMG`, `BOOT2040.UF2`, `BOOT2350.UF2`, `pico1-apps/`, `pico2-apps/`,
  13 entries). Left untouched; the bench creates `/sd/gbrv/` and deletes its file.
- `sd mount pc 20000` then `sd bench 4`: `{"bytes":4194304,"write_kbs":975,"read_kbs":585,"bad":0}`.

### What didn't work
- Without LDO channel 4: `sd mount pc 400` -> "sdmmc_init_sd_if_cond: send_if_cond (1) returned 0x108",
  ESP_ERR_INVALID_RESPONSE.
- `sd mount pc 40000`: "sdmmc_enable_hs_mode_and_check: send_csd returned 0x108", ESP_ERR_INVALID_RESPONSE.
- The module slot (`sd ldo off`, `sd mount mod 20000`): "ldo: The voltage value 0 is out of the recommended range
  [500, 2700]" then "sdmmc_init_ocr: send_op_cond (1) returned 0x107", ESP_ERR_TIMEOUT: no card there.

### What I learned
- GPIO46-48 (three of the pc slot's lines) need LDO channel 4; the module slot's SDMMC driver acquires the same
  channel through `sd_pwr_ctrl`, so only one of the two slots can own it at a time.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Whether enabling LDO channel 4 at 3.3 V permanently is right for this board (the module's slot would want it at
  3.3 V too, or 1.8 V for UHS: not used).

### What should be done in the future
- Step 2: read speed (stdio vs POSIX), mount at boot.

### Code review instructions
- `firmware/main/sdcard.c`.

### Technical details
- N/A

## Step 2: A high-speed attempt left the card failing until it loses power; the clock is now capped at 20 MHz

After a reflash (to compare stdio with POSIX reads), every mount failed with CRC errors at any clock, also at 400 kHz
and after cycling LDO channel 4. The likely cause is Step 1's 40 MHz attempt: the driver switched the card to
high-speed mode (CMD6) before failing. The card is powered by the PicoCalc, not by the P4, so neither a P4 reset nor
the LDO cycle reset it. The pc slot's clock is now capped at 20 MHz in `mount_pc`. The user has to reseat the card
(or power-cycle the PicoCalc).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Continue the measurements.
**Inferred user intent:** As Step 1.
**Commit (code):** see the commit after this step

### What I did
- `sd bench MB raw`: POSIX open/read/write next to stdio, to see whether reads (585 KB/s, below writes) lose time in
  the FILE buffer. Rebuilt, flashed.
- `sd ldo on`, then `sd mount pc 20000`, 20000, 10000, 20000, 400, 20000; `sd ldo off`, `sd ldo on`, `sd mount pc 400`.

### Why
- Read speed decides load times of ROMs and code images.

### What worked
- N/A: no mount succeeded in this session.

### What didn't work
- "vfs_fat_sdmmc: sdmmc_card_init failed (0x109)", "mount pc at up to 20000 kHz: ESP_ERR_INVALID_CRC (44 ms)"; at 400 kHz
  "sdmmc_io: sdmmc_io_reset: unexpected return: 0x109", ESP_ERR_INVALID_CRC; the same after the LDO cycle.

### What I learned
- The card keeps its state across P4 resets (it is powered by the PicoCalc's 3.3 V), so a failed speed switch is
  sticky.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The cause is inferred (the order of events), not proven. If the card fails again after a reseat at 20 MHz,
  signal integrity or the LDO's settling time is next.

### What should be done in the future
- After the reseat: `sd ldo on`, `sd mount pc 20000`, `sd bench 4 raw` and `sd bench 4`; then mount at boot.

### Code review instructions
- `firmware/main/sdcard.c mount_pc` (the cap).

### Technical details
- Board lease `sd` released after the session.
