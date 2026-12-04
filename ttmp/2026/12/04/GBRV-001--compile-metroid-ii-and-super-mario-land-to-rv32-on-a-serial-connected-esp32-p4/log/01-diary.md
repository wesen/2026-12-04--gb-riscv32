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
