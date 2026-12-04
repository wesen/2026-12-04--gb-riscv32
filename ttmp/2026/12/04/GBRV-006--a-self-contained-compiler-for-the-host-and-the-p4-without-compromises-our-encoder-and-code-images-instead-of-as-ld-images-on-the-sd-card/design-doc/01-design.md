---
Title: Design
Ticket: GBRV-006
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "What to build so that our compiler needs no outside assembler or linker on the host or the P4, with no loss of speed: an encoder with compressed instructions and relaxation, Stage 2 at the machine level, a code-image format with a firmware loader, images on the SD card, and the on-device pieces (whole-ROM analysis, profiling, tiers, incremental linking, self-check)."
LastUpdated: 2026-12-04T15:44:46.910086134-05:00
WhatFor: "Planning and reviewing the self-contained compiler"
WhenToUse: "Before implementing GBRV-006; when reviewing what still depends on GNU as/ld"
---

# Design: a self-contained compiler for the host and the P4, without compromises

## 1. Goal

Today a game's compiled code reaches the P4 in one of two ways:

- **On the host,** our compiler (`hir/ours/`, Stage 2 options) prints assembler text, and GNU `as` and the ESP-IDF
  `ld` turn it into code linked into the firmware.
- **On the P4,** the same JS pipeline runs under QuickJS (Stage 3, `-D GBRV_P4JIT=1`). Its own encoder
  (`hir/p4/encode.js`) writes code into an executable alias of PSRAM. The whole-ROM half of the work (discovery,
  blocks, groups) comes from the host as records.

The goal is one compiler that needs no outside assembler or linker on either side, and that runs on the P4 from the
ROM alone. **No compromise** means three things:

- code at least as fast as today's best engine, `ours` with Stage 2's options, which beats gcc by 4.6-7.7% on the
  board (GBRV-004 design-doc/02);
- identical frames: the hash lists, lockstep and the board-against-host checks all still hold;
- no loss of the safety we have: a stale or broken image must never run.

Decisions already made by the user:

- the firmware's default engine becomes `ours` ("ours default");
- code compiled on the chip is kept on the SD card ("write chip-compiled code to sd-card").

Not goals: replacing gcc for the firmware itself (runtime, devices, dispatcher), and replacing the host emulator built
for x86 in training runs (it is the emulator, not the compiler).

## 2. What depends on outside tools today

| Step | Today | Self-contained replacement | Risk to speed |
|---|---|---|---|
| encoding | GNU `as` on `hir/ours/asm.js`'s text (host); `hir/p4/encode.js` (P4) | `hir/p4/encode.js` on both | the P4 encoder has no RVC and no relaxation: 771 KB against 486 KB of SML region code, +8% I-misses, +2.8% time (GBRV-004 design-doc/03 §15) |
| compressed instructions, relaxation | `as`, `ld` | in the encoder | none once byte-identical to `as`/`ld` |
| Stage 2 chaining and entry routine | a rewrite of assembler text in `hir/ours/asm.js`; helpers written in assembler (`hir/ours/chain.js`) | a pass over machine functions before encoding; the helpers move into the firmware (built by ESP-IDF like the rest of the runtime) | none |
| bank tables, program descriptor | C (`bankNN.c`, `program.c`) compiled by gcc | data in the image | none |
| linking into the firmware | ESP-IDF `ld`, one firmware build per set of games, 8 MB partition limit | a code image and a loader | code in the PSRAM alias must run as fast as XIP text (to measure) |
| `gb_t` offsets | `hir/ours/gbt.js` asks the C compiler | unchanged (gcc builds the firmware anyway), plus an ABI hash in the image header | none |
| whole-ROM analysis (P4) | host records (discovery needs about 137 MB of QuickJS heap for SML; the P4 has 32 MB of PSRAM) | compact discovery on the device | none |
| training profiles | host runs of the x86 emulator | profiling on the device while playing (host runs stay possible) | none |

## 3. What to build

### 3.1 The encoder: compressed instructions and relaxation

The encoder, `hir/p4/encode.js`, works on the backend's machine functions. Three additions:

1. **Compressed forms.** For each instruction, take the RVC form when the operands allow it: `c.mv`, `c.add`,
   `c.addi`, `c.li`, `c.lui`, `c.lw`/`c.sw` (registers x8-x15, scaled offsets), `c.lwsp`/`c.swsp`, `c.beqz`/`c.bnez`,
   `c.j`, `c.jr`/`c.jalr`, `c.slli`/`c.srli`/`c.srai`/`c.andi`, and the other ALU forms on x8-x15.
2. **Relaxation.** A far call (`auipc`+`jalr`) becomes `jal` when the target is within ±1 MB; a branch whose target
   is out of range becomes an inverted branch around a `jal`.
3. **Layout to a fixed point.** Sizes decide offsets, and offsets decide which forms fit:

```
size[i] = smallest encoding of instruction i assuming all branches fit
repeat
  addr = prefix sums of size (alignment: functions 2, jump tables 4)
  changed = false
  for each branch/jump/call i whose chosen form no longer reaches its target at addr: size[i] = next larger form;
      changed = true
until not changed            # sizes only grow, so this terminates
emit bytes; jump-table words = absolute block addresses
```

**Acceptance:** byte-identical to `as -march=rv32imafc_zicsr_zifencei` plus `ld` with RVC and relaxation on, for every
region of all three games (extend GBRV-004 `scripts/52-encode-vs-gas.js` from norvc to rvc). Relaxation decisions
must match `ld`'s. Where `ld` is merely conservative, say so in the test and keep our smaller choice only if the
board shows no difference.

### 3.2 Stage 2 at the machine level

- Move the tail-call rewrite (`tailCalls`, `stripSaves` in `hir/ours/asm.js`) to a pass over machine functions.
- The chaining helpers and the entry routine (`hir/ours/chain.js`) become a firmware source file
  (`firmware/main/chain_rv32.S`, assembled by ESP-IDF once, not per game); regions call them through relocations
  (§3.3).
- Stage 2's options (`--chain --enter --ra '{"shrinkWrap":false}'`) become `hir/ours/build.js`'s defaults.
- **Acceptance:** the GBRV-004 gate (hash lists, lockstep, `cpu-test`, the opcode differential test), and the same
  bytes as the text path through `as`.

### 3.3 The code image

One format, two producers (node on the host, QuickJS on the P4) and one consumer (the firmware loader):

```c
struct gbrv_image_header {        /* little-endian, at offset 0 */
  char     magic[8];              /* "GBRVIMG1" */
  uint32_t version;               /* format version */
  uint32_t abi_hash;              /* hash of the gb_t layout (gbt.js) and of the runtime entry-point list */
  uint32_t rom_crc32;             /* the game */
  uint32_t compiler_hash;         /* hir/ours + book sources + options, for invalidation */
  uint32_t code_off, code_size;   /* code and jump tables, position-dependent at link_base */
  uint32_t link_base;             /* the address in the executable PSRAM alias the code was encoded for */
  uint32_t tables_off, nbanks;    /* per bank: sorted {pc, maxcyc, entry, fn_offset} as gb_block_ent */
  uint32_t relocs_off, nrelocs;   /* {offset, kind, symbol index}: calls into the runtime and helpers */
  uint32_t regions, flags;        /* bit 0: complete (host) / incremental (chip) */
  uint32_t crc32;                 /* of everything after the header */
};
```

- The code is encoded for a fixed `link_base` in the executable alias, so loading needs no relocation of the code
  itself.
- Calls into the runtime use the relocation list, so a new firmware with moved functions can still load an image whose
  `abi_hash` matches.
- The region order is ours to choose: hottest first and contiguous, never-executed code last. This is GBRV-004 A4
  part 2, without a linker script.

### 3.4 The loader in the firmware

```
load_image(rom_crc):
  path = /sdcard/gbrv/<rom_crc>/<abi_hash>.img
  read header; check magic, version, abi_hash == firmware's, rom_crc, crc32      # else: refuse, log, use gcc engine
  map the executable alias at link_base (p4jit.c's esp_mmu_map path), copy code
  for each reloc: patch auipc/jalr (or jal) for runtime symbol[s] at its offset
  write back D-cache, invalidate I-cache (esp_cache_msync)
  build gb_program from the tables (fn = link_base + fn_offset); engine "ours" uses it
```

**Failure is always safe:** a missing, stale or corrupt image leaves the game on the gcc engine, or on the interpreter
for games without one.

### 3.5 Storage on the SD card, uploads from the host, and many versions side by side

The user's direction: "chip compiled and cpu compiled and all those versions go onto the sd card ... that way we can
really try out many different versions." Every variant is an image file on the card, chosen at run time without
reflashing:
- the host's compiler with different options;
- the chip's compiler;
- older and newer compiler versions.

**Layout:**

```
/gbrv/<rom-crc>/images/<name>.img     any number of named images per game (the header holds the name, a description,
                                      the compiler options and compiler_hash; §3.3)
/gbrv/<rom-crc>/chip.journal          regions the chip compiled, appended (each record with its CRC)
/gbrv/<rom-crc>/chip.img              the chip's image, rewritten from the journal when idle
/gbrv/<rom-crc>/profile.txt           on-device profiles
/gbrv/<rom-crc>/save.sav              battery RAM (GBRV-007 item 2)
```

**Console and tools:**

| Where | Command | What it does |
|---|---|---|
| firmware | `images` | list a game's images: name, size, options, valid or stale (`abi_hash`) |
| firmware | `image use NAME`, `image info` | load another image and switch to it; the status bar shows the image's name |
| host | `tools/gbrv.py put-image GAME FILE NAME` | upload an image |
| host | `tools/gbrv.py bench --images a,b,c` | A/B any number of variants in one board session: same firmware, same input, hash lists checked for each |

**Uploading from the host,** in the order to build them:

1. **Binary transfer over the existing serial link.**
   - `recv PATH SIZE CRC`: the firmware switches the UART to a higher rate (921,600 baud or 2-3 Mbaud; the CH343 and
     the P4's UART allow it) for the transfer.
   - Then 4-8 KB binary blocks, each with its CRC and a windowed acknowledgement; core 0 writes them to the card.
   - At 2 Mbaud that is about 200 KB/s: a 1 MB image in about 5 s.
   - It needs no hardware change and works under the board lease. It replaces ds-js-os's `tools/device/p4put.py`
     approach (base64 lines of 680 bytes at 115,200 baud, one acknowledgement per line: a few KB/s, minutes per image).
2. **The card in a reader**, as a manual fallback: copy the `/gbrv` tree.
3. **USB mass storage** through the P4's USB OTG port (TinyUSB MSC): the host sees the card as a drive, at card speed.
   Only if that port is reachable on this PicoCalc build. The USB-Serial-JTAG pins GPIO24/25 drive the LCD (GBRV-001
   platform reference); the high-speed OTG pins and their connector must be checked. The firmware must not touch the
   card while the host has it mounted.
4. **Wi-Fi** through the module's ESP32-C6 (esp_hosted) with an HTTP PUT endpoint: fast and cable-free, but a network
   stack, RAM and credentials. Later, if wanted.

**The chip writes incrementally.** It appends each newly compiled region to `chip.journal` and rewrites `chip.img` when
idle. A power cut can lose the last regions, but cannot make an image wrong.

**Card access.** Only core 0 touches the card (the LCD and compiler task side); the emulator on core 1 never waits on it.

**Open: which SD slot and which bus.** The PicoCalc mainboard has a card slot wired to the Pico socket (SPI), and the
P4 module may have its own (SDMMC). ds-js-os has no SD card support on the P4, only on its PaperS3 port. Map the pins
through the Pico-socket-to-Waveshare adapter (GBRV-005 cites a pin map), measure read and write speed, and choose.

### 3.6 On the P4: the missing pieces

1. **Whole-ROM analysis on the device.** Discovery, the block cut and `groupsOf` over typed arrays: bitmaps for
   executed and leader addresses, flat arrays for blocks. Or discovery in C in the firmware, which already decodes SM83
   in its interpreter. **Target:** SML's analysis in less than 8 MB of heap, results equal to `recomp/discover.js`.
2. **Profiling on the device.** The dispatcher and interpreter hooks the host profiler uses (`on_insn`, `on_irq`, heat,
   flow), enabled at a sampling rate that costs at most a few percent, and saved to the SD card.
3. **Tiers.**
   - A quick tier: no O2 or O1 only, and a cheaper allocator. The design doc 03 measurements put `fold`+`gvn` at 76%
     of O2 time and allocation at 28% of a region's compile.
   - A full tier for regions that stay hot.
   - Make the passes cheaper on PSRAM-resident data: bit-set liveness (GBRV-004 B3.3), fewer `Map`/`Set` objects.
   - **Target:** all of SML compiled on the chip in under 15 minutes in the background (65 minutes today).
4. **Incremental linking.** Chaining links regions directly. A region compiled later must be reachable from earlier
   ones, so chain exits go through a patchable slot (`jal` to a stub that calls the dispatcher until its target
   exists, then rewritten to jump to it), with the cache sync of §3.4 after each patch.
5. **Self-check on the device.** Before a region is installed, run it once in lockstep with the interpreter from the
   same state (the host's `--lockstep` mode, moved to the firmware) and refuse it on any difference.

### 3.7 Defaults

- The firmware's default engine is `ours`, from an image when one loads, otherwise the linked `ours` engine where it
  exists, otherwise gcc.
- `ours` with Stage 2's options is the compiler's default (§3.2).

## 4. Acceptance

| Check | Where |
|---|---|
| encoder byte-identical to `as`+`ld` with RVC and relaxation, all regions of three games | host script |
| GBRV-004 gate with images: hash lists, lockstep, `cpu-test`, opcode differential test | host |
| image-loaded `ours` within 1% of linked `ours`, µs per frame, all three games, sound on and off | board |
| a stale image (wrong `abi_hash` or `compiler_hash`) and a corrupt one (CRC) are refused, the game runs on gcc | board |
| the chip compiles all of SML from the ROM alone, and the results equal the host's bytes at the same address | board |
| a chip-compiled image survives a reboot from the SD card | board |
| 8,000-frame hash lists identical for every engine and game, board against host | board |

## 5. Phases

| Phase | Content | Estimate |
|---|---|---|
| 1 | encoder: RVC, relaxation, fixed-point layout; byte equality with `as`/`ld` | 1-2 days |
| 2 | Stage 2 at the machine level; helpers in the firmware; Stage 2 defaults | 1 day |
| 3 | image format, host writer, firmware loader; SD driver (slot and bus to be determined), layout, `recv` binary upload, `images`/`image use`; `ours` default | 2-3 days |
| 4 | board: parity with linked `ours`, refusal tests | 0.5-1 day |
| 5 | P4: compact discovery, on-device profiling | 2-3 days |
| 6 | P4: tiers and faster passes; incremental linking; lockstep self-check | 3-5 days |

## 6. Risks and open questions

- **Executable PSRAM against XIP text.** Both go through the same caches, but the executable alias is a second
  mapping; Stage 3's only measured difference was RVC. Measure first, in phase 4.
- **`ld`'s relaxation choices** may depend on section order and alignment rules we do not copy exactly. The acceptance
  test decides; differences without a board effect can be accepted, with the reason recorded.
- **The SD card driver and its CPU cost** on core 0, next to the LCD task: measure.
- **The chip's compile speed target** (15 minutes for SML) is a goal, not an estimate. The pass profile in
  design-doc/03 §15 is the only evidence so far.
- **Firmware updates.** Every firmware change that moves `gb_t` invalidates images; the host can rebuild them in
  seconds, the chip in minutes.

## 7. References

- GBRV-004 design-doc/01 §7.3-7.4 and §13; design-doc/02 (Stage 2); design-doc/03 §7 (the encoder) and §15 (results).
- `hir/ours/` (`build.js`, `asm.js`, `chain.js`, `gbt.js`), `hir/p4/` (`encode.js`, `compile.js`, `records.js`),
  `firmware/main/p4jit.c`, `firmware/components/quickjs/`.
- GBRV-004 scripts 52 (encoder against GNU as) and 26-27 (the RV32 interpreter check).
