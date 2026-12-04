---
Title: 'Diary: hir-backend-survey'
Ticket: GBRV-002
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T02:27:34.10592518-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: hir-backend-survey

Subagent diary for GBRV-002 (role: survey of the book's Host IR -> RV32 backend and what an ESP32-P4 output
stage would need). Format from `/AGENTS.md`. Scratch work lives only in `build/hirsurvey/` (ignored). This agent
does not commit and does not touch the serial port, the board, `runtime/`, `recomp/`, `host/` or `firmware/`.

## Step 1: Task received, scope and plan

The main agent asked me to do the groundwork for phase two of GBRV-002: emitting RV32 directly through the
book's own Host IR pipeline instead of C+gcc. I have to read the updated book workspace (Chapters 9, 10, 11, 13
and `lib/hir/`), run the book's pipeline on one of our ROMs on the host, and write a reference doc that
answers five questions with file:line evidence.

Plan: (1) read the chapters and code paths from `machine()`/`hosted()` to the RV32 image; (2) write a small
driver under `build/hirsurvey/` that trains on Super Mario Land, builds the regions engine and runs the
backend, recording sizes, times and failures; (3) study the image format, register use and host-import ABI
against ilp32f/ESP-IDF; (4) compare two integration designs; (5) write the reference doc.

### Prompt Context
**User prompt (verbatim):** (from the main agent) "You are a research subagent on ticket GBRV-002 in
/home/manuel/code/wesen/2026-12-04--gb-riscv32. Read AGENTS.md first and obey it. The diary is mandatory:
`docmgr doc add --ticket GBRV-002 --doc-type log --title \"Diary: hir-backend-survey\"` and write entries in
the AGENTS.md format as you work. Do NOT commit, do NOT touch the serial port or the board, do NOT modify
runtime/, recomp/, host/, firmware/ (the main agent is editing recomp/ and runtime/gb_run.c now). Scratch work
only under build/hirsurvey/. Run node scripts from the repository root with paths as arguments (the book
workspace is trusted upstream code the user supplied). [...context paragraph...] Questions to answer, with
file:line evidence: 1. The pipeline end to end [...] 2. Can the book's pipeline handle OUR games? Try it on the
host [...] Start with Super Mario Land (64 KB). If tools/hir/machine.js's measure() can run on our ROM, report
its per-frame instruction counts. Keep runs bounded (a few hundred frames). 3. What a P4 output stage needs:
(a) GNU assembler text vs ELF relocatable object vs a position-dependent blob [...] (b) how globals [...] map
onto memory the firmware owns; (c) the calling convention and register use of the book's code vs the RISC-V
ilp32f ABI used by ESP-IDF [...] (d) how host imports (ppu_draw, ppu_vblank, any others) would call our C
[...] (e) jump tables and absolute addresses needing relocation. 4. Two integration designs to compare: (i)
whole machine in Host IR (devices.js) with only drawing in C [...] (ii) only the CPU regions in Host IR calling
our C runtime's bus/device functions [...] 5. Effort estimate per step and a recommended order. Write a
reference doc: `docmgr doc add --ticket GBRV-002 --doc-type reference --title \"Direct RV32 emission: the
book's Host IR backend and what the P4 needs\"` [...] Final report to me (<= 400 words) [...]" (bracketed
ellipses elide the long context paragraph; the full text is in the main agent's prompt.)
**Assistant interpretation:** Research only: read the book's backend, try it on SML, write a reference doc.
**Inferred user intent:** De-risk the second phase (direct RV32 emission) before the main agent starts it.
**Commit (code):** N/A (this agent does not commit)

### What I did
Read `/AGENTS.md`, listed the GBRV-002 ticket (empty index/tasks; one sibling diary from the
device-fastpaths survey), created this diary with `docmgr doc add`.

### Why
AGENTS.md requires a per-subagent diary before work starts.

### What worked
`docmgr doc add` created `log/02-diary-hir-backend-survey.md`.

### What didn't work
A shell glob in a variable assignment (`T=ttmp/2026/12/04/GBRV-002*`) did not expand under zsh, so the first
`cat` failed with "No such file or directory"; I switched to the full path.

### What I learned
N/A

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
N/A

## Step 2: Reading the pipeline, from `machine()` to the RV32 image

I read Chapters 11 and 13 and the code path a module takes to bytes: `lib/hir/devices.js` `machine()` (or
`lib/hir/hosted.js` `hosted()`) builds a Host IR module on top of `lib/hir/engines.js` `regions()`;
`lib/hir/passes.js` `optimize(m, O2)` runs the passes; `lib/hir/rv32/index.js` `compile(m)` selects, allocates,
cleans up and calls `emit.js` `emit(m, mfs)`, which returns `{ text, data, syms, funcs, imports, relocations }`
with text at 0 and data at `IR.DATA` = 0x100000. The interpreter (`tools/host/rv32-interp.js`) intercepts calls
to host functions at the offsets listed in `relocations`.

The decisive detail for a P4 output stage: global addresses are folded into plain constants at selection time.
`select.js:168-170` turns `gaddr g` into `li rd, layout.at.get(g)`, `known()` (`select.js:84-95`) folds
`gaddr + K` into one `li`, and `address()` (`select.js:307-322`) splits a known address into `li hi` + a 12-bit
offset. None of these carry a symbol, so the image has no relocation record for any data address. Function
addresses (`la`, `faddr`), jump tables (`lahi` + `lw ...sym`) and handler/region tables (`g.refs`, written as
absolute text offsets at `emit.js:207-213`) are absolute too.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Answer question 1 (the pipeline end to end) and gather evidence for question 3.
**Inferred user intent:** Know exactly what the book's emitter produces before designing a P4 output stage.
**Commit (code):** N/A

### What I did
Read `chapters/11-backend.md`, `chapters/13-machine.md`; `lib/hir/rv32/{index,emit,isa,select}.js` in full;
`lib/hir/{game,hosted,host}.js`; the headers, `cart()`, `HOST`, `machine()` and `machineHost()` of
`lib/hir/devices.js`; `regions()`/`regionFunction()` of `lib/hir/engines.js`; `layout()` in `lib/hir/ir.js`;
`tools/hir/machine.js`; `lib/gb/full.js`. On our side: `runtime/gb.h`, `runtime/gb_run.c`, `runtime/ppu_span.h`,
and section 5 of the GBRV-001 platform reference (code from PSRAM).

### Why
Question 1 asks for the end-to-end path with file:line evidence; question 3 depends on what is absolute in the image.

### What worked
The code is small and well commented; every step is one function.

### What didn't work
N/A

### What I learned
- `IR.layout(m, base = DATA)` (`ir.js:461-472`) already takes a base, but `compile()` (`rv32/index.js:38`) and
  `emit()` (`emit.js:23`) call it with the default, so the data base is fixed at 0x100000 unless both are changed.
- The ROM itself is a global (`runtime.js:41`, `global ROM rom u8[N] = base64:...`), so the data image contains
  the whole cartridge.
- `RGNX` is `nbanks * 0x8000` u32 entries (`engines.js:559`): 512 KB for SML (4 banks), 2 MB for Metroid II
  (16), 4 MB for SML2 (32). `RGN0` is 64 KB.
- The allocator never touches gp/tp (`isa.js:41-49`; Chapter 11 §11.6), keeps t4-t6 as scratch, rounds frames
  to 16 bytes (`regalloc.js:534-535`), and treats a host call as clobbering every caller-saved register
  (`rv32/index.js:59-61`) -- the ilp32 convention. No floating-point registers are used at all.
- `lib/gb/full.js` supports MBC1 (`full.js:92, 135-138`) but not MBC1 mode-1 remapping of bank 0, and sound
  registers read 0xFF (`full.js:128`); our runtime models both differently (`runtime/gb.h:82-91, 125-126`).

### What was tricky to build
N/A

### What warrants a second pair of eyes
Whether the book's MBC1 subset and "sound reads 0xFF" are enough for our three games (affects design (i)).

### What should be done in the future
N/A

### Code review instructions
N/A (reading only)

### Technical details
Driver written for Step 3: `build/hirsurvey/run.js` (scratch, ignored).

## Step 3: The book's pipeline on our ROMs (host, RV32 interpreter)

I wrote `build/hirsurvey/run.js`, which does what `tools/hir/machine.js`'s `playMachine()` does but on our ROMs
and bounded: `train` (FullMachine, a key script of its own), `gameBlocks(..., {basic:true})`, `groupsOf(..., 32)`,
`machine()` or `hosted()` with `engine:'regions'`, `optimize(m, O2)`, `compile(m)`, then the image in the book's
RV32 interpreter with `machineHost()`/`host()`, each frame checked against `FullMachine` brought to the same
M-cycle (picture md5, frame count, CPU registers, IE/IF), exactly the book's `same()`.

It works on our games without any change to the book. Super Mario Land and Metroid II both ran 300 frames with
every frame identical to the book's full machine. The images are large (1.4-1.6 MB of text) because discovery
plus training finds 2,154 (SML) and 3,023 (Metroid II) basic blocks, and the region tables are sized by bank count.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Question 2: try the book's pipeline on our ROMs and record sizes, times, failures.
**Inferred user intent:** Know whether phase two can start from the book's code as-is.
**Commit (code):** N/A

### What I did
```
node build/hirsurvey/run.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --train 400 --frames 300 \
  --mode machine --out build/hirsurvey/sml-machine.json --keep build/hirsurvey/sml-img
node build/hirsurvey/run.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --train 400 --frames 300 \
  --mode hosted --out build/hirsurvey/sml-hosted.json
node --max-old-space-size=16000 build/hirsurvey/run.js --rom "roms/Metroid II - Return of Samus (World).gb" \
  --train 600 --frames 300 --mode machine --train-keys "280:start:5,380:start:5,450:start:5,500:right:60,520:a:10" \
  --keys "300:start:5,400:start:5" --out build/hirsurvey/metroid2-machine.json
(SML2 the same, still running at the time of writing)
```

### Why
Question 2, and the numbers the reference doc needs (marked measured there).

### What worked
- SML, `machine()`: found 606 entries, 2,154 basic blocks, 8,828 instructions, 538 groups (largest 32).
  Host IR 451,424 instructions before O2, 262,743 after (largest region function 7,520). Times: train 1.1 s,
  gameBlocks 0.9 s, build 1.0 s, O2 24.7 s (gvn 7.7 s, fold 7.6 s), RV32 backend 11.6 s; whole run 41.7 s,
  RSS 1.19 GB. Image: text 1,434,192 B, data 781,792 B (RGNX 524,288; ROM 65,536; RGN0 65,536; RAM 32,768;
  SRAM 8,192; jump tables 83,024), 4,577 spilled values, largest frame 1,088 B, 90 jump tables (20,755 entries),
  3 host-call sites (`ppu_draw` x2, `ppu_vblank`), 8,219 `li` of a data address. 300/300 frames identical.
  RV32 instructions per frame (not drawing): mean 148,987, last-100 mean 175,331, max 5,561,517 (a frame with the
  LCD off runs until the PPU makes a frame); per frame: blocks 81,583, cpu 13,344, devices 54,060; hottest
  `catch_up` 28,679, `run` 13,167, `ppu_line_start` 9,733; `wr_far` 133.6 and `rd_far` 31.1 calls a frame; awake
  29.6 % of M-cycles.
- SML, `hosted()` (devices in the host, JS): text 1,533,096 B, data 771,360 B, 6,059 spills; CPU-only
  100,401 RV32 instructions a frame, 17.82 per awake M-cycle; 300/300 frames identical (O2 57 s, backend 27 s,
  slower because three runs shared the CPU).
- Metroid II, `machine()`: 411 entries, 3,023 blocks, 11,747 instructions, 882 groups; text 1,616,796 B, data
  2,563,856 B (RGNX 2 MB); O2 58.6 s, backend 24.7 s, 94 s wall, 1.2 GB RSS; per frame mean 120,279, last-100
  101,508 (blocks 75,365, cpu 10,280, devices 34,634); 300/300 frames identical.
- The encoded text never reads or writes gp or tp (`gpTouched: 0, tpTouched: 0`, decoded from the image);
  RV32M is used 8 times; 1,062 `auipc` (calls to callees more than 1 MiB away, `emit.js:91-99`).

### What didn't work
My first `--cap` parser incremented `i` twice (`+argv[++i - 0]`); fixed before the first run.

### What I learned
- SML is awake 29.6 % of the time, against 1.8-3.7 % for the book's games: its CPU work dominates far more.
- The devices in Host IR cost 54 K (SML) / 35 K (Metroid II) instructions a frame, mostly `catch_up`,
  `ppu_line_start` and `set_horizon`, and SML writes to the far bus 134 times a frame (the book's games: 9-10).
- Our recompiler found 1,599 blocks / 6,833 instructions for SML from profiles (`build/recompile-sml.log`);
  the book's discovery + training finds more (2,154 / 8,828), and every one is compiled.

### What was tricky to build
Reproducing `same()` with a reason in the error (which of t, frames, picture, registers differs).

### What warrants a second pair of eyes
The key scripts are mine, not the book's (`TRAIN`/`SCRIPT` in `run.js`); the training run and the measured run use
different keys, as the book does.

### What should be done in the future
Compare the 1.4 MB text with our gcc build's text for the same game (firmware map).

### Code review instructions
`build/hirsurvey/run.js` (scratch). Results: `build/hirsurvey/{sml-machine,sml-hosted,metroid2-machine}.json`.

### Technical details
The `--keep build/hirsurvey/sml-img` directory holds text.bin/data.bin/meta.json of the SML image; data.bin
contains the ROM, so it stays in ignored `build/` only.

## Step 4: SML2, relocatability, text/data overlap, and the two device models compared

SML2 finished: the book's pipeline ran it unchanged too (300/300 frames identical to `FullMachine`; text
3,131,344 B, data 4,914,352 B of which RGNX is 4 MB; O2 90.7 s, backend 23.3 s, 127 s wall, 2.0 GB RSS; per frame
mean 132,358 RV32 instructions, `wr_far` 320 and `rd_far` 149 calls a frame). That makes the three images
2.2 MB + 4.2 MB + 8.0 MB = 14.4 MB against an 8 MB `factory` partition (`firmware/partitions.csv`) and a current
firmware of 3.2 MB (`build/fw/gbrv-p4.bin`).

Then I tested the property the output stage depends on: if the same O2 module is compiled with the data at two
different bases (0x100000 and 0x7f000000), the machine functions have the same shape and differ only in 8,219 `li`
of a data address (6,044 of them 4 KB-aligned upper halves for a load/store offset), by exactly the base
difference: 0 shape differences, 0 other differences. Every address the text depends on is therefore a `li` of a
data address, an `la`/`lahi` of a function or table, or a table word -- all printable as symbolic relocations.

Two findings came from that run. Linking the printed `.S` with text at 0 and data at 0x100000 (the book's layout)
failed: `riscv32-esp-elf-ld: section .data LMA [00100000,001beddf] overlaps section .text LMA
[00000000,0015e257]`. SML's text is 1.43 MB, more than the 1 MB the book's layout leaves below the data; the book's
interpreter fetches code from a separate buffer (`tools/host/rv32-interp.js:294-296`), so the overlap never showed.
And the device models differ: our runtime (interpreter only) and the book's `FullMachine` agree on the first frame
(t = 65,668, same FNV) but after SML switches the LCD back on their VBlanks keep a constant 36 T-cycle offset
(ours 1,070,040, book 1,070,076, then every 70,224 in both); our runtime also returns a "frame" every 70,224
cycles with the LCD off. 387 of the book's 414 distinct pictures in 1,200 frames also occur in ours, but frames do
not line up by time.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Questions 2-4: finish the runs, check relocatability, check what equivalence we can
expect from each integration design.
**Inferred user intent:** Choose an integration design whose result we can verify against our runtime.
**Commit (code):** N/A

### What I did
- `build/hirsurvey/asm-proto.js`: builds SML's O2 module, compiles it at two data bases and compares the machine
  functions; prints the allocated machine functions as GNU assembler (symbolic `%hi/%lo(gbx_data+off)`, `.word`
  relocations for region/handler/jump tables, `.incbin` of the ROM file for the ROM global so no ROM bytes are
  printed), assembles with `riscv32-esp-elf-as -march=rv32im -mabi=ilp32`, links, and compares with the book's
  bytes; also assembles with RVC; also replays frames with the interpreter's ABI checks forced on.
- `build/hirsurvey/model-diff.js`: our host binary (a snapshot copy, `--no-blocks`) vs `FullMachine`, FNV-1a of
  the shades per frame, matched by index and by T-cycle.
- Read GBRV-001's CPU oracle diary (`log/04-diary-cpu-oracle-test.md:71-79, 163-164`): our interpreter matches the
  book's spec on state and on the T offset of every bus access (0 mismatches in 1,462,272 vectors), HALT/STOP aside.

### Why
Relocatability decides the output format; model equivalence decides how design (i) and (ii) can be verified.

### What worked
The relocatability check (numbers above). `riscv32-esp-elf-as` assembled the 8.7 MB `.S` into a 2.8 MB `.o`.

### What didn't work
- `ld` refused the book's layout (overlap, exact text above). Fix in the prototype: `--no-check-sections` and
  extract each section separately; a real P4 link puts the sections in different memories anyway.
- Matching frames by index between the two models is meaningless across LCD-off periods (our runtime counts LCD-off
  frames, the book's `runFrames` does not); matching by time showed the 36-cycle phase offset instead.

### What I learned
- Design (ii) (the book's CPU regions + our C devices) can be checked against our existing per-frame hashes and
  cycle counts, because both CPUs come from the same specification down to access timing.
- Design (i) (the book's devices) cannot be checked against our hashes without first aligning the two device
  models (LCD-enable phase at least; the book also has no serial transfer and reads sound registers as 0xFF).
  Its oracle is the book's `FullMachine`, as in the book.

### What was tricky to build
Making the non-RVC printer reproduce the book's relaxation choices: each `call` and `bcc` takes the form the book's
emitter chose (`emit.js:67-103`), read back from the book's own encoded word at the tracked address.

### What warrants a second pair of eyes
The phase offset may be a bug in either model, not a modelling choice; worth a look before choosing design (i).

### What should be done in the future
N/A

### Code review instructions
`build/hirsurvey/asm-proto.js`, `build/hirsurvey/model-diff.js`; results in `build/hirsurvey/asm/asm-proto.json`,
`build/hirsurvey/model-diff-sml.json`.

### Technical details
VBlank times, ours: 65668 1048840 1070040 1140264 ...; book: 65668 1070076 1140300 1210524 ... (T-cycles).

## Step 5: Assembler-text prototype (relocations, RVC, ABI checks)

The prototype prints SML's allocated machine functions (`img.mfs`) as GNU assembler and builds them with the ESP
toolchain (`esp-14.2.0_20241119` binutils). The output stage I propose in the reference doc is this, plus a
selection change. Results: `riscv32-esp-elf-as` assembles the 8.3 MB, 456,466-line `.S` in 0.69 s. The object has
8,309 R_RISCV_HI20, 2,265 LO12_I, 1,062 CALL_PLT, 2,961 JAL and 23,420 R_RISCV_32 relocations. With RVC and
linker relaxation the text is 1,147,116 B, 0.80 of the book's 1,434,192 B. The book's image replayed 60 frames
with the interpreter's calling-convention checks forced on (sp 16-aligned at every call, ra and sp/gp/tp/s0-s11
preserved), and all 60 frames matched `FullMachine`.

The non-RVC link was 8 bytes longer than the book's text. A disassembly diff found the cause: two branches whose
offsets are exactly +4,092 and -4,096 bytes. gas expanded both to an inverted branch over a `jal`; the book's
relaxation (`emit.js:87`, long only when `off < -4096 || off > 4094`) keeps them short. I switched exact mode to
print short branches as `.insn b 0x63, f3, rs1, rs2, label`, which gas does not relax, and reran (result in
Step 6).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Question 3(a)/(c)/(e): show concretely what an output stage needs and that it works.
**Inferred user intent:** Start phase two from a working, measured output stage instead of a sketch.
**Commit (code):** N/A

### What I did
```
node build/hirsurvey/asm-proto.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --frames 60
objdump -b binary -m riscv:rv32 -M no-aliases -D  (book text vs gas text), diff of the mnemonic column
riscv32-esp-elf-as -march=rv32imafc_zicsr_zifencei -mabi=ilp32f  (flags: 0x3, RVC, single-float ABI)
```

### Why
The .S route only works if (1) every absolute address is expressible as a relocation, (2) the printer reproduces
the book's code exactly, and (3) the code respects the C ABI at its edges.

### What worked
Relocatability (Step 4), assembling, RVC (0.80x), ABI checks (60/60 frames).

### What didn't work
- First run: `riscv32-esp-elf-ld: section .data LMA [00100000,001beddf] overlaps section .text LMA
  [00000000,0015e257]` (see Step 4). Fixed with `--no-check-sections`.
- Second run: `riscv32-esp-elf-objcopy: /dev/stdout: No such device or address`. objcopy seeks its output, so I
  write to files.
- Third run: text 1,434,200 B vs 1,434,192 B, `firstDiff {"at":76,"gas":"c4080e7","book":"bc080e7"}`. That is a
  far call's `jalr` offset, shifted 8 bytes by the two boundary branches above.

### What I learned
- gas and the book disagree only at the exact edge of the B-type range. In production (RVC, relax), letting gas
  relax is fine; only the byte-exact check needs `.insn`.
- With RVC, gas+ld turn most of the book's `jal`/branches into compressed forms (12,546 RVC_JUMP and 1,151
  RVC_BRANCH relocations), which is where most of the 20 % comes from. The allocator hands out t0-t3 first
  (`isa.js:46`, order at `regalloc.js:371`), and t0-t2 are the image's most-written registers (50,896 / 34,191 /
  20,597 writes), but RVC's 3-bit register fields cover only x8-x15 (s0, s1, a0-a5). Many ALU and memory
  instructions therefore cannot be compressed; an allocation order that prefers x8-x15 might raise the saving
  (derived, untested).

### What was tricky to build
Following the book's per-site relaxation choices without access to `emit()`'s internal items: block addresses
come from `img.labels`, and each `call`/`bcc` form is read back from the book's encoded word.

### What warrants a second pair of eyes
The ABI check covers the image's internal calls and the host-call sites in the interpreter (`rv32-interp.js:301-305`
checks sp alignment at imports). It does not cover interrupts on the chip; ISRs save their own context.

### What should be done in the future
Move the printer from `build/hirsurvey/` into the repository once the selection change exists (§5 of the doc).

### Code review instructions
`build/hirsurvey/asm-proto.js`: `printS()` and `build()`. Output: `build/hirsurvey/asm/asm-proto.json`.

### Technical details
The two boundary branches, in the book's text: `56ea8: beq t1,zero,0x57ea4` (+4092) and
`56fd0: beq t0,t1,0x55fd0` (-4096).

## Step 6: The printer is byte-exact

The rerun of Step 5's prototype with the boundary branches fixed shows the printer is byte-exact. The `.S` printed
from the image compiled with its data at 0x7f000000, assembled by `riscv32-esp-elf-as` and linked by
`riscv32-esp-elf-ld` with the data at 0x100000, equals the book's own image compiled at 0x100000: text
1,434,192 B and data 781,792 B, both identical. So the symbolic relocations cover every address dependency, and
the linker can place the generated code and data anywhere (data 4 KB aligned).

`.insn b` did not avoid gas's branch expansion (`56ea8: bne t1,zero,0x56eb0; jal zero,0x57eac` in the gas text).
What worked was printing the two branches within 8 bytes of the B-type limit as the book's own encoded word.
That is PC-relative, so the word is the same wherever the text lands.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Close the question left open in Step 5.
**Inferred user intent:** A verified output stage, not an approximate one.
**Commit (code):** N/A

### What I did
Changed exact mode in `build/hirsurvey/asm-proto.js` to print boundary branches as `.word`; reran:
`node build/hirsurvey/asm-proto.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --frames 60`.

### Why
Byte equality is the strongest cheap check of a printer.

### What worked
`"textIdenticalToBookImage":true,"dataIdenticalToBookImage":true`. RVC 1,147,116 B (0.80); ABI checks 60/60 frames.

### What didn't work
`.insn b 0x63, f3, rs1, rs2, label` was still relaxed by gas (text again 1,434,200 B).

### What I learned
gas relaxes any B-type with a symbolic target in the same section, `.insn` included.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
In production, let gas relax (RVC on); keep the exact mode as a regression test of the printer.

### Code review instructions
`build/hirsurvey/asm/asm-proto.json` holds the result.

### Technical details
Relocations in the non-RVC object: R_RISCV_HI20 8,309; LO12_I 2,265; CALL_PLT 1,062; JAL 2,961; R_RISCV_32 23,420.

## Step 7: The same O2 module through toC() and gcc

To make plan steps 3 and 5 concrete, I checked that the book's `toC()` (`lib/hir/c.js`) prints the same O2 module
the RV32 backend compiles, and that gcc compiles it. For SML's `hosted()` module it does. 20,590,191 B of C come
out in 0.55 s. gcc -O2 for x86 takes 90.0 s (`.text` 1,248,418 B). `riscv32-esp-elf-gcc -O2
-march=rv32imafc_zicsr_zifencei -mabi=ilp32f` takes 115.6 s (`.text` 1,137,444 B with RVC; `.rodata` 682,048 B
for the ROM and the region and jump tables). The book's backend took 11.6-27 s for the same module and makes
1,533,096 B without RVC, about 1.23 MB with RVC at the measured 0.80 (derived).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Questions 4-5: how to verify design (ii)'s glue before flashing, and how to set up the
backend comparison.
**Inferred user intent:** A comparison of backends on the same IR, and a host-side check before the board.
**Commit (code):** N/A

### What I did
`node build/hirsurvey/toc-check.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --mode hosted`, then
`objdump -h` on both objects.

### Why
An x86 build of the very module the backend compiles lets the C glue be tested against our runtime on the host; the
RV32 build of it is the gcc side of a like-for-like A/B on the chip.

### What worked
Both compiles, no source changes. `riscv32-esp-elf-size` reports text+rodata together (1,819,492); the section split
came from `objdump -h`.

### What didn't work
N/A

### What I learned
- gcc is 4-10x slower than the book's backend on this IR, and its code is of similar size.
- `toC()` prints host functions as `static` functions with their stand-in bodies (`c.js:33-38`); for a real link
  they must become `extern` declarations (a small fork of `toC`).

### What was tricky to build
N/A

### What warrants a second pair of eyes
Whether 2-minute gcc compiles of 20 MB C files per game are acceptable in the firmware build (ESP-IDF compiles them
on every clean build).

### What should be done in the future
N/A

### Code review instructions
`build/hirsurvey/toc-check.js`; result `build/hirsurvey/toc-hosted.json`; objects in `build/hirsurvey/toc/`.

### Technical details
x86 sections: `.text` 1,248,418, `.data.rel.ro.local` 1,179,648 (8-byte pointers in RGNX/RGN0), `.rodata` 94,272.

## Step 8: Reference doc written

I wrote `reference/01-direct-rv32-emission-the-book-s-host-ir-backend-and-what-the-p4-needs.md`. It covers the
pipeline with a data-flow diagram and file:line evidence (§1), the measured runs on all three games (§2), the
output stage with the byte-exact prototype, the globals placement, the ABI and the host-import glue (§3), the two
integration designs with evidence for how each can be verified (§4), an ordered plan with effort (§5), the risks
(§6), and the commands (§7). Numbers are measured unless marked derived. I related 17 files with notes;
`docmgr doctor --ticket GBRV-002` reports "All checks passed".

### Evidence and commits
- Doc: `ttmp/2026/12/04/GBRV-002--*/reference/01-direct-rv32-emission-the-book-s-host-ir-backend-and-what-the-p4-needs.md`.
- Scratch tools and results (ignored): `build/hirsurvey/{run,asm-proto,model-diff,toc-check}.js`,
  `build/hirsurvey/*.json`, `build/hirsurvey/asm/asm-proto.json`.
- No commits (this agent does not commit).

### Noteworthy decisions or failures
- Recommended design (ii) first (`hosted()` regions + our C devices). The deciding evidence is that our CPU
  matches the book's spec down to access timing, while the device models differ (36 T-cycle VBlank phase after
  LCD-on, no serial).
- Recommended GNU assembler text over an ELF writer or a run-time blob. The blob loader stays in reserve for the
  8 MB partition budget.
- While reviewing the doc I corrected two of my own drafts: `dev_rd`/`dev_wr` must call `gb_read8`/`gb_write8`,
  not the `_slow` functions; and the emulation task's 16 KB stack is `emu`'s (`app_main.c:521`), not the main task's.

### Remaining requirements and next action
Main agent: decide whether to keep the scratch tools (copy them to the ticket's `scripts/`). Phase two starts with
plan step 1 (fork the selection into our tree with symbolic data addresses).

## Step 9: New assignment, Phase B steps 1-3 (design (ii)), and the design decisions

The main agent handed me Phase B steps 1-3 of my own recommendation. I continue in this diary (log/02). The work:
fork the instruction selection so data addresses keep their symbols; a production `.S` printer; and the C glue
that runs the book's `hosted()` regions against our C devices. That glue is checked on x86 against our runtime's
per-frame hash lists.

Reading our current runtime (HEAD `6dc0f19`) and the book's slice semantics settled the design before any code:

- **Stop semantics match.** The book's `run` steps or runs a block only while T < horizon, and a block only if
  T + max <= horizon (`engines.js:128-148, 640`). That is our dispatcher's rule (`gb_run.c:85-102`,
  `gb_interp.c:34`) with horizon in M-cycles, provided the horizon is a multiple of 4 T-cycles.
- **Writes.** The book ends a block after any store to a sync-class address (`specialize.js:106-112, 127-150`).
  If the glue sets the image's horizon to 0 whenever our write sets `g->resync`, the slice stops at the same
  instruction boundary our interpreter does (`gb_interp.c:34`, `recomp/emit.js:85`).
- **HALT/STOP differ** (ours: no halt bug, `recomp/sm83.js:57,101`). So the image never runs them. Blocks end
  before HALT/STOP/illegal opcodes, blocks starting at one are dropped, and the image's run loop **returns to C
  instead of stepping the book's templates**. Every instruction outside a block runs in our interpreter, and the
  templates, `step1`, OPS/CBS/LEN go away.
- **Memory.** `host/main.c` keeps `gb_t` function-static (`static gb_t G;` in `main`), so the image cannot name it.
  The image keeps its own `RAM` global (book layout: WRAM +0x4000, HRAM +0x7F80). The glue repoints our WRAM
  pages `rmap/wmap[0xc0..0xfd]` into it; only `map_all` and `gb_reset` use `g->wram` directly
  (`gb_core.c:41-42, 310`), and OAM DMA reads through `rmap` (`gb_core.c:220-226`). HRAM (127 bytes) is copied at
  slice edges. IE stays in `g->hram[0x7f]`, reached through `dev_rd`/`dev_wr`.
- **Registers and time.** These are copied per slice (book `st` layout kept), with T rebased to 0 per slice and
  horizon = ceil((g->horizon - base) / 4). No 68-minute wrap.
- **x86 check without `-m32`.** `toC()` assumes 32-bit pointers (`c.js:169-175`, tables of `void *` read with
  `load.32`), and this host has no 32-bit libc headers: `gcc -m32` fails with `fatal error:
  bits/libc-header-start.h: No such file or directory`. So I fork the C printer as a **flat-memory** backend:
  every global in one `MEM` array at its layout address, and table words holding function indices dispatched
  through a pointer table. That is the RV32 image's own address model, and it runs on x86-64.

Code goes in a new top-level `hir/` (JS generator and C glue). Generated output goes in `build/games/<g>/hir/`.
The host harness is `host/main.c` compiled with `-Dgb_run_frame=gbx_host_run_frame`, so I need no edits to the
main agent's files.

### Prompt Context
**User prompt (verbatim):** (from the main agent) "New assignment from the main agent (the user chose \"C regions,
then direct RV32\"; Phase A and the device fast paths are done: commits cb66424, 5b58576, 7384567). Please
implement Phase B steps 1-3 of your own recommendation (design (ii): the book's CPU regions via hosted() calling
OUR C devices): 1. Fork the book's instruction selection (and whatever else is needed) into OUR tree, not into
imports/ [...] so data addresses keep their symbols (no baked `li` constants for data). 2. Turn your asm-proto
[...] into a production printer: one GNU-assembler `.S` per game (plus a small header/table), RVC allowed,
assembled by riscv32-esp-elf-gcc. Generated output goes under build/ [...]. 3. The C glue for design (ii): our
runtime's devices behind dev_rd/dev_wr [...], the book's state/RAM layout mapped onto gb_t (or a documented
remap), time rebased per slice [...], and a dispatcher entry so gb_run_frame can run the book's code for a game.
Verify on x86 through toC(): the same per-frame hash lists as our runtime produces. [...] Rules: AGENTS.md;
continue your diary [...]; every script into the GBRV-002 ticket's scripts/ with the next free number (21+);
commit at validated boundaries [...] staging only your files [...]. Do NOT use the board or the serial port [...]
If something blocks for more than ~30 minutes, report back with the exact failure [...] Final report (<= 350
words) [...]" (bracketed ellipses elide repeated detail)
**Assistant interpretation:** Build the generator, the RV32 `.S` path and the glue; prove the glue on x86 against
the reference hash lists.
**Inferred user intent:** Get to an on-chip A/B of the book's backend against gcc with a verified-equivalent engine.
**Commit (code):** pending

### What I did
Saved the reference lists: `bash scripts/19-hash-lists.sh save build/hir/ref` (8,000 frames x 3 games x
compiled/interp, 2.7 s); compiled and interp lists are identical for every game. Read `gb.h`, `gb_run.c`,
`gb_interp.c`, `gb_core.c`, `host/main.c`, and the book's `sem.js`, `specialize.js` (block ends), `engines.js`
(STEP/probe/runLoop), `c.js`.

### Why
Each decision above removes a source of divergence before any frame is compared.

### What worked
N/A yet.

### What didn't work
`gcc -m32` (exact error above).

### What I learned
`toC()` was only ever meant for 32-bit clang targets; my survey's "toC compiles for x86" (Step 7) proved
compilation, not execution.

### What was tricky to build
N/A yet.

### What warrants a second pair of eyes
Repointing `rmap/wmap` pages after `gb_init` couples the glue to `map_all`'s current behaviour.

### What should be done in the future
A small hook in `gb_run.c` for the firmware (step 4) instead of the `-D` rename.

### Code review instructions
N/A yet.

### Technical details
Reference: `build/hir/ref/{sml,metroid2,sml2}-{compiled,interp}.txt`, with the binary snapshot
`build/hir/ref/gbrv-host-sml`.

## Step 10: The book's regions inside our runtime: identical on x86 for all three games

I built the module generator, the flat-memory C printer and the C glue, and checked them against the reference
lists of Step 9. All three games are identical to our runtime on every one of 8,000 frames (frame, FNV hash,
cycle count, PC, bank, LCD state), with the standard keys and `--monkey 77:500`. SML matched on the first run;
Metroid II and SML2 needed no changes either.

### Prompt Context
**User prompt (verbatim):** see Step 9
**Assistant interpretation:** Step 3 of the assignment: the glue and its x86 check.
**Inferred user intent:** An engine whose equivalence with today's runtime is established before the board.
**Commit (code):** see the next step's header (committed right after this entry)

### What I did
- `hir/module.js`: our profiles feed the book's discovery (L lines as entries). Blocks are the book's basic blocks,
  ending before HALT/STOP/illegal opcodes; blocks that hold one are dropped. Groups come from `groupsOf` with our
  H heat and with our F flow regrouped by source block. The module is `regions()` with the slice loop, whose
  `step:` block (book's `step1`) is replaced by `jump done`. The far bus and the `dev_rd`/`dev_wr` stand-ins are
  copied from `hosted.js`. `splitInts`, then pruning of what `run` cannot reach (templates, step1, OPS, CBS, LEN),
  then O2.
- `hir/cflat.js`: the module as C over one `MEM` array (layout addresses as in the RV32 image, FTAB indices for
  function words).
- `hir/gbx.h`, `hir/gbx.c`: the glue (`gbx_run_frame` = `gb_run_frame` with slices; `gbx_dev_rd/wr` over
  `gb_read8/gb_write8`; horizon 0 after a resync write; WRAM pages pointed into the image's RAM; HRAM and
  registers copied at slice edges; T rebased per slice).
- `hir/host_hook.c` and `hir/build.js --flat`; ticket `scripts/21-hir-host-build.sh GAME` compiles `host/main.c`
  with `-Dgb_run_frame=gbx_host_run_frame`.
```
node hir/build.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --name sml --flat
bash ttmp/.../scripts/21-hir-host-build.sh sml
./build/host/gbrv-host-hir-sml "roms/..." --frames 8000 --keys 100:start:5 --monkey 77:500 --hash-every 1 \
  | grep '^{"frame"' | cmp - build/hir/ref/sml-compiled.txt
```

### Why
The C path checks the module and the glue on the host; the RV32 printer only changes how the same module becomes
machine code.

### What worked
| Game | blocks / SM83 instrs | groups | Host IR before -> after O2 | O2 | flat C | build (gcc -O1) | 8,000 frames |
|---|---|---|---|---|---|---|---|
| SML | 2,178 / 9,385 | 385 | 452,156 -> 204,474 | 16.8 s | 19.7 MB | 20 s | identical |
| Metroid II | 4,127 / 14,531 | 807 | 637,644 -> 283,882 | 25.8 s | 29.9 MB | 29 s | identical |
| SML2 | 6,319 / 24,475 | 1,617 | 1,100,881 -> 515,369 | 45.7 s | 47.7 MB | 50 s | identical |

Image use over the 8,000 frames:

| Game | slices | empty | M-cycles |
|---|---|---|---|
| SML | 158,771 | 68,008 | 23,676,950 |
| Metroid II | 137,386 | 39,897 | 32,990,907 |
| SML2 | 190,517 | 40,198 | 49,598,854 |

"Empty" means a call that ran nothing: no block at PC, or the block did not fit before the horizon.

### What didn't work
- The first build failed: `hir/gbx.h:26:47: error: expected identifier before ',' token`. The enum constant
  `GBX_H` collided with the header guard `GBX_H`; the guard is now `GBX_GLUE_H`.

### What I learned
Our profiles find more code than the book's training run did (SML: 2,178 vs 2,154 blocks), and dropping
HALT/STOP blocks costs little (1 / 18 / 22 blocks).

### What was tricky to build
The equivalence argument (gbx.c's header) rather than the code. The two details that matter are a horizon in whole
M-cycles and horizon 0 after a resync write.

### What warrants a second pair of eyes
- 26-43 % of slices are empty. Each is a wasted call into the image, which matters on the P4; a C-side table of
  PCs without a region would avoid them.
- `gbx_run_frame` is a copy of `gb_run_frame`'s loop and must be kept in step with `gb_run.c`.

### What should be done in the future
A hook in `gb_run.c` (`g->engine`) instead of the copy, for the firmware.

### Code review instructions
Start at `hir/gbx.c` (the argument), then `hir/module.js` (`buildModule`), then `hir/cflat.js`. Reproduce with the
commands above and ticket `scripts/19-hash-lists.sh save build/hir/ref`.

### Technical details
Generated: `build/games/<g>/hir/{<g>.flat.c,<g>.data.bin,<g>.data.S,<g>.prog.c,stats.json}`;
binaries `build/host/gbrv-host-hir-<g>`; lists `build/hir/<g>-hir.txt`.

## Step 11: Step 10 committed; selection fork, printer, scripts 22-23 written; session crash; script 23 loops

Step 10 is commit `1678dbc` ("Phase B design (ii): the book's Host IR regions run inside our runtime, identical on
x86 for all three games"). After it I wrote the RV32 side:
- `hir/rv32/select.js`: the book's selection with symbolic data addresses. `gaddr` stays `li <layout address>`
  but carries `sym: {g, add}`. Folds keep the symbol through add/sub of a constant and refuse any other fold
  involving an address. `address()` keys shared upper halves by symbol and page and puts `symlo` on the access.
- `hir/rv32/index.js`: the book's `compile()` with this selection and a caller-given layout, without `emit()`.
- `hir/asm.js`: the production printer (sections `.text/.bss/.rodata.gbx_GAME`, each 4 KB-aligned and congruent
  with the layout, RVC and relaxation left to gas/ld, host calls to `gbx_dev_rd/wr`, the descriptor
  `GAME.prog.rv32.c`).
- `hir/build.js --asm` (one-line fix: pass the ROM path for `.incbin`), ticket `scripts/22-hir-rv32-build.sh`
  (assemble with riscv32-esp-elf-gcc) and `scripts/23-hir-rv32-interp-check.js` (the printed RV32, non-RVC, in the
  book's interpreter around FullMachine).

The session then crashed (the main agent's resume message says so). The uncommitted files were intact afterwards:
all parse (`node --check`), and nothing else in the tree changed. The main agent's `log/03-diary.md` is modified
by them, not me.

### Prompt Context
**User prompt (verbatim):** (from the main agent, after the crash) "The session crashed while you were working;
this resumes you. State on disk now: your Step 10 is committed (1678dbc, identical on x86 for all three games —
good work). Uncommitted and not yet in your diary: hir/asm.js, hir/rv32/index.js, hir/rv32/select.js, a one-line
change to hir/build.js, ticket scripts/22-hir-rv32-build.sh and scripts/23-hir-rv32-interp-check.js. [...]
Please: (1) check what state those files are in (do they run? exact output/errors), and write diary Step 11 for
the work done so far, noting the crash; (2) finish steps 1-2 as assigned [...] script 22 assembling all three
games [...] and script 23's check of the printed RV32 in the book's interpreter against FullMachine (frames
identical); (3) commit at the validated boundary (stage only your files). [...] Then report back (<= 350 words)
[...]"
**Assistant interpretation:** Account for the crash, then finish and validate the RV32 path.
**Inferred user intent:** A committed, checked RV32 image ready for the on-chip step.
**Commit (code):** N/A yet.

### What I did
Before the crash:
```
node hir/build.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --name sml --asm
bash scripts/22-hir-rv32-build.sh sml
node scripts/23-hir-rv32-interp-check.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --name sml \
  --frames 300 --keys "100:start:5,180:right:100,230:a:6"
```

### Why
Script 23 runs the printed RV32 before the board does.

### What worked
- Generation: SML `.S` 8,907,342 B, 406,067 lines, 388 functions, 377,590 machine instructions, 10,082 symbolic
  `li`, 1,543 symbolic `%lo`, 88 jump tables, 2 host-call sites; generation 29 s, printing 9.7 s.
- Script 22 on SML: assembled in 808 ms. Sections: `.text.gbx_sml` 1,083,440 B (RVC, before link relaxation),
  `.bss.gbx_sml` 32,840, `.rodata.gbx_sml` 655,360, `.rodata.gbx_sml.jt` 77,012. ELF flags
  `0x3, RVC, single-float ABI`. Undefined symbols: `gbx_dev_rd gbx_dev_wr` only.
- Script 23 built, linked (non-RVC text 1,416,884 B, rodata 732,372 B, 2 host call sites) and started.

### What didn't work
Script 23 never finished a frame: `Rv32Fault [Error]: instruction limit 2000000000 reached at 0xa74dc`, inside
`gbx_sml_rgn_80`. I added `--book 1` to run the same module through the book's own `compile()` and encoder under
the same harness. It looped the same way: `instruction limit 2000000000 reached at 0xa65a8`. So the printer is
not the cause; the harness (FullMachine as devices, under this module) is the suspect.

### What I learned
The `--book` comparison separates printer bugs from harness and module bugs.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
Find why the slice never returns under FullMachine (next step).

### Code review instructions
N/A yet.

### Technical details
The harness copies `lib/hir/host.js` (toImage/fromImage/after/handlers). Where the image runs nothing, the machine
steps one instruction.

## Step 12: The loop was a harness bug; SML's printed RV32 is identical to FullMachine

The slice that never returned was my harness, not the module or the printer. I made script 23 dump the guest
state and the last eight device accesses when a lower `--limit` is hit. Every device read arrived as address 0 at
M-cycle 0: `"trail":["rd 0=c3 t=0", ...]`. The guest was at PC 0x019B (SML's wait for LY) with IE = 0, so the
horizon was "never" and it read ROM[0] forever. The book's interpreter passes `x.slice(10, 10 +
fn.params.length)` to a host handler, so `params` must be an array, as `emit()` makes it (`params: f.params`). I
had passed a count (`params: 2`). With arrays, both modes check out on SML.

### Prompt Context
**User prompt (verbatim):** see Step 11
**Assistant interpretation:** Make script 23 work and validate the printed RV32.
**Inferred user intent:** Trust the RV32 path before the board.
**Commit (code):** N/A yet.

### What I did
```
node scripts/23-hir-rv32-interp-check.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --name sml --frames 60 \
  --keys 100:start:5 --book 1 --limit 20000000      # the diagnosis
node scripts/23-hir-rv32-interp-check.js ... --frames 300 --keys "100:start:5,180:right:100,230:a:6" --book 1
node scripts/23-hir-rv32-interp-check.js ... --frames 300 --keys "100:start:5,180:right:100,230:a:6"
```

### Why
Each frame of the image is compared with an independent FullMachine; the `--book` run tells a printer error from
a harness error.

### What worked
- `--book` (the module through the book's own encoder): 300/300 frames identical, 21,878,656 RV32 instructions.
- The printed `.S` (our selection, non-RVC, linked by `ld --no-relax`): 300/300 frames identical, 21,872,788 RV32
  instructions (5,868 fewer), with the interpreter's calling-convention checks on. Text 1,416,884 B; slices
  29,305, of which 27,765 empty (in this harness the machine steps one instruction after each empty slice).

### What didn't work
The diagnosis run: `instruction limit 20000000 reached at 0xa65e0`, PC 0x19B, `machHorizon` Infinity (null in
JSON).

### What I learned
- A host-import descriptor's `params` is read for its length; a number silently passes no arguments.
- The printed code retires slightly fewer instructions than the book's encoder of the same module. The likely
  reason is that selection with symbols refuses a few folds of addresses (an untested guess).

### What was tricky to build
Telling apart three suspects (module, printer, harness) with one extra mode.

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
`scripts/23-hir-rv32-interp-check.js`: `imports`, `handlers`, `step()`.

### Technical details
N/A

## Step 13: The RV32 path for all three games: assembled, and identical to FullMachine in the interpreter

All three games now build to RV32 assembler, assemble with ESP-IDF's toolchain leaving only the glue's two symbols
undefined, and play 300 of 300 frames identical to the book's FullMachine in the book's interpreter. I also added
a hook form of the glue (`gbx_use`, `gbx_slice`) for the firmware, and re-ran SML's x86 check after that change:
still identical on 8,000 frames.

### Prompt Context
**User prompt (verbatim):** see Step 11
**Assistant interpretation:** Finish and validate steps 1-2 for every game; prepare step 4.
**Inferred user intent:** A validated RV32 image per game and a clear hand-over for the board.
**Commit (code):** see the commit that follows this entry ("Phase B: the book's backend prints relocatable RV32
assembler ...")

### What I did
```
node hir/build.js --rom ROM --name GAME --asm; bash scripts/22-hir-rv32-build.sh GAME   (all three)
node scripts/23-hir-rv32-interp-check.js --rom ROM --name GAME --frames 300 --keys KEYS (all three)
bash scripts/21-hir-host-build.sh sml; gbrv-host-hir-sml ... | cmp - build/hir/ref/sml-compiled.txt
```
Script 22 also links each object with relaxation (stub glue, test addresses) to report the text the firmware will
get.

### Why
Script 22 shows what the firmware links; script 23 runs the printed instructions.

### What worked
Script 22 (riscv32-esp-elf-gcc 14.2, `-march=rv32imafc_zicsr_zifencei -mabi=ilp32f`, RVC):

| Game | .S | assemble | .text (.o) | .text (relaxed link) | .rodata + .jt | .bss | undefined |
|---|---|---|---|---|---|---|---|
| SML | 8.9 MB | 1.0 s | 1,083,440 | 1,068,798 | 655,360 + 77,012 | 32,840 | gbx_dev_rd gbx_dev_wr |
| Metroid II | 14.3 MB | 1.9 s | 1,496,424 | 1,484,694 | 2,424,832 + 129,592 | 32,840 | same |
| SML2 | 22.9 MB | 3.6 s | 2,727,400 | 2,710,538 | 4,784,128 + 125,536 | 32,840 | same |

Script 23 (non-RVC, `ld --no-relax`, the interpreter's ABI checks on, 300 frames):

| Game | text without RVC | frames identical | RV32 insts/frame |
|---|---|---|---|
| SML | 1,416,884 | 300/300 | 72,909 |
| Metroid II | 1,970,424 | 300/300 | 75,782 |
| SML2 | 3,586,700 | 300/300 | 77,361 |

So RVC makes the text 0.75-0.76 of the non-RVC size.

### What didn't work
N/A in this step.

### What I learned
- Link relaxation saves little (1.0-1.4 %); RVC does the work.
- `.rodata` is dominated by RGNX (SML 512 KB of 655 KB; SML2 4 MB of 4.8 MB) and holds a second copy of the ROM.

### What was tricky to build
N/A

### What warrants a second pair of eyes
- Script 23's 300 frames cover the title screens and demos of Metroid II and SML2 (their keys come at frames
  300-400). The 8,000-frame x86 lists cover play with monkey input for the same module.
- The firmware budget: SML adds about 1.8 MB to the 8 MB app partition; all three would add about 12.4 MB.

### What should be done in the future
- Shrink RGNX (index by `(bank << 14) | (pc - 0x4000)`, or a sorted list per bank).
- Alias the ROM global to the firmware's embedded ROM.
- Avoid the 26-43 % empty slices with a C-side bitmap of PCs that have no region.

### Code review instructions
`hir/rv32/select.js` (the "GBRV-002" changes), `hir/asm.js` (`layout`, `toAsm`), scripts 22 and 23.

### Technical details
Generated per game: `build/games/<g>/hir/{<g>.S,<g>.prog.rv32.c,<g>.rv32.o,<g>.test.elf}`. Script 23's builds are
in `build/hir/rv32check/<g>/`.
