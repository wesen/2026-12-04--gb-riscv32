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
