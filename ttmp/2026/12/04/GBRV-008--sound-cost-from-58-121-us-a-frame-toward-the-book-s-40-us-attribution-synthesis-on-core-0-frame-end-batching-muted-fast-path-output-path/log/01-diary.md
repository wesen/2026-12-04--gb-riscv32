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

## Step 4: Why our games cost more per sample than the book's 24 — the noise channel, not our code

I compared the book's C sound unit and our fork on identical input, on the book's own RV32 interpreter, with the
book's own build. On the book's tune both make the same samples with the same work, and ours needs 22.75 instructions
a sample against the book's 24.42 (the book publishes 24). On our games the book's own unit needs 42.6 (SML), 19.1
(Metroid II) and 50.7 (SML2). The cause is the noise channel clocked faster than once per sample: then every sample in
the span is computed one at a time. That happens 50.2% of the time in SML, 46.7% in SML2, 11.7% in the tune and 1.5% in
Metroid II. The design doc's §11 has the tables and the reconciliation of the 1.5-3x gap: the games' noise, 1.2-1.34
cycles per instruction, and the 20 µs driver.

### Prompt Context
**User prompt (verbatim):** "so yu offloaded it to the other core? but did we figure out why it took so much longer than
the books version?" — then, after my answer proposing the experiment: "yes  figure it out"
**Assistant interpretation:** Establish whether our fork is less efficient than the book's unit, or the games load it
more, and account for the gap.
**Inferred user intent:** Understand the cause, not only move the cost.
**Commit (code):** see the commit after this entry ("GBRV-008: why our games cost more per sample ...")

### What I did
- `scripts/07-apu-cost-replay.js`: the book's `tools/host/tiers.js` build (clang -O2 RV32IM) of `lib/apu/apu.c` and of
  `runtime/gb_apu.c` behind a wrapper with the book's entry points (`apu_start/write/div/read/run`, plus `apu_take`, not
  counted); a counting build of each (`-DAPU_COUNT` / `-DGB_APU_COUNT`) for the stage counters; every sample checked
  against the trace's; `APU_PROFILE=1` adds a per-function profile from the interpreter's per-instruction counts
  (`-g`, `llvm-addr2line --addresses -f -i`, innermost function); `APU_OURS_DIR` builds an experimental copy.
- `scripts/08-tune-trace.js`: the book's tune (`lib/gb/tune.js`, 600 frames, its key script) on the FullMachine, traced
  in GBRV-005's format.
- `scripts/09-fast-channels.js`: live and fast channels per sequencer step, through the book's JS unit.
- Traces of our games: `gbrv-host-GAME ROM --frames 3000 --keys ... --monkey 77:500 --hash-every 0 --renderer none
  --sound-trace build/gbrv008/tr/GAME`.
- The experiment in a scratch copy (not the runtime): `each()` without its division when the noise period divides 128.

### Why
- Phase 1 showed synthesis at 19-54 instructions per sample on the board against the book's 24, which could be either
  our fork or the games.

### What worked
- All four inputs replay with identical samples from both units; identical stage counters between the units on each
  input (various/apu-cost-replay.jsonl).
- The share of time with a fast channel equals the share of samples made one by one (50.8% vs 50.2% SML, 46.7% vs
  46.7% SML2, 12.1% vs 11.7% tune, 1.5% vs 1.5% Metroid II).

### What didn't work
- First run: `Error: spawnSync ld.lld ENOENT` (tiers.js links with ld.lld; this machine's clang 18 has none). Fixed by a
  symlink to esp-clang's ld.lld in `build/gbrv008/bin`, appended to PATH.
- Second run: `Error: ours: frame 3: 227 samples, trace 1327` — the tune has frames longer than our two-frame out[]
  (GB_APU_OUT_MAX 1100); the replay builds ours with `-DGB_APU_OUT_MAX=16384u` (the book's OUT_MAX).
- My `sed -i "35s|...|"` to add `APU_OURS_DIR` replaced the wrong line (line numbers had shifted after the profile
  edit): it overwrote the template string's closing backquote and duplicated `OURS_FLAGS`; the three runs printed
  nothing parseable. Repaired with an exact-text replacement and `node --check`.
- The division-free step in `each()`: SML 36.90 -> 36.93, SML2 45.21 -> 48.65 instructions per sample; not kept.

### What I learned
- The book's 24 instructions per sample is a property of its tune, where a fast channel plays 12% of the time; the
  unit's cost ranges 19-51 with the music.
- A sample made one by one costs about 39 instructions more than one inside a run (SML profile).

### What was tricky to build
- Attributing inlined code: `each()` is `static inline`, so the profile maps every executed instruction word to its
  innermost source function with `llvm-addr2line -i` rather than by symbol ranges.

### What warrants a second pair of eyes
- The board's per-sample counts (gcc) and the interpreter's (clang) differ (SML 30.4 vs 36.9, SML2 54.1 vs 45.2); the
  conclusions use each only against itself.
- The decimation argument for a faster fast-noise path (design doc §11) is a hypothesis until the replay checks it.

### What should be done in the future
- Only if core 0 gets busy: the decimated fast-noise path (§11).

### Code review instructions
- Scripts 07-09; design doc §11; `node scripts/07-apu-cost-replay.js build/gbrv008/tr/tune` with the PATH addition.

### Technical details
- Results: various/apu-cost-replay.jsonl, various/apu-cost-profile.txt.
