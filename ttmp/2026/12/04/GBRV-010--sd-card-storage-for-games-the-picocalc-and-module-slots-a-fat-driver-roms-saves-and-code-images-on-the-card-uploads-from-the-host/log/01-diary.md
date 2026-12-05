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

## Step 3: After the reseat: POSIX reads are 2.7 times faster than stdio

The user reseated the card ("reseated"). With the 20 MHz cap flashed, the card mounted at once. The new `raw` bench
variant shows that the slow reads of Step 1 came from stdio's FILE buffer, not from the card.

### Prompt Context
**User prompt (verbatim):** "reseated"
**Assistant interpretation:** The card has been pulled and pushed back in; continue the measurements.
**Inferred user intent:** As Step 1.
**Commit (code):** see Step 6

### What I did
- Lease `sd`; flashed the Step 2 build; `sd ldo on`, `sd mount pc 20000`, `sd bench 4 raw`, `sd bench 4`,
  `sd bench 16 raw`.

### Why
- Read speed decides how long ROMs, saves and code images take to load.

### What worked
- `mount pc at up to 20000 kHz: ESP_OK (215 ms)`.
- `{"raw":1,"bytes":4194304,"write_kbs":967,"read_kbs":1579,"bad":0}`,
  `{"raw":0,"bytes":4194304,"write_kbs":967,"read_kbs":585,"bad":0}`,
  `{"raw":1,"bytes":16777216,"write_kbs":970,"read_kbs":1581,"bad":0}`.

### What didn't work
- N/A

### What I learned
- The cause in Step 2 was indeed the card's state: after the reseat, 20 MHz works at once.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Use POSIX calls with an internal bounce buffer for all card I/O (done in Step 4).

### Code review instructions
- `firmware/main/sdcard.c bench`.

### Technical details
- N/A

## Step 4: Boot mount, `sd` and `recv` on the console task, uploads at up to 6 Mbaud

The card is now mounted at boot, and the `sd` commands run on the console task (core 0) instead of the emulator's
queue. A new `recv` command takes files from the host in CRC-checked 4 KB blocks at a switched baud rate.
`tools/gbrv.py put` is the host side. 1 MB takes 2.0 s at 6 Mbaud. The retry path works, and short blocks now cost
0.1 s instead of 3 s.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Storage needs a way to get files onto the card; GBRV-006 §3.5 specified `recv` at a higher
baud rate.
**Inferred user intent:** Many code and game variants on the card without reflashing.
**Commit (code):** see Step 6

### What I did
- **`on_line` runs on the console task.** It queued every line to the emulator task on core 1, so Step 1's `sd bench`
  had run on core 1. Now `sd_console_line` handles `sd ...` and `recv ...` directly on the console task. Since `recv`
  reads binary data from the UART, it must run on the UART's only reader.
- **`sd_init` at boot:** turns on LDO channel 4, mounts at 20 MHz, and starts the save writer.
- **`recv REL SIZE CRCHEX [BAUD]`** (design doc §5): stop-and-wait 4 KB blocks, each with its CRC; `#A k` / `#N k`;
  the baud rate changes for the blocks only. The file collects in PSRAM; then the CRC check, then `write_file` (`.new`,
  `fsync`, unlink, rename, read back, CRC).
- **`console.c`:** the RX ring went from 2 KB to 8 KB, and the FIFO interrupt threshold to 64.
- **`tools/gbrv.py put`:** a `Lines` reader that returns lines as soon as they arrive (`read(in_waiting or 1)`; with
  `read(4096)` every ack would wait out the 0.2 s port timeout), and a skip when `sd crc` matches.
- **The script:** `scripts/01-upload-bauds.sh` (random files; `put`, `sd crc`, `sd rm`).
- **Retry tests:** `GBRV_PUT_BADCRC=5 GBRV_PUT_SHORT=17`.
- **A scaled timeout:** after the 8 MB runs, the block timeout went from a fixed 3 s to 100 ms plus twice the wire time,
  and a `short` count was added.

### Why
- Uploads are the base for code images on the card. The serial cable is the only link that needs no hardware change.

### What worked
- **Boot:** `sd: mount pc: ESP_OK (109 ms)`.
- **1 MB at each rate:**

  | Baud | Time | KB/s |
  |---|---|---|
  | 115,200 (64 KB) | 5.67 s | 11 |
  | 921,600 | 11.47 s | 89 |
  | 2M | 5.35 s | 191 |
  | 3M | 3.62 s | 283 |
  | 4M | 2.77 s | 369 |
  | 6M | 2.01 s | 510 |

  All with "0 resent", and `sd crc` matched the local CRC every time.
- **Retry test:** "262144 bytes at 6000000 baud in 3.58 s (71 KB/s), 2 resent". The file was intact.
- **8 MB after the timeout change:**
  - 3M: 29.53 s, "3 resent (3 short)", and 29.36 s, "2 resent (2 short)".
  - 6M: 16.32 s (502 KB/s), "1 resent (1 short)", and 16.74 s, "2 resent (2 short)".
  - Card: write 8.8 s, verify 5.8 s.
- The game kept running during the uploads: `stats` showed fps 59.70.

### What didn't work
- **The first 8 MB run at 6M took 22.20 s (369 KB/s) with "2 resent".** Two 3-s timeouts, so bytes had been lost, not
  corrupted. That is why the timeout now scales with the baud rate.
- **Short blocks remain** at both 3M and 6M, at a similar rate per run (about one every 10 s), so they are not the
  FIFO's latency. The status print every 10 s only calls `heap_caps_get_free_size` (no heap walk). The cause is not
  found.

### What I learned
- The CH343 and the P4's UART (80 MHz source, fractional divider) run 6 Mbaud with no special setup. pyserial sets the
  rate through the cdc_acm driver.

### What was tricky to build
- **Baud switching without a stuck console.** The board answers `#RECV ready` at 115,200, waits until the TX FIFO is
  empty, then switches. After the last `#A` it waits again, switches back, and flushes RX. The host switches after
  reading those lines. Whatever happens, the board ends at 115,200.

### What warrants a second pair of eyes
- `uart_say` writes `#A` straight to the UART driver while other tasks may print through stdout. Lines from two writers
  can interleave, but each `uart_write_bytes` call is atomic.

### What should be done in the future
- Find the cause of the short blocks, for example by installing the UART driver with an event queue and counting
  `UART_FIFO_OVF` and `UART_BUFFER_FULL`.

### Code review instructions
- `firmware/main/sdcard.c recv_file write_file sd_console_line`; `tools/gbrv.py put Lines`.
- Validate: `ttmp/.../GBRV-010--*/scripts/01-upload-bauds.sh 1024` under the board lease.

### Technical details
- `put` defaults to 6,000,000 baud.

## Step 5: Battery saves: attached in play, detached in tests, written when the RAM goes quiet

Metroid II and SML2 now load their save from `/sd/gbrv/<rom crc>/save.sav` on every interactive load and write it back
when it changes. `run` detaches, so `compare` still matches the host with a save on the card. The first policy wrote
SML2's save every second: SML2 changes its battery RAM constantly. Now a write waits for two quiet checks, or 30 s at
most.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Saves are the most direct "storage for games" (GBRV-007 item 2).
**Inferred user intent:** As Step 1.
**Commit (code):** see Step 6

### What I did
- **`load_game(i, play)`.** Interactive callers (boot, F1-F3, Esc, `game`, `reset`) pass 1, `run_script` passes 0,
  and `sound none` passes the current state. `cart_battery` reads byte 0x147.
- **The writer task.** `sd_save_post` / `sd_save_load` / the `sdsave` task (core 0, priority 2) and `game.txt`.
- **`save_check` every 64 frames,** with `force` from `load_game`; `#SAVE` events for post (with the changed byte range
  and the RAM's CRC), write, load and loaded.
- **Board runs:** `game sml2`, then a 10 s and a 70 s monitor; `reset`; `game sml`; `game metroid2`;
  `make host-game GAME=sml2` and `tools/gbrv.py compare sml2 1200`; a 35 s monitor; `sd ls`, `sd crc`, `reset`.

### Why
- Without saves, every power cycle loses Metroid II and SML2 progress. A test must never touch a save in either
  direction.

### What worked
- **Round trip:** after `reset` on SML2, the post had `"ram_crc":"b3b161c5"`, the write took 56 ms, and the load gave
  `"ram_crc":"b3b161c5"`.
- **File and RAM agree:** `sd crc 635a9112/save.sav` gave `"crc":"7b0cdf5a"`, and the next `reset` loaded
  `"ram_crc":"7b0cdf5a"`.
- **`compare` with a save on the card:** "sml2 compiled: 12 hashes compared, 0 differ".
- **Detached after the run:** 0 `#SAVE` lines in 35 s, although SML2 keeps changing its RAM.
- **SML:** `"save":0`.

### What didn't work
- **The first policy (write when changed, checked every second) wrote SML2 every second:**
  `#SAVE {"ev":"write","crc32":"635a9112","bytes":8192,"ms":61,"error":""}` 8 times in 10 s, on the title screen. The
  new policy gave `"why":"30s","changed":291,"first":256,"last":3905` once every 30 s.

### What I learned
- SML2 uses part of its battery RAM (offsets 256-3905) as work RAM, so its RAM never stays quiet.

### What was tricky to build
- **The order on a switch.** `save_check(1)` must post the old game's RAM before `gb_init` clears it and while
  `cur_crc` still names the old game.
- **Never mixing games in the writer's buffer.** `sd_save_post` does not overwrite another game's pending save, and
  `sd_save_load` waits until the writer is idle, so a reset reads the save it just flushed.

### What warrants a second pair of eyes
- On a power-off the last 2-3 s (30 s for SML2) of changes can be lost: there is no power-fail signal.
- `sd_save_load` runs on core 1 (one 8 KB read when a game loads).

### What should be done in the future
- `get`, to back up saves over the cable.

### Code review instructions
- `firmware/main/app_main.c save_check load_game`; `firmware/main/sdcard.c save_writer sd_save_post sd_save_load`.

### Technical details
- Directories: Metroid II `dee05370` (no save written yet: its RAM did not change on the title screen), SML2 `635a9112`.

## Step 6: Clean-up, design doc, commit

`sd rm` also removes empty directories now (it cleared `test/` from the upload runs). The firmware with all of the
above was flashed last and left running: fps 60.09, internal heap 144,967 bytes free. Lease released. Design doc,
tasks and changelog written.

### Evidence and commits
- Final board state: `/sd/gbrv/` holds only `635a9112/` (`game.txt`, `save.sav`).
- Commit: this step's commit ("GBRV-010: SD card storage: boot mount, uploads at up to 6 Mbaud, battery saves").

### Noteworthy decisions or failures
- `put` defaults to 6 Mbaud, because 3M had the same short-block rate.

### Remaining requirements and next action
- Code images on the card (design doc §8 item 1), `get`, and the short blocks.

## Step 7: Review fixes from PR #1: a failed save is kept and retried; unmounting waits for the save path

gb-riscv32 PR #1 carries this ticket's code, merged locally earlier and never pushed. The Codex reviewer found two
real problems in the battery saves; both are fixed.
- **A save could be lost after a failed write.** `save_check` advances `save_shadow` when it posts. A write that then
  failed, or found no card, dropped its snapshot. Nothing retried it, because the RAM equalled the shadow.
- **Nothing ordered unmounting against the save path.** `sd umount` could unmount the card under the writer or
  `sd_save_load`.

The firmware builds. It is not tested on the board yet: the PicoCalc is not connected (no CH343 on USB).

### Prompt Context
**User prompt (verbatim):** "address code review comments https://github.com/wesen/2026-12-04--gb-riscv32/pull/1"
**Assistant interpretation:** Fix what the two review comments describe, check it, and answer the reviewer.
**Inferred user intent:** No lost saves, and a card that can be unmounted safely, before the PR is merged.
**Commit (code):** the commit that adds this step, on gb-riscv32 branch `gbrv-011/toolkit-port` (PR #1); its hash
is in GBRV-011 diary Step 17.

### What I did
- **The writer owns a posted save until it is on a card.**
  - A failed write puts its snapshot back into the pending slot, unless the game has posted newer contents meanwhile.
    It then waits 30 s, the next post or a mount before trying again.
  - With no card mounted, the snapshot stays pending; before, the writer took it and dropped it.
  - `#SAVE write` says `"kept":1` when it keeps one.
- **One slot per game while busy.** `sd_save_post` accepts another game's snapshot only when no save is busy (pending,
  in flight or kept). Before, it checked only "pending", so a snapshot in flight could be followed by another game's.
- **`sd_save_load` reads this game's pending snapshot if there is one** (`"from":"pending"`), else the card's file.
  A `reset` after a failed write therefore gets the newest RAM, not the older file.
- **`card_mx`, a mutex for the card's lifecycle**, is held:
  - by `sd mount` around the mount;
  - by `umount()`;
  - by the writer from taking a snapshot to the end of its write;
  - by `sd_save_load` for its read.

  The old 2 s poll of `save_busy` in `sd_save_load` is gone: holding `card_mx` makes a write in flight finish first.
- **`umount()` drains the queue.** It waits up to 3 s for the writer's queue, but not for a snapshot kept after a
  failure, then takes `card_mx`. A successful `sd mount` notifies the writer.
- **`sd savefail N`:** the next N save writes fail with "injected (sd savefail)", to show the retry on the board.
- **app_main.c:** only the comment on `save_shadow` changes. It now means what the card holds, or what the writer will
  put there.

### Why
- **The fix lives in the writer** rather than in an acknowledgement from the writer to `save_check`. An
  acknowledgement would only cover the running game: after a game switch or `reset`, `save_check(1)` posts and
  `save_live` goes to 0, so nobody would be left to retry the old game's failed write. The writer outlives both.
- **Lock order:** `card_mx` before `save_mx` everywhere, and `sd_save_post` takes only `save_mx`, so play never waits
  on the card.

### What worked
- **The changed files compile alone** with the build's own commands plus `-Wall -Wextra -Wno-unused-parameter
  -fsyntax-only`: `exit=0 firmware/main/app_main.c warnings=0`, `exit=0 firmware/main/sdcard.c warnings=0`.
- **The whole firmware builds** with `idf.py -C firmware -B <scratch> -D GBRV_GAMES="metroid2;sml;sml2" -D
  GBRV_OURS_GAMES=`: `exit=0`, `gbrv-p4.bin` 7,661,456 bytes, 0 warnings from `firmware/main/`.

### What didn't work
- **The firmware build at first ran into the main checkout's CMake cache.** `tools/fw-build.sh` in the GBRV-011 worktree:
  `CMake Error: The source ".../.claude/worktrees/gbrv-011-toolkit/firmware/CMakeLists.txt" does not match the source
  ".../2026-12-04--gb-riscv32/firmware/CMakeLists.txt" used to generate cache.` The worktree's `build/` is a symlink to
  the main checkout's. I built with `idf.py -B` into a scratch directory instead and left main's cache alone.

- **The first scratch build then stopped in a generated file:** `build/games/sml/ours-fw/layout_check.c:30:1: error:
  static assertion failed: "gb_t.stats.region_blocks moved: regenerate build/games/sml/ours-fw (hir/ours/build.js)"`.
  Only that offset moved; `hram`, `wram`, `rom_bank` and the maps still match. The files date from 2026-12-04 08:07.
  `runtime/gb.h` changed later, among others in f62bd8b at 12:57 (the sound unit). So the default firmware build, which
  links SML's `ours` engine, fails until GBRV-004's `scripts/28-ours-firmware-prep.sh` regenerates them. I built
  without that engine (`GBRV_OURS_GAMES=` empty) and left the shared directory alone. The save code does not depend on
  it.

### What I learned
- The worktree shares `build/` with the main checkout (a symlink). A firmware build from a worktree needs its own `-B`,
  and with it its generated game code.

### What was tricky to build
- **Putting a failed snapshot back without overwriting a newer one.** The writer clears `pend_full` when it takes a
  snapshot. On failure it restores the snapshot only if `pend_full` is still 0. If it is 1, the game has posted since,
  and the newer contents are written next.

### What warrants a second pair of eyes
- **A full card retries every 30 s and on every post,** with one `#SAVE write` error line each time. That is intended
  (the problem stays visible), but SML2 posts every 30 s.
- **One slot means a failing card blocks other games' saves.** Their posts return 0 until the kept snapshot is
  written. Their `save_check` keeps trying, and on a game switch the forced post gives up after 500 ms.
- **A power-off still loses a kept snapshot.** It lives only in PSRAM.

### What should be done in the future
- **The board test, once the PicoCalc is connected.** Take the lease and flash this build. Then, with SML2:
  - `sd savefail 1`: the next 30 s post gives `"error":"injected (sd savefail)","kept":1`. The retry 30 s later, or
    at the next post, writes it.
  - `sd savefail 1`, then `reset` right after the failed write: the load says `"from":"pending"` and its `ram_crc`
    equals the post's.
  - `sd umount` in play, then `sd mount pc`: the snapshot kept meanwhile is written after the mount.
  - `sd crc <crc>/save.sav` against the last post's `ram_crc`.
- **Regenerate `build/games/sml/ours-fw`** for the current `gb_t` (GBRV-004 `scripts/28-ours-firmware-prep.sh`).

### Code review instructions
- `firmware/main/sdcard.c`: `save_writer`, `sd_save_post`, `sd_save_load`, `umount`, `sd_command` mount and savefail.
- `firmware/main/sdcard.h`: the save API comment.

### Technical details
- The review comments: `firmware/main/app_main.c:370` ("Advance the save shadow only after a successful write") and
  `firmware/main/sdcard.c:126` ("Serialize unmounts with concurrent save operations"), on commit 2237b76.
