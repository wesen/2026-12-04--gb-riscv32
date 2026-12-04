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
