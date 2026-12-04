---
Title: Diary
Ticket: GBRV-008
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
LastUpdated: 2026-12-04T15:46:54.067206721-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Ticket and design doc: the cost of sound; work starts here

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
**Assistant interpretation:** Make a ticket of the pasted analysis of sound's cost, then start working on it (the most interesting one).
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

## Step 2: Phase 1 — attribution: synthesis 38-99 µs, driver a constant 20 µs, almost all instructions

I attributed the cost of sound before changing anything, as the design asks. On the host, callgrind splits the sound
unit by entry point. On the board, a new firmware mode `sound synth` (samples made, driver off) separates synthesis
from the output path, and the P4's `#PERF` counters give instructions and misses.

### Prompt Context
**User prompt (verbatim):** see Step 1 ("... then actually start working on the sound one ...").
**Assistant interpretation:** GBRV-008 phase 1.
**Inferred user intent:** Know where the time goes before optimizing.
**Commit (code):** see the commit after this entry ("GBRV-008 phase 1: attribution ...")

### What I did
- `scripts/01-host-sound-attribution.sh`: callgrind, sound on and off, three games; callers of `gb_apu_run` and
  `gb_apu_write` from `callgrind_annotate --inclusive=yes --auto=no --tree=caller`.
- `firmware/main/app_main.c`: `sound synth`, kept across game reloads (`snd_synth`).
- `scripts/02-board-sound-modes.py`: off/synth/on per game; board lease `gbrv008`.

### Why
- The design's levers differ by an order of magnitude in effort; the split decides which comes first.

### What worked
- The results in the design doc §8. Hashes `ba80e5c5` in every mode (frames unchanged).

### What didn't work
- The script's first parse of `callgrind_annotate` picked up source lines (the default `--auto=yes` annotation); fixed
  with `--auto=no` and a function-name regex.
- First `sound synth`: the same instructions as `off` (SML 50,592). `run` reloads the game, and `load_game` set
  `G.snd.mute = !sound_enabled()`. Now `snd_synth` is kept, and both places use `!(sound_enabled() || snd_synth)`.
- A stray byte reached the console before `engine gcc` ("unknown command � (try help)"); the command was resent by the
  script and the runs are unaffected.

### What I learned
- Games write sound registers only 1-2 times per frame, so the unit's cost is synthesis, not catching up.
- Our games cost the unit 19-54 instructions per sample, against the book's 24 on its own tune.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- With output on, the run command's samples are dropped when the DMA buffers are full (unpaced). That costs the driver
  little (a failed write), so the 20 µs is conversion and copy, measured in the same condition as the earlier benches.

### What should be done in the future
- Lever 1 (synthesis and the driver on core 0, the emulator core logging), then lever 5.

### Code review instructions
- `firmware/main/app_main.c` (`snd_synth`); scripts 01-02; design doc §8.

### Technical details
- Board numbers: various/phase1-board-modes.txt.

## Step 3: Levers 1 and 5 merged — sound costs the emulator core under 1 µs a frame

Short form. The subagent (log/02-diary-sound-core0.md; design doc §10) built the write log on the emulator core, the
core 0 task that replays it into its own unit and drives the I2S (`firmware/main/snd0.c`), and a lazy muted unit for
register reads. I merged its branch.

### Evidence and commits
- Subagent commits eb95f26, f4e35e2, a554811; merged without conflicts. After the merge: `make cpu-test` PASS; main's
  firmware builds (0x3bb610 bytes, 53% free).
- Board, gcc, 3,000 frames, µs per frame on the emulator core. Each pair is now / the old path (`sound path 1`) on the
  same firmware:

  | | no unit | off | synth | on |
  |---|---|---|---|---|
  | SML | 189.0 | 190.6 / 205.0 | 191.1 / 259.9 | 191.5 / 280.1 |
  | Metroid II | 218.0 | 220.2 / 227.6 | 220.5 / 265.0 | 220.8 / 285.3 |
  | SML2 | 258.4 | 260.9 / 270.3 | 261.5 / 369.8 | 261.9 / 390.1 |

- Core 0 with sound on: 61-125 µs a frame (synthesis 43-106, conversion 14, copy 4), 0.4-0.7% of core 0 in play.
- Samples identical: on the host, all three games, 8,000 frames; on the board, the `#SND` hashes from core 0 equal the
  host's. Frames identical: host gate (GBRV-004 script 40) and board lists (GBRV-002 script 24).
- No underruns in 14 minutes of paced play at 32,768.0 samples/s.

### Noteworthy decisions or failures
- Both targets met: sound on within 0.6-1.0 µs of off (target 10), muted within 1.6-2.5 µs of no unit (target 3).
- Levers 3 and 6 not built: at most 18 µs of core 0, and folding the volume into the levels would change the hashed
  samples.

### Remaining requirements and next action
- Synthesis per sample is unchanged (SML2 59 instructions a sample), now on core 0.
- Turbo with sound on drops audio in batches of about 40 frames.
- The P4JIT build compiles but was not run on the board with this change.
- The user's listening check of the new path.
