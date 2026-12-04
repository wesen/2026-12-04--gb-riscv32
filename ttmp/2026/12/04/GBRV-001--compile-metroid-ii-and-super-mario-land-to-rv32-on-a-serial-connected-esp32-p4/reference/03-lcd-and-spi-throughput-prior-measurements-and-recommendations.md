---
Title: 'LCD and SPI throughput: prior measurements and recommendations'
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://firmware/main/lcd.c
      Note: the driver these recommendations are for (send_lines, lcd_draw_gb, add_device)
    - Path: repo://firmware/main/app_main.c
      Note: lcd_task/offer_frame hand-off that quantizes the display rate to 59.73/n
ExternalSources: []
Summary: "Every PicoCalc/ESP32-P4 LCD measurement from esp32-s3-m5 (0099, 0102), ds-js-os and the go-go-parc vault, the 80 MHz ghosting story, the ESP-IDF clock steps (40/48/60/80 MHz), and a ranked list of changes to firmware/main/lcd.c with expected gains."
LastUpdated: 2026-12-04T02:20:00-05:00
WhatFor: "Deciding how to make the Game Boy picture on the PicoCalc refresh faster without repeating experiments that were already done."
WhenToUse: "Before changing firmware/main/lcd.c, the SPI clock, the frame hand-off in app_main.c, or the scaling."
---

# LCD and SPI throughput: prior measurements and recommendations

## Goal

Collect what earlier work on this exact panel and adapter measured about SPI display throughput, what failed and
why, and turn it into ranked, concrete changes for `firmware/main/lcd.c` (and the hand-off in `app_main.c`).

## Evidence tags and path abbreviations

Every number carries one tag:

- **[HW]** measured on hardware (with where it was measured);
- **[SRC]** read from source code (ESP-IDF or a repository);
- **[DER]** derived by me from measured numbers or from the code (arithmetic, a model); not measured;
- **[UNTESTED]** a proposal nobody has tried on this panel.

| Abbreviation | Path |
|---|---|
| `E5` | `/home/manuel/workspaces/2025-12-21/echo-base-documentation/esp32-s3-m5` (the copy with the most ticket material; the same repo is at `/home/manuel/code/wesen/go-go-golems/esp32-s3-m5`) |
| `O99` | `E5/0099-esp32-p4-picocalc-display-keyboard` |
| `PCT` | `E5/ttmp/2026/06/01/ESP32-P4-PICOCALC--esp32-p4-wifi6-as-picocalc-mcu-replacement-rp2350-swap` |
| `G04` | `PCT/design-doc/04-picocalc-lcd-spi-throughput-optimization-guide.md` |
| `PCD` | `PCT/reference/01-investigation-diary.md` |
| `R0102` | `E5/ttmp/2026/06/25/0102-PICOJS-LCD-RENDERER--0102-picojs-lcd-frame-renderer/reference/01-implementation-diary.md` |
| `DS` | `/home/manuel/code/wesen/2026-10-20--ds-js-os` |
| `VAULT` | `/home/manuel/code/wesen/go-go-golems/go-go-parc` |
| `IDF` | `/home/manuel/esp/esp-idf-5.4.2` |
| `GBD` | our main diary, `ttmp/2026/12/04/GBRV-001--*/log/01-diary.md` |

## 1. Summary

1. **The display rate is set by the frame hand-off, then by the wire.** `offer_frame()` (`app_main.c:137-143`) hands
   a picture to the LCD task only at a Game Boy frame boundary and only if the task is idle. A picture that takes
   T ms is therefore shown every `ceil(T / 16.74)` frames: **59.73, 29.9, 19.9 fps** for T below 16.7, 33.5, 50.2 ms
   [DER from the code; matches `lcd_fps` 20.0 at 40 MHz, `GBD:336`, and ~29.8 fps at 48-80 MHz, `GBD:424-427`
   [HW]].
2. **Our driver is already at the wire limit.** A full 2x picture (184,320 bytes) takes 37.3 / 31.2 / 25.1 / 18.9 ms at
   40 / 48 / 60 / 80 MHz; the overhead over wire time is about 0.5 ms per picture [HW, `GBD:424-427`]. Chunk size,
   queue depth, polling vs interrupt and CPU conversion together cost at most that 0.5 ms. None of them is worth
   tuning for speed.
3. **The clock has exactly four useful steps between 40 and 80 MHz: 40, 48, 60, 80 MHz** [SRC, IDF clock code;
   75 → 60 MHz [HW] in `G04:296`]. With the current hand-off, 48, 60 and 80 MHz all give ~30 fps; 80 MHz alone
   cannot reach 60 fps because 18.9 ms > 16.74 ms.
4. **Ranked changes** (section 6): (1) a "latest frame" mailbox hand-off: 26.8 / 39.9 / 52.9 fps at 40 / 60 / 80 MHz
   instead of 19.9 / 29.9 / 29.9 [DER from HW times]; (2) 60 MHz as the safe default, 80 MHz only after a stress-pattern
   check; (3) fewer bytes for a true 60 fps: RGB444 at 80 MHz (14.3 ms) [UNTESTED], or a 1.5x picture at >= 60 MHz
   (14.3 ms) [DER], or dirty lines when <= ~120 lines change at 80 MHz [DER]; (4) dirty-run gap threshold 3 → 0-1
   [DER]; the rest are guards and minor.
5. **Ghosting.** The only report is from esp32-s3-m5 ticket 0102 on 2026-06-25, on the same board (CH343
   `5B61091051`): while text frames were rendered at 80 MHz "the user reported ghosted/duplicated pixels"; the agent
   lowered the default to 40 MHz and the user answered "ok it works now also" (`R0102:127, 137`). It was never
   explained, never reproduced, and no clock between 40 and 80 MHz was tried. Three weeks earlier the same board had
   passed visual checks of bars, 1-pixel stripes, checkerboard and diagonals at 80 MHz (`PCD:1331`,
   `PCT/tasks.md:14, 18`). ds-js-os's "80 MHz worked once but ghosted on the removable display"
   (`DS/apps/js/picocalc/drivers/display.js:9`) is a copy of that conclusion, not a new observation (section 5).

## 2. Our current path in numbers

`firmware/main/lcd.c` (commit 72c06d9): SPI2, mode 0, `SPI_CLK_SRC_SPLL`, `queue_size` 4 (`lcd.c:60-63`); two
32 KB internal DMA-capable bounce buffers aligned with `esp_cache_get_alignment` (`lcd.c:89-95`); a picture is
`window()` (CASET, RASET, RAMWR as five polling transactions, `lcd.c:30-58`) followed by queued 20,480-byte
transactions of 16 Game Boy lines each, refilled double-buffered (`lcd.c:152-178`); only runs of changed lines are
sent, with gaps of up to 3 unchanged lines merged into a run (`lcd.c:180-203`).

Measured by the main agent with `lcd full on` on the Metroid II title, firmware 72c06d9 (`GBD:424-427`):

| SCLK (actual) | `lcd_us` per full picture [HW] | wire time for 184,320 B [DER] | overhead [DER] | displayed now [HW] | with a mailbox hand-off [DER] |
|---:|---:|---:|---:|---:|---:|
| 40 MHz | 37,344 µs | 36,864 µs | 480 µs | 19.8 fps | 26.8 fps |
| 48 MHz (requested 53) | 31,194 µs | 30,720 µs | 474 µs | ~29.8 fps | 32.1 fps |
| 60 MHz | 25,058 µs | 24,576 µs | 482 µs | ~29.8 fps | 39.9 fps |
| 80 MHz | 18,907 µs | 18,432 µs | 475 µs | ~29.8 fps | 52.9 fps |

The constant ~0.48 ms covers the window commands, 9 chunk hand-overs, the palette conversion, the cache write-back
spi_master does before each DMA transaction (`IDF/components/esp_driver_spi/src/gpspi/spi_master.c:1178`), and the
final waits. It is 1.3% of the picture at 40 MHz and 2.5% at 80 MHz.

Budget for 60 fps [DER]: a picture must finish in less than 16.74 ms, so with 0.5 ms overhead at most
16.2 ms × SCLK/8 bytes: 162 KB at 80 MHz (127 doubled Game Boy lines), 122 KB at 60 MHz (95 lines), 97 KB at
48 MHz (76 lines), 81 KB at 40 MHz (63 lines). Keep ~1 ms margin for task latency and pacing jitter.

## 3. Prior measurements

### 3.1 esp32-s3-m5 project 0099 (same board, same pins, 2026-06-01)

Setup: Waveshare ESP32-P4-WIFI6 in the PicoCalc through the same-position adapter (SCK 3, MOSI 2, CS 7, DC 24,
RST 25; GPIO matrix, not the SPI2 IO-MUX pins), ESP-IDF 5.4.2, `SPI_CLK_SRC_SPLL`, `queue_size` 4, one 32 KiB
internal DMA buffer, polling transfers unless "queued" (`G04:113-125`, `O99/main/app_main.c:54-57, 197-201`).

| What | Number | Tag | Evidence |
|---|---|---|---|
| Full 320×320 fill, 512-byte chunks (~400 transactions) | ~32 ms/fill | [HW] | `G04:55`, `G04:177` |
| Full fill, 32 KiB chunks (~7 transactions) | 21 ms/fill; `lcd bench 50` 1071 ms = 21.4 ms, 9337 KiB/s | [HW] | `G04:56-57, 245-246` |
| Wire floor for 204,800 B at 80 MHz | 20.48 ms; measured efficiency 95.6% | [DER] | `G04:162-170` |
| `lcd bars` | 33 → 26 ms | [HW] | `G04:58-59` |
| CPU-generated patterns (checker/stripes/diagonal), polling | 34 / 32 / 33 ms; i.e. ~11-13 ms of serial CPU generation per 102,400 px | [HW] / [DER] | `G04:60-62` |
| One window setup (CASET+RASET+RAMWR, polling) | 0.146-0.148 ms (window_ms/ops: 59/400 text rows, 73/500 movebench, 178/1200 mixedbench) | [DER from HW] | `G04:78, 80, 92` |
| 16×16 dirty rect | 1170 rects/s (0.85 ms each; 512 B payload) | [HW] | `G04:63, 251` |
| 320×16 row | 546 rows/s (1.83 ms each; 10 KB payload) | [HW] | `G04:66, 254` |
| Text screen 8×16, polling vs queued (double buffer) | 950 → 568 ms per 20 screens (21 → 35 screens/s); render 461-463 ms unchanged, wait 21 ms | [HW] | `G04:77-78, 440-445` |
| Moving 128×128 rect, polling vs queued | 180 → 286 frames/s, payload up to 9181 KiB/s | [HW] | `G04:85-86, 457` |
| Mixed small rects (24×16 × 6/frame), polling vs queued | 566 → 633 frames/s; "command/window overhead becomes the dominant cost" | [HW] | `G04:91-92, 475` |
| Requested 75 MHz | actual 60 MHz | [HW] | `G04:296` |
| Requested 90 MHz | rejected: `spi_master: spi_bus_add_device(432): invalid sclk speed` / `lcd speed requested=90000000 err=ESP_ERR_INVALID_ARG actual_khz=80000` | [HW] | `PCD:1248-1249` |
| Visual checks at 80 MHz | bars "looked good"; stripes, checker, diagonal and terminal patterns confirmed; queued output never confirmed | [HW, operator] | `PCD:1331`; `PCT/tasks.md:14, 18, 24` |

Lessons stated there: the gain came from transaction count, not clock ("The major win was reducing transaction count,
not changing SCLK", `PCD` Step 8 "What I learned"); queueing overlaps CPU rendering with DMA but does not speed up
transfers that are already large (`G04:445, 460, 520`); "the next performance gains ... must come from reducing
overhead and sending fewer or better-batched pixels" (`VAULT/Projects/2026/06/01/ARTICLE - ESP32-P4-WIFI6 as PicoCalc MCU - Deep Technical Dive.md:1197`).

Never done in 0099 (open backlog `G04:341-358`): ST7365P vertical scroll, `esp_lcd_panel_io_spi`, a speed sweep
80/60/40/20 MHz for artifacts, and IO-MUX rerouting (GPIO28-31).

### 3.2 ESP-IDF 5.4.2 limits [SRC]

- Ceiling: `clock_speed_hz <= MIN(clock_source_hz / 2, 80 MHz)` (`IDF/components/esp_driver_spi/src/gpspi/spi_master.c:432`).
  `SPI_CLK_SRC_DEFAULT` is XTAL 40 MHz on the P4 (`IDF/components/soc/esp32p4/include/soc/clk_tree_defs.h:489`), hence
  the original 20 MHz cap; SPLL is 480 MHz (`clk_tree_defs.h:153`).
- Clock steps: the driver picks an integer pre-divider `d = round(480 / (2 × request))` (`spi_master.c:433-445`,
  `IDF/components/hal/hal_utils.c:113-141`), giving a source of 240/d MHz = 80, 60, 48, 40, 34.3, 30 MHz; it uses the
  source directly if the request exceeds 3/4 of it, else divides further (`IDF/components/hal/esp32p4/include/hal/spi_ll.h:803-860`).
  My re-implementation (scratch script, [DER], validated by the [HW] 75 → 60 MHz point): requests 41-53 MHz → 48 MHz,
  54-77 MHz → 60 MHz, 78-80 MHz → 80 MHz. `lcd mhz 50` and `lcd mhz 70` therefore run at 48 and 60 MHz.
  The main agent observed the same 53 → 48 MHz [HW, `GBD:424`].
- DMA transaction ceiling: `SPI_LL_DMA_MAX_BIT_LEN (1 << 18)` = 32,768 bytes (`spi_ll.h:41`).
- A TX buffer whose address or length is not a multiple of the cache line, or that is not DMA-capable (PSRAM),
  is copied into a fresh `heap_caps_aligned_alloc(..., MALLOC_CAP_DMA)` block of the transaction's size
  (`spi_master.c:1156-1169`). `SPI_TRANS_DMA_BUFFER_ALIGN_MANUAL` (`IDF/components/esp_driver_spi/include/driver/spi_master.h:119`)
  turns that silent copy into `ESP_ERR_INVALID_ARG`.

### 3.3 ds-js-os (picocalc-os on the P4, 2026-10/11)

| What | Number | Tag | Evidence |
|---|---|---|---|
| Clock | 40 MHz requested, "40000 kHz actual" | [HW] | `DS/ttmp/2026/10/24/PICOCALC-P4-PORT--*/log/01-diary.md:236` |
| Bus efficiency with many small rectangles (each CASET/RASET/RAMWR/pixels as four queued requests from JS) | "468,834 bytes in 120 ms of bus time (93.8 ms on the wire, about 78%)" | [HW] | `DS/ttmp/2026/10/24/PICOCALC-P4-PORT--*/design-doc/01-*.md:830` |
| Full-screen flush | "204,800 bytes, about 41 ms at 40 MHz" | [DER] | same doc `:566` |
| Per-chunk cost in the simulator | 12 µs per 32 KiB chunk (`spi_chunk_us = 12`) | model, not measured | `DS/firmware/nucleus/kernel.c:53`, `DS/firmware/sim/bus_sim.c:72` |
| Display driver turn | 10.593 ms per turn over 58 turns (mixed partial flushes) | [HW] | `DS/ttmp/2026/11/01/PICOCALC-SPEED--*/log/01-diary.md:430` |

The SPI path (`DS/firmware/port/esp32p4/main/bus_p4.c:151-220`) is the template ours follows: aligned internal bounce
buffers, pixels byte-swapped into them, ≤ 4-byte parameters through `SPI_TRANS_USE_TXDATA`, queued pixel chunks with
the tail of a rectangle split off so that no transaction needs spi_master's copy.

RASTER-PIE measured PIE only for rasterizing, not for the panel: broadcast 8×RGB565 stores cut a full chess draw from
4.301 to 3.897 ms (9.4%) and those numbers "end before framebuffer commit, DMA, or panel transfer"
(`DS/ttmp/2026/11/20/PICOCALC-RASTER-PIE--*/analysis/01-where-vector-stores-help-the-chess-raster.md:51, 63-73`) [HW].
TYPED-PIE notes that the IDF 5.4.2 FreeRTOS port saves and restores q0-q2 and q4-q7 but not q3 on a task switch
(`DS/ttmp/2026/11/20/PICOCALC-TYPED-PIE--*/design-doc/02-independent-review.md:23`) [SRC] — relevant if PIE code
ever runs in the LCD task.

### 3.4 The vault (go-go-parc)

- RP2350 Pico SDK firmware on the original PicoCalc wiring: requests above 75 MHz quantize to `actual=75000000`
  "and 75 MHz is stable on the tested PicoCalc"; "`profile minimal` works well"; "Both `pixfmt 565` and `pixfmt 666`
  work" [HW] (`VAULT/Projects/2026/05/09/ARTICLE - PicoCalc Pico SDK Display Bringup - ILI9488 Serial REPL Deep Dive.md:83-87, 322-336, 474`).
  So the panel and the PicoCalc board traces carry 75 MHz cleanly from an RP2350; the P4 adapter path is the unknown.
- The P4 deep dive tells the 0099 story with the same numbers and adds: with the default clock source the driver
  "rejected 40 MHz, 75 MHz, and 80 MHz during `spi_bus_add_device()`" (`VAULT/.../ARTICLE - ESP32-P4-WIFI6 as PicoCalc MCU - Deep Technical Dive.md:1037-1041`),
  80 MHz output "stable ... in color bars, checkerboards, stripes, diagonals" (`:1246`, `:1267`), and recommends a
  hardware revision that routes the LCD to the SPI2 IO-MUX pins GPIO28-31 for "high-frame-rate display work" (`:1056`, `:174`).
- The PicoCalc LCD spec collected for the P4 ticket lists the full vendor init (unlock `F0 C3/96`, FRMCTR `B1 A0`,
  power, VCOM, gamma) and says COLMOD 0x55 "is silently ignored" without the unlock (`PCT/sources/picocalc-lcd-spec.md:175-216`),
  and that the ST7365P datasheet is "not publicly available" (`:271`). On this panel the minimal init (no unlock)
  shows correct RGB565 colours [HW, 0099 and our firmware], so that claim does not hold here.
- Ghosting elsewhere in the vault and in ds-js-os concerns e-paper (PaperS3 partial refreshes), unrelated.

## 4. What failed, and why

| Failure | Exact text | Cause | Evidence |
|---|---|---|---|
| Any clock above 20 MHz with the default source | `E (...) spi_master: spi_bus_add_device(432): invalid sclk speed` / `lcd init: ESP_ERR_INVALID_ARG` | `SPI_CLK_SRC_DEFAULT` = XTAL 40 MHz, limit is source/2 | `VAULT/.../Deep Technical Dive.md:1037-1041`; `R0102:169` |
| 90 MHz with SPLL | `lcd speed requested=90000000 err=ESP_ERR_INVALID_ARG actual_khz=80000` | driver's hard 80 MHz cap | `PCD:1248-1249` |
| 512-byte transfers | ~32 ms per full fill vs 21 ms | ~400 transactions per frame | `G04:177` |
| Unaligned transactions after a heap change | `[ 28743.244] display crashed handling flush: spi2: ESP_ERR_NO_MEM (drivers/display.js:43:22)` | spi_master copies an unaligned buffer into a new block "as large as the transaction, up to 32 KB" | `DS/ttmp/2026/11/01/PICOCALC-SPEED--*/log/01-diary.md:380-381, 409-410, 442` |
| Wrong colours in 0102 text | swatches right, text "blue and purple" | `blit_rect` sent little-endian `uint16_t` pixels; fixed by packing high byte first | `E5/ttmp/2026/06/24/ESP32-P4-VISUAL-QUICKJS-REPL--*/reference/01-investigation-diary.md:950-960` |
| Ghosting at 80 MHz | "ghosted/duplicated pixels" (paraphrased by the agent) | not established; agent's guess: "signal margin or panel bus timing" | `R0102:127, 133` |
| Small-rectangle workloads | 78% bus efficiency at 40 MHz; 0099 mixedbench window time 178 ms vs wait 42 ms | per-transaction and per-window software overhead | `DS P4-PORT design-doc:830`; `G04:92, 475` |

Our `lcd.c` already avoids the first five (SPLL source, ≤ 32 KB transactions, aligned internal buffers with
lengths that are multiples of 64 bytes, explicit big-endian palette words).

## 5. The ghosting story

- **Where and when.** esp32-s3-m5 ticket `0102-PICOJS-LCD-RENDERER`, Step 2, commit `263323f` (2026-06-25). The
  board was the same Waveshare P4 in the same PicoCalc as 0099 and as ours (flashes on
  `/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00`,
  `E5/ttmp/2026/06/25/0102-PICOJS-FRAME-TIMERS--*/reference/01-implementation-diary.md:138`).
- **What was seen.** The user, while PicoJS text frames (40×20 cells of 8×16 glyphs) were blitted row by row through
  `components/picocalc_lcd` at 80 MHz (polling transfers, one 32 KiB DMA buffer, a window per row), reported a
  display corruption. The diary records it only as "after the user reported ghosted/duplicated pixels"
  (`R0102:127`); the timer ticket calls it "A display corruption report ... traced separately to the LCD SPI clock
  margin" (`0102-PICOJS-FRAME-TIMERS` diary `:145`). No photo, no exact words, no pattern test.
- **What was done.** Default lowered from 80 to 40 MHz, SPLL kept (`components/picocalc_lcd/picocalc_lcd.c:25-31`);
  the user: "ok it works now also" (`R0102:137`). The agent's reasoning: "The ghosted display symptom looked like
  signal margin or panel bus timing rather than a text layout bug; reducing SPI clock was the smallest reversible
  hardware fix" (`R0102:133`). It flagged "users with shorter/cleaner signal paths may want a configurable rate"
  (`R0102:156`).
- **What was not done.** No return to 80 MHz to reproduce, no 48 or 60 MHz, no scope, no stress pattern. The
  same-unit 80 MHz visual passes in 0099 three weeks earlier were not reconciled with it.
- **How it propagated.** `components/picocalc_lcd/picocalc_lcd.c:25-31` ("the removable PicoCalc display path can show
  ghosted/duplicated pixels at that rate") → ds-js-os's first import `93d101c` (2026-10-24) as
  `display.js:9` "80 MHz worked once but ghosted on the removable display" → its P4-PORT design doc (`:143-144`) and
  our platform reference (`reference/01-*.md:160-162`).
- **Explanation status: never explained.** Plausible mechanisms, all [DER] hypotheses: (a) setup/hold margin on the
  GPIO-matrix SCK/MOSI pair: at 80 MHz MOSI changes on the falling edge 6.25 ns before the panel samples on the
  rising edge, and the matrix adds pin delay and skew (12.5 ns at 40 MHz); a late bit shifts every later pixel until
  the next RAMWR, which would look like duplicated or smeared pixels; (b) contact or cable change on the
  "removable" display between 2026-06-01 and 2026-06-25; (c) the 0102 workload (hundreds of short windows per screen)
  stresses command/data switching more than 0099's full-screen patterns. The RP2350 running the same panel at 75 MHz
  without the adapter (section 3.4) points at the adapter path rather than the panel.

## 6. Recommendations for `lcd.c`, ranked by expected gain

### R1. Hand the LCD the newest finished frame (mailbox / triple buffer) — largest gain at every clock

Change: keep three 23,040-byte shade buffers. The emulation task copies each finished frame into the buffer that is
neither being drawn nor published, then publishes it as "latest" (an index swap under a critical section, or
`xQueueOverwrite` on a length-1 queue). The LCD task, when it finishes a picture, immediately takes "latest" if it is
newer than what it drew; otherwise it blocks. `lcd_draw_gb`'s `last[]` comparison stays correct because it compares
with the picture actually drawn.

Gain [DER from the HW times in section 2]: 19.8 → 26.8 fps at 40 MHz, 29.8 → 39.9 at 60 MHz, 29.8 → 52.9 at 80 MHz.
Cost: a 23 KB memcpy per emulated frame on core 1 and 46 KB more RAM (PSRAM is fine; the LCD reads it once).
Trade-off: frames are dropped irregularly (at 80 MHz about one in eight) instead of every other one, which can
judder on smooth scrolling; keep the current mode selectable (`lcd sync on|off`) and let the user judge.

### R2. Clock: 60 MHz as the default; 80 MHz only after a stress test on this unit

- 48 MHz gives ~30 fps today but only 2.3 ms of margin (31.2 of 33.5 ms) [HW/DER]; 60 MHz gives ~30 fps with
  8.4 ms margin and 39.9 fps with R1; 80 MHz gives 52.9 fps with R1 [DER].
- `lcd mhz N` should print the actual clock (it does: `lcd_set_hz` logs `khz`); document that only 40/48/60/80 MHz
  exist in that range (section 3.2).
- Add `lcd test` patterns that make bit errors visible, and use them at each clock before changing the default:
  0099's 1-pixel black/white stripes and checkerboard (`G04:314`), plus a field of RGB565 `0x5555`/`0xAAAA`
  (alternating bits on MOSI, the highest data-toggle rate) and a 1-pixel diagonal. Leave `lcd full on` running a
  scrolling game for minutes. Record the result in the diary with a photo. This is the experiment that 0102 never did.
- If 80 MHz fails and 60 MHz passes, that is the signature `G04:296` predicted for an adapter limited by signal
  integrity; the hardware fix is routing SCK/MOSI to the SPI2 IO-MUX pins (GPIO28-31), which still caps at 80 MHz.

### R3. Send fewer bytes, for a real 59.7 fps

A full 2x RGB565 picture needs 18.9 ms at 80 MHz; 60 fps needs < 16.7 ms (section 2). Options, best first:

1. **RGB444 (12 bits per pixel)** [UNTESTED]: COLMOD `0x53` (DBI field 011). A horizontally doubled Game Boy pixel is
   two identical 12-bit pixels = exactly 3 bytes, so the palette becomes four 3-byte patterns
   `(r<<4|g), (b<<4|r), (g<<4|b)` and a doubled panel row is 480 bytes (960 per Game Boy line, 15 cache lines).
   Picture: 138,240 B → 13.8 ms + 0.5 ms at 80 MHz (59.7 fps), 18.9 ms at 60 MHz (29.9 fps, 52.9 with R1) [DER].
   Four DMG shades lose nothing at 4 bits per channel. Whether the ST7365P accepts 12-bit over SPI is unknown (no
   public datasheet, `picocalc-lcd-spec.md:271`; only 565 and 666 were ever tried, vault `:85`). Test: one command
   plus a bars picture; garbage colours mean "not supported".
2. **1.5x picture (240×216, centred)** [DER]: 103,680 B → 10.4 / 13.8 / 17.3 ms at 80 / 60 / 48 MHz (+0.5): 59.7 fps
   from 60 MHz up. Nearest-neighbour 1.5x makes columns alternately 2 and 1 pixels wide (visible shimmer when
   scrolling); averaging the middle column into an in-between shade looks smoother. A user choice of picture
   quality, so offer it as `lcd scale 2|1.5`.
3. **Dirty lines (already implemented)**: at 80 MHz a picture with ≤ ~120 changed Game Boy lines (one run) fits in a
   frame [DER: 0.5 + n × 0.128 ms < 16]. Scrolling gameplay changes most lines, title and menu screens few; the
   `lcd_lines` statistic shows which case a game is in. With R1 every saved line shortens the picture.
4. Rejected [DER]: drawing each Game Boy line once with black "scanline" rows needs a window per line
   (144 × ~0.15 ms = 21.6 ms of commands); 2x horizontal × 1x vertical distorts the aspect ratio.

### R4. Make the dirty-run gap match the costs (small, only for partial pictures)

A window costs ~0.15 ms of software (polling; [DER from HW], `G04:78, 80, 92`) regardless of the clock; one doubled
Game Boy line costs 0.256 ms at 40 MHz and 0.128 ms at 80 MHz of wire time [DER]. Merging a gap of 3 unchanged lines
(`lcd.c:190-195`) spends 0.38-0.77 ms to save 0.15 ms. Use a gap of 0 at 40-60 MHz and at most 1 at 80 MHz.

### R5. Guards that cost nothing

- Set `SPI_TRANS_DMA_BUFFER_ALIGN_MANUAL` on the pixel transactions (`queue()` in `lcd.c:114-119`) so a future
  unaligned length fails loudly instead of triggering the 20-32 KB copy that crashed ds-js-os with `ESP_ERR_NO_MEM`.
- Keep the bounce buffers internal: spi_master copies PSRAM buffers on every transaction (`spi_master.c:1164-1169`).
- Do not mix polling transactions with queued ones in flight; `lcd.c` already waits for all results before the next
  `window()` (the D/C invariant, `G04:434-436`).

### R6. Not worth doing for speed (measured or bounded)

| Idea | Why not | Tag |
|---|---|---|
| Larger chunks (25 lines = 32,000 B, 6 instead of 9 transactions) | the whole per-picture overhead is ~0.48 ms; saving 3 hand-overs is < 0.1 ms | [DER from HW] |
| Deeper queue / third bounce buffer | conversion of 16 lines is far shorter than their 2-4 ms on the wire, so DMA never waits for the CPU | [DER] |
| Polling instead of interrupts for pixels | 0099 shows queued beats polling whenever there is CPU work to overlap (`G04:77-78`) | [HW] |
| PIE for the palette conversion | the conversion is inside the 0.48 ms total overhead and overlapped with DMA | [DER from HW] |
| `spi_device_acquire_bus` / `SPI_TRANS_CS_KEEP_ACTIVE` / D/C in `pre_cb` to queue the window commands | saves part of ~0.15 ms per window; matters only for many-run pictures | [DER] |
| More than 80 MHz | rejected by the driver (`spi_master.c:432`; `PCD:1248`) | [HW] |
| QSPI or dual-lane modes | the panel has one data line (MOSI, GP11); MISO is unused | [SRC] |

### R7. Panel commands: none helps throughput; tearing cannot be fixed

- **TE (tearing effect)**: the adapter has no TE line (`reference/01-*.md:104`), so writes cannot be synchronized with
  the panel scan. At 20-30 fps each picture spans one or two panel refreshes, so moving scenes show a tear line;
  a faster picture shortens the window. Nobody has measured the panel's refresh rate.
- **FRMCTR (`B1`)**: the RP2040 init sets `B1 A0` (`picocalc-lcd-spec.md:186`); ours and 0099 leave the default.
  It changes the panel's refresh rate, not the bus; untried on the P4 [UNTESTED].
- **Vertical scroll (`33`/`37`)**: in 0099's backlog, never tried (`G04:343-344`). Useless for Game Boy games, which
  scroll horizontally and keep static status rows.
- **Partial mode (`30`/`12`)**: limits the shown area; no bus gain.

## 7. How to verify each change on the board

```text
lcd full on          # every picture redraws all 144 lines
lcd mhz 60           # then 80; stats prints lcd_khz, lcd_us, lcd_fps, lcd_lines
stats
lcd full off         # back to dirty lines; compare lcd_lines per game while playing
```

Expected after R1 with `lcd full on`: `lcd_fps` ≈ 1e6 / `lcd_us` (26.8 / 39.9 / 52.9 at 40 / 60 / 80 MHz) instead of
59.73 / ceil(`lcd_us` / 16,743). Expected after RGB444 at 80 MHz: `lcd_us` ≈ 14,300 and `lcd_fps` 59.7.

## Related

- `reference/01-picocalc-esp32-p4-platform-reference.md` section 1 (pins, init, SPI rules).
- `log/05-diary-lcd-speed-survey.md` (how this survey was done; clock model).
- `GBD` step with the 72c06d9 measurements.
