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
