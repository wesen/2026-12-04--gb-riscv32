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
