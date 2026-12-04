---
Title: 'Diary: p4-platform-survey'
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
Summary: "Subagent diary: survey of the PicoCalc ESP32-P4 platform (LCD, keyboard, UART, build config, code execution, tooling) in ds-js-os and its predecessor projects."
LastUpdated: 2026-12-04T00:56:39.340463444-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: p4-platform-survey

Subagent diary (role `p4-platform-survey`). Format per `/AGENTS.md`. The main agent's diary is `01-diary.md`.

## Step 1: Orientation — AGENTS.md, ds-js-os port layout, and the 0099 predecessor

I read the repository's `AGENTS.md`, created this diary with `docmgr doc add --ticket GBRV-001 --doc-type log
--title "Diary: p4-platform-survey"` (it became `log/02-diary-p4-platform-survey.md`), and surveyed the ds-js-os
ESP32-P4 port (`firmware/port/esp32p4/`). The port's C side is thin: `main/bus_p4.c` owns the I2C and SPI
workers, while the LCD init sequence and the keyboard protocol live in JavaScript drivers
(`apps/js/picocalc/drivers/{display,keyboard,power}.js`) that the kernel runs as worlds.

The ds-js-os P4-port design doc names a predecessor standalone ESP-IDF firmware,
`/home/manuel/code/wesen/go-go-golems/esp32-s3-m5/0099-esp32-p4-picocalc-display-keyboard`, as the place where
the pin map, the SPLL SPI clock and the keyboard timing were verified on hardware. It is a plain ESP-IDF app
(no OS), so it is the closest template for the Game Boy firmware. I read it read-only.

### Prompt Context
**User prompt (verbatim):** (from the main agent, abridged here only by omitting nothing of substance) "You are a
research subagent on ticket GBRV-001 ... We are writing a STANDALONE ESP-IDF v5.4.2 firmware (not a
ds-js-os/picocalc-os world) for the PicoCalc handheld with an ESP32-P4 ... that runs statically recompiled Game
Boy games: it must draw the 160x144 Game Boy picture on the PicoCalc's LCD, read the PicoCalc keyboard, and talk
to the host over the UART0 console (CH343 USB bridge). ... I need an exact, evidence-backed platform reference so
I can write the drivers without guessing. ## Deliverable A reference doc: `docmgr doc add --ticket GBRV-001
--doc-type reference --title "PicoCalc ESP32-P4 platform reference"` ... 1. The LCD ... 2. The keyboard ... 3.
UART0 console ... 4. Build configuration ... 5. Executing generated code ... 6. Host-side tooling ... 7. ... PIE
SIMD ... Do NOT touch the serial port or the board ... do not modify the ds-js-os repository."
**Assistant interpretation:** Read ds-js-os (and closely related sources) and write one reference doc with exact
file:line evidence for every hardware fact a standalone Game Boy firmware needs.
**Inferred user intent:** Let the main agent write LCD/keyboard/UART drivers and the build config without
re-deriving anything from scratch or guessing, and know how to put picocalc-os back afterwards.
**Commit (code):** N/A (subagent does not commit)

### What I did
- `cat AGENTS.md`; created the diary with docmgr.
- Listed `firmware/port/esp32p4/` and read `main/bus_p4.c` (316 lines), `main/p4.h`, `sdkconfig.defaults`,
  `partitions.csv`, `sdkconfig.reproducible`, `CMakeLists.txt`, `README.md`.
- Read `apps/js/picocalc/drivers/display.js`, `keyboard.js`, `power.js`.
- Found and read `0099-esp32-p4-picocalc-display-keyboard/{README.md,sdkconfig.defaults,main/picocalc_keyboard.[ch]}`.

### Why
The init sequence and keyboard protocol are not in the C port at all; without finding the JS drivers and the 0099
predecessor, a driver writer would have to guess them.

### What worked
- `grep -i "st7365\|ili9488"` pointed to the P4-port design doc, which in turn named project 0099.

### What didn't work
- My first grep used `--exclude-dir=build*` in zsh: `(eval):1: no matches found: --exclude-dir=build*`
  (zsh glob expansion). Rewrote the grep with explicit directories.

### What I learned
- Panel: ST7365P, 320x320, RGB565 big-endian, MADCTL 0x48, INVON, SPI mode 0 at 40 MHz from the SPLL clock source.
- Keyboard: STM32 at I2C 0x1F, 10 kHz, write register / 2 ms / read; status reg 0x04 (count in bits 0-4), FIFO 0x09.

### What was tricky to build
N/A (research only).

### What warrants a second pair of eyes
- The 0099 project defaults to 80 MHz SPI, ds-js-os settled on 40 MHz ("80 MHz worked once but ghosted").

### What should be done in the future
Continue with 0099's LCD code, the UART console, the elf_loader path and the host tooling.

### Code review instructions
N/A.

### Technical details
See the reference doc `reference/01-picocalc-esp32-p4-platform-reference.md` (written in later steps).

## Step 2: Evidence sweep — 0099 LCD code, console, build config, code execution, tooling, PIE

This step collected every fact the reference needs, each with a file:line. The highlights: the ST7365P init is
seven commands (0099 `main/app_main.c:265-293`, ds-js-os `display.js:10-20`); ds-js-os streams pixels through two
32 KB internal DMA bounce buffers because spi_master copies any PSRAM or unaligned TX buffer into a fresh internal
block (`bus_p4.c:152-161`, ESP-IDF `spi_master.c:1156-1169`, `esp_memory_utils.h:224-226`); the console is plain
UART0 at 115200 with a line console that ends every reply in `#OK <cmd>` (`main_p4.c:130-225`); 360 MHz is the
only P4 CPU frequency ESP-IDF 5.4.2 offers (`Kconfig.cpu:1-18`), and 5.5.4 gates 400 MHz on chip rev >= 3.0.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Fill each of the seven requested sections with exact evidence.
**Inferred user intent:** see Step 1.
**Commit (code):** N/A

### What I did
- Read 0099 `main/app_main.c:50-420` (LCD bus, init, window, fill) and the LCD throughput guide
  `esp32-s3-m5/ttmp/2026/06/01/ESP32-P4-PICOCALC--*/design-doc/04-picocalc-lcd-spi-throughput-optimization-guide.md`.
- Read ds-js-os `main_p4.c` (console, tasks, cores), `nucleus/kernel.c:162-180` (#OCT1 frames), `sim/stm32kbd.c`,
  `sim/st7365p.c`, the PICOCALC-SPEED design doc and diary (LP SRAM 993.7 ns vs 14.0 ns), the RASTER-PIE diary and
  `span.S`, the RAYTRACE PIE analysis, `docs/rv32-executors.md`, `docs/measuring.md`.
- Read the elf_loader 2.0.0 adapter (`esp_elf_adapter.c:36-189`) and Kconfig, `optional/native_elf/native_elf_p4.c:1-20`,
  `main/candela_typed_p4.c:56-125`.
- Read ESP-IDF 5.4.2 sources: `cpu_region_protect.c` (PMA/PMP), `esp_cache.c` (`esp_cache_msync`), `cache_hal.c`,
  `hal/esp32p4/include/hal/cache_ll.h`, `soc.h` memory map, `uart_pins.h`, `Kconfig.cpu`, `Kconfig.spiram`,
  `Kconfig.hw_support`, `toolchain-esp32p4.cmake`.
- Read `bench/board/{device,playable,run,rv32-capture}.py`, `rv32-build.sh`, `rv32-vectors/`, `app/`, the Makefile
  targets and `firmware/PLAYABLE.json`; checked (read-only, no board) that
  `~/.cache/picocalc/firmware/fb0ba3bd.../picocalc-os-p4.bin` hashes to the recorded digest.

### Why
Every number in the reference must point at code, a captured log, or ESP-IDF source; the main agent asked for no
guessing.

### What worked
- `sha256sum` of the stored playable app: `fb0ba3bdae065083ae924bdf8f2e5be90c4b2f00a65e8c4446ab6a95c5a429d4`,
  matching `PLAYABLE.json`; partition table `72721dc3...d30` matches `device.PART_SHA`.

### What didn't work
- `ls -d /tmp/picocalc-playable*` → `(eval):1: no matches found: /tmp/picocalc-playable*` (no resolved playable
  sdkconfig on disk); I used the committed `sdkconfig.agent-elf` as the resolved-config evidence instead.
- The final ToolSearch-free check of IDF 5.5.4 `Kconfig.cpu` exited 1 (the `for` loop's last `[ -f ]` test on a
  non-existent `~/esp/esp-idf` path), but it printed the 5.5.4 file before that; the output is real.

### What I learned
- The relocation path in elf_loader on the P4 does `Cache_WriteBack_All()` plus a cache disable/enable, which
  must run on a task whose stack is in internal RAM (`candela_typed_p4.c:65-66`).
- PSRAM (0x48000000-0x4C000000) is covered by PMA entry 13 as RWX and by no locked PMP entry when
  `SPIRAM_XIP_FROM_PSRAM=n`, so machine-mode code may execute from it with the default `PMP_IDRAM_SPLIT=y`.
- `esp_cache_msync(M2C)` on a PSRAM address invalidates L1 I, L1 D and L2 for both cores (`cache_hal.c`,
  `cache_ll.h:483-491, 1002-1019`), so a writeback (C2M) must come first or dirty data is lost.
- The 200 MHz PSRAM choice silently falls back to 20 MHz without `CONFIG_IDF_EXPERIMENTAL_FEATURES=y`
  (RASTER-PIE diary step 3; `Kconfig.spiram:33-35`).

### What was tricky to build
Separating what ds-js-os verified on hardware (40 MHz panel, elf_loader in PSRAM, keyboard protocol) from what is
only derived (my esp_cache_msync recipe for code loaded over serial, frame-rate arithmetic for 160x144).

### What warrants a second pair of eyes
- The esp_cache_msync recipe for self-loaded code is derived from ESP-IDF source, not run on the board.
- Whether Shift/Caps change the release code of a letter is not documented anywhere I found.

### What should be done in the future
Write the reference doc (Step 3).

### Code review instructions
Spot-check three citations: `bus_p4.c:205` (big-endian RGB565), `sdkconfig.defaults:24` (LP SRAM off),
`Kconfig.cpu:1-18` in ESP-IDF 5.4.2.

### Technical details
See the reference doc.

## Step 3: Write the reference doc and check every citation

I created the reference with `docmgr doc add --ticket GBRV-001 --doc-type reference --title "PicoCalc ESP32-P4
platform reference"` (→ `reference/01-picocalc-esp32-p4-platform-reference.md`) and wrote its seven sections plus a
quick-reference table, a one-screen summary, a minimal `sdkconfig.defaults` for the GB firmware, a derived
code-loading recipe, and the picocalc-os restore procedure (make target and a manual esptool fallback). Each fact
is tagged verified / IDF source / derived.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Produce the deliverable and make its file:line references exact.
**Inferred user intent:** see Step 1.
**Commit (code):** N/A (the main agent commits)

### What I did
- Wrote the doc, then re-grepped every line reference I was not certain of and fixed 15 of them with a small
  Python replace script (power.js, picocalc_keyboard.h, stm32kbd.c, SPEED design doc, RASTER-PIE diary,
  candela_typed_p4.c, P4-PORT design doc, rv32-vectors sdkconfig.defaults).
- Changed the PSRAM code-load recipe to allocate whole 64-byte lines so the M2C invalidate range never runs past
  the allocation.
- `docmgr doctor --ticket GBRV-001` → "✅ All checks passed".

### Why
The main agent asked for drivers "without guessing"; a wrong line number costs a reader more than a missing one.

### What worked
- The doctor check; all re-grepped citations now match.

### What didn't work
- My first citation pass had wrong line numbers where I had read files through a combined `cat -n` (power.js after
  keyboard.js; picocalc_keyboard.h after .c), e.g. I wrote `power.js:1, 24-28` for the backlight write that is at
  `power.js:28-33`. Fixed in the doc.
- One replacement missed (`MISS 0 (\`DS/firmware/sim/stm32kbd.c:1-4, 43-47\`)`) because the text was wrapped
  differently; fixed with `sed`.

### What I learned
- **Correction to Step 2 (p4-platform-survey, this step):** Step 2 says "the ST7365P init is seven commands (0099
  `main/app_main.c:265-293`...)". It is **six** commands (SWRESET, SLPOUT, COLMOD, MADCTL, INVON, DISPON) after a
  hardware RST pulse, at `O99/main/app_main.c:281-306`.

### What was tricky to build
Keeping derived advice (2x scaling budgets, the esp_cache_msync recipe, key-case normalisation) visibly separate
from what ran on the board.

### What warrants a second pair of eyes
- Section 5.3 (code loaded over serial into PSRAM): derived from ESP-IDF 5.4.2 source, never run on this board.
- Section 1.7's 80 MHz advice: ds-js-os saw ghosting at 80 MHz once; 0099 measured clean 80 MHz fills.

### What should be done in the future
- Run the 5.3 recipe on the board in a tiny test app before relying on it.
- Measure a console baud above 115200 on the CH343 path if bulk upload speed matters.

### Code review instructions
Open the reference doc; spot-check `bus_p4.c:204-205`, `display.js:9-20`, `keyboard.js:25-38`,
`IDF/components/esp_system/port/soc/esp32p4/Kconfig.cpu:1-18`, `cpu_region_protect.c:76-78, 194-225`.

### Technical details
Doc: `ttmp/2026/12/04/GBRV-001--*/reference/01-picocalc-esp32-p4-platform-reference.md`.
