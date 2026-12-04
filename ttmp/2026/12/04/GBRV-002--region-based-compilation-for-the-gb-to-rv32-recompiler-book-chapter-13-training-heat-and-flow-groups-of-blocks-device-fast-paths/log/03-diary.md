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

## Step 6: Resumed after a crash — Phase B step 3 had landed, steps 1-2 were in flight

The session crashed while the Phase B subagent (diary log/02) was working. On resuming I found its Step 10 committed
(1678dbc: the book's Host IR regions run inside our runtime through C glue and are identical to our runtime on every
one of 8,000 frames for all three games on x86), and the RV32 output stage (steps 1-2) uncommitted and unrecorded:
`hir/asm.js`, `hir/rv32/{index,select}.js`, a one-line change to `hir/build.js`, ticket scripts 22 and 23. I resumed
the subagent with the instruction to establish what state those files are in, record it, and finish steps 1-2.

### Prompt Context
**User prompt (verbatim):** "sorry we crashed, resume"
**Assistant interpretation:** Find out what survived and continue where the work stopped.
**Inferred user intent:** No lost work, no duplicated work.
**Commit (code):** N/A (state check)

### What I did
- `git log`, `git status`: last commit 1678dbc; untracked `hir/asm.js`, `hir/rv32/`, scripts 22-23; modified
  `hir/build.js`.
- Read log/02 Step 10 (results above; 26-43% of the image's slices ran nothing — a cost on the P4).
- SendMessage to the Phase B subagent: check, record (its Step 11), finish steps 1-2, commit, report what step 4 needs.
- Board check: `/dev/serial/by-id/` holds only `usb-1a86_USB_Serial-if00-port0 -> ../../ttyUSB0` (the unrelated CH340);
  the PicoCalc's CH343 (`usb-1a86_USB_Single_Serial_5B61091051-if00`) is not enumerated.

### Why
- Resuming the same subagent keeps its context of the book's backend; a fresh agent would have to rebuild it.

### What worked
- Nothing was lost: every completed step was committed.

### What didn't work
- The board is not reachable over USB at the moment (above).

### What I learned
- Committing at each validated boundary made the crash cheap.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Board work (Phase B step 4) needs the PicoCalc connected and powered.

### Code review instructions
- N/A

### Technical details
- N/A

## Step 7: Phase B step 4 — the book's RV32 runs Super Mario Land on the chip, frame for frame; twice gcc's time

The Phase B subagent finished steps 1-2 (commit 6056d5e: selection fork with symbolic data addresses, `.S` printer,
all three games assembled by riscv32-esp-elf-gcc and identical to the book's FullMachine for 300 frames in the book's
RV32 interpreter). I linked Super Mario Land's image into the firmware behind a dispatcher hook and an `engine
book|gcc` console switch. The first flash boot-looped (internal RAM); after freeing internal RAM the book's RV32
matched the host on all 8,000 frames, and ran 414.5 µs per frame without drawing against 206.6 µs for our gcc regions.

### Prompt Context
**User prompt (verbatim):** see Step 1; during the step the user pasted the subagent's report and asked "is what the
agent says? what's needed?", and asked "how do we fix it?" / "what does it mean for a slice to come enmpty?" about the
empty slices.
**Assistant interpretation:** Do step 4 (link, verify, measure on the chip); explain the empty slices and their fix.
**Inferred user intent:** See the book's own compiler output running on the PicoCalc, and know how it compares.
**Commit (code):** see the commit after this entry — "Phase B step 4: the book's RV32 image for SML linked into the
firmware ..."

### What I did
- `node hir/build.js --rom ".../Super Mario Land (World) (Rev 1).gb" --name sml --asm`: 21.86 s, max RSS 1,241,436 KB.
- `runtime/gb.h`: `int (*slice)(gb_t *g)`; `runtime/gb_run.c`: after the horizon, `if (g->slice && g->slice(g))
  { g->resync = 0; continue; }`.
- `firmware/main/CMakeLists.txt`: `GBRV_HIR_GAMES` (default `sml`); for each such game whose
  `build/games/GAME/hir/GAME.S` exists: the `.S`, `GAME.prog.rv32.c`, `hir/gbx.c`, include `hir/`, `-DGBRV_HIR`;
  `gbrv_game.hir` in the generated registry.
- `firmware/main/app_main.c`: `engine book|gcc`; `apply_mode()` (book: `gbx_use` + `G.slice = gbx_slice`,
  `use_blocks = 0`, so what the image cannot run is interpreted); mode `book` in stats/run JSON and BOOK in the status
  bar; reloads keep the mode.
- `scripts/24-board-hash-list.py GAME ENGINE MODE REF [FRAMES]`: hash after every frame on the board, compared with a
  host list.

### Why
- The hook replaces the subagent's copy of the frame loop, so there is one dispatcher; `G.slice = NULL` is the gcc
  engine, so both engines are compared on the same firmware.

### What worked
- Image 5,277,856 bytes (3,467,424 before), fits the 8 MB partition.
- `24-board-hash-list.py sml book compiled build/hir/ref/sml-compiled.txt 8000`: "8000 frames compared ... 0 differ".
- `bench sml 3000 none,pie` (µs per frame, compiled / interp): book 414.5 / 612.3 (none), 784.6 / 970.7 (pie); gcc
  206.6 / 612.2 (none), 561.4 / 970.8 (pie). Hashes equal across engines.
- Host per-frame hash lists still identical after the hook (`19-hash-lists.sh check`).

### What didn't work
- First flash: boot loop, "assert failed: lcd_init lcd.c:97 (bounce[i])" about a second after each boot: the two 32 KB
  DMA bounce buffers no longer fitted in internal RAM (the image's 32 KB state in `.bss`, the 256 KB L2 cache, the
  69 KB triple buffer, `gb_t`). Commands sent in the window before the crash were answered, which first looked like the
  book engine crashing. Fix: bounce buffers 20,480 bytes (the largest transfer), triple buffer in PSRAM. Internal heap
  afterwards 164 KB.

### What I learned
- The book's code is correct on the chip (bit-identical over 8,000 frames) but takes twice gcc's time for the CPU
  part. Candidates, not yet separated: code size (1.07 MB of text with RVC against 392 KB for gcc's regions of the same
  game: instruction fetch dominated on this chip in Step 3), the book's code generation, per-slice copying (registers,
  127 bytes of HRAM each way), and empty slices (43% of slices on x86).

### What was tricky to build
- Telling a boot loop from an engine crash: the console showed answers to commands between reboots.

### What warrants a second pair of eyes
- `apply_mode` and `load_game` together: every path that changes game or mode must leave `G.slice` consistent with
  `engine_book`.

### What should be done in the future
- Separate the causes: compile the same module's flat C (`toC`) with riscv32 gcc (plan step 5); a C-side entry table
  to skip empty slices; HRAM shared instead of copied; smaller region tables.

### Code review instructions
- `firmware/main/app_main.c` `apply_mode`, `engine`; `runtime/gb_run.c` hook; `scripts/24-board-hash-list.py`.

### Technical details
- Board run summary (book, hash every frame, serial-bound): `"blocks_run":90763,"compiled_share":0.9395,
  "interp_insns":753251` over 8000 frames.

## Step 8: Phase B step 5 — the same Host IR through gcc: the backend explains 80 µs of the gap, the structure 128 µs

To separate "the book's backend" from "the book's program structure", I printed the same optimized Host IR module
twice: through the book's RV32 backend (the `.S` image of Step 7) and through the book's own C printer `toC`, compiled
by riscv32 gcc at the firmware's `-O2`. Both run Super Mario Land on the board, identical to the host on all 8,000
frames. Per frame without drawing: book backend 414.6 µs, the same IR through gcc 335.0 µs, our own C regions
through gcc 207.2 µs.

### Prompt Context
**User prompt (verbatim):** "ok do it" (after I proposed step 5: "Take the same book Host IR module, lower it through
C and gcc for the P4, and compare it with our gcc engine"). Earlier in this exchange: "do we use the Host IR in both
cases? and in one we lower to C and then gcc, and in the other we lower to rv32 directly?", "does our gcc engine use
anything from the book?", "or did you use the book to redesign it from scratch?", "do you think building our version
of Host IR is worth doing?"
**Assistant interpretation:** Build the Host IR → C → gcc variant for the P4 and measure the three engines.
**Inferred user intent:** Decide from evidence whether a Host IR (the book's or our own) is worth pursuing.
**Commit (code):** see the commit after this entry — "Phase B step 5: the same Host IR module through the book's toC
and gcc on the P4 ..."

### What I did
- `hir/c32.js`: the book's unmodified `toC` with linkage changes made on its text and checked (globals and `run`
  static; host stand-ins forward to `gbx_dev_rd`/`gbx_dev_wr`, `inline` instead of `noinline`; a `gbx_program`
  appended). `hir/build.js --c32` prints it from the same module object as `--asm`, before it.
- `scripts/25-hir-c32-build.sh GAME`: compiles it with riscv32-esp-elf-gcc -O2 and lists sections next to the `.S`.
- Firmware: `gbrv_game.hirc`, CMake adds `GAME.c32.c` (with `-w`), `engine gcc|book|bookc`, BOOK C in the status bar.
- `hir/gbx.c` `gbx_attach`: copy WRAM from `g->rmap[0xc0]` (where it lives now) instead of `g->wram`, so switching
  from one image to the other mid-game keeps WRAM.

### Why
- `toC` keeps the module's memory placement (const ROM and tables in flash, state in `.bss`), as the `.S` image does,
  so the two images differ only in the backend. The flat-C printer (one 1.7 MB array) would have put the state in PSRAM.

### What worked
- `node hir/build.js --rom ... --name sml --c32 --asm`: 22.29 s, 1,249,264 KB; `sml.c32.c` 19,746,167 bytes.
- Script 25: gcc -O2 compiles it in 44 s; sections before linking (text / rodata / bss): C image 1,119,360 / 682,936
  / 32,798; `.S` image 1,083,440 / 732,372 / 32,840; both leave only `gbx_dev_rd gbx_dev_wr` undefined.
- Firmware 7,085,776 bytes ("0x13e130 bytes (16%) free" of the 8 MB partition).
- `24-board-hash-list.py sml bookc ...` and `... sml book ...`: "8000 frames compared ... 0 differ" each.
- x86 flat image after the gbx.c change (script 21): 8,000 frames identical.
- `bench sml 3000 none,pie`, µs per frame, compiled (interp 611.3 / 970.3 for all):

  | engine | none | pie |
  |---|---|---|
  | gcc (our C regions) | 207.2 | 561.8 |
  | bookc (book IR, toC, gcc) | 335.0 | 694.4 |
  | book (book IR, book backend) | 414.6 | 784.8 |

### What didn't work
- First firmware build of this step: `engine_book` was used by the status-bar code above its declaration; moved the
  declaration next to `G`. (Compile error caught before flashing; I did not keep its text.)

### What I learned
- On the same IR, gcc beats the book's backend by 79.6 µs per frame (19%). Our C structure beats the book's
  structure, both through gcc, by 127.8 µs (38%). The structure costs more than the backend.
- The structure cost has candidates not yet separated: guest registers kept in the `st` array rather than in host
  registers across a region, the per-slice copy (registers, 127 bytes of HRAM each way), `after()` after every device
  access (including `g->rom_bank % g->rom_banks`, a division), and empty slices.

### What was tricky to build
- Keeping the two images from one module: `--c32` is printed before `--asm` in one run, because the asm path may
  change the module object.

### What warrants a second pair of eyes
- `c32.js` edits toC's text by exact strings and throws when one is not found exactly once; a change in the book's
  `toC` breaks it loudly rather than silently.

### What should be done in the future
- If the book engine is to be kept: a C-side entry table (no empty slices), HRAM shared, `after()` without the
  division. Otherwise the decision is the user's (GBA question, see the reply after this step).

### Code review instructions
- `hir/c32.js`, `hir/build.js --c32`, `firmware/main/app_main.c` `apply_mode`; reproduce with script 25, then
  `24-board-hash-list.py sml bookc compiled build/hir/ref/sml-compiled.txt 8000` and `tools/gbrv.py bench`.

### Technical details
- Both book images are linked into one firmware; `engine` switches at run time; the hash lists are compared per frame.

## Step 9: Why the book's count missed these costs; a calibrated P4 cost model handed to a new ticket

The user asked why the book did not see the costs Step 8 measured, and whether a better cost function would have shown
them earlier. I answered from the book's text and launched a subagent on a new ticket (GBRV-003) to design, build,
calibrate and validate a P4 cycle model.

### Prompt Context
**User prompt (verbatim):** "why did the book not realize these costs?"; "could we get a better cost estimation
function for the book that wuld have shown this earlier?"; "launch an agent on a new docmgr ticket to create a detailed
design doc for a better model with all the things you listed above, and then have them implement it while keeping a
diary. this is valuable research."
**Assistant interpretation:** Explain the blind spots of the book's cost unit; start a research ticket for a model that
prices them, calibrated on the chip and validated on our board measurements.
**Inferred user intent:** A cost function that predicts real P4 time before building on the chip (also for the GBA idea).
**Commit (code):** N/A

### What I did
- Read the book's cost unit (chapters/00-preface.md §P.5: "Speed in this book is a count, not a time"), its exclusion of
  device work (chapters/13-machine.md: "Their instructions are not counted, so a cost per M-cycle there is the CPU's
  alone"), its backend vs clang counts (chapters/11-backend.md: 0.80-1.27x), and its interpreter
  (tools/host/rv32-interp.js: RV32IM, per-word counts, no address trace).
- Checked the board's cache configuration (build/fw/sdkconfig: L2 256 KB, 64-byte L1 and L2 lines, PSRAM 200 MHz,
  flash 80 MHz, CPU 360 MHz) and the compiler workbench for an existing timing model (none found).
- Launched a general-purpose subagent with the design (whole program in the model, per-kind instruction costs,
  cache and placement simulation with real addresses, RVC fidelity, micro-benchmark calibration on the chip, validation
  without refitting against GBRV-001/002 board numbers, limits), deliverables (GBRV-003 ticket, intern-level design doc
  uploaded to reMarkable, implementation, own diary, scripts in the ticket) and the hardware rules. It owns the serial
  port while it runs.

### Why
- Four blind spots explain the misses: the count ignores the memory system and code size, the workloads fit in caches,
  device work and the boundary are uncounted, and the baseline (clang on the book's own C) shares the book's structure.
- Part of the 128 µs structure gap is our glue (design (ii)), not the book; the model is to separate the two.

### What worked
- N/A (research started)

### What didn't work
- N/A

### What I learned
- The book chose counts for exactness and repeatability; a simulated cycle count keeps both properties.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The validation must not be fitted to the board numbers it predicts; the brief requires calibration from
  micro-benchmarks only and reporting any later change.

### What should be done in the future
- Use the model for the GBA feasibility question (proposed to the user, not started).

### Code review instructions
- N/A

### Technical details
- N/A
