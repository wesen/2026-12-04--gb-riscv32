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
RelatedFiles:
    - Path: repo://hir/p4/encode.js
      Note: 'the encoder: gas''s branch sizing and ld''s call relaxation replayed; RVC by default (phase 1)'
    - Path: repo://hir/p4/rvc.js
      Note: RV32C encodings and the form gas picks for each printed line (phase 1)
    - Path: repo://ttmp/2026/12/04/GBRV-006--a-self-contained-compiler-for-the-host-and-the-p4-without-compromises-our-encoder-and-code-images-instead-of-as-ld-images-on-the-sd-card/scripts/01-encode-vs-gas.js
      Note: byte check against riscv32-esp-elf-as/ld, rvc and norvc, per region or grouped
ExternalSources: []
Summary: 'What to build so that our compiler needs no outside assembler or linker on the host or the P4, with no loss of speed: an encoder with compressed instructions and relaxation, Stage 2 at the machine level, a code-image format with a firmware loader, images on the SD card, and the on-device pieces (whole-ROM analysis, profiling, tiers, incremental linking, self-check).'
LastUpdated: 2026-12-04T15:44:46.910086134-05:00
WhatFor: Planning and reviewing the self-contained compiler
WhenToUse: Before implementing GBRV-006; when reviewing what still depends on GNU as/ld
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

## 8. Phase 1 results: the encoder

Phase 1 is done on the host: `hir/p4/encode.js` (with `hir/p4/rvc.js`) now writes the same bytes as GNU `as` + `ld`
(binutils 2.43.1 of esp-14.2.0_20241119) with compressed instructions and relaxation on, for every region of the three
games, and RVC + relaxation is its default. Details, commands and failures: `log/02-diary-encoder.md`.

### 8.1 How it matches the tools

The pseudocode of §3.1 (smallest form first, grow until stable) does **not** give `as`'s bytes. The encoder instead
replays the three stages the tools go through, in their order:

1. **Per instruction, the form `as` picks for the printed line.** `as` tries a mnemonic's opcode-table entries in
   order, compressed ones first, and takes the first whose operands fit. So the choice follows the text
   `hir/ours/asm.js` prints: `jalr zero, 0(ra)` (our return) and `jalr ra, 0(rX)` stay 32-bit while `jr rX` becomes
   `c.jr`; `addi sp, sp, -16` becomes `c.addi`, not `c.addi16sp`; `li` tries `c.lui`, `c.li`, `addi`, then a
   `lui`/`addi` pair, each half compressible. There is no Zcb in `-march=rv32imafc_zicsr_zifencei`, so `lbu`, `lhu`,
   `sb`, `sh`, `mul` stay 32-bit.
2. **Branch sizes, by gas, per function, on gas's own addresses.** Each function is a section that starts at 0 with a
   2-byte `c.nop` for its `.balign 4`; gas estimates, sweeps until no branch changes, and repeats while any address
   moved. `j`: `c.j` within ±2 KiB, else `jal`. `beq`/`bne` of x8-x15 against zero: `c.beqz`/`c.bnez` within
   ±256 bytes, the 4-byte form within ±4 KiB, else an inverted `c.b` over a `jal` (6 bytes). Other branches: 4 bytes,
   else an inverted branch over a `jal` (8). gas then pads the section's end to 4 bytes.
3. **ld, over the linked sections.** Sections 4-aligned; calls relaxed in trips on the addresses at the start of each
   section's turn (deletions deferred), with `ld`'s margin of the largest alignment (4 bytes) added to the distance:
   `auipc`+`jalr` becomes `jal` within ±1 MiB, `c.jal` within ±2 KiB; then the alignment nops are deleted. Branches
   are not re-sized after the deletions: the final layout is gas's fixed point minus ld's deletions, not a minimal
   one.

`rvc: false` keeps GBRV-004's norvc encoding (same machinery, no nops, pads or relaxation).

### 8.2 Byte equality

| Check (scripts in `scripts/`) | SML | Metroid II | SML2 |
|---|---|---|---|
| `01`, rvc + relaxation, each region linked alone, runtime 32 MiB away (the P4's case) | 265/265 identical | 521/521 | 942/942 |
| `01 --norvc` (GBRV-004's path through the new code) | 265/265 | 521/521 | 942/942 |
| `01 --rd 49fffa00 --wr 48f02000`: the runtime in `c.jal` and `jal` reach; calls far/`jal`/`c.jal` | 265/265; 1396/1339/118 | 521/521; 1731/1782/202 | 942/942; 4852/3369/367 |
| `01 --group N`: the whole game in one `ld` call, the runtime in `jal` reach | identical; 624/2229/0 | identical; 1081/2634/0 | identical; 4364/4224/0 |
| `04`: node against the host QuickJS (GBRV-004's runner), size and CRC per region, rvc and norvc | 265/265 | 521/521 | 942/942 (128 KB JS stack, below) |

Also `02`: every address-independent instruction form over edge registers and immediates (41,934 instructions) and
300 random functions per seed through the real printer, branches and calls across every reach (seed 7: 495 far
calls, 384 `jal`, 157 `c.jal`): 0 differ. The device bundle (`hir/p4/bundle.js`, 28 modules) under bare QuickJS
compiles SML regions 0-9 to the bytes node gives at the device's addresses (GBRV-004 scripts 53/54).

**Stage 2's options do not reach the encoder yet.** `--chain --enter --ra '{"shrinkWrap":false}'` act in
`hir/ours/asm.js`'s text printer (`tailCalls`, `stripSaves`, the 12-byte wrappers), and `hir/p4/compile.js` has no
such options; phase 2 moves them to the machine level (§3.2), and then `01` must be run with them.

### 8.3 Code size (bytes; the rvc column is also what `as` + `ld` give)

| Game | norvc | rvc + relaxation | change | function code (norvc → rvc) | jump tables | padding | compressed instructions |
|---|---:|---:|---:|---|---:|---:|---:|
| SML | 771,340 | 553,016 | −28.3% | 707,684 → 488,564 (−31.0%) | 63,656 | 796 | 61.4% |
| Metroid II | 1,158,652 | 831,932 | −28.2% | 1,072,892 → 744,596 (−30.6%) | 85,760 | 1,576 | 60.5% |
| SML2 | 1,887,392 | 1,337,424 | −29.1% | 1,781,344 → 1,228,600 (−31.0%) | 106,048 | 2,776 | 61.5% |

Each region is compiled and encoded alone (the device's path). The 486 KB of §2 is GBRV-004's linked `ours` text from
the AOT build (24 regions per file, the region functions' symbol sizes, no jump tables); the device path's function
code is 488,564 bytes, 0.5% more, plus the jump tables and padding.

### 8.4 Compile time

`scripts/05-encode-time.js` runs the device's sequence (`layoutSize`, then `encodeModule`) for GBRV-004's encoder
(`old`), this one with `rvc: false` and with RVC, and `layoutSize` alone; all of SML, 5 repetitions, interleaved:

| Host | compile (all of SML) | old | norvc | rvc | of which layout (`layoutSize`) |
|---|---:|---:|---:|---:|---:|
| node | 17.3 s | 161 ms | 184 ms | 174 ms | 73 ms |
| QuickJS (GBRV-004's runner, 56 KB stack) | 88.7 s | 1,066 ms | 1,329 ms | 1,420 ms | 617 ms |

- RVC costs +33% of encoding time under QuickJS, +354 ms on 88.7 s of compile: **+0.4%**. Under node it is noise.
- **The fixed-point loop is not a cost of note.** gas's relaxation settles in one or two rounds per function (SML:
  501 rounds and 650 sweeps over 265 regions). The whole layout is 617 ms of 1,420; the device sequence computes it
  twice (once in `layoutSize`, once in `encodeModule`).
- **Chip estimate.** Region 0's encode took 594.8 ms of 53.2 s on the chip with the old encoder (GBRV-004
  design-doc/03 §15), 1.1% of its compile; on host QuickJS it is also 1.1% (36.4 ms of 3.2 s), so the encode phase
  scales like the rest. RVC costs 1.18-1.20 times the old encode for region 0 on host QuickJS, so about **700 ms on the
  chip, +110 ms (+0.2%)**; over all of SML about +0.4% of the chip's compile time. Host timings here are noisy (the
  machine was shared: region 0's compile took 2.2-3.2 s against GBRV-004's 0.8-1.1 s), ratios within one run are not.

### 8.5 Where the tools are conservative (no departure taken)

Byte equality is the default and no departure was implemented; each would go behind an option and needs a board
measurement (§3.1). What the encoder's `slack` counter finds (bytes a minimal choice would save at the final addresses):

| Where | SML | Metroid II | SML2 | Note |
|---|---:|---:|---:|---|
| returns printed `jalr zero, 0(ra)` stay 32-bit | 530 | 1,042 | 1,884 | 2 bytes per region function (0.10-0.14%). Not ld: the printed text. Printing `ret` (and `jalr rX` for `callr`) in `hir/ours/asm.js` gives `c.jr`/`c.jalr` from `as` too, so both paths stay equal: the better fix. |
| branch sizes chosen by gas on its own addresses | 0 | 0 | 0 | ld's only deletion in a function is the leading nop, which moves the whole function, so no branch distance changes. |
| ld's 4-byte margin on calls | 0 | 0 | 0 | no call is in reach at the P4's addresses; it matters only within 4 bytes of a reach limit. |
| padding (gas's end pad, ld's 4-byte section alignment) | 796 | 1,576 | 2,776 | packing functions at 2 bytes would save it; entry alignment may matter for fetch. |

No Zcb: `c.lbu`, `c.lhu`, `c.sb`, `c.sh`, `c.mul`, `c.zext.b` are not in the toolchain's `-march`; not considered.

### 8.6 Found on the way: SML2 and QuickJS's stack

Under host QuickJS with the P4's 56 KB JS stack, SML2 regions 198 and 860 fail with `InternalError: stack overflow`
in the book's recursive SSA renaming (`imports/one-machine-many-targets/book/lib/hir/ssa.js`, `visit`); they compile
with 80 KB. Before the encoder, so not phase 1's; SML and Metroid II compile entirely. The chip's frames are not the
host's (rv32), so the board must say whether these regions fail there; a whole-ROM compile on the chip (phase 5) needs
either a larger JS stack or an iterative walk.

### 8.7 What phase 2 needs from the encoder

- Stage 2's rewrites as passes over machine functions (§3.2); then `scripts/01` with `--chain --enter --ra ...`.
- `tail` (a call with rd = zero, through t1) is modelled in the layout and the encoding but not yet checked against
  `as`; nor are calls between regions (`ldLayout` takes a target section's address from the current trip if it was
  relaxed earlier in the trip, else from the previous one, as `ld` does; only absolute targets are checked so far).
- Helpers in the firmware are absolute symbols, like `gb_read_slow` today (`syms`): nothing new in the encoder.
- Optional: compute gas's per-function layout once (it does not depend on the base) and only the ld stage after
  `P4.alloc`; that saves up to about 40% of encoding time (one of the two layouts, 617 of 1,420 ms above).
