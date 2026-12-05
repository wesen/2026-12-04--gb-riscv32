---
Title: Diary
Ticket: GBRV-006
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T15:44:47.012623202-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Ticket and design doc: a self-contained compiler for the host and the P4

Short form. Created this ticket and its design doc (design-doc/01-design.md) at the user's request; no code yet.

### Prompt Context
**User prompt (verbatim):** "ok write two docmgr ticket with a short design doc about what to build forR:
- self contained (host and P4) compiler, without compromises
- smaller left over tasks.

Then  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a
textbook writing style (no analogies, see skill).
 Commit and push the bsidian vault when done (go-go-parc vault)."
Then, mid-turn, the user pasted an analysis of the cost of sound (in this ticket's GBRV-008 design doc §1-§4, as the
basis of that doc) and wrote: "Create a nother docmgr ticket for that too. then actually start working on the sound
one, since that's the most inreresting one."
Earlier decisions quoted in these docs: "sound works. ours default. yes write chip-compiled code to sd-card actually.
write up a detailed doc for the smaller leftovers."
**Assistant interpretation:** Write a docmgr ticket with a short design doc for a compiler that needs no outside assembler or linker on the host or the P4, without performance compromises.
**Inferred user intent:** A planned, reviewable next phase; then the sound cost work.
**Commit (code):** see the commit after this entry ("GBRV-006/007/008: tickets and design docs ...")

### Evidence and commits
- docmgr ticket create-ticket / doc add; the design doc's facts were checked in the code (GBRV-008: GB_APU_STAGE
  defaults to 4; bench runs call sound_play(..., wait = 0); GBRV-007: ROM header bytes 0x147/0x149 give MBC1+RAM+BATTERY
  and 8 KB for Metroid II and SML2, MBC1 without RAM for SML).
- The vault report was delegated to a subagent (its diary in GBRV-004).

### Noteworthy decisions or failures
- The cost of sound was moved out of GBRV-007 into GBRV-008 when the user asked for its own ticket.

### Remaining requirements and next action
- GBRV-008 phase 1: attribution (host callgrind, cost model, board modes).

## Step 2: Phase 1 merged — the encoder equals GNU as + ld with RVC and relaxation

Short form. The encoder subagent (log/02-diary-encoder.md; design doc §8) rewrote `hir/p4/encode.js` and added
`hir/p4/rvc.js`. Compressed instructions and relaxation are now the default; `rvc: false` keeps the old encoding, which
GBRV-004 script 52 now requests. I merged its branch and reran its checks.

### Evidence and commits
- Subagent commits b3a5388, acf87be; merged without conflicts. After the merge, on main: `make cpu-test` PASS;
  `scripts/02-encode-sweep.js --fuzz 300 --seed 7`: "rvc+relax: 336 functions, 0 differ" and "fuzz: 300 functions ...
  calls far/jal/c.jal 495/384/157, 0 differ".
- `scripts/01-encode-vs-gas.js` per game, run in the subagent's worktree (same code as main; the records and layout are
  its build outputs): SML 265 regions, 0 differ, 553,016 bytes; Metroid II 521, 0 differ, 831,932 bytes; SML2 942,
  0 differ, 1,337,424 bytes. In this layout every runtime call is far (base 0x4a000000, runtime at 0x4809xxxx); the
  `jal`/`c.jal` relaxations are covered by the sweep and by the subagent's near-runtime runs.
- Size against the old encoding: -28 to -29% (SML 771,340 -> 553,016).

### Noteworthy decisions or failures
- The default changed: the chip's compiler now emits RVC. The P4 executes it (rv32imafc), but a chip-compiled run on
  the board with the new encoding has not been done yet.
- Found by the subagent: SML2 regions 198 and 860 overflow QuickJS's 56 KB JS stack in the book's SSA pass (they
  compile with 80 KB); unchecked on the chip.
- Returns printed as `jalr zero, 0(ra)` stay 4 bytes in `as`; printing `ret` in `hir/ours/asm.js` would save
  530-1,884 bytes per game on both paths.

### Remaining requirements and next action
- Phase 2: Stage 2's chaining rewrite at the machine level, then the byte check with `--chain --enter`.
- A board run of chip-compiled code with RVC (expected to remove the 2.8% gap to `ours`).
