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

## Step 2: Sound merged into main; checks on main; the keyboard wedge and the reset helper

The sound subagent finished (its diary: log/02). I merged its branch (751be06) and ran the Track A gate on main:
hash lists unchanged, lockstep 0, compiled identical to interpreted for all three games. Its board session wedged the
PicoCalc's keyboard controller through `gbrv.py reset`; `reset` now sends `hold` first, as `flash` does. The user
power-cycled the board. The listening test waits for the Stage 3 agent's board lease.

### Prompt Context
**User prompt (verbatim):** "power cycled" (after the subagent reported the wedge); see Step 1 for the request.
**Assistant interpretation:** Merge the sound work, then have the user listen on the board.
**Inferred user intent:** Hear the games.
**Commit (code):** 751be06 (merge), a2acf0e — "gbrv.py reset: send hold before pulsing EN"

### What I did
- Reviewed the branch: `g->apu[]` replaced by `gb_apu snd` at the end of `gb_t` (later fields keep their offsets
  except those after the old register copy; `ours` modules must be regenerated); the unit is brought up to date at
  each sound-register access, at DIV writes and at frame end, so NR52 reads are exact even with sound off.
- `git merge` (no conflicts); GBRV-004 `scripts/40-track-a-gate.sh main-sound`: cpu-test PASS; lockstep 0
  (163,512 / 182,408 / 238,730 blocks); equivalence IDENTICAL; all six reference lists identical. Host instructions
  per frame with the sound unit making samples: SML 70,265, Metroid II 73,710, SML2 122,866 (42,052 / 58,300 /
  84,839 before).
- Firmware for listening: `idf.py ... -D GBRV_HIR_GAMES=none -D GBRV_OURS_GAMES=none build`, 3,906,000 bytes
  (0x3b99d0), gcc engine only (the `ours` images on disk predate the gb_t change).
- `tools/board-lock.sh acquire main-listen 1`: "held by stage3 ... (17 min)"; waiting for it.

### Why
- The frame hashes not changing (no game reads NR52 in the standard input) let the merge keep every reference list.

### What worked
- The merge and the gate.

### What didn't work
- The board was wedged by `gbrv.py reset` pulsing EN during the firmware's keyboard polling (subagent's diary).

### What I learned
- The keyboard controller also switches the speaker amplifiers (subagent's guide §6), so a wedge would also silence
  the speakers.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Host instructions per frame with sound making samples are 1.45-1.67x those without; on the board the subagent
  measured 58-121 µs a frame for sound (0.35-0.72% of the core).

### What should be done in the future
- Listening test; Stage 2/3 branches must regenerate `ours` modules for the new gb_t when they merge main.

### Code review instructions
- `runtime/gb_apu.c`, `runtime/gb_core.c` (sound hooks), `firmware/main/sound.c`; `tools/gbrv.py reset`.

### Technical details
- N/A

## Step 3: The user confirmed by ear that sound works

Short form. After the listening test (Step 2: main's firmware with sound flashed, a 440 Hz tone played, Metroid II
running with sound on, the board held under the lease `main-listen`), the user reported the result.

### Evidence and commits
- **User prompt (verbatim):** "sound works. ours default. yes write chip-compiled code to sd-card actually. write up a
  detailed doc for the smaller leftovers."
- The driver's counters during the session: `"played_hz":32768.0 "underruns":13 "secs":1233.6`. The 13 underruns all
  happened at boot; none in 20 minutes of play.

### Noteworthy decisions or failures
- Recorded here because the vault report (GBRV-004 log/06) cites the confirmation and no ticket held it.

### Remaining requirements and next action
- The cost of sound: GBRV-008. "ours default" and "chip-compiled code on the SD card": GBRV-007 item 1, GBRV-006.
