---
Title: Design
Ticket: GBRV-010
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: firmware/main/sdcard.c
      Note: slots, mount, recv, save writer, sd console commands
    - Path: firmware/main/app_main.c
      Note: load_game(i, play), save_check, boot mount
    - Path: firmware/main/console.c
      Note: RX ring 8 KB, FIFO threshold 64
    - Path: tools/gbrv.py
      Note: put (the host side of recv)
ExternalSources: []
Summary: "The PicoCalc SD slot from the P4 (SPI3, LDO channel 4), mounted at boot; uploads from the host at up to 6 Mbaud; battery saves per ROM; the base for code images on the card"
LastUpdated: 2026-12-04T18:38:23.04280153-05:00
WhatFor: ""
WhenToUse: ""
---

# GBRV-010: SD card storage for games

## 1. Summary

The firmware mounts the PicoCalc's own microSD slot at boot and keeps per-game data under `/sd/gbrv/`.

- **Uploads:** files go from the host to the card over the console cable, at 6 Mbaud by default: 1 MB in 2.0 s, checked
  block by block and as a whole, then read back from the card.
- **Battery saves:** Metroid II and Super Mario Land 2 (the two games with battery RAM) load their save when they start
  and write it back when it changes.
- **Test runs are detached:** `run`, `compare` and the hash lists never see or touch a save.
- **Next:** the compiled-code images of GBRV-006 §3.5, which use the same directory and the same upload.

The user asked: "ok, let's work out sdcard storage for games" (diary Step 1).

## 2. Hardware

| | PicoCalc mainboard slot (`pc`) | Waveshare module slot (`mod`) |
|---|---|---|
| Bus | SPI (SPI3; the LCD has SPI2) | SDMMC slot 0, 4-bit |
| Pins | SCK GPIO46, MOSI GPIO33, MISO GPIO48, CS GPIO47; card detect GPIO26 | GPIO39-44 (IO MUX) |
| Card | the PicoCalc's stock 32 GB SDHC (`SD32G`, FAT32, uLisp and Pico boot files on it) | none |
| State | **works**, at 20 MHz | not tested further: no card |

Three findings decide how the pc slot is used:

1. **GPIO46-48 need the P4's on-chip LDO channel 4 at 3.3 V.** Without it the card does not answer:
   "send_if_cond (1) returned 0x108". These pins share an I/O power domain with GPIO39-44. `sd_init` turns the channel
   on at boot.
2. **The clock is capped at 20 MHz.** At 40 MHz the driver switches the card into high-speed mode, and over SPI that
   failed: "send_csd returned 0x108". After a reflash, every later mount failed with CRC errors at every clock, until
   the card was reseated. The card is powered by the PicoCalc, not by the P4, so a P4 reset does not clear it.
   `mount_pc` therefore never asks for more than `SDMMC_FREQ_DEFAULT` (20 MHz).
3. **Card detect** (GPIO26 with a pull-up) reads 0 with the card in. Its polarity without a card was not measured, and
   nothing uses it.

**Speed at 20 MHz,** with 4 MB written and read back through a 32 KB internal DMA-capable buffer:

| | Write | Read |
|---|---|---|
| POSIX `write`/`read` | 967-975 KB/s | **1,580 KB/s** |
| stdio `fwrite`/`fread` | 967 KB/s | 585 KB/s (the FILE buffer splits reads into small requests) |

All card I/O in the firmware therefore uses POSIX calls with internal bounce buffers (`bounce()` in `sdcard.c`). The
driver bounces PSRAM or unaligned buffers one 512-byte sector at a time.

## 3. The layout on the card

```
/sd/gbrv/<rom crc32>/save.sav        battery RAM, exactly the cartridge's RAM size (8 KB for both games)
/sd/gbrv/<rom crc32>/game.txt        the game's title and CRC, for a person browsing the card in a PC
/sd/gbrv/<rom crc32>/images/...      (next) compiled-code images, GBRV-006 §3.5
/sd/gbrv/<anything>                  uploads: tools/gbrv.py put LOCAL REL
```

`<rom crc32>` is 8 lowercase hex digits, the same CRC the firmware prints in its `game` event:

| Game | Directory |
|---|---|
| Metroid II | `dee05370` |
| Super Mario Land | `2c27ec70` (no battery, so no save) |
| Super Mario Land 2 | `635a9112` |

The firmware never formats a card, and it writes only below `/sd/gbrv/`. `recv`, `sd rm` and `sd crc` refuse absolute
paths and paths that contain `..`.

**Every write is atomic, then verified:**

1. `write_file` writes `NAME.new` and calls `fsync`.
2. It removes `NAME` (FAT's rename does not replace a file) and renames `NAME.new` to `NAME`.
3. It reads the file back and checks its CRC-32.
4. A loader that finds no `save.sav` takes `save.sav.new`: a write cut off between the unlink and the rename leaves only
   that file.

## 4. Who touches the card

The emulator runs on core 1 and must not wait on the card.

| Task (core) | What it does with the card |
|---|---|
| console (0), priority 3 | `sd ...` and `recv ...`, handled directly in `on_line` by `sd_console_line` instead of being queued to the emulator. Since `recv` reads binary data from the UART, only the console task, the UART's only reader, can run it. |
| sdsave (0), priority 2 | writes saves posted by the emulator |
| emu (1) | `sd_save_post`: copies the cartridge RAM (8 KB, about 10 µs) into a PSRAM buffer under a mutex. It never waits while a game plays (`try`), and waits up to 500 ms on a game switch. `sd_save_load`: one 8 KB read when a game loads (it first waits for a pending write of that game). |

FatFs in ESP-IDF is reentrant, so the two core-0 writers and the load on core 1 may overlap.

## 5. Uploads: `recv` and `tools/gbrv.py put`

```
host                                   board (console task)
recv REL SIZE CRC BAUD\n   ------>     allocates SIZE in PSRAM
                           <------     #RECV ready BAUD      (at 115,200)
(both switch to BAUD)
block 0 (4096 bytes) + CRC-32  --->    reads len+4 bytes with a timeout
                           <------     #A 0   (taken)   or   #N 0   (send it again)
... until SIZE bytes are taken
(both switch back to 115,200 after the last #A)
                           <------     #RECV {"path":...,"bytes":...,"crc":...,"naks":...,"short":...,...}
                           <------     #OK recv
```

Design points:

- **Baud switching stays inside one transfer.** If the host dies in the middle, the board times out on the next block
  and gives up after 9 failures. It always returns to 115,200, so a stuck console needs no reset.
- **Stop-and-wait with 4 KB blocks.** The RX ring was raised to 8 KB so that a whole block and its CRC fit even while
  the console task is not running. The FIFO interrupt fires at 64 of 128 bytes instead of the driver's default 120,
  which leaves 0.2 ms to answer at 3 Mbaud instead of 27 µs.
- **Write to the card only after the whole file is in PSRAM** and its overall CRC matches. The card write then runs
  at card speed without the UART waiting on it. The limit is 16 MB.
- **The block timeout scales with the baud rate:** twice the block's time on the wire plus 100 ms. A block that lost
  bytes then costs 0.1 s at 6 Mbaud. The first version waited 3 s.
- **Uploads are skipped when nothing changed.** Before uploading, `put` asks for `sd crc REL` and skips the upload when
  the card already has the same size and CRC (`--force` uploads anyway).

**Measured** (1 MB of random data unless noted; the game ran with sound during every upload):

| Baud | Time on the wire | KB/s | Resent |
|---|---|---|---|
| 115,200 (64 KB) | 5.67 s | 11 | 0 |
| 921,600 | 11.47 s | 89 | 0 |
| 2,000,000 | 5.35 s | 191 | 0 |
| 3,000,000 | 3.62 s | 283 | 0 |
| 4,000,000 | 2.77 s | 369 | 0 |
| 6,000,000 | 2.01 s | 510 | 0 |
| 3,000,000, 8 MB, twice | 29.5 / 29.4 s | 277 / 279 | 3 / 2 (all short) |
| 6,000,000, 8 MB, twice | 16.3 / 16.7 s | 502 / 489 | 1 / 2 (all short) |

- **Card time:** writing 1 MB takes 1.1-1.4 s, and the read-back check 0.73 s. For 8 MB: 8.8 s and 5.8 s.
- **The retry path was tested on purpose:** `GBRV_PUT_BADCRC=5 GBRV_PUT_SHORT=17` sent one block with a wrong CRC and
  one 100 bytes short. Both were sent again, and the file arrived intact.
- **Default:** 6 Mbaud (`--baud` overrides).

**Open:** about one block in 1,000 arrives short. Short blocks occur at about the same rate per run at 3 and 6 Mbaud
(1-3 per 8 MB, roughly one every 10 s), so the cause is probably not the UART FIFO's latency, which halves at 6 Mbaud.
Something seems to block core 0's UART interrupt for more than 0.2 ms now and then. The status print every 10 s was a
suspect, but it only calls `heap_caps_get_free_size`, which does not walk the heap. Not found yet; each case costs
0.1 s.

## 6. Battery saves

**Which games have one.** A game has a save when its cartridge type byte (0x147) says battery (0x03, 0x06, 0x09, 0x0d,
0x0f, 0x10, 0x13, 0x1b, 0x1e, 0xff) and it has cartridge RAM: Metroid II and SML2 (both MBC1+RAM+BATTERY, 8 KB).

**Attached and detached.**

- `load_game(i, play)` gained the `play` argument.
- **Interactive loads attach:** boot, F1-F3, Esc, `game`, `reset`. The save is read into the cartridge RAM, and a
  shadow copy remembers what the card holds.
- **`run` detaches:** the RAM is zeroed as before, and nothing is written until the next interactive load. Every test
  (lockstep, `compare`, hash lists, benchmarks) starts with `run`, so no test sees a save or overwrites one.
- `sound none` keeps the current state.

**When to write.** `save_check` runs every 64 frames (about once a second), and from `load_game` on a switch or reset
(`force`). The cartridge RAM is written:

- **once it has been unchanged for two checks** after a change. A save action is a burst of writes and then quiet.
- **30 s after the first change** for games that never go quiet. SML2 changes about 290 bytes between offsets 256 and
  3905 every second, also on its title screen: it uses part of its battery RAM as work RAM. The first version wrote
  SML2's save every second (8 KB, 47-61 ms of core 0 each time). Now it writes every 30 s.
- **at once (`force`)** when the game is switched or reset: like a cartridge, the RAM survives the power cycle.

**Cost.** Core 1 pays a `memcmp` of 8 KB against PSRAM once a second, plus a copy when something changed. Core 0 spends
47-64 ms writing and verifying one save.

**Measured:**

| Test | Result |
|---|---|
| First boot, no card file | `#SAVE {"ev":"load","crc32":"dee05370","bytes":-1}` and `"save":1` in the game event |
| SML2 after a reflash | `"bytes":8192` loaded |
| `reset` on SML2 | posted `ram_crc` `b3b161c5` (3 bytes changed), written in 56 ms; after the load `ram_crc` `b3b161c5` |
| `reset` after `compare` | the file's CRC (`sd crc`) `7b0cdf5a` equals the loaded RAM's `ram_crc` `7b0cdf5a` |
| SML | no battery: `"save":0`, no file |
| `compare sml2 1200` with SML2's save on the card | 12 hashes compared, 0 differ (`run` starts from zeroed RAM) |
| After `compare` (SML2 keeps changing its RAM) | 35 s without one `#SAVE` event: the run's state is never written |

**Power-off.** A save made in the game reaches the card about 2-3 s later. For a game that writes constantly, the
last 30 s can be lost when the PicoCalc is switched off: there is no power-fail signal to the P4.

## 7. Console and tools

| Where | Command | What it does |
|---|---|---|
| firmware | `sd` / `sd info` | the mounted card: name, type, size, clock, FAT size and free space (`#SD {...}`) |
| firmware | `sd ls [PATH]`, `sd crc REL`, `sd rm REL` | list a directory; size and CRC-32 of a file; remove a file or an empty directory |
| firmware | `sd mount pc\|mod [KHZ]`, `sd umount`, `sd ldo on\|off`, `sd cd`, `sd bench [MB] [raw]` | bring-up and measurement |
| firmware | `recv REL SIZE CRCHEX [BAUD]` | the board side of an upload |
| host | `tools/gbrv.py put LOCAL REL [--baud N] [--force]` | upload a file to `/sd/gbrv/REL` |
| ticket | `scripts/01-upload-bauds.sh [KB] [BAUDS...]` | the upload measurements of §5 |

## 8. Next

1. **Code images on the card** (GBRV-006 §3.5): `/sd/gbrv/<crc>/images/<name>.img` holds regions linked for the
   executable PSRAM alias with a header (name, options, `compiler_hash`, `abi_hash`), uploaded with `put`. Then
   `images` and `image use NAME` switch between them without reflashing. The P4 compiler (`GBRV_P4JIT`) already loads
   code into executable PSRAM. Missing: the image format, and an image writer on the host.
2. **`get`:** download a file from the card, to back up saves without removing the card. The same block protocol runs
   in the other direction.
3. **ROMs from the card.** The core runs only ROM-only and MBC1 cartridges, and compiled code is tied to a ROM's CRC.
   A ROM from the card would run interpreted only, so this waits for more MBCs or for images.
4. **The module slot** (SDMMC 4-bit, at least 4x faster) when a card is in it. The code path exists (`sd mount mod`),
   untested.
5. **The short blocks** of §5.

## 9. References

- **Pin map:** `~/code/wesen/go-go-golems/esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/design-doc/03-full-rpico-socket-to-waveshare-esp32-p4-pin-map.md`
  lines 113-121 and 165-175. The module's slot: `.../design-doc/01-esp32-p4-picocalc-adapter-design.md` lines 202 and 214.
- **Related tickets:** GBRV-006 design doc §3.5 (images, uploads), GBRV-007 item 2 (saves), GBRV-009 (ds-js-os: no SD
  card support there).
- **Diary:** `log/01-diary.md`.
