---
Title: 'Diary: lcd-speed-survey'
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T01:39:05.387173376-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: lcd-speed-survey

Subagent diary for the LCD/SPI throughput survey on GBRV-001: collect what earlier PicoCalc/ESP32-P4 display work
measured (esp32-s3-m5 project 0099 and its tickets, ds-js-os, the Obsidian vault) and turn it into recommendations
for `firmware/main/lcd.c`. Read-only research: no commits, no serial port, no edits in other repositories. Format
from `/AGENTS.md`.

## Step 1: Take the assignment, read our lcd.c, locate the prior work

The main agent spawned me as a research subagent. I read `AGENTS.md`, created this diary with
`docmgr doc add --ticket GBRV-001 --doc-type log --title "Diary: lcd-speed-survey"` (it became
`log/05-diary-lcd-speed-survey.md`), read our `firmware/main/lcd.c`, `lcd.h` and the display hand-off in
`firmware/main/app_main.c` (`lcd_task`, `offer_frame`), then located the prior work in both copies of the
esp32-s3-m5 repository.

### Prompt Context
**User prompt (verbatim):** "You are a research subagent on ticket GBRV-001 in /home/manuel/code/wesen/2026-12-04--gb-riscv32. Read /home/manuel/code/wesen/2026-12-04--gb-riscv32/AGENTS.md first and obey it, especially the MANDATORY diary: `cd /home/manuel/code/wesen/2026-12-04--gb-riscv32 && docmgr doc add --ticket GBRV-001 --doc-type log --title \"Diary: lcd-speed-survey\"` and write entries in the AGENTS.md format as you work. Do NOT commit; do NOT touch the serial port or the board; do not modify the other repositories.

## Goal
Our standalone firmware (`firmware/main/lcd.c`, read it first, plus `firmware/main/app_main.c` lcd_task/offer_frame) draws the 160x144 Game Boy picture 2x (320x288 of the 320x320 ST7365P panel) over SPI2 with raw spi_master, 40 MHz, two 32 KB internal DMA bounce buffers, 16 GB lines (20480 bytes) per transaction, RGB565 big-endian; it reaches ~20 frames/s. I just added runtime clock switching (`lcd mhz N`) and dirty-row updates. The user wants the display faster and pointed at prior optimization work. Find what was learned and measured there and turn it into concrete recommendations for our lcd.c.

Look in:
1. `/home/manuel/workspaces/2025-12-21/echo-base-documentation/esp32-s3-m5` — especially project `0099-esp32-p4-picocalc-display-keyboard` and its ticket docs (a throughput guide, design-doc/04-* was cited: 80 MHz full fills at 21 ms, chunk-size experiments, 75 MHz requested gives 60 MHz actual, ghosting). Also any other P4/PicoCalc display tickets there. (The same repo may also exist at /home/manuel/code/wesen/go-go-golems/esp32-s3-m5 — check both; prefer whichever has the docs.)
2. `/home/manuel/code/wesen/2026-10-20--ds-js-os` — ttmp tickets about display speed / SPI / compositor / PICOCALC-SPEED / RASTER-PIE, `firmware/port/esp32p4/main/bus_p4.c`, `apps/js/picocalc/drivers/display.js` (the \"80 MHz ghosted\" note), any measurements of SPI clock vs visual quality, partial/dirty-region updates, queue depth, transaction sizes, using PSRAM vs internal buffers, `SPI_TRANS_*` flags, ISR vs polling, CPU cost of pixel conversion, and whether anyone tried QSPI/other modes or the panel's own scrolling/partial-mode commands, frame-rate control (FRMCTR) or tearing.

Write a reference doc: `docmgr doc add --ticket GBRV-001 --doc-type reference --title \"LCD and SPI throughput: prior measurements and recommendations\"` with: every relevant measurement (setup, number, file:line evidence), what failed and why (exact quotes where possible), and a ranked list of concrete changes for our lcd.c with the expected gain (e.g., clock, chunk size, queue depth, avoiding per-chunk overhead, polling vs interrupt transactions, CPU conversion cost, dirty rows, scaling choices like 2x vs 1.5x, panel commands). Mark clearly which numbers were measured on hardware and which are derived.

Final report to me (<= 400 words): doc path, the top recommendations with evidence, and the ghosting story (what was seen at 80 MHz, on which setup, whether it was ever explained)."

A follow-up from the coordinator, relaying the user: "also look at writeups in ~/code/wesen/go-go-golems/go-go-parc (Manuel's Obsidian vault). Search it for PicoCalc / ESP32-P4 / ST7365P / ILI9488 / SPI throughput / display speed / ghosting / PIE notes [...] Read only; do not modify the vault. Include relevant findings with file references in your doc."

**Assistant interpretation:** Survey three bodies of prior work (esp32-s3-m5 0099 + tickets, ds-js-os, the vault),
extract every display/SPI measurement with file:line evidence, and write a ranked recommendation list for our
`lcd.c` into a new GBRV-001 reference doc.
**Inferred user intent:** Make the Game Boy picture on the PicoCalc refresh faster without re-running experiments
that were already done, and without walking into the 80 MHz ghosting problem blind.
**Commit (code):** N/A (research only; the main agent commits)

### What I did
- Read `firmware/main/lcd.c` (203 lines), `lcd.h`, and `app_main.c:117-139` (`lcd_task`, `offer_frame`).
- Found both repo copies; the echo-base workspace copy has more ticket material (extra `design/`, `scripts/`,
  `0099/sdkconfig`, `partitions`), so I cite that one.
- Read `ESP32-P4-PICOCALC/design-doc/04-picocalc-lcd-spi-throughput-optimization-guide.md` in full and the
  investigation diary steps 8-9.
- Traced the "ghosted/duplicated pixels" comment in `components/picocalc_lcd/picocalc_lcd.c:25-31` to commit
  `263323f` ("0102: add PicoJS timers input and LCD rendering", 2026-06-25), which lowered the default from 80 to
  40 MHz.

### Why
The recommendations have to be grounded in what was measured on the same panel and the same adapter pins
(SCK 3, MOSI 2, CS 7, DC 24, RST 25), which 0099 shares with our firmware.

### What worked
- The 0099 guide has a full measured table at actual 80 MHz (21 ms full fill, 9.1-9.3 MiB/s) and the
  polling-vs-queued comparisons.

### What didn't work
- `grep -rn -i "ghost" --include=*.md .` failed under zsh with `(eval):1: no matches found: --include=*.md`;
  quoting the glob (`--include='*.md'`) fixed it.
- The 0102 commit that dropped to 40 MHz carries no measurement and no diary explanation; the ticket's diary still
  says "validated 80 MHz" at lines 254, 305, 433.

### What I learned
- Our hand-off quantizes the display rate: the emu offers a frame only at a frame boundary and only if the lcd task
  is idle, so the display runs at 59.73/ceil(draw_ms/16.74): 20 fps means one picture takes between 33.5 and 50 ms.
  At 40 MHz the 184,320-byte 2x picture alone is 36.9 ms on the wire (derived), which explains the 20 fps exactly.

### What was tricky to build
N/A so far.

### What warrants a second pair of eyes
N/A so far.

### What should be done in the future
- Continue with ds-js-os (bus_p4.c, display.js, PICOCALC-SPEED / RASTER-PIE tickets) and the vault.

### Code review instructions
N/A (no code).

### Technical details
- Ghosting comment: `esp32-s3-m5/components/picocalc_lcd/picocalc_lcd.c:25-31`, introduced in `263323f`.

## Step 2: Survey ds-js-os, the 0102 tickets and the vault; find the primary ghosting report

I read ds-js-os's panel path (`firmware/port/esp32p4/main/bus_p4.c:151-220`, `apps/js/picocalc/drivers/display.js`)
and the tickets that measured it (PICOCALC-P4-PORT, PICOCALC-SPEED, PICOCALC-RASTER-PIE), then followed the
40 MHz decision back to its origin. The ds-js-os comment is a copy: it arrived with the first import (`93d101c`,
2026-10-24) and repeats the esp32-s3-m5 component comment. The primary record is the esp32-s3-m5 ticket
`0102-PICOJS-LCD-RENDERER` (diary Step 2, commit `263323f`, 2026-06-25): the user reported "ghosted/duplicated
pixels" while PicoJS text frames were rendered at 80 MHz; the agent lowered the default to 40 MHz and the user
answered "ok it works now also". Nothing else was measured.

### Prompt Context
**User prompt (verbatim):** see Step 1 (and the coordinator's vault follow-up quoted there).
**Assistant interpretation:** Collect every display measurement and failure with file:line evidence.
**Inferred user intent:** see Step 1.
**Commit (code):** N/A

### What I did
- ds-js-os: `bus_p4.c` (aligned bounce buffers, `SPI_TRANS_USE_TXDATA`, split tails, queue 4); P4-PORT design doc
  table at `:830` ("468,834 bytes in 120 ms of bus time (93.8 ms on the wire, about 78%)" at 40 MHz);
  PICOCALC-SPEED diary Step 5 (`spi2: ESP_ERR_NO_MEM` from spi_master's bounce copy); RASTER-PIE analyses
  (PIE broadcast stores save 9.4% of a raster draw; all numbers exclude SPI transfer).
- `git log -S"ghosted on the removable"` in ds-js-os → `93d101c` (import). `git log -S"ghosted/duplicated"` in
  esp32-s3-m5 → `263323f`. Then `grep -rn -i "40 \?MHz\|ghost\|duplicat"` over the 2026/06/25 tickets found the
  0102-PICOJS-LCD-RENDERER diary.
- Vault (read only): `ARTICLE - PicoCalc Pico SDK Display Bringup - ILI9488 Serial REPL Deep Dive.md` (RP2350,
  75 MHz actual, "stable") and `ARTICLE - ESP32-P4-WIFI6 as PicoCalc MCU - Deep Technical Dive.md` (the 0099
  story, 80 MHz visually confirmed on bars, stripes, checker, diagonal).
- Modelled ESP-IDF's clock choice (`spi_master.c:431-445`, `spi_ll.h:803-860`) in a scratch script
  (`spiclk.py` in the session scratchpad) to tabulate requested → actual SCLK with SPLL = 480 MHz.

### Why
The user's question is "why not faster?", and the 40 MHz default rests on one unmeasured report; its exact
circumstances decide how to test higher clocks.

### What worked
- The clock model reproduces the measured 0099 result "75 MHz requested gives 60 MHz actual": 480/(2*75) = 3.2,
  the remainder 30 MHz exceeds the rounding threshold 20 MHz, so the pre-divider becomes 4, the SPI source
  60 MHz, and 75 > 3/4*60 selects the source directly. Between 40 and 80 MHz only 40, 48, 60 and 80 MHz exist.
- The 0099 polling fills give a measured per-window cost: window_ms/ops = 0.147 ms (text), 0.146 (movebench),
  0.148 (mixedbench), i.e. one CASET/RASET/RAMWR setup is about 0.15 ms at 80 MHz.

### What didn't work
- No document records the user's own words for the ghosting, a photo, the clock at which it started, or any
  intermediate clock (48/60 MHz). The 0102 diary paraphrases: "after the user reported ghosted/duplicated pixels".
- The 0102 agent first tried `SPI_CLK_SRC_DEFAULT` at 40 MHz: "spi_master: spi_bus_add_device(432): invalid sclk
  speed" and "lcd init: ESP_ERR_INVALID_ARG actual_khz=0".

### What I learned
- The same board (CH343 by-id `5B61091051`) ran clean 80 MHz stress patterns on 2026-06-01 (0099) and ghosted on
  2026-06-25 (0102). The difference was never isolated (workload, re-seated removable display, or marginal timing).
- No one on the P4 ever tried FRMCTR, TE, vertical scroll, partial mode, 12-bit colour, or a mailbox hand-off.

### What was tricky to build
- Telling copies from sources: the "80 MHz ghosted" sentence exists in three places, and only one has a diary.

### What warrants a second pair of eyes
- My clock model is a re-implementation of IDF code, checked against one hardware point (75 → 60 MHz).

### What should be done in the future
- Write the reference doc with the ranked recommendations (Step 3).

### Code review instructions
N/A (no code).

### Technical details
- Primary ghosting record: `esp32-s3-m5/ttmp/2026/06/25/0102-PICOJS-LCD-RENDERER--0102-picojs-lcd-frame-renderer/reference/01-implementation-diary.md:110-170`.

## Step 3: Fold in the main agent's 72c06d9 measurements and write the reference doc

While I was surveying, the main agent committed 72c06d9 ("dirty-line LCD updates, run-time SPI clock, measurement
modes") and measured our driver with `lcd full on` (`log/01-diary.md:424-427`): 37,344 / 31,194 / 25,058 / 18,907
µs per full 2x picture at 40 / 48 / 60 / 80 MHz, about 0.48 ms over wire time, and ~29.8 fps at every clock above
40 MHz. That confirmed the hand-off quantization from Step 1 on hardware and replaced my assumed overhead (I had
modelled 3% + 0.3 ms) with a measured one. I wrote
`reference/03-lcd-and-spi-throughput-prior-measurements-and-recommendations.md` around those numbers.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Produce the reference doc: measurements with evidence, failures with quotes, ranked
recommendations with expected gains, measured vs derived marked.
**Inferred user intent:** see Step 1.
**Commit (code):** N/A (not committed; the main agent commits)

### What I did
- `docmgr doc add --ticket GBRV-001 --doc-type reference --title "LCD and SPI throughput: prior measurements and recommendations"`
  → `reference/03-lcd-and-spi-throughput-prior-measurements-and-recommendations.md`; wrote sections: summary, our
  path in numbers, prior measurements (0099, IDF limits, ds-js-os, vault), failures, the ghosting story, ranked
  recommendations R1-R7, verification commands. Tags [HW] / [SRC] / [DER] / [UNTESTED] on every number.
- Budget arithmetic in a scratch script (`budget.py` in the session scratchpad): wire time per layout and clock,
  60 fps line budgets, mailbox rates `1e6 / lcd_us`.
- Re-checked every file:line citation against the files; fixed one (FRAME-TIMERS diary by-id line is 138, not 139).
- `docmgr doctor --ticket GBRV-001` → "All checks passed".

### Why
- The ranking has to follow the measured costs: the 0.48 ms overhead makes chunk size, queue depth, polling vs ISR
  and PIE conversion irrelevant for speed, so the doc says so instead of recommending them.

### What worked
- Ranking that falls out of the numbers: R1 mailbox hand-off (26.8 / 39.9 / 52.9 fps at 40 / 60 / 80 MHz vs
  19.8 / 29.8 / 29.8 now), R2 60 MHz default with an 80 MHz stress-pattern test, R3 fewer bytes for real 60 fps
  (RGB444 untested, 1.5x, dirty lines), R4 dirty-run gap 3 → 0-1.

### What didn't work
- My first overhead model (3% + 0.3 ms) overestimated the 80 MHz picture (19.28 ms vs measured 18.91 ms); replaced
  with the measured times.

### What I learned
- A window costs ~0.15 ms of software regardless of clock, while a doubled Game Boy line costs 0.128-0.256 ms of wire
  time, so the current "merge gaps of up to 3 lines" rule is too generous at every clock.

### What was tricky to build
- Keeping derived claims apart from measured ones when the main agent's hardware numbers arrived mid-survey.

### What warrants a second pair of eyes
- RGB444 (COLMOD 0x53, 3 bytes per doubled pixel) is a datasheet-free guess for the ST7365P; it needs one board test.
- The mailbox hand-off changes frame pacing (irregular drops); the user should judge it against steady 30 fps.

### What should be done in the future
- Board experiments, in order: stress patterns at 60 and 80 MHz (photo in the diary); mailbox hand-off; COLMOD 0x53.

### Code review instructions
- Read `reference/03-*.md` sections 1, 2 and 6; check the citations in section 3 against the listed files.

### Technical details
- Clock model: requests 41-53 MHz → 48, 54-77 → 60, 78-80 → 80 (SPLL 480 MHz, `spi_master.c:431-445`,
  `hal_utils.c:113-141`, `spi_ll.h:803-860`); validated by 0099's 75 → 60 MHz and the main agent's 53 → 48 MHz.
