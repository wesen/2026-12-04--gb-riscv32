---
Title: 'Diary: sound-core0'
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
LastUpdated: 2026-12-04T16:01:24.284591697-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: sound-core0

This diary belongs to the subagent that implements GBRV-008 phases 3-5 (levers 1 and 5, then 3 and 6 as they fit):
sound synthesis and the driver moved to core 0, fed by a log of the emulator core's sound accesses, and a lazy muted
unit on the emulator core. It works in the git worktree `.claude/worktrees/agent-af627e691d7a8711f` (branch
`worktree-agent-af627e691d7a8711f`). The main agent's diary is `01-diary.md`; this file is written only by this
subagent. Steps are in chronological order.

## Step 1: Assignment received; worktree set up; plan

The main agent handed me GBRV-008 phases 3-5. My worktree branch was at `baf44c6` (GBRV-001 era), without
GBRV-002..008; I fast-forwarded it to `main` (`493b6f3`, GBRV-008 phase 1) before anything else, copied the ROMs and
the per-game profiles and reference hash lists from the main tree into this worktree's ignored `roms/` and `build/`,
and started the host recompilation of the three games as the baseline.

### Prompt Context
**User prompt (verbatim):** "Create a nother docmgr ticket for that too. then actually start working on the sound
one, since that's the most inreresting one." ("that" is the analysis of the cost of sound the user pasted; it is the
basis of this ticket's design doc §1-§4.) Earlier the user had confirmed: "sound works".
**Assistant interpretation:** The main agent delegated levers 1 and 5 of the design (then 3 and 6 if cheap):
synthesis and the driver on core 0 from a per-frame log of the emulator core's sound accesses, the emulator core
keeping only a lazy muted unit for register reads; samples and frames identical; pacing still by the audio clock.
**Inferred user intent:** Take sound's 58-119 us a frame off the emulator core without changing what is heard.
**Commit (code):** N/A (setup)

### What I did
- Read AGENTS.md (diary, repository, hardware and board-sharing rules), GBRV-008's design doc (§1-§8), its diary and
  scripts 01-02; `runtime/gb_apu.{c,h}`, `runtime/gb_core.c`'s sound hooks, `runtime/gb_run.c`, `hir/gbx.c` (the book
  engine also calls `gb_apu_run` at frame end), `firmware/main/{sound.c,sound.h,app_main.c,CMakeLists.txt}`,
  `host/main.c`'s sound options, GBRV-005 scripts 02-06, GBRV-002 script 24, GBRV-004 script 40.
- `git merge --ff-only main` (baf44c6 -> 493b6f3).
- Copied `roms/*.gb`, `build/games/{sml,sml2,metroid2}/prof` and `build/hir/ref` from the main tree (all ignored).
- Started `tools/recompile-game.sh` for the three games (log in `build/recompile-baseline.log`).
- Created this diary: `docmgr doc add --ticket GBRV-008 --doc-type log --title "Diary: sound-core0"` (02).

### Why
- The worktree had none of the sound code; the recompiled games and the host binaries are build outputs that each
  worktree makes itself.

### What worked
- The fast-forward and the copies.

### What didn't work
- My first `ls` of the ticket's script folders was refused by the worktree guard because the command line contained
  the word "hash" (`grep -i hash`): "this command runs a string through hash, which can't be verified to stay inside
  the worktree". I listed the folders without the grep.

### What I learned
- The P4 has one L1 data cache shared by both cores (`SOC_SHARED_IDCACHE_SUPPORTED`; per-core L1 I-caches only), so a
  ring in internal RAM between the cores needs ordering (fences), not cache maintenance.
- The console is 115,200 baud; `CONFIG_FREERTOS_GENERATE_RUN_TIME_STATS` is off, so core 0's load has to be measured
  by the sound task itself.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- Plan: the implementation design as a new §9 of the design doc first; then the runtime's log and lazy mode with a
  host replay path that proves identical samples and identical register reads; then the firmware's ring and core 0
  task; then the board measurements, hash checks and a 10-minute play test.

## Step 2: Implementation design written first (design doc §9)

Before any code I wrote the implementation design as §9 of the design doc: the log format, the access unit's LAZY
mode, the ring, core 0's task with its pacing and wake-up rules, the failure modes (ring full, sound toggled, game
switch, `sound tone`, a fallback path), and the checks. The central decision is to make the replay exact by
construction: the access unit appends every call that moves sound time with the runtime time it received, and core 0
makes the same calls on its own unit, so no argument about laziness is needed for the samples to be identical.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** The assignment asks for "a short implementation design (a new section of GBRV-008's
design doc) before coding".
**Inferred user intent:** A reviewable plan before the board work.
**Commit (code):** with Step 3's commit.

### What I did
- Appended §9 (9.1 the log, 9.2 the access unit, 9.3 the ring, 9.4 core 0's task and pacing, 9.5 failure modes and
  commands, 9.6 checks) to `design-doc/01-design.md`.

### Why
- The cross-core part (pacing, wake-ups, who touches the I2S driver when) is where a design error would cost board
  time; writing it down first exposed the driver-ownership question (enable/disable while core 0 writes).

### What worked
- N/A (design)

### What didn't work
- N/A

### What I learned
- Reads other than NR52 never move the unit's time (`gb_apu_read` returns `r[i] | MASK[i]`), and the only state a
  read can see besides registers is the channels' `on` flags; the sweep's write-back to NR13/NR14 is hidden by the
  read masks (NR13 reads 0xff, NR14 only bit 6). So the access unit needs no timers.

### What was tricky to build
- The pacing rule. Today the emulator blocks in `i2s_channel_write`. With core 0 writing, core 1 must block on core 0
  instead, at most one frame ahead, or latency grows with the ring.

### What warrants a second pair of eyes
- §9.4's wake-up rule (flag, full fence, re-check) on both sides.

### What should be done in the future
- N/A

### Code review instructions
- Design doc §9.

### Technical details
- N/A

## Step 3: The log and the LAZY unit in the runtime; host --sound-split: samples identical, reads identical

The runtime part of levers 1 and 5. `runtime/gb_apu.{c,h}` gained the log (8-byte events `{cyc, op|v<<8}`, appended by
`gb_apu_write`, `gb_apu_div`, `gb_apu_read` of NR52 and `gb_apu_run` when `a->log` is set), `gb_apu_apply` (one
event replayed on another unit) and the LAZY mode (`a->mute = 2`: catching up runs only the frame sequencer's steps;
a frame end does nothing unless the sequencer is 32 steps behind or a rebase is due). The host gained `--sound-split
ROOM` (the firmware's split on one thread) and `--sound-split-check` (every read and, at every frame end, every
register, lazy against full). On all three games, 8,000 frames, compiled and interpreted, with slots of 127 events and
with a hand-off at every event, the samples equal the reference lists made before the change, the frames are
unchanged, and the lazy unit read the same as the full unit everywhere (Metroid II: 214 reads; 384,000 probes per
game).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Lever 1's log and lever 5's cheap muted unit, proven on the host before the board.
**Inferred user intent:** Identical sound with the work off the emulator core.
**Commit (code):** see the commit after this entry ("GBRV-008: the sound unit's log and LAZY mode ...")

### What I did
- `runtime/gb_apu.h`: `GB_APU_PLAY/MUTE/LAZY`; `gb_apu_ev`, `gb_apu_log`, `gb_apu_log_put` (inline); `a->log` after
  `out[]` (so `power_up`, which clears everything before `out`, keeps it); `gb_apu_apply`.
- `runtime/gb_apu.c`: provenance note 7; `seq_to`; the LAZY branch in `catch_up` and `gb_apu_run`; the appends.
- `host/main.c`: `--sound-split ROOM`, `--sound-split-check`, `sound_frame` takes the unit; the lockstep copy gets no
  log and no `on_sound` hook.
- Baseline first: GBRV-005 `scripts/05-v6-engines-sound.sh 8000` on the unchanged tree; its lists saved as
  `build/snd/ref-main/GAME-sound.txt` (interp and gcc identical, as before).
- `scripts/03-host-split-check.sh`: plain, split 127, split 1, split check, interpreter split; against ref-main.
- An extra run with `-DGB_APU_REBASE=(1u<<20)` (a rebase every ~15 frames): Metroid II split check, samples = ref,
  214 reads and 384,000 probes, 0 differ.

### Why
- The host proves the two claims the board cannot show directly: replay is exact, and the lazy unit reads right.

### What worked
- `bash scripts/03-host-split-check.sh` (8,000 frames, three games): every line "samples = ref; frames = plain";
  split_check `{"reads":0,"probes":384000,"differ":0}` (SML, SML2), `{"reads":214,"probes":384000,"differ":0}`
  (Metroid II); exit 0.

### What didn't work
- A Python heredoc that edited `gb_apu.h` was refused by the worktree guard ("this command is too complex to verify
  that it stays inside the worktree"); I made the edits with the Edit tool.

### What I learned
- SML and SML2 never read a sound register in 8,000 frames of the bench input; Metroid II reads 214 times (about one
  read in 37 frames). Reads are rare, as the design assumed.

### What was tricky to build
- Where the log pointer lives: in `gb_apu`, after `out[]`, because `power_up` clears the struct up to `out` and must
  keep the user's settings, while `gb_init`'s memset of the whole machine clears it (the application re-attaches it).
- The lazy rebase: it moves `seq_at`, so the sequencer must be current first; `gb_apu_run` runs `seq_to` when the
  rebase is due. The lazy unit's `sample_at` and timers wrap at the rebase, harmlessly: they are never read.

### What warrants a second pair of eyes
- That nothing a read can see depends on the timers: `trigger` writes `next` (a timer) but reads only registers and
  `len`; `sequence` never reads a timer. The probes check this on our three games only.

### What should be done in the future
- N/A

### Code review instructions
- `runtime/gb_apu.c` (`seq_to`, `catch_up`, `gb_apu_run`, the appends, `gb_apu_apply`); `host/main.c`
  (`split_*`, `on_sound`); run `scripts/03-host-split-check.sh` after `tools/recompile-game.sh` for the three games.

### Technical details
- Output files: `build/gbrv008/split/GAME-{plain,split127,split1,check,interp}.out`.

## Step 4: Firmware: the ring and the snd task on core 0; first board session

The firmware part of lever 1. `firmware/main/snd0.{c,h}`: a ring of 8 slots of 127 events in internal RAM, written
in place by core 1 through the access unit's log and replayed by the `snd` task (core 0, priority 6) into its own
unit, which hashes (`#SND` lines now come from core 0), plays (`sound_play`, waiting on the DMA when paced) and counts
its own cycles and instructions. `app_main.c`: the access unit is attached at every `load_game` (LAZY, the log, a RESET
event); `apply_sound` drains core 0 before switching the I2S channel; `sound none` (no unit: the floor) and `sound
path 0|1` (1 = the old path on core 1, for A/B on the same firmware; a switch copies the full unit's state across);
`run` drains core 0 after its timing and prints core 0's per-frame work. `sound.c` counts conversion and write cycles.
The runtime gained the measurement mode GB_APU_NONE. On the board the first firmware played Metroid II's title music
paced at 59.74 frames/s, 32,768.0 samples/s, no underrun in 20 s; the bench showed the emulator core with sound on
within 0.7 µs of sound off for SML and Metroid II, but two problems: sound off was 3.6-4.2 µs above no unit (target
3), and SML2 with samples made core 1 wait on core 0 (8.7-12.4 µs a frame).

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Lever 1 on the board, then measure.
**Inferred user intent:** see Step 1.
**Commit (code):** with Step 5's commit.

### What I did
- `tools/board-lock.sh acquire sound2` at 16:17:43; `python3 -I tools/gbrv.py flash build/fw/gbrv-p4.bin`.
- `tools/gbrv.py cmd sound`, `sound clear`, 20 s, `sound`: `"played_hz":32768.0,"underruns":0`, core 0 busy 0.59 %.
- `scripts/04-board-split-bench.py sml,metroid2,sml2 3000` (new): none/off/synth/on on path 0 and off/synth/on on
  path 1, gcc engine, renderer none. Output in `build/gbrv008/board-bench-1.txt`.
- `scripts/05-host-lazy-cost.sh` (new) and host `--sound lazy|none`: the access unit's instructions per frame.
- Released the lease at 16:28:13 for host work.

### Why
- Path 1 on the same firmware makes the "before" column a same-binary comparison.

### What worked
- Board, µs per frame on core 1 (first firmware): SML none 188.8, off 192.4, synth 192.5, on 193.1 (path 1: 202.9,
  260.8, 280.8); Metroid II 217.3, 221.3, 221.8, 222.0 (226.6, 265.2, 285.0); SML2 258.3, 262.5, 272.0, 276.2
  (269.1, 367.9, 388.1). Same frame hash in every case. Core 0's unit: 13.0/68.6 µs (SML muted/samples), 7.9/43.8
  (Metroid II), 9.5/105.4 (SML2); conversion 14 µs, copy 4 µs a frame.

### What didn't work
- GBRV-005's `scripts/06-board-sound.py check` failed for all three games: `IndexError: list index out of range` at
  `bs[int(w[1])] = (w[2], w[3], int(w[4]))`. My new `#SND0 {...}` line starts with `#SND`, which that parser takes for
  a sample-hash line. Renamed to `#CORE0` / `#CORE0LOAD`; script 04 accepts both.
- SML2 with samples: core 1 waited 531-572 times (8.7-12.4 µs a frame): a frame per slot and a wake-up at 4 frames in
  flight leave little ring for core 0's slow stretches (SML2's synthesis is 105 µs a frame against core 1's 262).
- Sound off was 644-728 RV32 instructions (3.6-4.2 µs) a frame above no unit. Host callgrind: the lazy unit is 609
  x86 instructions a frame on SML2, 328 of them in `sequence` (the frame sequencer, about 38 per step).

### What I learned
- The cost of the access unit is the frame sequencer, not the log: 8.6 steps a frame at ~38 instructions each.
- A cross-core notify per few frames is affordable; a full ring is not.

### What was tricky to build
- Keeping core 1 the only caller of the I2S channel's enable/disable while core 0 is the writer: every switch drains.

### What warrants a second pair of eyes
- `set_path`: the state copy assumes the source unit is full and current to the last frame end.

### What should be done in the future
- See Step 5.

### Code review instructions
- `firmware/main/snd0.c` (hand-over, waits, the task), `firmware/main/app_main.c` (`apply_sound`, `attach_unit`,
  `set_path`, `run_script`, the paced loop).

### Technical details
- `build/gbrv008/board-bench-1.txt`.

## Step 5: A cheaper lazy sequencer, unpaced frames a slot at a time; second board session: all targets met

Two fixes for Step 4's problems. In the runtime, the LAZY unit's catch-up no longer calls the book's `sequence` per
step: `seq_lazy` takes n steps at once, finds once which length counters run (no register changes during the steps),
skips the envelopes (they only shape samples), shares the book's sweep code (`sweep_clock`, taken out of `sequence`
unchanged) and, when no length counter runs and channel 1 is off, only moves the step counter. On the host the access
unit went from 465-556 to 221-295 x86 instructions a frame. In the firmware, unpaced frames (`run`, turbo, sound off)
are handed to core 0 a slot at a time (about 40 frames, when the slot fills or at a drain) instead of one per frame;
paced frames still go one at a time. Core 1 then pays a counter increment per frame, wakes core 0 about every 40
frames, and core 0 has the whole ring as slack. Board, gcc, 3,000 frames: sound off is now 1.6-2.5 µs above no unit
(target 3) and sound on 0.6-1.0 µs above sound off (target 10); core 1 never waited during a run. Samples (core 0's
`#SND` against the host) and frame hash lists (8,000 frames) are identical for all three games.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Meet lever 5's 3 µs target and remove core 1's waits.
**Inferred user intent:** see Step 1.
**Commit (code):** see the commit after this entry ("GBRV-008 levers 1 and 5: synthesis and the driver on core 0 ...")

### What I did
- `runtime/gb_apu.c`: `sweep_clock` (the book's sweep, out of `sequence`), `seq_lazy`, `seq_to` computes the step
  count at once.
- `host/main.c`: the frame-end probe also compares the state the LAZY unit keeps (registers, step, seq_at, base, sweep,
  every channel's on flag and length counter) with the full unit's after both are brought to the frame's end.
- `firmware/main/snd0.c`: `hand_over` (publish, wake, next slot), `fslot`, paced-only per-frame hand-over; core 0's
  sleep timeout 10 ms; stat `midframe` renamed `full`.
- Host: `scripts/03-host-split-check.sh` (all "samples = ref; frames = plain", 0 differ with the state check);
  `-DGB_APU_REBASE=(1u<<20)` split checks for Metroid II and SML2 (samples = ref, 0 differ);
  `scripts/05-host-lazy-cost.sh`: none/lazy SML 42,607/42,828, Metroid II 58,934/59,229, SML2 85,490/85,783.
- Board (lease 16:28:43): flash; `scripts/04-board-split-bench.py` → `build/gbrv008/board-bench-2.txt`;
  GBRV-005 `scripts/06-board-sound.py check GAME 3000 50` for the three games → `build/gbrv008/board-sound-check.txt`;
  GBRV-002 `scripts/24-board-hash-list.py GAME gcc compiled build/hir/ref/GAME-compiled.txt 8000` →
  `build/gbrv008/board-hash-lists.txt`; then the play test (Step 6).

### Why
- The sequencer was half of the access unit's cost; a per-frame hand-over was what let the ring fill.

### What worked
- Board, µs a frame on core 1, path 0 (path 1 = the old path on the same firmware):

  | | none | off | synth | on | path 1 off | path 1 synth | path 1 on |
  |---|---|---|---|---|---|---|---|
  | SML | 189.0 | 190.6 | 191.1 | 191.5 | 205.0 | 259.9 | 280.1 |
  | Metroid II | 218.0 | 220.2 | 220.5 | 220.8 | 227.6 | 265.0 | 285.3 |
  | SML2 | 258.4 | 260.9 | 261.5 | 261.9 | 270.3 | 369.8 | 390.1 |

  Core 0 per frame (unit with synthesis / conversion / copy): SML 67.7 / 14.1 / 4.0 µs, Metroid II 42.7 / 14.1 / 4.1,
  SML2 106.4 / 14.2 / 4.2; muted replay 14.4, 7.8, 9.8 µs. The single core-1 wait per run is the drain after the
  timing.
- `06-board-sound.py check`: "60 frame hashes, 0 differ; 60 sample hashes (chained over all 1644546 samples), 0
  differ" (SML; Metroid II 1,645,387 and SML2 1,643,935 samples, 0 differ).
- `24-board-hash-list.py`: 8,000 frames compared, 0 differ, for each game.

### What didn't work
- N/A in this step.

### What I learned
- With batching, core 1's cost with sound on is within ~1 µs of sound off: the log appends and the RUN event; the
  whole remaining cost against no unit is the LAZY unit's sequencer and register bookkeeping (1.6-2.5 µs).

### What was tricky to build
- Counting frames handed over when a slot holds many frames and a frame may span two slots: `fslot` counts frames
  ended in the slot being written, `fpub += fslot` at each hand-over, and the paced wait compares `fpub` with core 0's
  `fdone` signed.

### What warrants a second pair of eyes
- `seq_lazy`'s claim that registers do not change during the steps it takes: true because it runs only inside a
  catch-up, before the access that caused it; the sweep writes NR13/NR14's frequency bits, never the length enable.

### What should be done in the future
- Turbo with sound on now sends samples to core 0 in batches of about 40 frames, so most are dropped in bursts (before,
  frame by frame). Turbo audio was already choppy; if it matters, hand PLAY frames over one at a time.

### Code review instructions
- `runtime/gb_apu.c` `seq_lazy`/`seq_to`; `firmware/main/snd0.c` `hand_over`/`snd0_frame_end`.

### Technical details
- Board outputs under `build/gbrv008/`.

## Step 6: Play test (14 minutes, 0 underruns), mode switches during play, host gate, P4JIT compile check

Short form. Paced play with sound on, on the board with the Step 5 firmware, in the same lease (16:28:43-16:47:41):
`scripts/06-board-play-test.py` (new) loads the game, presses its start keys in real time, clears sound.c's counters,
changes the held keys every 20 s and reads `sound`/`stats` every minute.

### Evidence and commits
- `06-board-play-test.py sml2 10`: "#PLAY sml2 path 0: 610 s of paced play, 0 underruns, 32768.0 samples/s played";
  core 0 0.44-0.70 %, 59.64-59.75 frames/s in the per-minute windows, write_us_max 23,398 (the paced wait).
- `06-board-play-test.py sml 2` and `metroid2 2`: 122 s each, 0 underruns, 32,768.0 samples/s.
- Then, during play, one command a second: `sound off`, `sound on`, `sound path 1`, `sound path 0`, `sound synth`,
  `sound on`, `sound tone 440 200`, `game sml2`, `sound path 1`, `sound path 0`, `sound clear`; 15 s later:
  `"played_hz":32768.0,"underruns":0`. No stall.
- Host: GBRV-004 `scripts/40-track-a-gate.sh gbrv008`: "cpu-test: PASS", lockstep_fail 0 and "equivalence: IDENTICAL
  over 8000 frames" for the three games, every `19-hash-lists.sh check build/hir/ref` line "identical"; exit 0
  (`build/gbrv008/track-a-gate.log`).
- GBRV-004 `scripts/56-p4-firmware-build.sh --no-prep` (GBRV_P4JIT=1, SML only, into build/fw-p4): "Project build
  complete", exit 0; not flashed.
- Code commit: f4e35e2 ("GBRV-008 levers 1 and 5: synthesis and the driver on core 0; a lazy access unit on the
  emulator core").

### Noteworthy decisions or failures
- The play test's per-minute frames per second (59.64-59.75) come from the `stats` window, which the console commands
  themselves disturb; the audio counters are exact: 32,768.0 samples/s with no underrun means every sample came from
  the emulator in time.
- I did not flash the P4JIT build: the board session was spent on the acceptance runs, and that build's compiler task
  is unchanged (priority 2, below `snd`).

### Remaining requirements and next action
- Results section of the design doc (§10), then hand back.

## Step 7: Results section (design doc §10); hand-back

Short form. Wrote §10 of the design doc: the emulator core's table (no unit, off, synth, on; the old path on the same
firmware), core 0's table, samples and frames identical, the play test, and what was not done (levers 3 and 6, the
per-sample synthesis cost, turbo audio in batches, P4JIT not run on the board).

### Evidence and commits
- Design doc §10; this diary; commit after this entry ("GBRV-008: results ...").

### Noteworthy decisions or failures
- Levers 3 and 6 were not built: on core 0 they would save at most 18 µs a frame (0.1 % of core 0 in play), and
  folding the volume into the unit's levels would change the samples that the hash checks compare.
- I left the ticket's tasks.md, changelog and index to the main agent.

### Remaining requirements and next action
- The user's listening check (steps in the hand-back report); the main agent merges the branch.
