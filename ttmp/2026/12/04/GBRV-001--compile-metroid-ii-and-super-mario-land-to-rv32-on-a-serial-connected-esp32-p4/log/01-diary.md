---
Title: Diary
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
LastUpdated: 2026-12-04T00:55:02.288238318-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

# Diary — GBRV-001 (main agent)

The mandatory diary rule and its format live in `/AGENTS.md`. Subagents write `log/NN-diary-<role>.md`.

## Step 1: Ticket, imports, and first contact with the board

I created the docmgr ticket, imported the four archives the user named, extracted them, and probed the
hardware and toolchains before designing anything. The goal of this step was to learn what already exists
(the book workspace, the ds-js-os ESP32-P4 port, the compiler workbench) and what the board actually is.

The board turned out to be the PicoCalc with an ESP32-P4 running `picocalc-os-p4` from ds-js-os, on
`/dev/ttyACM0` (CH343). The imported book already contains an SM83 specification, a static recompiler to C
(Chapter 7), an RV32 backend (Chapter 11), and C PPU renderers including a *model* of the P4's PIE SIMD unit
(Chapter 12). The user confirmed mid-step that the target is a standalone firmware for the PicoCalc, not a
ds-js-os world.

### Prompt Context
**User prompt (verbatim):** "Create a new docmgr ticket to compile metroid II and supermario to an actual riscv esp32-p4 connected over serial. Import @~/Downloads/One-Machine-Many-Targets-workspace.zip  and @~/Downloads/Metroid II - Return of Samus World.zip  and @~/Downloads/Super Mario Land 2 - 6 Golden Coins USA Europe Rev 2.zip  and @~/Downloads/Super Mario Land World Rev 1.zip .  
Create  a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and the nupload to remarkable.

You can also look at @../2026-11-24--compiler-workbench  if there is something relevant (for example scripts or stuff like that on how to work with the esp32-p4 or so). 

Then implement, commit at appropriat eintervals, keep a detailed diary  as you work (this is mandatory, put it into AGENTS.md, subagents should also write teir own separate diaries with that format).

Use subagents when appropriate."

Follow-up messages during this step (verbatim): "try again for ttyACM"; "there is like a PIE PPU hing as well, right?";
"this is running on the picocalc device which you can find more information on in here for example /home/manuel/code/wesen/2026-10-20--ds-js-os, we are at first interested in a straight firmware for the device, not someting for the js-os. But if it works well, we could later on."

**Assistant interpretation:** Create ticket GBRV-001; import the archives; write an intern-level design guide
and upload it to reMarkable; then build a standalone PicoCalc ESP32-P4 firmware that runs the three games from
RV32 code produced by compiling them; keep diaries (rule + format in AGENTS.md, one diary per agent).
**Inferred user intent:** Take the book's "one machine, many targets" ideas to real hardware with real games,
and leave behind documentation an intern can learn the whole system from.
**Commit (code):** see the commit made at the end of this step ("Import book workspace, create GBRV-001").

### What I did
- `docmgr ticket create-ticket --ticket GBRV-001 ...` with new topics `gameboy, riscv, esp32-p4, recompilation, serial`.
- `docmgr import file` for the four zips (copied to the ticket's `sources/local/`; ignored by git).
- Extracted the book workspace to `imports/one-machine-many-targets/book/` (without its empty `.git` skeleton)
  and the ROMs to `roms/` (ignored).
- ROM headers (offset 0x134 title, 0x147 cartridge type, 0x148 ROM size, 0x149 RAM size):
  - `METROID2` cart 0x03 (MBC1+RAM+BATTERY), 256 KB (16 banks), 8 KB RAM, sha1 74a2fad8…
  - `SUPER MARIOLAND` cart 0x01 (MBC1), 64 KB (4 banks), no RAM, sha1 41820362…
  - `MARIOLAND2` cart 0x03 (MBC1+RAM+BATTERY), 512 KB (32 banks), 8 KB RAM, sha1 d11d94fa…
- Hardware: `esptool --port <by-id> chip-id` → "ESP32-P4 (revision v1.3)", "Dual Core + LP Core, 400MHz";
  `flash-id` → 32 MB. Boot log: ESP-IDF v5.4.2 bootloader, partitions nvs/phy_init/factory(8 MB)/agentstore/files,
  32 MB PSRAM at 200 MHz, app `picocalc-os-p4`, "bus: i2c0 sda=50 scl=49; spi2 sck=3 mosi=2 cs=7 dc=24 rst=25".
- Toolchain: `~/esp/esp-idf-5.4.2/export.sh` → `idf.py` v5.4.2, `riscv32-esp-elf-gcc` 14.2.0.
- Assembled real PIE instructions (`esp.vld.l.64.ip`, `esp.andq`, `esp.src.q`, `esp.vst.128.ip`, …) with
  `-march=rv32imafc_zicsr_zifencei_xesppie`; objdump decodes them.
- Wrote `AGENTS.md` with the mandatory-diary rule, the entry format and repository/hardware rules.

### Why
- I read the book's preface, appendix A.2 (its whole API list) and Chapter 12 first because they say what
  exists and what is a model versus real hardware.
- ROMs and zips are ignored by git: they are commercial ROMs; only the user's local copy should hold them.

### What worked
- All three games are MBC1 cartridges, the mapper the book's machine already models.
- The P4 is reachable with esptool and its boot log is readable at 115200 baud.

### What didn't work
- `/dev/ttyUSB0` (CH340, 1a86:7523) is not the board: `esptool --port /dev/ttyUSB0 chip-id` →
  "A fatal error occurred: Failed to connect to Espressif device: No serial data received." The board appeared
  as `/dev/ttyACM0` only after the user re-plugged it.
- The first `esptool --port /dev/ttyACM0 chip-id` failed with "[Errno 2] could not open port /dev/ttyACM0" while
  the device re-enumerated (USB device 011 → 013); the by-id path worked a few seconds later.

### What I learned
- The book's `ppu_span_vec` uses custom-0 `.insn` encodings that only the book's RV32 interpreter executes with
  `{ vector: true }`; on the real P4 they would raise an illegal-instruction exception. A real PIE port is new work.
- The book's JS `FullMachine` (`lib/gb/full.js`) adds sprites, window, joypad, OAM DMA and MBC1/3/5 with RAM to
  Chapter 2's machine; it has no sound (registers read 0xFF).

### What was tricky to build
- N/A (setup only).

### What warrants a second pair of eyes
- The interpretation of "put it into AGENTS.md": I put the mandatory rule and the format in `AGENTS.md` and keep the
  diaries themselves in the ticket's `log/`, one file per agent.

### What should be done in the future
- Back up the factory app partition before the first flash (picocalc-os is the user's current firmware).

### Code review instructions
- `AGENTS.md`, `.gitignore`, `ttmp/2026/12/04/GBRV-001--*/index.md`.

### Technical details
- Board serial: `/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00`.
- ESP32-P4 MAC e8:f6:0a:e0:ec:9f; flash manufacturer 0xc8 device 0x4019.

## Step 2: Backups, subagents, and the runtime design

Before touching the board's flash I backed up the user's current firmware, and I split the research into two
subagents (book survey, PicoCalc platform survey) so I could design the runtime in parallel. Then I fixed the
architecture: one SM83 table generating both engines, lazy devices with an event horizon, the book's span renderers.

The design choices here carry the whole project, so they are recorded in detail; the design guide explains them for
a newcomer.

### Prompt Context
**User prompt (verbatim):** see Step 1. Mid-step: "there is like a PIE PPU hing as well, right?" (answered: yes,
Chapter 12's `ppu_span_vec` is a model of PIE in custom-0 encodings; a real-PIE port became a planned phase).
**Assistant interpretation:** Build the system; keep the book's ideas, make them run on real hardware.
**Inferred user intent:** A working, explainable pipeline from ROM to RV32 on the P4.
**Commit (code):** N/A (design + backups).

### What I did
- `esptool --port <by-id> -b 2000000 read-flash 0x0 0x10000` and `read-flash 0x10000 0x800000` →
  `backups/p4-bootloader-ptable-0x0-0x10000.bin` (sha256 80fc7a6d…) and `backups/picocalc-os-factory-0x10000.bin`
  (sha256 84eab39c…), "Read 8388608 bytes from 0x00010000 in 80.6 seconds (832.5 kbit/s)". `backups/` is ignored.
- Subagent `book-survey` → `reference/02-book-codebase-map-...md`, diary `log/03-diary-book-survey.md`.
- Subagent `p4-platform-survey` → `reference/01-picocalc-esp32-p4-platform-reference.md`, diary `log/02-...`.
- Decisions:
  1. **One instruction table, two engines** (`recomp/sm83.js`): each instruction is a C snippet over macros
     (`runtime/gb_cpu.h`). `gen-interp.js` makes the interpreter's `switch`; `emit.js` instantiates the same
     snippets with constant operands for blocks. Registers live in C locals inside a block or the interpreter loop.
  2. **Event horizon** (book Ch. 2 lookahead + Ch. 7 dispatcher): devices are lazy; `next_event` is the earliest
     time a device can raise an *enabled* interrupt (or VBlank). A compiled block runs only if
     `cyc + maxcyc <= horizon`; otherwise the interpreter steps. Interrupts are therefore taken at the same
     instruction boundary in both engines.
  3. **Hybrid discovery** (book §7.6): profile the interpreter with seeded random input, walk statically from what
     ran, fall back to the interpreter for anything missed (and for RAM code: every game runs OAM DMA from HRAM).
  4. **PPU**: the book's `span.c` vendored as `runtime/ppu_span.c`; my `gb_ppu.c` does timing and calls a span
     renderer on every catch-up, exactly the book's FullPPU model.

### Why
- A hand-written interpreter plus a separate code generator would be two descriptions of the CPU that can drift;
  one table makes "the block equals the interpreter" true by construction and testable by lockstep.
- Running blocks only before the horizon keeps instruction-exact interrupt timing without per-instruction checks.

### What worked
- The backup completed; partition table recorded for restore.

### What didn't work
- N/A in this step.

### What I learned
- The book survey: the book's own discovery finds only 8-42% of the code these games execute (`JP HL` jump
  tables, calls into banked ROM with unknown bank); SML2 keeps its stack in cartridge SRAM (SP=0xA8FD).
- The platform survey: ST7365P 320x320 RGB565 big-endian on SPI2 (SPLL clock source required), STM32 keyboard at
  I2C 0x1F with a 2 ms write-read gap, 360 MHz is the only CPU clock for a rev v1.3 P4 in IDF 5.4.2.

### What was tricky to build
- N/A (design).

### What warrants a second pair of eyes
- The horizon includes only interrupt sources whose IE bit is set; IF bits of disabled sources are computed lazily
  when IF is read. Check this reasoning in `gb_reschedule` / `gb_ppu_next_event`.

### What should be done in the future
- N/A

### Code review instructions
- `runtime/gb.h` (state and API), `runtime/gb_cpu.h` (macros), `recomp/sm83.js` (table).

### Technical details
- `gb_t` is 107,776 bytes on the P4 (internal SRAM): page tables, 32 KB cartridge RAM, WRAM, HRAM, PPU state with
  the 160x144 shade frame buffer, a 4096-entry block lookup cache.

## Step 3: The runtime and the interpreter boot all three games

I wrote the portable runtime (memory map, MBC1, timer, joypad, serial, interrupts, PPU timing, dispatcher), the
interpreter generator, and a host harness. All three games booted to their title screens and into gameplay on the
first run, which I checked by looking at a contact sheet of frames 150/450/900.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Implement the runtime the recompiler targets.
**Inferred user intent:** A correct machine before any compilation.
**Commit (code):** 5271ac5 — "Portable DMG runtime and host harness: interpreter generated from one SM83 table"

### What I did
- `runtime/gb_core.c`, `gb_ppu.c`, `gb_interp.c`, `gb_run.c`, `gb.h`, `gb_cpu.h`; `recomp/gen-interp.js` →
  `runtime/gen/interp_ops.inc` (255 + 256 cases); `host/main.c` (`gbrv-host`), `tools/shots.sh`,
  `tools/contact_sheet.py`.
- `make host && tools/shots.sh build/host/gbrv-host 900 "300:start:5,600:start:5" 150,450,900 build/shots`.

### Why
- The host harness is the test bed for everything else: frame hashes, PNGs, profiles, lockstep.

### What worked
- SML: title → World 1-1 → PAUSE; Metroid II: title → landing site; SML2: title → file select → map. 35-60k
  frames/s on the host interpreter (the CPU halts most of each frame).

### What didn't work
- First compile: `ppu_span.h:8:11: error: expected identifier or '(' before numeric constant` — the book's
  `#define H 144` collided with the register local `H`. Renamed to `PPU_W`/`PPU_H` in the header, kept `W`/`H` as
  aliases inside `ppu_span.c` only.
- The first contact sheet overwrote frames because all games wrote `frame-NNNNN.png` into one directory; fixed
  with a per-game directory in `tools/shots.sh`.

### What I learned
- Nothing in these games needed sound to boot; sound registers are stored and read back with the DMG's OR masks.

### What was tricky to build
- VRAM and OAM writes must catch the PPU up first (slow path), or a write during a lazily-not-yet-drawn part of a
  line would change pixels that real hardware had already drawn.

### What warrants a second pair of eyes
- `gb_ppu.c` LCD on/off handling and the STAT line (no DMG STAT-write quirk, no LY=153 quirk).

### What should be done in the future
- HALT bug is not modelled (found later by the CPU oracle subagent).

### Code review instructions
- `make host && ./build/host/gbrv-host "roms/Super Mario Land (World) (Rev 1).gb" --frames 900 --hash-every 150`.

### Technical details
- Post-boot state: A=01 F=B0 B=00 C=13 D=00 E=D8 H=01 L=4D SP=FFFE PC=0100, DIV=0xAB, IF=0xE1, LCDC=0x91.

## Step 4: The recompiler, lockstep, and a frame-boundary divergence

I wrote discovery (profile-seeded walk with bank context), block cutting and C emission, and checked them two ways:
lockstep (each compiled block re-run by the interpreter on a copy of the machine, compared field by field) and
end-to-end equivalence (frame hash and cycle count of every frame equal to an interpreter-only run). Lockstep passed
at once, but equivalence failed at frame 2; the cause was a dispatcher-level difference, not instruction semantics.

### Prompt Context
**User prompt (verbatim):** see Step 1. Mid-step: "how much C / runtime do you need vs how much can our compiler
generate?" (answered with the size table recorded below).
**Assistant interpretation:** Compile the games and prove the compiled code equals the interpreter.
**Inferred user intent:** Real compilation, verified.
**Commit (code):** 96e92cc — "Recompiler: profile-seeded discovery, block cutting, C emission; host pipeline per game";
2b13b8a — "CPU oracle test vs the book's spec; shared input scripts; per-game symbol names"

### What I did
- `recomp/discover.js`, `recomp/emit.js`, `recomp/gbrv-recomp.js`, `tools/recompile-game.sh`; host `--monkey`,
  `--lockstep`, `--profile`, `--misses`.
- `tools/recompile-game.sh GAME` for sml, metroid2, sml2.

### Why
- Lockstep proves each block; equivalence proves the dispatcher, interrupts and frame boundaries too.

### What worked
- Lockstep 0 failures: SML 1,795,514 blocks; Metroid II 454,835; SML2 888,952.
- Equivalence "IDENTICAL over 8000 frames" for all three; 93-95% of executed cycles in compiled blocks.
- Discovery: SML 4,718 profiled instructions → 6,690 found, 2,604 blocks; Metroid II 8,740 → 12,505, 2,921 blocks;
  SML2 9,049 → 16,259, 3,786 blocks.
- CPU oracle subagent (log/04): 1,462,272 vectors from the book's spec, 0 mismatches; 19 injected bugs detected.

### What didn't work
- First lockstep: `lockstep: block bank 2 pc 05de differs in a (block pc=05e6 cyc=4411864; interp pc=05e2
  cyc=4273164)` — my harness's 10,000-instruction guard stopped the shadow interpreter inside a long self-loop
  (a memcpy block iterating internally). Raised the guard; 0 failures.
- Equivalence failed: hashes differed from frame 2 (`cyc` 141536 compiled vs 135900 interpreted). With the LCD off
  there is no event, so a self-looping block ran ~5,600 cycles past the frame's time budget, moving the frame
  boundary and with it the frame at which keys change. Fix: `g->horizon = min(next_event, frame limit)`, used by the
  dispatcher, the interpreter and the blocks' internal loops.

### What I learned
- "Same instructions" is not enough: the engines must also agree on *where they stop*, because input is applied
  at frame boundaries.

### What was tricky to build
- Block cutting: a block cut by the length limit must leave its fall-through address as another block start,
  otherwise the dispatcher misses and interprets.

### What warrants a second pair of eyes
- `discover.js` does not follow the fall-through of `RST` unless the profile executed it (jump tables follow
  `RST $28`-style dispatchers). A game where a never-profiled RST returns normally just interprets there.

### What should be done in the future
- Feed device miss lists (`misses` command) back as profile entries; chain blocks directly.

### Code review instructions
- `tools/recompile-game.sh sml` prints discovery stats, lockstep and equivalence.

### Technical details
- Size answer given to the user: hand-written runtime ~1,100 lines (devices 9 KB RV32), interpreter generated from
  the table (37 KB), PPU renderers 6 KB, platform 13 KB; recompiled code 436 KB (SML), 583 KB (Metroid II),
  907 KB (SML2) of RV32 from 48k/64k/83k lines of generated C.

## Step 5: The firmware on the PicoCalc, and two serial-port lessons

I wrote the standalone ESP-IDF firmware (LCD, keyboard, console, emulation task) and flashed only the app at
0x10000. The recompiled Metroid II ran at 59.73 frames/s using about 4% of one core, and every frame hash of
6,000-frame scripted runs matched the x86 host for all three games, compiled and interpreted.

Two things went wrong on the way: opening the serial port reset the board, and that reset wedged the keyboard
controller.

### Prompt Context
**User prompt (verbatim):** see Step 1. Mid-step: "is this supposed to be realtime, or are you just jumping around?"
(answered: normal play is paced real time; the `run` comparisons execute unpaced at 12-21x and refresh the LCD every
32nd frame while cycling the games).
**Assistant interpretation:** Run the compiled games on the real board, verify them.
**Inferred user intent:** See the games running on the hardware.
**Commit (code):** fdab5dc — "ESP32-P4 firmware: three recompiled games on the PicoCalc, host tool over serial"

### What I did
- `firmware/` (CMake embeds ROMs, links `build/games/*/gen`), `tools/fw-build.sh`, `tools/gbrv.py`.
- `python3 -I tools/gbrv.py flash build/fw/gbrv-p4.bin` → "Wrote 3269408 bytes (1341200 compressed) at 0x00010000
  in 27.7 seconds (942.8 kbit/s). Hash of data verified."
- `tools/gbrv.py compare GAME 6000 compiled|interp` for all three games.

### Why
- Only the app is written, so the bootloader, partition table (`72721dc3…` identical) and user data stay.

### What worked
- Boot: "gbrv-p4: 3 games, gb_t 107776 bytes"; LCD "ST7365P on spi2 at 40000 kHz".
- Status: `"fps":59.73,"emu_us":690,"load":0.041,"compiled_share":0.9567,"lcd_fps":20.0` (Metroid II).
- `shot` over serial decoded to the Metroid II title screen (CRC checked).
- compare: 60 hashes per run, 0 differ, for metroid2/sml/sml2 × compiled/interp.

### What didn't work
- CMake: "CONFIGURE_DEPENDS is invalid for script and find package modes." — ESP-IDF runs component CMakeLists in
  script mode first; guarded with `if(CMAKE_BUILD_EARLY_EXPANSION) ... return()`.
- `-D SDKCONFIG=build/fw/sdkconfig` → "FileNotFoundError: ... firmware/build/fw/sdkconfig" (relative to the project
  dir); now absolute in `tools/fw-build.sh`.
- `lcd.c:79:3: error: implicit declaration of function 'esp_cache_get_alignment'` — declared in
  `esp_private/esp_cache_private.h` in IDF 5.4.2.
- Every connect reset the board ("rst:0x1 (POWERON)" in the reply, then `TimeoutError: no "#OK stats" within 30.0 s`).
  The kernel raises DTR+RTS on open (harmless for the auto-reset circuit); my tool then cleared DTR first, leaving
  (DTR=0, RTS=1) for a moment, which pulls EN low. Clearing RTS first fixed it (frame counter continuous across
  connects: `#HASH 552 …`, `#HASH 624 …`).
- That reset hit picocalc-os during an I2C transaction before my `hold` arrived: the keyboard controller NACKs
  ("I2C transaction unexpected nack detected"). Added the documented recovery (3.5 s quiet bus, recreate the
  master) and silenced the driver log; three recoveries did not help, so the PicoCalc needs a power cycle (asked
  the user).

### What I learned
- Compiled mode is faster only on Metroid II on the board (876 vs 956 µs/frame unpaced); slower on SML (908 vs 788)
  and SML2 (1,309 vs 1,116). Hypotheses: compiled code runs from flash through the cache while the 37 KB interpreter
  stays hot; short blocks (mean 2.6-4.3 instructions) pay dispatch overhead; drawing dominates the frame.

### What was tricky to build
- The order of modem-line changes on open (above).

### What warrants a second pair of eyes
- `lcd_draw_gb` double-buffering: a bounce buffer is refilled only after the transaction queued two chunks earlier
  completed.

### What should be done in the future
- Measure CPU vs drawing time; try running code from PSRAM (`CONFIG_SPIRAM_XIP_FROM_PSRAM`); chain blocks; PIE.

### Code review instructions
- `tools/fw-build.sh && python3 -I tools/gbrv.py flash && python3 -I tools/gbrv.py compare metroid2 3000`.

### Technical details
- unpaced 6000-frame runs (µs/frame, compiled vs interp): metroid2 876.5 / 955.9; sml 907.6 / 788.0;
  sml2 1308.5 / 1115.7. Final hashes equal across modes and machines: 8765ecc5, f788b9ff, 7aac6b31.

> **Correction (main agent, Step 7):** the "59.73 frames/s" and "4% of a core" in this step counted calls of
> `gb_run_frame`, not Game Boy frames. Two calls made one frame (Step 7), so the game ran at half speed (29.8 frames/s
> by the host clock) and every per-frame cost here is about half the true per-frame cost. The hash equalities stand:
> host and board shared the same frame loop.

## Step 6: Where the time goes on the board, and how fast the panel can be fed

The user asked whether the board runs in real time, whether it draws to the display, and whether SPI can be
faster. I added a renderer that draws nothing, to separate CPU time from drawing time, and LCD measurement modes:
the SPI clock can be changed at run time, only changed lines are sent, and a forced full redraw measures the panel's
ceiling.

The CPU split changed the picture of the earlier "compiled is slower" result: the book's `words` span renderer costs
about 500-600 µs per frame on the P4, as much as or more than the whole CPU emulation. Feeding the panel, by
contrast, is limited only by the SPI clock: a full 2x picture takes 37.3 ms at 40 MHz and 18.9 ms at 80 MHz.

### Prompt Context
**User prompt (verbatim):** "is this supposed to be realtime, or are you just jumping around?"; "is it sending to
the display?"; "it looks good, can SPI be faster?"; "yes, look at I think otpimization work in ds-js-os or
potentially /home/manuel/workspaces/2025-12-21/echo-base-documentation/esp32-s3-m5"; "or writeups in
~/code/wesen/go-go-golems/go-go-parc"
**Assistant interpretation:** Explain pacing, confirm the LCD path, make the panel faster using prior measurements.
**Inferred user intent:** Smooth, full-rate picture on the PicoCalc.
**Commit (code):** 72c06d9 — "Firmware: dirty-line LCD updates, run-time SPI clock, measurement modes; bench tool"

### What I did
- Answers: normal play is paced to 59.73 Hz (`fps` 59.5-59.7 in every status line); the `run`/`compare`
  commands run unpaced (12-21x real time), and during those the LCD shows every 32nd frame, which looks like
  jumping. `stats` showed `lcd_fps` 19.9, so the display is being fed.
- `renderer none` (a span function that draws nothing), `tools/gbrv.py bench GAMES FRAMES RENDERERS`.
- `lcd.c`: `lcd_draw_gb` compares each Game Boy line with the last picture and sends runs of changed lines (gaps of
  up to 3 unchanged lines merged into the run); `lcd_set_hz` removes and re-adds the SPI device.
- `app_main.c`: `lcd mhz N`, `lcd full on|off`; stats gained `lcd_lines`, `lcd_khz`, `lcd_us`.
- Subagent `lcd-speed-survey` (log/05) reads the prior P4/PicoCalc display work in esp32-s3-m5, ds-js-os and the
  go-go-parc vault.
- A fork writes the vault report (log/06).

### Why
- Without separating CPU and drawing, compiled-vs-interpreted comparisons on the board mix two costs.

### What worked
- bench, 3000 frames, seed 77 (µs/frame; compiled / interp):

  | game | words | none (CPU only) | ref |
  |---|---|---|---|
  | metroid2 | 910.7 / 990.2 | 305.2 / 457.5 | 2333.6 / 2433.6 |
  | sml | 947.8 / 803.1 | 414.6 / 323.9 | 2233.6 / 2104.2 |
  | sml2 | 1172.8 / 1138.6 | 585.6 / 645.2 | 2494.2 / 2491.6 |

  Hashes equal between compiled and interp in every row (`none` gives the blank-frame hash ba80e5c5).
- Full redraw (`lcd full on`), paced Metroid II title: 40 MHz 37,344 µs per picture (19.8 fps); requested 53 →
  actual 48 MHz 31,194 µs; 60 MHz 25,058 µs; 80 MHz 18,907 µs. Wire time for 184,320 bytes is 36.9 / 30.7 / 24.6 /
  18.4 ms, so the overhead is about 0.5 ms per picture. Above 40 MHz the LCD rate sits at ~29.8 fps because a
  picture longer than one frame (16.7 ms) makes the LCD task skip every other offered frame.

### What didn't work
- The first bench reported `renderer` names as garbage after the first row: `set_renderer` stored a pointer to the
  console line buffer (`renderer_name = name`), which the next command overwrote. Fixed with string constants.
- My first scrolling measurement was noise: Mario died during the 6 s window (shot showed MARIO x02), so the scene
  scrolled only part of the time (`lcd_lines` 3-16).

### What I learned
- CPU-only, compiled code beats the interpreter on Metroid II (-33%) and SML2 (-9%) but loses on SML (+28%). SML has
  the shortest blocks (mean 2.57 instructions), consistent with dispatch overhead per block.
- The `words` renderer costs ~500-600 µs per frame on the P4; drawing is now the largest single cost. A PIE
  renderer is the most valuable CPU optimisation.
- The SPI clock is derived from the 480 MHz SPLL by an integer divider: 80, 60, 48, 40 MHz are reachable.

### What was tricky to build
- Measuring the panel's ceiling needs every line to change; `lcd full on` invalidates the cached picture first.

### What warrants a second pair of eyes
- 80 MHz picture quality must be checked by eye (ds-js-os once saw ghosting at 80 MHz). The board was left at
  80 MHz running SML for the user to look at.

### What should be done in the future
- 60 fps with full 2x redraws needs < 16.7 ms per picture: at 80 MHz that is 167,000 bytes, so either fewer bytes
  (RGB444 if the ST7365P accepts COLMOD 12-bit, or fewer doubled lines) or rely on dirty lines.

### Code review instructions
- `firmware/main/lcd.c` `lcd_draw_gb`, `send_lines`; `python3 -I tools/gbrv.py cmd lcd full on` then `stats`.

### Technical details
- Board state left: firmware 72c06d9, `lcd mhz 80`, game sml.

> **Correction (main agent, Step 7):** the bench rows in this step are per `gb_run_frame` call; one Game Boy frame
> was two calls. Re-measured numbers are in Step 7.

## Step 7: The game ran at half speed; the fix, and a newest-frame hand-off for the LCD

The user said the game "feels a bit slow". The board's own counter said 59.5 fps, but counting Game Boy frames
against the host's clock gave 900 frames in 30.20 s, 29.80 fps. The frame loop ended every Game Boy frame one event
early, so the next call did nothing but VBlank: two paced calls per frame. After the fix the board runs 4.1931 M
Game Boy cycles per second of host time (the hardware's rate is 4.1943 M).

In the same step I applied the LCD survey's first recommendation (log/05, reference/03): the LCD task now draws the
newest finished frame from a triple buffer instead of being offered a frame only when idle.

### Prompt Context
**User prompt (verbatim):** "it feels a bit slow now, doesn't it? i guess we need to drop frames to have realtime?";
later "it still feels really slow compared to the original..." (sent while the fix was being flashed).
**Assistant interpretation:** Find out whether the emulation is really slower than a Game Boy, and fix it.
**Inferred user intent:** Games at their real speed on the PicoCalc.
**Commit (code):** 8fbf1b0 — "Run each Game Boy frame in one call (the game ran at half
speed); newest-frame LCD hand-off"

### What I did
- Measured with the host clock: `hash` twice, 30 s apart → "900 frames in 30.20 s host time = 29.80 fps".
- `runtime/gb_run.c` `gb_run_frame`: events due now are serviced before the frame's time limit is checked.
- Host pipeline for all three games (`tools/recompile-game.sh`), rebuilt the firmware, flashed, measured again.
- `firmware/main/app_main.c`: triple buffer `tb[3]` (`tb_back` written by emu, `tb_mid` swapped under a spinlock,
  `tb_front` drawn by the LCD task); `lcd sync latest|skip`; start-up SPI clock 60 MHz.
- `firmware/main/lcd.c`: merge only single unchanged lines into a run (survey: a new window costs ~0.15 ms, a doubled
  line 0.13 ms at 80 MHz).

### Why
- The games halt until VBlank. A frame that ends at VBlank time V gives the next call the limit V + 70,224, which is
  exactly the next VBlank. The loop tested `cyc < limit` first and returned with VBlank unserviced; the next call
  serviced it at once and returned. Pacing one call per 16.74 ms therefore halved the speed.

### What worked
- Host after the fix: lockstep 0 failures (SML 3,597,291 blocks; Metroid II 972,555; SML2 1,481,746); "equivalence:
  IDENTICAL over 8000 frames" for all three. SML: 8,000 frames = 561.1 M cycles (70,140 per frame).
- Board after the fix: "1791 frames in 30.20 s host time = 59.30 fps; 4.1931 M cycles/s (Game Boy: 4.1943)".
  Paced SML gameplay: `"emu_us":2668,"load":0.159,"lcd_fps":59.7,"lcd_lines":36` at 80 MHz.
- Newest-frame hand-off, full redraws: 40 MHz 26.9 pictures/s, 60 MHz 39.7, 80 MHz 52.9 (before: 19.8 / 29.8 /
  29.8); predicted by the survey as 26.8 / 39.9 / 52.9.

### What didn't work
- My status counter: `fps` = calls of `gb_run_frame` per second, which hid the bug. All "real time" claims made
  before this step were wrong by a factor of two (corrections added to Steps 5 and 6).
- None of the four verification layers caught it, because each compared two runs of the same frame loop.

### What I learned
- Verify real-time claims with an external clock and a hardware-defined quantity (cycles per second), not with a
  counter of loop iterations.

### What was tricky to build
- The triple buffer: emu owns `tb_back`, the LCD task owns `tb_front`, and only the swap with `tb_mid` (and the
  `tb_fresh` flag) is shared, inside a `portMUX` critical section because the tasks are on different cores.

### What warrants a second pair of eyes
- `gb_run_frame` with the LCD off: the frame now ends by the limit only; check STOP and HALT paths still advance.
- Emulation time per frame roughly doubled with the LCD at 80 MHz in earlier paced readings (550 → 1,220 µs per call
  before the fix); possibly contention between the cores. Not yet explained.

### What should be done in the future
- A visual stress test at 80 MHz (stripes, checkerboard) before making it the default.
- Fewer bytes per picture for 60 pictures/s on full-screen motion (12-bit colour if the ST7365P accepts COLMOD 0x53).

### Code review instructions
- `runtime/gb_run.c` `gb_run_frame` top of loop; `firmware/main/app_main.c` `offer_frame`, `lcd_task`.
- `python3 -I tools/gbrv.py compare sml 6000` and a host-clock rate check (`hash` twice, 30 s apart).

### Technical details
- The survey (log/05, reference/03) also traced the 80 MHz ghosting to one user report in esp32-s3-m5 ticket 0102
  (commit 263323f, 2026-06-25) on this same board; it was never reproduced or explained, and 80 MHz had passed
  visual pattern checks three weeks earlier (ticket 0099).

## Step 8: Status bars, a help page, and more function keys

The user asked: "can i have a status screen or so to see which mode is running ? you say F5, are there other speecial
keys? how can I see how much CPU % are used?" The 2x picture leaves 16-pixel strips above and below it; the firmware
now draws a status bar in each, with a small 5x7 font, and F9 shows a help page that lists every key and pauses the game.

### Evidence and commits
- Top bar: game on the left, `COMPILED` (green) or `INTERP` (orange) on the right. Bottom bar: `CPU n%` (emulation
  time per frame over 16.74 ms, i.e. the share of core 1, averaged over 30 frames), `FPS` (Game Boy frames per second),
  `LCD` (pictures drawn per second over the last 0.5 s). A bar is redrawn only when its text changes, at most twice a
  second (10,240 bytes per bar).
- New keys: F4 status bars on/off, F7 SPI clock 40 → 60 → 80 MHz, F8 palette green/gray, F9 help page and pause.
  Existing: F1-F3 game, F5 compiled/interpreted, F6 renderer (the cycle no longer includes `pie`, which is not built),
  Esc reset. Console: `status on|off`.
- `firmware/main/font5x7.h` (ASCII 32-95), `lcd_text_line` in `lcd.c`; font checked by rendering it to a PNG on the host.
- Build: first attempt failed with "error: '%u' directive output may be truncated writing between 1 and 9 bytes into a
  region of size between 0 and 8 [-Werror=format-truncation=]" (and the same for " OF CORE 1"); widened the buffers.
- Flashed; `stats` after boot: `"fps":59.03,"load":0.074,"compiled_share":0.9626,"lcd_fps":52.1,"kbd":1`.
- Commit: 63bf9df — "Firmware: status bars, help page (F9), F4/F7/F8 keys".

### Noteworthy decisions or failures
- `shot` captures only the Game Boy picture, so the bars were checked by the user, not by me.

### Remaining requirements and next action
- User to confirm the bars on the panel; then the post-fix bench, guide correction, vault correction, reMarkable upload.

## Step 9: Why compiled SML was slower than the interpreter — interrupt returns cut its loops into one-instruction blocks

The user asked "why i sinterpreted less CPU than compiled?" (and, during the step, "display the renerer type in the
status view too , btw" and "also is the renderer PIE optimized?"). Per-block counters showed that SML's hottest loops
were compiled as one-instruction blocks, so every SM83 instruction paid a dispatcher round trip. The profiler had
marked the return point of every interrupt as a block start. My first fix guessed interrupt entries from the PC and
failed; a hook in the runtime's interrupt dispatch fixed it. Compiled SML is now 40% faster than the interpreter on
the board (CPU only).

### Prompt Context
**User prompt (verbatim):** "why i sinterpreted less CPU than compiled?"; "display the renerer type in the status view
too , btw"; "also is the renderer PIE optimized?"
**Assistant interpretation:** Explain and fix compiled code being slower; show the renderer; say whether PIE is used.
**Inferred user intent:** Compiled code should be the faster engine; the screen should show the configuration.
**Commit (code):** 269b431 — "Profiler: interrupt returns are not block leaders (SML's loops
were one-instruction blocks); renderer in the status bar"

### What I did
- Host timing, best of 3, 20,000 frames: SML compiled 0.526 s vs interpreted 0.459 s; Metroid II 0.495 / 0.638;
  SML2 0.520 / 0.639 — the same pattern as the board, so not a P4 memory effect.
- `host/main.c --block-stats FILE` (calls, cycles, usual successor per block). SML: blocks `0:3ef9`, `0:3efa`,
  `0:3efb` ~443,000 calls each, 8 / 4 / 11.9 cycles per call; likewise `0:25b0`-`0:25bc`.
- First fix (wrong): treat a leader at 0x40/0x48/0x50/0x58/0x60 as an interrupt entry and skip the leader when a RET
  returns to the interrupted address. Leaders went from 1,223 to 1,488 for seed 1 and 3ef9-3efb stayed leaders.
  A debug build printed "leader 3efb: prev_op d9 prev_next 0060 irq_n 16 top 0043": SML's vector 0x40 jumps to 0x60,
  which the guess took for an interrupt entry, filling the 16-entry stack with 0x0043.
- Real fix: `gb_t.on_irq(g, ret_pc)`, called by `gb_service_interrupt`; the profiler pushes `ret_pc` and does not
  mark a leader when RET/RETI/RET cc lands on one of the top four pushed addresses. Seed 1: 698 leaders (was 1,488);
  only `3ef9` and `25b0` remain leaders.
- Re-profiled and recompiled all three games; firmware rebuilt and flashed; renderer added to the top status bar
  (`METROID 2  COMPILED  WORDS`; mode green/orange, renderer light blue; `lcd_text_colors`).

### Why
- A block must start wherever control arrives by a transfer whose target the compiler cannot see. An interrupt return
  is not such a transfer: it can land anywhere, and when it lands mid-block the dispatcher interprets to the next
  transfer, which costs a few instructions per interrupt.

### What worked
- SML: 2,806 → 1,599 blocks, mean length 2.44 → 4.27. Metroid II 2,896 blocks (4.29), SML2 3,878 (4.29).
- Lockstep 0 failures and "IDENTICAL over 8000 frames" for all three; board vs host 60/60 hashes for all three.
- Host (20,000 frames): SML compiled 0.479 s vs interp 0.498 s; Metroid II 0.571 / 0.718; SML2 0.578 / 0.720.
- Board bench (3000 frames, µs per Game Boy frame):

  | game | none: compiled / interp | words: compiled / interp |
  |---|---|---|
  | metroid2 | 588.1 / 945.2 | 1795.1 / 1996.7 |
  | sml | 419.6 / 698.0 | 1409.4 / 1650.4 |
  | sml2 | 1183.2 / 1333.3 | 2298.0 / 2288.0 |

### What didn't work
- The vector-address guess (above). Lesson: when the runtime knows an event, report it with a hook instead of
  inferring it from the PC stream.

### What I learned
- Drawing with `words` costs ~1.0-1.2 ms per frame on the P4, more than SML's whole CPU emulation. The renderers are
  the book's scalar C; none uses PIE (answered to the user).

### What was tricky to build
- Handlers that do not return normally: the profiler searches only the top four entries and drops the oldest when the
  16-entry stack is full, so a stale entry cannot block later matches.

### What warrants a second pair of eyes
- Device miss lists (`misses`) will contain interrupt-return addresses too; filter them before feeding them back.

### What should be done in the future
- PIE renderer; block chaining for the remaining short blocks; the region/block optimisations of the updated book
  (new ticket requested by the user).

### Code review instructions
- `host/main.c` `on_irq_prof`, `on_insn`; `runtime/gb_core.c` `gb_service_interrupt`.
- `./build/host/gbrv-host-sml ROM --frames 20000 --keys 100:start:5 --monkey 77:500 --block-stats /tmp/b.txt`.

### Technical details
- Leaders per profile (seed 1, SML): old profiler 1,223 (half-speed frames) / 1,488 (full speed), fixed 698.

## Step 10: Guide corrected and uploaded; vault report corrected

The intern guide carried the half-speed numbers and the old block statistics; I corrected §1, §7.2-7.3, §8, §9, §10,
§12, §14 and §15 with the measurements of Steps 7 and 9, uploaded it to reMarkable, and appended a dated correction to
the vault report (append-only vault: the original sections stay).

### Evidence and commits
- `remarquee upload bundle ... --remote-dir /ai/2026/12/04/GBRV-001` → "OK: uploaded GBRV-001 Intern Guide - Game Boy
  games recompiled to RV32 on the PicoCalc ESP32-P4.pdf -> /ai/2026/12/04/GBRV-001".
- go-go-parc: "GBRV report: dated correction (half-speed frame loop, profiler leaders) and corrected measurements",
  pushed `dc506f8..e279035  main -> main`.
- Current code sizes: SML 392 KB, Metroid II 580 KB, SML2 931 KB of RV32 text; 35k / 63k / 85k lines of generated C.

### Noteworthy decisions or failures
- The vault note is corrected by an appended, dated section rather than by editing its sections.

### Remaining requirements and next action
- The user's next request: a new ticket for the updated book workspace's region/block optimisations (GBRV-002).
