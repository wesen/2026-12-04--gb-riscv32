---
Title: Diary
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
LastUpdated: 2026-12-04T02:27:40.651853985-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: The request, the updated book, and the decision to do C regions first, then direct RV32

The user supplied an updated book workspace whose new Chapter 13 compiles a game in regions: groups of blocks chosen
from a training run's heat and flow, each group one function with direct jumps among its blocks. I created this
ticket, imported the workspace (replacing the previous import, commit ec709db), read Chapter 13 and the code behind
§13.1-13.2 (`lib/hir/game.js`, `regions()`/`regionFunction()`/`successors()` in `lib/hir/engines.js`), and asked the
user which code-generation path to take after they asked whether we emit RV32 directly. (This is the main agent's
diary; it is 03 because the two survey subagents created theirs first.)

### Prompt Context
**User prompt (verbatim):** "Once you are done, 

create a new docmgr tickeet, study @~/Downloads/One-Machine-Many-Targets-workspace(2).zip  which now has region / block based optimization and implement those . Study and Create  a detailed analysis / design / implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and technical. Store in the ticket and the nupload to remarkable.


Then implement, keep a detailed diary as you work."
Later: "aren't we emitting straight rv32 assembly?"; answer to my question (codegen path): "C regions, then direct RV32
(Recommended)".
**Assistant interpretation:** Study the region/block optimisations, write an intern guide (ticket + reMarkable),
implement them in our recompiler: first as C regions compiled by gcc, then through the book's Host IR → RV32 backend.
**Inferred user intent:** Faster compiled code on the P4, built the way the book builds it, and eventually machine code
emitted by our own pipeline instead of by gcc.
**Commit (code):** ec709db — "Import the updated book workspace (One Machine, Many Targets, v2): Chapter 13, regions
and devices in Host IR"

### What I did
- `unzip` into a fresh `build/import-book-v2/`, `diff -rq` against the import: new `chapters/13-machine.md`,
  `lib/hir/game.js`, `lib/hir/devices.js` (1,744 lines), `tools/hir/machine.js`, `checks/13-machine.js`; `regions()`
  and `successors()` in `lib/hir/engines.js`; `hosted.js` reworked; appendix renumbered to 14.
- Answered the user: we emit C, gcc emits RV32; the book's emitter writes an image for its own simulator (text at 0,
  data at 0x100000, host imports), so a P4 output stage and an ABI bridge are needed (AskUserQuestion; answer above).
- Subagents: `device-fastpaths-survey` (book §13.4 options vs our gb_ppu.c/gb_core.c) and `hir-backend-survey`
  (what direct RV32 emission for the P4 needs), each with its own diary in log/.

### Why
- Regions keep the guest registers in host registers across blocks; on the book's `snake` they cut the cost per awake
  M-cycle from 19.14 (groups of one block) to 9.91 (groups of up to 32).

### What worked
- The book's algorithm is small: `groupsOf` (book `game.js`) and `regionFunction` (book `engines.js:565-679`).

### What didn't work
- My first diary append went nowhere: `ls .../log/01-diary.md` → "(eval):1: no matches found", because the subagents'
  diaries took numbers 01 and 02. No stray file was created.

### What I learned
- The book's `flow` is from one arrival to the next arrival; with blocks that also start at static leaders reached by
  falling through, arrival-to-arrival edges skip the blocks in between. Recording each transfer's source instruction
  and mapping it to its block gives exact block-to-block edges; I will do that.
- In our runtime every write that can make an interrupt pending (IF, IE, timer, serial, MBC) sets `resync`, so a
  direct jump inside a region needs only `resync` and the horizon checked, if the block did not end in
  RET/RETI/JP HL (the IME may change or the target is unknown) or HALT/STOP/EI (always back to the dispatcher).

### What was tricky to build
- N/A (study).

### What warrants a second pair of eyes
- The claim above about which writes set `resync` (`runtime/gb_core.c` io_write and gb_write_slow).

### What should be done in the future
- Phase A: training heat/flow in the profiler, `groupsOf`, region emission, dispatcher entry index, verification,
  board measurements. Phase B: direct RV32 emission.

### Code review instructions
- `imports/one-machine-many-targets/book/chapters/13-machine.md` §13.1-13.2; `lib/hir/game.js`; `lib/hir/engines.js`
  `regions`, `regionFunction`, `successors`.

### Technical details
- Book numbers (§13.2, per awake M-cycle, `snake`/`breakout`): cap 1: 19.14/21.54; 8: 13.78/17.60; 32: 9.91/16.25;
  any: 10.17/15.85; blocks engine 11.43/16.82; direct jumps in one function 9.86/15.47.

## Step 2: Regions in the C emitter — training heat and flow, groupsOf, one function per group

I implemented the book's region compilation in our pipeline: the profiler records heat and flow, `recomp/regions.js`
groups the blocks as the book's `groupsOf` does, and `recomp/emit.js` writes each group as one C function with
`goto` between its blocks. The dispatcher now calls a region with an entry index. All three games passed lockstep and
equivalence on the first build. The first timing sweep then showed regions making Metroid II and SML2 slower; the
cause was gcc no longer inlining the bus fast path in the large functions.

### Prompt Context
**User prompt (verbatim):** see Step 1. During the step: "store all scripts you write in the scripts/ folder of the
ticket to keep track of them, so we don't lose them)".
**Assistant interpretation:** Implement Phase A; keep every script in `scripts/`.
**Inferred user intent:** Measurable speed-up from regions, with reproducible tooling.
**Commit (code):** (pending; next commit after the sweep)

### What I did
- `host/main.c` profiler: `heat[off]++` for every instruction start; a flow table of transfers (source instruction →
  arrival, ROM offsets), skipping interrupt entries and returns; profile lines `H bank pc n` and `F bank pc bank pc n`.
  SML 3,000 frames: 3,876 H lines, 736 F lines; `F 0 3efb 0 3ef9 60402` (the wait loop's back edge).
- `recomp/discover.js`: `parseProfile` reads H/F; `mergeProfile`, `emptyProfile`.
- `recomp/regions.js`: `successorsOf` (constant successors of a block whose last instruction is in CHAIN = seq, jp, jr,
  jpcc, jrcc, call, callcc, rst, retcc; 0x4000+ only from a block in the same switchable bank), `groupsOf` (book
  algorithm; flow mapped from the block's last instruction).
- `recomp/emit.js`: `emitRegion` — entry switch; `again:` (full dispatcher checks, then a switch on npc with a bank
  test for 0x4000+ blocks); per block `L<i>:` (resync and horizon check, `nb++`) and `E<i>:` (the body); after the body
  `if (npc == T) goto L<j>` for successors in the group, `goto out` after HALT/STOP/EI/illegal, else `goto again`.
  Files: `regions.h`, `rgnNNN.c` (24 regions each), `bankNN.c` tables `{pc, maxcyc, entry, fn}`.
- `runtime/gb.h`: `gb_block_fn(gb_t *, unsigned entry)`, `gb_block_ent.entry`, `gb_stats.region_blocks`;
  `runtime/gb_run.c` calls `b->fn(g, b->entry)`. `tools/recompile-game.sh`: `REGION_CAP` (default 32).
- Re-profiled all three games (old profiles had no H/F lines) and ran the pipeline.
- Scripts (ticket scripts/): `01-region-cap-sweep.sh`, `02-count-helper-calls.sh`, `03-instr-count.sh`. Also recovered
  GBRV-001's inline scripts as `05-board-speed-vs-host-clock.py`, `06-lcd-full-redraw-per-clock.py`,
  `07-gen-font5x7.py` (regenerates `firmware/main/font5x7.h` byte for byte).

### Why
- Inside a region the registers stay in C locals and a known successor costs a compare and a jump instead of a store
  of the registers, a return, the dispatcher's loop, a lookup, a call and a load of the registers.

### What worked
- Lockstep 0 failures and "equivalence: IDENTICAL over 8000 frames" for SML (264 regions, largest 32, 108 of one block),
  Metroid II (521 regions) and SML2 (942 regions), on the first build. SML: 397,761 region calls ran 2,496,636 blocks.
- SML wall time (20,000 frames, best of 3): cap 1 0.604 s, 8 0.478 s, 32 0.464 s, unlimited (58 regions) 0.430 s.

### What didn't work
- Metroid II: cap 1 0.551 s, 8 0.549 s, 32 0.843 s, unlimited 0.747 s; SML2: cap 1 0.719 s, 8 1.252 s, 32 1.451 s.
  `02-count-helper-calls.sh metroid2` (unlimited regions): "calls: gb_read8 1477 gb_write8 1144 gb_read_slow 503
  gb_write_slow 575" — the `static inline` bus fast paths were no longer inlined in the large functions. Fix:
  `GB_ALWAYS_INLINE` (`__attribute__((always_inline))`) on `gb_read8`/`gb_write8`.
- The interpreter baseline of the same sweep read 1.706 s for Metroid II (0.718 s earlier): the two survey subagents
  were compiling and profiling at the same time (load average 12.81 on 8 cores). `perf stat` is not permitted
  (`perf_event_paranoid` = 4), so measurements now count instructions with cachegrind (`03-instr-count.sh`).

### What I learned
- A region compiler that relies on the C compiler must make sure the compiler's own limits (inlining budget for large
  functions) do not undo the gain. The book's own backend inlines by its own rules (§10.3), so it does not meet this.

### What was tricky to build
- The checks on a direct jump: only `resync` and the horizon, which is sound because every write that can make an
  interrupt pending sets `resync` and the kinds that change IME/halt (EI, RETI, HALT, STOP) never chain directly.

### What warrants a second pair of eyes
- `emitRegion`'s `again` switch for a PC present in several banks within one group.

### What should be done in the future
- The sweep with instruction counts after the inlining fix (next step), board measurements, the guide.

### Code review instructions
- `recomp/regions.js`, `recomp/emit.js` `emitRegion`, `runtime/gb_run.c` (one line), `host/main.c` `flow_add`.
- `REGION_CAP=32 tools/recompile-game.sh sml` prints lockstep and equivalence.

### Technical details
- A region call's statistics: `blocks_run` counts calls, `region_blocks` the blocks they ran.

## Step 3: On the chip, instruction fetch decides — regions need PSRAM execution and a larger L2 cache

The host sweep (cachegrind instructions per frame, with drawing) showed regions helping all three games once the bus
helpers were always inlined. The first board measurement then showed the opposite: compiled code slower than the
interpreter, even with one block per region. The code runs in place from flash in DIO mode at 80 MHz through a 128 KB
L2 cache; regions made the image larger and spread the hot blocks. Running the program from PSRAM
(`CONFIG_SPIRAM_XIP_FROM_PSRAM`) and a 256 KB L2 cache fixed it: compiled code is now 56-62% faster than the
interpreter, and regions of 32 blocks save 14-22% over single blocks on the chip.

### Prompt Context
**User prompt (verbatim):** see Step 1 (and GBRV-001's PIE question, answered by a subagent: "have we finished with PIE
PPU").
**Assistant interpretation:** Measure regions on the board and make them pay off there.
**Inferred user intent:** A real speed-up on the PicoCalc, not only on the host.
**Commit (code):** cb66424 — "Region compilation (book Chapter 13): ..."; then the commit after this entry —
"Firmware: execute from PSRAM, 256 KB L2 cache, PIE renderer by default"

### What I did
- Host sweep (`scripts/01-region-cap-sweep.sh`, instructions per frame with drawing, 3000 frames):

  | game | interp | cap 1 | cap 8 | cap 32 | cap 128 |
  |---|---|---|---|---|---|
  | sml | 374,201 | 317,838 | 299,338 | 295,786 | 295,117 |
  | metroid2 | 460,129 | 378,912 | 357,818 | 353,567 | 351,426 |
  | sml2 | 532,802 | 427,281 | 407,263 | 402,940 | 403,502 |
- The PIE subagent (GBRV-001 log/07, commit 6a7303a) reported its build's compiled mode slower than interpreted.
- `scripts/18-board-cap-bench.sh FRAMES RENDERERS CAPS...` (recompile all, build, flash, bench) — CPU only (`none`),
  µs per Game Boy frame, compiled / interpreted:

  | configuration | metroid2 | sml | sml2 |
  |---|---|---|---|
  | before GBRV-002 (flash, 128 KB L2, one block per function) | 588.1 / 945.2 | 419.6 / 698.0 | 1183.2 / 1333.3 |
  | flash, 128 KB L2, cap 1 (image 4,099,696 B) | 1058.9 / 933.0 | 494.5 / 694.8 | 1681.7 / 1322.1 |
  | flash, 128 KB L2, cap 32 (image 3,462,128 B) | 1849.5 / 933.1 | 621.5 / 694.8 | 2498.3 / 1322.0 |
  | PSRAM XIP, 128 KB L2, cap 32 | 501.9 / 904.3 | 310.8 / 674.4 | 787.7 / 1278.2 |
  | PSRAM XIP, 128 KB L2, cap 1 | 504.2 / 903.8 | 366.5 / 674.3 | 769.3 / 1278.3 |
  | PSRAM XIP, 256 KB L2, cap 1 | 435.0 / 903.4 | 352.7 / 674.3 | 659.1 / 1278.2 |
  | PSRAM XIP, 256 KB L2, cap 8 | 351.1 / 903.9 | 281.4 / 674.0 | 571.3 / 1278.1 |
  | PSRAM XIP, 256 KB L2, cap 32 | 346.9 / 904.3 | 275.4 / 674.2 | 567.9 / 1278.1 |
- Final configuration with drawing (cap 32, µs/frame compiled / interp): words 1410.0 / 1966.8 (metroid2),
  1229.9 / 1630.1 (sml), 1525.2 / 2234.5 (sml2); pie 798.1 / 1353.4, 629.3 / 1034.3, 926.7 / 1638.5. Hashes equal
  between none/words/pie runs of the same renderer class and between modes.
- Board vs host after the PSRAM change: 60/60 hashes for all three games.
- `firmware/sdkconfig.defaults`: `CONFIG_SPIRAM_XIP_FROM_PSRAM=y`, `CONFIG_CACHE_L2_CACHE_256KB=y` (build/fw/sdkconfig
  deleted so the defaults apply). Default renderer `pie` when `GBRV_PIE`. Paced SML: `"renderer":"pie","fps":59.51,
  "load":0.029,"kbd":1,"heap_int":106547`.

### Why
- The interpreter is a small hot loop that stays in the L1 cache; recompiled code is megabytes executed in place, so
  every L1/L2 miss is a fetch from the backing memory. Flash at DIO 80 MHz moves about 20 MB/s; the hex PSRAM at
  200 MHz is an order of magnitude faster.

### What worked
- PSRAM execution alone: Metroid II cap 32 1849.5 → 501.9 µs; the 256 KB L2 then 501.9 → 346.9.

### What didn't work
- Regions on flash: slower than single blocks and than the interpreter (table above).
- My background wait loop `while pgrep -f "01-region-cap-sweep"` matched its own shell and never ended (the PIE
  subagent noticed); I killed it with a pattern that cannot match itself (`pgrep -f "tee build/cpu-only-coun[t]s"`).
  The CPU-only host counts (`scripts/08`) were therefore not run; the board numbers above replace them.

### What I learned
- On this chip, a compilation strategy has to be judged by instruction fetch as much as by instructions retired:
  cap 1 images are 18% larger than cap 32 ones (each region carries its entry, exit and switch code).
- Internal RAM: the 256 KB L2 cache leaves 106 KB of internal heap (247 KB before).

### What was tricky to build
- Making defaults take effect: ESP-IDF applies `sdkconfig.defaults` only to options missing from `sdkconfig`.

### What warrants a second pair of eyes
- Whether anything in the firmware needs internal RAM beyond the 106 KB now free (DMA bounce buffers are allocated at
  boot and succeeded).

### What should be done in the future
- Device fast paths (Phase A′); smaller region code (no `again` switch in one-block regions); Phase B.

### Code review instructions
- `firmware/sdkconfig.defaults`; `scripts/18-board-cap-bench.sh 3000 none 32`.

### Technical details
- Boot copies the image into PSRAM; the image is 3.47 MB at cap 32.

## Step 4: Guide finished and uploaded

The intern guide now has the measurements of Steps 2-3 (§8), the device fast-path survey (§9) and the direct-RV32
design (§10). I uploaded it with the two survey references as one PDF.

### Evidence and commits
- `remarquee upload bundle design-doc/01-... reference/01-... reference/02-... --remote-dir /ai/2026/12/04/GBRV-002`
  → "OK: uploaded GBRV-002 Intern Guide - Region compilation, device fast paths and direct RV32.pdf ->
  /ai/2026/12/04/GBRV-002".
- `docmgr doctor --ticket GBRV-002`: all checks passed. Tasks added for Phases A′ and B; tasks 1-4 checked.

### Noteworthy decisions or failures
- The guide was written after Phase A was implemented rather than before, so that its design section describes code
  that exists and was measured; Phases A′ and B are described as plans.

### Remaining requirements and next action
- Phase A′ (device fast paths), then Phase B (direct RV32).

## Step 5: Device fast paths (Phase A′) — the survey's four changes, made permanent

I applied the device-fastpaths survey's prototype (`scripts/09-device-fastpaths-prototype.patch`, four changes behind
`FP_*` switches), verified it against per-frame hash lists saved before the change, made the switches permanent with a
small unifdef (`scripts/20-unifdef-fp.py`) and measured it on the board: the CPU's time per frame fell another 26-45%.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Implement the book's §13.4 device optimisations, adapted to our runtime.
**Inferred user intent:** All of Chapter 13 that pays off, on the chip.
**Commit (code):** 7384567 — "Device fast paths (book §13.4, adapted): cartridge mapping, OAM DMA copy and wait loop, PPU whole lines"

### What I did
- `scripts/19-hash-lists.sh save build/hashes-before-fastpaths` (8000 frames × 3 games × compiled/interp, frame hash and
  cycles per frame), then `git apply scripts/09-...patch` and builds with `-DFP_MBC -DFP_ERAMW -DFP_DMA -DFP_DMAWAIT
  -DFP_QUIET -DFP_MODEQUIET -DFP_LINES`: `19-hash-lists.sh check` → identical for all six.
- `scripts/20-unifdef-fp.py runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c` (390 → 355, 179 → 171, 78 → 76
  lines), rebuild, check again: identical; `make cpu-test`: PASS (1,462,272 vectors); lockstep 3000 frames: 0 failures
  (SML 182,311 calls, Metroid II 246,391, SML2 335,206).
- Firmware built and flashed; board vs host 60/60 hashes for all three games.

### Why
- See reference/02: the cartridge mapping (remap only the changed half, mask instead of `%`, enabled cartridge RAM
  mapped for writes: SML2's 367 stack writes per frame stop taking the slow path), the OAM DMA wait loop in one step,
  the PPU's whole line per step with a narrower STAT check, OAM DMA as one copy.

### What worked
- Host, CPU only (cachegrind, instructions per frame, cap 32): SML 62,936 → 45,158; Metroid II 86,378 → 63,994;
  SML2 162,498 → 95,867.
- Board (µs per Game Boy frame, compiled / interp): none 251.0 / 843.3 (metroid2), 203.7 / 624.9 (sml), 314.6 / 1064.5
  (sml2); pie 696.0 / 1288.1, 558.0 / 984.3, 671.9 / 1422.9. Before: none 346.9, 275.4, 567.9; pie 798.1, 629.3, 926.7.

### What didn't work
- N/A — the prototype applied cleanly to the current runtime (`git apply --check`).

### What I learned
- Device work was 30-45% of the CPU-only time after regions; Chapter 13's point that devices dominate once the CPU is
  compiled holds here too.

### What was tricky to build
- Keeping statistics identical: the DMA wait-loop shortcut adds its skipped instructions and cycles to the interpreter's
  counters, so `compiled_share` and the hash lists stay comparable.

### What warrants a second pair of eyes
- `eram_dirty` now means "cartridge RAM was enabled", not "written" (writes go through the page table). Battery saves,
  when implemented, must not rely on it as a write flag.
- The DMA wait-loop shortcut is skipped in profiling builds (`on_insn` set), so profiles still see every instruction.

### What should be done in the future
- Phase B (direct RV32). The PPU timing convention question (open question 1 of the guide) remains.

### Code review instructions
- `git show` of the next commit; `scripts/19-hash-lists.sh check build/hashes-before-fastpaths` after any runtime change.

### Technical details
- Whole frame with PIE: 3.3-4.2% of one core (696 / 558 / 672 µs of 16,742).
