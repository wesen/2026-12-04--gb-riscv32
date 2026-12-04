---
Title: 'Diary: book-survey'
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
LastUpdated: 2026-12-04T00:56:43.690200633-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: book-survey

Subagent diary for the book-codebase survey on GBRV-001. The diary rule and the step format come from `/AGENTS.md`.

## Step 1: Take the assignment and set up the diary

The main agent spawned me as a research subagent to map the imported book workspace
(`imports/one-machine-many-targets/book/`) against what a real static recompiler for three commercial Game Boy
games needs, and to run the book's JS FullMachine on the three ROMs as a smoke test. I read `AGENTS.md`, created
this diary with docmgr (it became `log/03-diary-book-survey.md`; `02-` was already taken by the P4 platform
survey subagent), and planned the work.

### Prompt Context
**User prompt (verbatim):** (task from the main agent, abridged here only in layout, not in wording of the key
requirements) "You are a research subagent on ticket GBRV-001 [...] I need an accurate, evidence-backed map of
what is reusable for REAL commercial games, and what is missing. ## Deliverables 1. A reference document:
`docmgr doc add --ticket GBRV-001 --doc-type reference --title \"Book codebase map for the GB to RV32
recompiler\"` [...] 2. An experiment: run the book's JS FullMachine on the three real ROMs headless in Node and
report whether each boots. [...] 3. Also try `discover(rom, {values:true})` (and recursive descent) from
lib/static/discover.js on each ROM [...] Do not modify files under imports/ [...] Do NOT commit; the main agent
commits."
**Assistant interpretation:** Produce one reference doc (module map with APIs, fidelity audit vs. DMG hardware,
static.js C emission shape, span.c and its model SIMD ops), one smoke-test script with results and screenshots,
and discovery statistics per ROM; keep a diary; touch nothing under `imports/`; do not commit.
**Inferred user intent:** Decide what of the book can be reused for compiling Metroid II / SML / SML2 to RV32 on
the ESP32-P4, and where the real-hardware gaps are, before designing the recompiler.
**Commit (code):** N/A (subagent does not commit)

### What I did
- Read `/AGENTS.md`; listed the ticket workspace; ran
  `docmgr doc add --ticket GBRV-001 --doc-type log --title "Diary: book-survey"`.

### Why
- The diary is mandatory for every agent (AGENTS.md).

### What worked
- docmgr created `log/03-diary-book-survey.md`.

### What didn't work
- N/A

### What I learned
- Another subagent already owns `log/02-diary-p4-platform-survey.md`.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- Ticket dir: `ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/`.

## Step 2: Read the book's pipeline modules end to end

I read the modules the assignment names, in pipeline order, to build the map before running anything: the SM83
spec and step function, the `sem` core (expression/statement language, evaluator, JS compiler, timing analysis),
the specializer and its residual programs, the JS `Machine`/`FullMachine`, static discovery, the C emitter, the
static recompiler driver and the pieces of `tiers.js` it uses, the span renderers, the RV32 interpreter's model
SIMD unit, and the Host-IR runtime/hosted/host modules plus the RV32 backend entry point.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Gather file:line evidence for the reference document before experimenting.
**Inferred user intent:** An evidence-backed map, not a summary from memory.
**Commit (code):** N/A

### What I did
- `cat -n` on lib/sm83/{spec,step}.js, lib/sem/{core,specialize,fold}.js, lib/gb/{machine,full}.js,
  lib/static/discover.js, lib/host/c.js, tools/host/{static,tiers}.js, lib/ppu/span.c, tools/ppu/spans.js,
  lib/hir/{runtime,host,hosted}.js, lib/hir/rv32/index.js, the vector part of tools/host/rv32-interp.js.
- Checked the toolchain: `which clang ld.lld llvm-objcopy llvm-nm` -> clang 18.1.3 with riscv32 target,
  llvm-objcopy and llvm-nm present, **`ld.lld not found`** on PATH. esp-clang under
  `~/.espressif/tools/esp-clang/*/esp-clang/bin/` ships an `ld.lld`.

### Why
- tiers.js `build()` (tools/host/tiers.js:316-339) shells out to `clang --target=riscv32-unknown-elf`, `ld.lld`,
  `llvm-objcopy`, `llvm-nm`; static.js and spans.js depend on it.

### What worked
- All modules are small and self-describing; the book has run only its own programs (bench sieve/crc/banks,
  smc, cold, disc, and two homebrew games snake/breakout in lib/gb/games.js). checks/out/static.json has no
  commercial ROM results.

### What didn't work
- `ld.lld` missing from PATH (see above); planned workaround: a scratch dir with an `ld.lld` symlink appended
  to PATH, only if I need to link.

### What I learned
- Fidelity facts that will matter for real games (details in the reference doc):
  machine.js `write` for 0x2000-0x3FFF keeps only 5 bits (machine.js:319) but FullMachine replaces the MBC
  (full.js:131-149); sound reads 0xFF (full.js:128); serial SC is never cleared and no serial interrupt is ever
  requested (machine.js:332-333); STOP idles forever (step.js:66); JOYP interrupt on press (full.js:106-113);
  OAM DMA is instantaneous (full.js:152); DIV starts at 0 at PC=0x100 (machine.js:146,167).
- The static runtime in tiers.js treats every address >= 0x8000 as a flat 32 KB RAM array `RAM[a & 0x7fff]`
  (tiers.js:58-67) with devices absent (`sync_at` only counts): it is a CPU-only harness, not a GB runtime.

### What was tricky to build
- N/A (reading only)

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- Node v24.18.0; clang 18.1.3 (`clang --print-targets` lists riscv32).

## Step 3: Smoke-test the book's FullMachine on the three ROMs

I wrote `scripts/01-book-fullmachine-smoke.js`, which loads `lib/gb/full.js` from the book unchanged, wraps the
instance's `read`/`write`/`step` to count IO, MBC and SRAM traffic, runs N frames with START held for frames
200-204 and 400-404, hashes every frame, saves 2x PNGs (own minimal zlib PNG writer) and writes a JSON summary.
All three games boot to their title screens, accept START, and reach gameplay (SML 1-1, then PAUSE; Metroid II
landing site; SML2 file select, then the overworld map). The `step` and `blocks` engines produced identical
frame hashes at every 60th frame.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Deliverable 2: boot test with timings, hashes, distinct frames, screenshots,
exceptions, unimplemented opcodes/IO, engine comparison.
**Inferred user intent:** Know whether the book's machine model is good enough as the reference/oracle for these
games before building the recompiler on it.
**Commit (code):** N/A (main agent commits)

### What I did
- Added `ttmp/**/various/book-smoke/` to `/.gitignore` (screenshots stay local).
- `node ttmp/2026/12/04/GBRV-001--*/scripts/01-book-fullmachine-smoke.js roms/*.gb` (600 frames, engines
  step and blocks). Total wall time 3.7 s for all six runs.
- Viewed the 18 PNGs with the Read tool; rendered an 8x crop of SML's TIME digits at frames 300/600
  (one-off script in the scratchpad) to check the in-game timer counts down: 398 then 396 (paused at 400).

### Why
- The FullMachine is the only executable oracle in the book for full games; a recompiler needs one.

### What worked
- Results (from `various/01-book-fullmachine-smoke-results.json`), 600 frames each:
  - Metroid II: step 880 fps, blocks 940 fps; 13 distinct frames; 8 LCD-off frames; awake 33.2% of M-cycles;
    banks mapped 1-8, 15; no exception; no STOP/lock.
  - SML: step 1410 fps, blocks 1233 fps; 12 distinct frames; 12 LCD-off frames; awake 16.3%; banks 2, 3.
  - SML2: step 817 fps, blocks 930 fps; 190 distinct frames; 17 LCD-off frames; awake 33.6%; banks
    1,4,5,6,7,12,13,15,24,27; SP is in cartridge SRAM (final SP = 0xA8FD), 243,416 SRAM writes.
  - Only unmodelled IO touched: one write to 0xFF7F by each game. All games write the sound registers
    (1581 / 367 / 1079 writes) and Metroid II reads them 26 times (they read 0xFF here).
  - Serial: Metroid II and SML2 write SC=0x00 once and never read SC; SML never touches FF01/FF02.
  - MBC: only 0x0000-0x3FFF are written by any game (no 0x4000-0x7FFF RAM-bank/upper-bit or 0x6000 mode
    writes). SML writes values 0x03/0x07 to 0x0000-0x1FFF 422 times each (not 0x0A: RAM stays disabled) and
    writes 8192 bytes to 0xA000-0xBFFF with RAM disabled (it has no RAM).

### What didn't work
- Nothing failed. Note the speed is dominated by HALT skipping (lookahead) and device catch-up, so `blocks`
  is only 0.87x-1.14x of `step` here.

### What I learned
- The book's JS machine is a usable oracle for all three games through boot, title and first gameplay.
- SML2 runs its stack in cartridge SRAM: the recompiled runtime must keep SRAM as fast as WRAM.

### What was tricky to build
- `runFrames` never returns while the LCD is off (no VBlank), so the script bounds each frame by 2 x 70224 T.

### What warrants a second pair of eyes
- "Boots" is judged visually (title screens, gameplay screens) and by identical step/blocks hashes; there is no
  reference emulator hash to compare with.

### What should be done in the future
- Longer scripted play (levels with LYC/STAT effects, Metroid II save to SRAM) before trusting the oracle further.

### Code review instructions
- Read `scripts/01-book-fullmachine-smoke.js`; rerun with `node ttmp/2026/12/04/GBRV-001--*/scripts/01-book-fullmachine-smoke.js roms/*.gb`.

### Technical details
- Frame hash = md5 of the 160x144 shade buffer `m.frame`; PNG shades 0..3 -> gray 0xFF/0xAA/0x55/0x00, 2x scale.

## Step 4: Static discovery statistics on the three ROMs

I wrote `scripts/02-book-discover-stats.js`, which runs each analysis of `lib/static/discover.js` (linear sweep,
recursive descent, recursive descent with `allBanks`, value analysis) in a child process with a time limit, and
measures coverage against the distinct `bank:pc` set the FullMachine executes in the same 600-frame script.
Discovery never crashed, but the precise modes find only 8-42% of the executed code.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Deliverable 3: time, per-bank counts, unresolved computed jumps, crashes.
**Inferred user intent:** Know whether the book's static discovery can drive a whole-game recompile.
**Commit (code):** N/A

### What I did
- `node ttmp/2026/12/04/GBRV-001--*/scripts/02-book-discover-stats.js roms/*.gb` (background, ~9 minutes total).
- Counted keys with a bank number beyond the ROM in a one-off `node -e` (Metroid II values mode).

### Why
- static.js recompiles exactly what discovery finds; anything else falls back to the interpreter.

### What worked
- Value analysis: SML 5.3 s (439 found, 15.8% coverage), Metroid II 40.8 s (3,621, 38.9%), SML2 473 s (34,792,
  42.0%). rd: 8.3% / 16.5% / 8.7%. rd-all: 49.9% / 69.0% / 91.5%. Sweep: >99.9% but decodes data (up to 404k).
- Each game executes 1-3 distinct JP HL sites and 6 HRAM PCs (~49k steps).

### What didn't work
- First version truncated the child's JSON: I called `process.exit(0)` right after `process.stdout.write` to a
  pipe; the parent got `SyntaxError` on `JSON.parse` with the output cut mid-array. Fixed by not exiting.

### What I learned
- The value analysis' 5-bit BANK domain is not reduced to ROM size: Metroid II (16 banks) got 208 keys under
  bank 31 (alias of 15).

### What was tricky to build
- Keeping ROM data out of outputs: the script writes only counts and `bank:pc` keys are not stored in the JSON.

### What warrants a second pair of eyes
- Coverage is relative to one 600-frame run; longer play executes more code.

### What should be done in the future
- See Step 7 (seeded discovery).

### Code review instructions
- `scripts/02-book-discover-stats.js`; results `various/02-book-discover-stats-results.json`.

### Technical details
- Child processes run with `--max-old-space-size=8192`, timeout 900 s each.

## Step 5: The book's static recompiler — C shape and a gcc build for the P4 toolchain

I reproduced the book's static recompiler on its own `sieve` bench program (to show generated C without any
commercial code) and then emitted C for SML from `allBanks` discovery and compiled it with the ESP-IDF RISC-V gcc.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Show the generated C shape, runtime/fallback interface, cycles/sync, bank keying, and
what must change for gcc on the P4.
**Inferred user intent:** Decide whether static.js's output can be built for the P4 as is.
**Commit (code):** N/A

### What I did
- Symlinked esp-clang's `ld.lld` into a scratch `bin/` and ran a scratch script calling
  `recompile('sieve', ..., {linkages:['table','goto']})` from `tools/host/static.js` (not its main, which writes
  under imports/). Result: `same: true`, 10.45 / 7.85 RV32 instructions per M-cycle — identical to the book's
  `checks/out/static.json`.
- Scratch script `static-emit.js`: `discover(values:false, allBanks:true)` -> `blocksOf` -> `gotoProgram` and
  `tableProgram` for SML (C stays in the scratchpad; it embeds the ROM).
- `riscv32-esp-elf-gcc (esp-14.2.0_20241119) -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -O2 -ffreestanding -w -c`.

### Why
- The P4 build will use gcc from ESP-IDF, not clang + the book's interpreter.

### What worked
- Both linkages compile. goto: 183.8 s, 788 MB peak RSS, .text 726,300 B, .rodata 658,156 B. table: 19.8 s,
  348 MB, .text 383,316 B, .rodata 1,247,488 B. 666 blocks, 671 class checks, C 2.0 / 2.4 MB.

### What didn't work
- The first gcc invocation exceeded the 180 s foreground limit and was moved to the background (no error).

### What I learned
- One-function goto linkage does not scale; dense `LBLX[nbanks*0x8000]` tables are 4 MB for SML2.
- The CPU-only C runtime maps everything >= 0x8000 to `RAM[a & 0x7fff]`: echo RAM lands at 0x6000-0x7DFF instead
  of mirroring WRAM, and SRAM ignores enable/banking.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Compile times were measured once on this host.

### What should be done in the future
- Per-block or per-bank functions, sparse dispatch, ROM outside generated C.

### Code review instructions
- Scratch scripts are not in the repo; the doc's section 5 records the commands and numbers.

### Technical details
- `ld.lld` 15.0.0 from esp-clang works with the book's linker script.

## Step 6: The span renderers on the real games

I wrote `scripts/03-book-span-renderers.js` around the book's `tools/ppu/spans.js play()`: every span the JS PPU
draws is also drawn by `lib/ppu/span.c` (clang -O2 RV32IM on the book's interpreter with `vector:true`) and
compared pixel for pixel. All five renderers were pixel-exact on all three games for 600 frames.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Supports the span.c section (API, model SIMD) with evidence on the real games.
**Inferred user intent:** Know whether span.c can be the P4 renderer and what the SIMD port is worth.
**Commit (code):** N/A

### What I did
- `PATH=$PATH:<scratch bin with ld.lld> node ttmp/2026/12/04/GBRV-001--*/scripts/03-book-span-renderers.js roms/*.gb`
- Test-assembled candidate PIE instructions with `riscv32-esp-elf-as -march=rv32imafc_zicsr_zifencei_xesppie`.

### Why
- span.c is the only C PPU code in the book.

### What worked
- RV32 instructions per pixel (ref / span / packed / words / vec): Metroid II 55.18 / 24.78 / 13.12 / 11.36 / 8.56;
  SML2 53.95 / 24.71 / 12.61 / 11.14 / 8.06; SML 51.57 / 24.11 / 12.02 / 10.28 / 7.46. All `ok: true`.
- These assemble: esp.vld.128.ip, esp.vst.128.ip, esp.vld.l.64.ip, esp.vld.h.64.ip, esp.andq, esp.orq, esp.xorq,
  esp.notq, esp.vcmp.eq.u8/s8, esp.vldbc.8.ip, esp.src.q, esp.movx.w.sar.bytes, esp.zero.q, esp.movi.8.q.

### What didn't work
- `esp.vmov.s8.qacc q0` did not assemble (I guessed the mnemonic; not needed).

### What I learned
- The model SIMD's VSPLAT has no direct PIE counterpart from a GPR; broadcast-load from memory instead.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- PIE semantics (lane order, SAR direction) are not verified; only assembly succeeded.

### What should be done in the future
- Validate a PIE port of row_vec on the P4 against ppu_span_words.

### Code review instructions
- `scripts/03-book-span-renderers.js`; results `various/03-book-span-renderers-results.json`.

### Technical details
- 13.8 M pixels per game; 91-98k spans; 141-151 pixels per span.

## Step 7: Is JP HL the blocker? Discovery seeded with dynamic JP HL targets

Because the precise discovery modes stopped at computed jumps and unknown banks, I recorded the dynamic targets of
every executed `JP HL` on the oracle and reran discovery with them as `entries`. With `allBanks`, coverage became
100% on all three games.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Explain the coverage gap found in Step 4 with evidence.
**Inferred user intent:** Know what a recompiler must add to discovery.
**Commit (code):** N/A

### What I did
- `node ttmp/2026/12/04/GBRV-001--*/scripts/04-book-discover-seeded.js roms/*.gb` (11 s).

### Why
- To separate the two causes (computed jumps, unknown banks) before recommending a design.

### What worked
- JP HL targets: Metroid II 10, SML 5, SML2 12. Coverage rd -> rd+targets: 16.5% -> 40.7%, 8.3% -> 63.3%,
  8.7% -> 15.4%; rd-all -> rd-all+targets: 69.0% -> 100%, 49.9% -> 100%, 91.5% -> 100% (found 113,742 /
  7,278 / 96,582 instructions).

### What didn't work
- N/A

### What I learned
- Both blockers matter: jump tables and banked calls with an unknown bank. Seeding + allBanks covers everything
  executed, but over-approximates heavily.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Coverage is of one short run; jump tables have entries a 600-frame run does not take.

### What should be done in the future
- Jump-table recognition and per-call-site bank inference in the real recompiler.

### Code review instructions
- `scripts/04-book-discover-seeded.js`; results `various/04-book-discover-seeded-results.json`.

### Technical details
- Seeds are `[bank, pc]` pairs; the value-analysis variant (`--values`) was not run (SML2 alone takes ~8 min).

## Step 8: Write the reference document

I wrote `reference/02-book-codebase-map-for-the-gb-to-rv32-recompiler.md` (created with docmgr): verdict, module
map with signatures/data shapes/line references, fidelity table, static.js C emission, span.c and the model SIMD
ops, the four experiments, ranked gaps and reproduction commands. Frontmatter validated with
`docmgr validate frontmatter`.

### Evidence and commits
- Data-shape examples generated by a scratch script on a hand-made 32 KB ROM (no commercial code); the C excerpt
  comes from the book's own `sieve` program.
- No commits (the main agent commits). Files added: scripts 01-04, various/0[1-4]-*.json, the reference doc,
  this diary, one `.gitignore` line. Screenshots stay in the ignored `various/book-smoke/`.

### Noteworthy decisions or failures
- Escaped `|` inside code spans in markdown tables after noticing they would split cells.
- Corrected two numbers while proofreading (blocks share 76/86/88%, SML timings from the committed JSON run).

### Remaining requirements and next action
- Hand back to the main agent.
