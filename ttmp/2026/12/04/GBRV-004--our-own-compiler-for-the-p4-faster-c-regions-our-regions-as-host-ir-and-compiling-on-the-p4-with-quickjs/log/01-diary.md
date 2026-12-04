---
Title: Diary
Ticket: GBRV-004
Status: active
Topics:
    - gbrv
    - recompiler
    - riscv
    - esp32-p4
    - host-ir
    - compiler
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T05:59:21.885868877-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Ticket created; design doc delegated, then two implementation tracks

After Phase B step 5 (GBRV-002 diary Step 8: our C regions through gcc 207.2 µs, the book's Host IR through gcc 335.0,
through the book's backend 414.6, interpreter 611.3 per SML frame on the board), the user asked what it would take to
emit our regions into an IR and compile them with our own compiler, and whether that would beat our C path. My answer:
not automatically, because Stage 0 should equal 207 µs and the book's backend lost 24% to gcc. The possible gains are a
custom calling convention between regions and guaranteed chaining, plus cheaper C-side items (coverage, per-block
checks, hot code in internal RAM). The user chose to do the recommendations and to build a compiler that runs on the
P4 regardless. I created this ticket and delegated the intern guide (both tracks) to a subagent working in a git
worktree, so that the GBRV-003 cost-model agent's builds in the main tree are not disturbed.

### Prompt Context
**User prompt (verbatim):**
- "what would it take for our C regions + gcc to target a different IR than C, and then use our own compiler (reusing
  or not stuff from the book or from @../2026-11-24--compiler-workbench/ )"
- "wouold the result be more performant than even our current regions -> C part? What is inefficient in the book
  version that woud be tackled by this version?"
- "for compiing on the P4, it has quickjs on the p4, it's worth a try (ultimately) / so yes, do the recommendations. I
  do want a P4 compiler just for the sake of it anyway."
- "Create a new docmgr ticket with design doc, Create  a detailed analysis / design / implementation guide that is for
  a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and
  bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and
  technical. Store in the ticket and the nupload to remarkable.
   then implement"
**Assistant interpretation:** One ticket, two tracks: (A) faster C regions (coverage, per-block checks, hot regions
in internal RAM, compact regions); (B) our region structure emitted as Host IR, compiled by the book's backend, then a
compiler running on the P4 under QuickJS. Design doc first, uploaded to reMarkable, then implementation.
**Inferred user intent:** Speed where it is cheap, and an own on-device compiler as a research goal.
**Commit (code):** see the commit after this entry ("GBRV-004: ticket ...")

### What I did
- `docmgr ticket create-ticket --ticket GBRV-004 ...`; `docmgr doc add --ticket GBRV-004 --doc-type log --title Diary`.
- Read the compiler workbench (`../2026-11-24--compiler-workbench`): a checked-compilation framework in TypeScript;
  its Typed -> RV32 backend (`src/typed/backend/`: select, coalesce, regalloc, frequency, layout, encode) produces
  images for its own emulator and loader (`run.ts`: `{ image, entries, relocations: [], imports: [] }`); the value
  operations in `src/typed/model.ts` include `load`, `load16u`, `call`; I found no indirect call and no RVC.
- Found ds-js-os (QuickJS on the P4) at `/home/manuel/code/wesen/2026-10-20--ds-js-os` (`firmware/port/esp32p4/`).

### Why
- Isolation: GBRV-003's agent compiles `runtime/` and the generated SML code from the main tree and owns the board.

### What worked
- N/A (setup)

### What didn't work
- N/A

### What I learned
- Of the book version's costs, the glue's (copies, `after()`, empty calls) and the `st` array go away with our
  structure; the backend's 24% does not.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Two claims to verify in the design work: cross-region flag liveness is limited because interrupt handlers can
  `PUSH AF`; the ~30 µs (15%) cost of the 5.6% interpreted M-cycles is my estimate, not a measurement.

### What should be done in the future
- After the design doc: track A by me, track B by the subagent; board time after GBRV-003 releases the board.

### Code review instructions
- N/A

### Technical details
- N/A

## Step 2: A1 — a switch of the upper ROM bank no longer stops code running in bank 0

The design doc (merged at 0252ac3) measured that most of compiled mode's remaining interpretation is the rest of a
block after a ROM bank switch: the MBC write set `resync`, the block stopped, and the interpreter ran to the block's
end. A1 splits `resync` into two bits, so bank-0 code runs on after a switch of the upper bank. It passes every check
and cuts host instructions per frame by 2.9% (SML), 5.9% (Metroid II) and 9.6% (SML2). The first version made SML
worse, for a reason recorded below.

### Prompt Context
**User prompt (verbatim):** see Step 1 ("so yes, do the recommendations ..."; "... then implement").
**Assistant interpretation:** Implement Track A, item A1 first (largest measured cost).
**Inferred user intent:** Faster compiled mode where it is cheap and safe.
**Commit (code):** see the commit after this entry ("A1: a switch of the upper ROM bank no longer stops ...")

### What I did
- Worktree `.claude/worktrees/track-a` (branch `track-a`, from main 0252ac3), so GBRV-003's agent (main tree, owns the
  board) is not disturbed; `roms` symlinked, profiles and `build/hir/ref` copied from the main tree.
- `runtime/gb.h`: `GB_RESYNC_ALL = 1`, `GB_RESYNC_ROMX = 2`. `runtime/gb_core.c` `mbc_write`: ALL when the bank at
  0x0000-0x3FFF changes (MBC1 mode 1), ROMX when the bank at 0x4000-0x7FFF changes; every other site `|= ALL`
  (serial SC, timer/IF, IE, `gb_ppu.c`'s reschedule).
- `recomp/emit.js`: the post-write test is `(g->resync & GB_RESYNC_ALL)` in a block whose code lies in 0x0000-0x3FFF
  (`inBank0`), `g->resync` elsewhere; the L-check and `again` test ALL only; `again` then stores `g->resync = 0`.
- Ticket `scripts/40-track-a-gate.sh LABEL`: cpu-test, recompile (lockstep, equivalence), hash lists, cachegrind.

### Why
- Bank 0 does not move when the upper bank switches, and its reads of 0x4000-0x7FFF go through the page table that
  `mbc_write` has already updated. A bank-0 block's direct successors are all in bank 0 (`regions.js` `resolve`
  returns null for targets >= 0x4000 from bank 0); banked code is entered only through `again`'s explicit bank test.

### What worked
- Gate after the final version: `cpu-test: PASS`; lockstep_fail 0 and "equivalence: IDENTICAL over 8000 frames" for
  all three games; all six reference hash lists identical (frame, hash, cycles).
- Host instructions per frame (CPU only, 3000 bench frames): SML 45,627 -> 44,281; Metroid II 64,631 -> 60,802;
  SML2 96,798 -> 87,534 (various/track-a-baseline.txt, various/track-a-a1.txt).

### What didn't work
- The first version (no clearing at `again`) gave SML 45,351 instructions per frame but MORE interpretation:
  over 8000 frames `interp_insns` rose from 808,527 to 959,660 (`block_cycles` 93,629,180 -> 92,784,284). The ROMX bit
  left by a bank-0 helper stayed set after `again` entered banked code, and that block stopped at its first IO write
  (`if (g->resync)`), leaving the rest to the interpreter. Clearing resync at `again` (past its ALL test only ROMX can
  be set, and it means nothing there) fixed it: `interp_insns` 737,674.

### What I learned
- The design doc's prediction for SML (1.6%) was low and for SML2 (up to 12%) a little high; the measured split of
  causes was right about where the cost is.

### What was tricky to build
- Seeing that a leftover bit can make things worse: the correctness checks cannot show it, only the statistics.

### What warrants a second pair of eyes
- `inBank0` requires every instruction of the block to lie below 0x4000 (`d.next <= 0x4000`); a block crossing into
  0x4000 is treated as banked (conservative).
- `hir/gbx.c after()` still stops the book's images on any bit (conservative, unchanged).

### What should be done in the future
- A2 next (clamp the horizon at GB_RESYNC_ALL sites, one test per direct jump); board numbers after GBRV-003.

### Code review instructions
- `runtime/gb.h` enum, `runtime/gb_core.c mbc_write`, `recomp/emit.js` (`inBank0`, `resyncTest`, `again`); run
  `scripts/40-track-a-gate.sh a1` in a worktree with `build/hir/ref` present.

### Technical details
- SML 8000 frames after the fix: `block_cycles` 94,749,932, `interp_insns` 737,674.

## Step 3: A2 — one test per direct jump: ALL writes clamp the horizon

Every direct jump between blocks of a region tested `g->resync || BEFORE(g->horizon, cyc + MAXCYC)`: two loads and
two branches per block executed. A write that sets `GB_RESYNC_ALL` now also sets `g->horizon` to its own access time
(`gb_resync_all`), so the horizon test alone sends the region back to the dispatcher. All checks pass; host
instructions per frame fall a further 1.9-2.6%, more than the design doc's estimate of about two instructions per block.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Track A item A2.
**Inferred user intent:** Faster compiled mode where it is cheap and safe.
**Commit (code):** see the commit after this entry ("A2: one test per direct jump ...")

### What I did
- `runtime/gb.h`: `gb_resync_all(g, cyc)` sets the bit and `g->horizon = cyc`. `runtime/gb_core.c`: every ALL site
  calls it; `mbc_write` takes the access time (its rom0 case). `runtime/gb_ppu.c`: the reschedule site.
- `recomp/emit.js`: the L-check is `if (BEFORE(g->horizon, cyc + MAXCYC))`; `again` and the post-write tests unchanged.
- Checked every reader of `g->horizon` first: the dispatcher sets it before every run (`gb_run.c:85`) and reads it for
  its own block test before the run; the interpreter takes it by value; `hir/gbx.c` computes its room from it before
  a slice. No reader sees a clamped value after the run that made it.

### Why
- After a clamp, `g->horizon` <= the write's time <= the block's `cyc`, so `BEFORE(g->horizon, cyc + MAXCYC)` is true.

### What worked
- `scripts/40-track-a-gate.sh a2`: `cpu-test: PASS`; lockstep 0 failures and equivalence IDENTICAL for all three
  games; all six reference hash lists identical.
- Host instructions per frame: SML 44,281 -> 43,213; Metroid II 60,802 -> 59,232; SML2 87,534 -> 85,877. Against the
  baseline: -5.3%, -8.4%, -11.3% (various/track-a-a2.txt).

### What didn't work
- N/A

### What I learned
- The second load and branch per block mattered more than estimated (SML: 1,068 instructions per frame for about 409
  blocks per frame, about 2.6 per block).

### What was tricky to build
- Making sure no code reads the horizon after a clamp expecting the dispatcher's value (list above).

### What warrants a second pair of eyes
- `gb_resync_all` writes `g->horizon` from inside device code; any future reader of `g->horizon` outside the
  dispatcher's own step must take that into account.

### What should be done in the future
- A3 (the OAM DMA routine as one step), A4 (compact regions), A5 (EI leaders).

### Code review instructions
- `runtime/gb.h gb_resync_all`, its call sites, `recomp/emit.js` L-check.

### Technical details
- N/A

## Step 4: A3 — the OAM DMA routine in HRAM as one step

Every game copies a short routine into HRAM and calls it once per frame to start the OAM DMA and wait for it; the
dispatcher made four round trips through it, each with an interpreter run. The design doc's sketch matched the routine
without its first instruction, and the first implementation never fired; the games' routine starts with `LD A,page`.
Matching that form, the routine runs as one step with the interpreter's accesses at the interpreter's times. All checks
pass; host instructions per frame fall 0.8-1.6%.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Track A item A3.
**Inferred user intent:** Faster compiled mode where it is cheap and safe.
**Commit (code):** see the commit after this entry ("A3: the OAM DMA routine in HRAM as one step")

### What I did
- `runtime/gb_interp.c gb_interp_run`: before the existing wait-loop shortcut, at a PC in HRAM, match
  `[LD A,page] / LDH [$46],A / LD A,n / DEC A / JR NZ,-3 / RET`; if it ends by the horizon, write 0xFF46 at
  `p+8`, pop the return address at `p+16P+20` and `p+16P+24`, set A=0, Z=1, N=1, H=0 (C unchanged), advance
  `p+16P+32` T-cycles (p = 8 with the `LD A,page` prefix, P = n or 256). Timings from `recomp/sm83.js` and `POP16`
  in `runtime/gb_cpu.h`. Not taken when the profiler's `on_insn` hook is set.
- Diagnosis with a temporary counter and a one-time dump of the routine's bytes at its entry (both removed, not
  committed; the bytes are not reproduced here).

### Why
- With nothing able to happen before the horizon, the dispatcher's stops after each JR and RET changed nothing.

### What worked
- Gate: `cpu-test: PASS`; equivalence IDENTICAL; lockstep 0 failures (163,501 / 182,407 / 238,583 blocks); all six
  reference hash lists identical.
- Host instructions per frame: SML 43,213 -> 42,542; Metroid II 59,232 -> 58,512; SML2 85,877 -> 85,190.
  Cumulative against the baseline: -6.8%, -9.5%, -12.0% (various/track-a-a3.txt).

### What didn't work
- First version (the design doc's pattern, `LDH [$46],A` at the entry PC): all checks passed but host instructions
  rose slightly (SML 43,213 -> 43,305). A temporary counter showed `A3DBG calls 11897 match 0 fits 0` for SML (entry
  PCs ffb6, ffbc, ffbf, ...), `calls 11892 match 0` for Metroid II and `calls 11456 match 0` for SML2 (entries ffa0,
  ffa6, ffa9): the routines begin with `LD A,page` (2 bytes) before the `LDH`.

### What I learned
- A fast path that never fires passes every correctness gate; count that it fires.

### What was tricky to build
- The access times (the write is not at the routine's first cycle, the pops are inside RET).

### What warrants a second pair of eyes
- The step counts the routine's instructions in `interp_insns`/`interp_cycles` as the interpreter did, so
  `compiled_share` is unchanged by A3 although the time drops.

### What should be done in the future
- A4 (compact regions) and A5 (block entries after `EI`).

### Code review instructions
- `runtime/gb_interp.c` (the A3 block at the top of `gb_interp_run`).

### Technical details
- Interpreter runs entering HRAM per 3000 frames: SML 11,897, Metroid II 11,892, SML2 11,456 (about four per frame
  before A3: entry, the wait loop, its last pass, RET).

## Step 5: A5 — a block entry two instructions after EI

After `EI` the dispatcher interprets exactly one instruction, because IME turns on after it. The instruction after
that was inside the block that starts after `EI`, so the interpreter ran to that block's end (SML: 0.7% of host
instructions in the design doc's measurement). Discovery now makes it a leader. SML -0.5%; Metroid II and SML2
unchanged, as the measurement predicted.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Track A item A5 (the EI part; the interrupt-return entries are left, 0.3% for SML).
**Inferred user intent:** Faster compiled mode where it is cheap and safe.
**Commit (code):** see the commit after this entry ("A5: a block entry two instructions after EI")

### What I did
- `recomp/discover.js discover`: `afterEi` holds the keys of instructions that follow an EI; when such an
  instruction is decoded (or already was), the one after it is pushed as a leader unless it is a jump or return.

### Why
- The dispatcher then finds a compiled block where it looks next, instead of interpreting to the block's end.

### What worked
- Gate (`scripts/40-track-a-gate.sh a5`): `cpu-test: PASS`; lockstep 0 failures (SML 163,512 blocks); equivalence
  IDENTICAL; all six reference hash lists identical. Host instructions per frame: SML 42,542 -> 42,322; Metroid II
  58,512 -> 58,507; SML2 85,190 -> 85,160 (various/track-a-a5.txt). Cumulative: -7.2%, -9.5%, -12.0%.

### What didn't work
- N/A

### What I learned
- The design doc's per-cause measurement predicted each item's gain well once the mechanism was right.

### What was tricky to build
- The work list is processed in any order, so the instruction after EI may be decoded before or after the EI.

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- A4 (compact regions); interrupt-return entries (A5's second part) only if the board shows it matters.

### Code review instructions
- `recomp/discover.js` (`afterEi`, `leadAfter`).

### Technical details
- N/A

## Step 6: A4 part 1 — one-block regions without switches

A region of one block (SML 108, Metroid II 266, SML2 569 of them) carried an entry switch and an `again` path whose
checks and one-case switch repeat what the dispatcher does next. Such a region is now emitted as a single block: a
self-loop keeps a `goto top` after the horizon test, anything else returns. All checks pass; host instructions per
frame fall a further 0.4-0.6%. Part 2 of A4 (blocks the training never executed out of hot regions, in a cold section)
is left for the board: its only gain would be fewer cache misses, which the host does not show.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Track A item A4, the part the host can measure.
**Inferred user intent:** Faster compiled mode where it is cheap and safe.
**Commit (code):** see the commit after this entry ("A4: one-block regions without switches")

### What I did
- `recomp/emit.js emitSingle`, called by `emitRegion` for a group of one block; same signature
  `uint16_t f(gb_t *, unsigned entry)`, so the bank tables are unchanged; `region_blocks` still counted.

### Why
- A self-loop needs only the horizon test (A2), as a region's direct jump does; EI, HALT and STOP end blocks.

### What worked
- Gate (`scripts/40-track-a-gate.sh a4`): `cpu-test: PASS`; lockstep 0 failures; equivalence IDENTICAL; all six
  reference hash lists identical. Host instructions per frame: SML 42,322 -> 42,053; Metroid II 58,507 -> 58,271;
  SML2 85,160 -> 84,826 (various/track-a-a4.txt). Cumulative against the baseline: -7.8%, -9.8%, -12.4%.

### What didn't work
- N/A

### What I learned
- N/A

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- A return or `JP HL` back to the block's own start used to loop inside the region through `again`; it now goes
  through the dispatcher (correct, rarely taken).

### What should be done in the future
- A4 part 2 and A6 (hot code in internal RAM) with board measurements, after GBRV-003 releases the board.

### Code review instructions
- `recomp/emit.js` (`emitSingle`).

### Technical details
- N/A

## Step 7: RV32 code size after A1-A5 and A4 part 1

Short form. `scripts/06-region-heat-size.sh` on the track-a build (riscv32-esp-elf-gcc -O2, before linking), against
the design doc's §5.3 numbers from main with the same profiles and cap.

### Evidence and commits
- Text: SML 371.3 -> 349.1 KB (-6.0%); Metroid II 559.0 -> 520.9 KB (-6.8%); SML2 920.3 -> 851.6 KB (-7.5%).
- Hottest regions covering 99% of training executions: SML 212.9 -> 201.3 KB; Metroid II 299.9 -> 282.0 KB; SML2
  387.2 -> 362.1 KB. One-block regions: SML 33.7 -> 24.0 KB, Metroid II 63.6 -> 48.9 KB, SML2 146.3 -> 114.1 KB.
- Output kept in various/track-a-region-size.txt.

### Noteworthy decisions or failures
- SML2's 99% hot set is still larger than the 256 KB L2; SML's fits. This is the target of A4 part 2 and A6, both
  board measurements.

### Remaining requirements and next action
- Board: bench all three games on the track-a firmware (A9), then A4 part 2 / A6; merge track-a into main after
  GBRV-003's agent has finished with the board and main.

## Step 8: Fix — a block that ends on a write now tests resync too (gap in A1/A2, found by Stage 0)

The Stage 0 subagent's script 24 found banked blocks (SML 7, Metroid II 9, SML2 9) that end with a write through HL
or DE and fall through to a block of the same region. `emit.js` tested resync only after a write that is not the
block's last instruction; the last one relied on the next direct jump's check. Since A1 that check tests only
`GB_RESYNC_ALL`, and since A2 only the horizon, which a `GB_RESYNC_ROMX` write does not clamp. A bank switch by such a
write would have run on into the old bank's next block. No recorded run takes that path (all hash lists matched), but
A1's argument ("a banked block leaves right after any write that may switch banks") was false for these blocks. The
test is now emitted after the last instruction too.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Correct a latent bug in Track A reported by the Track B subagent.
**Inferred user intent:** Correct emulation.
**Commit (code):** see the commit after this entry ("Fix: a block that ends on a write tests resync too")

### What I did
- `recomp/emit.js` `emitBlock` and `blockLines` (used by regions and `emitSingle`): the post-write test also after a
  last instruction, as `if (test) goto out;` (npc already holds the continuation).

### Why
- It makes A1's invariant true, so the direct-jump test may ignore ROMX.

### What worked
- Gate (`scripts/40-track-a-gate.sh a4fix`): cpu-test PASS, lockstep 0, equivalence IDENTICAL, six reference lists
  identical. Host instructions per frame: SML 42,053 -> 42,054, Metroid II 58,271 -> 58,287, SML2 84,826 -> 84,828.
  Last-instruction tests emitted: 32 / 26 / 25 (every block that ends on a resync-capable write, not only banked
  fall-throughs).

### What didn't work
- N/A

### What I learned
- My A1 review covered the post-write tests and the jumps but not a block that ends on a write. A second engine built
  from the same rules (Stage 0) found it.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Stage 0's emitter copied the old rule and needs the same change.

### What should be done in the future
- N/A

### Code review instructions
- `recomp/emit.js` (the two post-write test sites).

### Technical details
- N/A

## Step 9: The A3 routine out of line — the interpreter had become 5% dearer

The Stage 0 subagent reported that interpreter-only mode cost about 5% more host instructions per frame on track-a
than on main. Most of it was A3: the inline fast path (with `gb_read8`/`gb_write8` expanded) sat at the top of
`gb_interp_run`, which the dispatcher calls for every interpreted run. It is now a separate `noinline` function, called
only for a PC in HRAM.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Follow up the subagent's observation.
**Inferred user intent:** No regression hidden behind the compiled-mode gains.
**Commit (code):** see the commit after this entry ("A3 out of line ...")

### What I did
- `runtime/gb_interp.c`: `dma_routine_step(g, horizon, pc0)`, `__attribute__((noinline))`, returns 1 if it ran.
- Measured interpreter-only cost (GBRV-002 `scripts/03-instr-count.sh sml 3000 --no-blocks --renderer none`) on
  track-a before and after, and on main's commit 0252ac3 in a temporary worktree
  (`/tmp/claude-1000/s/143966256292/scratchpad/base-0252ac3`, removed afterwards).

### Why
- Compiled mode also enters the interpreter for every run it cannot compile; its entry should stay small.

### What worked
- SML interpreter only, per frame: main 126,125; track-a with A3 inline 132,204; with A3 out of line 127,444.
  Compiled: 42,054 -> 42,052 (the base commit: 45,627, matching the baseline).
- Gate (`scripts/40-track-a-gate.sh a3out`): cpu-test PASS, equivalence IDENTICAL, six reference lists identical;
  lockstep 0 failures (163,512 / 182,408 / 238,730 blocks). Final host instructions per frame (CPU only): SML 42,052,
  Metroid II 58,300, SML2 84,839 (various/track-a-final.txt): -7.8%, -9.8%, -12.4% against the baseline.

### What didn't work
- N/A

### What I learned
- An inline fast path in a hot entry function costs every caller, even when it never fires for them.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- About 1% of interpreter-only cost remains above main (127,444 vs 126,125), plausibly the HRAM test at every entry
  and code layout; not investigated further, as interpreter-only mode is not the shipping path.

### What should be done in the future
- Board measurements (A9), then A4 part 2 and A6.

### Code review instructions
- `runtime/gb_interp.c` (`dma_routine_step`).

### Technical details
- N/A

## Step 10: On the chip — Track A -9.5/-15.8/-19.1%; our compiler within 1.0% (Stage 0) and 3.7% (Stage 1) of gcc

GBRV-003 finished and released the board. I merged Track A (c762622) and the compiler branch (3a953d6, Stages 0-1)
into main, made the aligned HRAM layout the default as the user approved, rebuilt, and checked and measured everything
on the chip. Every engine gives the host's frame hash and cycle count on all 8,000 frames. Track A takes 9.5-19.1% off
compiled mode's CPU time per frame. Our own compiler runs SML at 190.2 µs (Stage 0, our Host IR through gcc) and
195.2 µs (Stage 1, through the book's RV32 backend), against 188.3 for our C path.

### Prompt Context
**User prompt (verbatim):** "- Your call: it recommends making HRAM alignment the default. <- yes / continue"
(quoting my status message, then the instruction); earlier "how far are we?".
**Assistant interpretation:** Make HRAM alignment the default; continue with the merge, the host check, the flash and
the board checks and benchmarks.
**Inferred user intent:** See Track A and the own compiler on the real hardware.
**Commit (code):** 5760757 — "HRAM aligned by default (GBRV_HRAM_ALIGN 4)"; this step's commit follows ("GBRV-004 board
results ...").

### What I did
- `git merge track-a` (c762622); `git merge worktree-agent-a61935f39c93366fa` (3a953d6). The second merge ran inside a
  command the user interrupted; I first told the user it had not run, then found the merge commit and corrected that.
- `runtime/gb.h`: `GB_HRAM_ALIGN` defaults to 4 (5760757). Host gate on merged main (`scripts/40-track-a-gate.sh
  main-merged`): cpu-test PASS, lockstep 0, equivalence IDENTICAL, six lists identical; 42,052 / 58,300 / 84,839.
- `scripts/28-ours-firmware-prep.sh sml --build`: the build overflowed ("Part 'factory' 0/0 @ 0x10000 size 0x800000
  (overflow 0x18410)") because main also links the book's two SML images. Rebuilt without them:
  `idf.py ... -D GBRV_HIR_GAMES=none -D GBRV_OURS_GAMES=sml build`: 4,870,160 bytes (42% free). Flashed (app only).
- `tools/gbrv.py bench` and two ticket scripts picked GBRV-003's new `#PERF {"ev":"run",...}` line instead of the
  `#GBRV` run summary (`IndexError: list index out of range` at `summary.split('"us_per_frame":')[1]`); they now require
  the `#GBRV` prefix (tools/gbrv.py, GBRV-002 scripts/24, GBRV-001 scripts/09).

### Why
- The book engines were already measured on the chip (GBRV-002, GBRV-003 with HRAM aligned); leaving them out is what
  makes room for ours/oursc in the 8 MB partition.

### What worked
- GBRV-002 `scripts/24-board-hash-list.py`, 8,000 frames each, "0 differ": SML gcc, SML oursc, SML ours, Metroid II
  gcc, SML2 gcc.
- `tools/gbrv.py bench GAMES 3000 none,pie` (µs per frame; renderer none = CPU only):

  | | before Track A (GBRV-003 V0, board) | Track A, gcc | oursc | ours |
  |---|---|---|---|---|
  | SML compiled | 208.1 | 188.3 (-9.5%) | 190.2 | 195.2 |
  | Metroid II compiled | 259.8 | 218.8 (-15.8%) | | |
  | SML2 compiled | 320.6 | 259.5 (-19.1%) | | |
  | SML / Metroid II / SML2 interp | 630.8 / 850.3 / 1075.0 | 643.4 / 866.7 / 1097.4 | | |
  | with PIE: SML / Metroid II / SML2 compiled | (561.8 / 696.0 / 671.9, GBRV-002) | 544.7 / 664.9 / 619.6 | 547.4 | 552.1 |

  (various/board-bench-gcc-tracka.txt, various/board-bench-ours.txt)

### What didn't work
- The first firmware build (overflow, above) and the first bench (wrong summary line, above).

### What I learned
- On the chip Track A gains more than the host predicted (host -7.8/-9.8/-12.4%): fewer instructions and 6-7.5% less
  code, and code size matters more on the P4.
- Our compiler's Stage 1 costs 3.7% over gcc on the chip although its region text is 36% larger: SML's hot code fits
  the 256 KB L2 either way (GBRV-004 §5.3).

### What was tricky to build
- Keeping the comparison fair: the "before" numbers are GBRV-003's V0 runs (same firmware generation, the same bench
  input), not older builds.

### What warrants a second pair of eyes
- Interpreter-only mode is 1.9-2.1% slower on the chip than before Track A (host: +1.0% after A3 went out of line);
  not investigated. It is not the shipping path, but the interpreter still runs about 3-5% of compiled mode's cycles.

### What should be done in the future
- Stage 2 (register allocation around slow-path calls, pinned registers, chaining); the cost model (GBRV-003) as its
  cost function; A4 part 2 and A6 on the board; Metroid II and SML2 for ours/oursc (partition space).

### Code review instructions
- `runtime/gb.h` (HRAM alignment); `tools/gbrv.py` line 165; reproduce with the commands above.

### Technical details
- Board firmware: main at 5760757 plus `-D GBRV_HIR_GAMES=none -D GBRV_OURS_GAMES=sml`; internal heap after boot
  200,023 bytes.

## Step 11: Results section in the guide, uploaded

Short form. The guide got §13 (Track A host and board tables, Stage 0/1 on the board, corrections found during
implementation, what remains) and was uploaded as a new document; the original design upload is untouched.

### Evidence and commits
- 5b42a2e "GBRV-004 guide: results section ..."; `remarquee upload bundle ... --name "GBRV-004 Results - faster C
  regions and our own compiler" --remote-dir /ai/2026/12/04/GBRV-004 --toc-depth 2 --non-interactive`:
  "OK: uploaded GBRV-004 Results - faster C regions and our own compiler.pdf -> /ai/2026/12/04/GBRV-004".

### Noteworthy decisions or failures
- N/A

### Remaining requirements and next action
- Stage 2 (register allocation around slow-path calls, pinned registers, chaining) with GBRV-003's model as the cost
  function; A4 part 2 and A6 on the board; Stage 3 (QuickJS on the P4).

## Step 12: Stages 2 and 3 delegated; the book's v4 workspace checked against Stages 0-1

The user asked for the other stages with subagents and the usual diary, docmgr and design doc. Stage 2 goes to the
subagent that built Stages 0-1 (it keeps its context of `hir/ours` and the book's backend); Stage 3 (compiling on the
P4 under QuickJS) to a new subagent. Each writes an intern design doc first (design-doc 02 and 03), uploads it, then
implements. The book's v4 workspace (GBRV-005 Step 1) passed Stage 0 and Stage 1's checks before either started.

### Prompt Context
**User prompt (verbatim):** see GBRV-005 log/01 Step 1 ("... Do the other stages, use subagents when appropriate.
diary, docmgr, design doc, as usual.").
**Assistant interpretation:** Stage 2 and Stage 3 of Track B, each designed then built.
**Inferred user intent:** The own compiler taken to its end: faster than gcc if possible, and running on the P4.
**Commit (code):** N/A (delegation)

### What I did
- Script number ranges so worktrees cannot collide: Stage 2 30-39, Track A 40-49, Stage 3 50-69.
- Board: shared through `tools/board-lock.sh`.

### Why
- See Step 11 for the open items.

### What worked / What didn't work / What I learned / What was tricky to build
- N/A

### What warrants a second pair of eyes
- Three agents build on one host; the brief asks them to keep jobs modest.

### What should be done in the future
- Merge each branch into main after its checks, re-running the gate on main.

### Code review instructions
- N/A

### Technical details
- N/A

## Step 13: Stage 2 merged — our backend beats gcc on the board by 4.6-7.7%

Short form. The Stage 2 subagent (log/02 Steps 13-19; its helpers log/04 and log/05) finished: region chaining,
an entry routine that saves callee-saved registers once per dispatcher call, and shrink-wrapping off. On the board,
in the same firmware, `ours` runs SML at 187.9 µs per frame against gcc's 202.6 with sound off (265.1 vs 280.2 with
sound on); Metroid II 210.2 vs 227.8; SML2 252.1 vs 270.6. All 8,000-frame hash lists equal the host's.

### Evidence and commits
- Subagent commits 8ca7dd0, bc3e17c, f279ece, ec0551f (and 6fcf07c, its merge of main with sound); merged into main
  as a396d38 (no conflicts; nothing changed in runtime/, recomp/, firmware/ sources or tools/). `make cpu-test`: PASS.
- Its guide: design-doc/02 (predictions written before each board session; uploaded twice to /ai/2026/12/04/GBRV-004).
- Board logs: various/stage2-board-bench*.txt.

### Noteworthy decisions or failures
- The 188.3 µs target was measured before the sound merge; with the sound unit in every engine (it keeps its state
  even when muted) gcc itself is 202.6 µs today, so comparisons are within one firmware.
- The options (`--chain --enter --ra '{"shrinkWrap":false}'`) are not hir/ours/build.js's defaults, so the Stage 3
  subagent's pipeline is unaffected.
- The three-game firmware (7.1 MB) drops `oursc` for Metroid II and SML2 and the book images.
- Not built: guest registers pinned across regions (needs a fork of the book's allocator; up to about 7 µs on SML
  by the model).

### Remaining requirements and next action
- Stage 3 (running); the user's listening test for sound; sound's cost with output on (SML gcc 202.6 -> 280.2 µs)
  is the largest single item now.

## Step 14: Stage 3 merged — our compiler runs on the P4 under QuickJS

Short form. The Stage 3 subagent (log/04-diary-p4-compiler.md, steps 1-11; guide design-doc/03 with results in §15)
finished. Our compiler runs on the P4 under QuickJS (vendored as firmware/components/quickjs, built only with
`-D GBRV_P4JIT=1`). It compiles SML's regions on the chip into an executable alias of PSRAM at 0x4a000000, with memory
protection on. The game runs on them with identical 8,000-frame hash lists: the rest interpreted, the rest from the
ahead-of-time `ours` engine, and regions installed while the game plays.

### Evidence and commits
- Subagent commits 650bcb7, 1ae1150, 04e8ce2, 9fcf18e, 141972f, 4179f54, 2184775; merged as 24a154d. Conflicts only
  in this ticket's changelog.md and tasks.md (Stage 2 and Stage 3 both appended): both sides kept.
- After the merge: `make cpu-test` PASS; main's default firmware (`GBRV_P4JIT` off, gcc engine, sound) builds,
  3,906,144 bytes (53% free).
- Its numbers: QuickJS image 3.6 MB; the 716 KB compiler bundle loads in 2.4-2.6 s; JS 31-48x slower than QuickJS on
  the host; region 0 compiles in 53 s on the chip to the same bytes as node; regions 0-19 (79% of the profile's heat)
  in 12.3 min; speed 298.4 vs 290.3 µs per frame for the same regions from `ours` (+2.8%: no RVC in the device encoder,
  +8% instruction-cache misses); compiling on core 0 slows the emulator by 9.5%.

### Noteworthy decisions or failures
- Diary numbering: Stage 2's helpers took log/04 and log/05 in their worktree while Stage 3 wrote
  log/04-diary-p4-compiler.md in its own; both files are kept (different names, same number).
- Bugs it found and fixed on the board: wrong `esp_mmu_map` flags; a compiler-task stack taken at boot left the LCD
  without buffers (boot loop); `p4 status` after `p4 stop` hung the console.

### Remaining requirements and next action
- B3.8 (all of SML on the chip: about 65 min today; fold and gvn are 76% of O2 there), B3.9 (RVC in the device
  encoder; Metroid II and SML2), keeping compiled code across reboots (would write flash: the user's decision).
