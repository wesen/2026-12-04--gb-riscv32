---
Title: Diary
Ticket: GBRV-005
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - sound
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T12:19:16.157055862-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: The request; the book's v4 workspace imported; sound delegated

The user asked whether we ever did music (we did not: the runtime stores writes to the sound registers in
`g->apu[]` and makes no sound; GBRV-001 left sound open) and pointed at a new book workspace with a sound unit. I
imported it (Chapter 14, "Making the sound"), checked that everything built on the book still works, created this
ticket and a board lease for agents working in parallel, and delegated the design doc and implementation of sound to
a subagent.

### Prompt Context
**User prompt (verbatim):** "did we ever do music? Look at @~/Downloads/One-Machine-Many-Targets-workspace(4).zip
which should have a music engine.

Do the other stages, use subagents when appropriate. diary, docmgr, design doc, as usual."
**Assistant interpretation:** Bring the book's sound unit to the PicoCalc (this ticket), and do Stages 2 and 3 of
GBRV-004, with subagents, each with a diary, docmgr docs and an intern design doc first.
**Inferred user intent:** Games with sound on the device, and the own compiler taken to its end.
**Commit (code):** 85003ee — "Import the book workspace v4 (Chapter 14: the sound unit); board lease for parallel
agents; ticket GBRV-005"

### What I did
- Listed and extracted the archive into its own empty directory (scratchpad `omt-v4/`), compared it with the import:
  new `chapters/14-sound.md`, `lib/apu/apu.c` (625 lines), `lib/gb/apu.js`, `lib/gb/tune.js`, `tools/apu/`,
  `lib/hir/compact.js`; changed `lib/hir/{passes,sem,engines,devices,game}.js` (58/23/84/206/83 lines),
  `lib/sem/specialize.js` (4), `lib/gb/full.js` (12). The archive holds a nested `.git`: not imported.
- `rsync -a --delete --exclude .git` into `imports/one-machine-many-targets/book/`; the zip kept (ignored) in this
  ticket's `sources/local/`.
- Checks on the new book: `make cpu-test` PASS; GBRV-004 Stage 0 (`15-ours-host-build.sh sml --opt none` and O2,
  `16-ours-check.sh`): compiled and interp 8,000 frames identical, lockstep 0; Stage 1 (`26`/`27 sml ours 300`):
  "300 frames identical to the reference"; Phase B (`hir/build.js --flat`, GBRV-002 script 21): "8000 frames
  identical" (O2 now leaves 204,485 instructions of Host IR, 204,474 before).
- `tools/board-lock.sh` (a lease directory under `~/.cache`) and an AGENTS.md section "Sharing the board".

### Why
- Three agents will need the one PicoCalc; the lease serializes their sessions across worktrees.

### What worked
- Everything above.

### What didn't work
- N/A

### What I learned
- The book's compiled machine keeps sound off the CPU's path: the CPU logs (M-cycle, value) for each sound register
  write and the host makes a frame's samples from the log; its C sound unit costs about 24 RV32 instructions a
  sample (13,500 a frame).

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- A real sound unit changes what games read from NR52 and the sound registers, so frame hashes may change: all
  reference lists and engines must then be re-baselined together.

### What should be done in the future
- See the subagent's design doc and diary (log/02).

### Code review instructions
- `tools/board-lock.sh`; AGENTS.md "Sharing the board between agents".

### Technical details
- N/A
