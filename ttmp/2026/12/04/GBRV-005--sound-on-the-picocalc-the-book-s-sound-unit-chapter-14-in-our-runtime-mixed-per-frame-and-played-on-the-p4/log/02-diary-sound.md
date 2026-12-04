---
Title: 'Diary: sound'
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
Summary: "The sound subagent's diary: design doc, the book's sound unit forked into the runtime, firmware driver."
LastUpdated: 2026-12-04T12:21:59.786572603-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: sound

The sound subagent's diary for GBRV-005 (the main agent's is `01-diary.md`). Steps in chronological order.

## Step 1: Orientation — the book's sound unit, our runtime, where they meet

I was delegated GBRV-005: an intern design guide, then sound in our runtime (all engines), then a sound driver in the
P4 firmware. My worktree branch had been created at an old commit (baf44c6, GBRV-001), so I fast-forwarded it to main
(220b0dc) before anything else, linked `roms/`, and copied the profiles and reference hash lists from the main tree.
Then I read Chapter 14 and its code, and our runtime's device code, to find where the unit joins.

### Prompt Context
**User prompt (verbatim):** "did we ever do music? Look at @~/Downloads/One-Machine-Many-Targets-workspace(4).zip
which should have a music engine.

Do the other stages, use subagents when appropriate. diary, docmgr, design doc, as usual."
**Assistant interpretation:** (as delegated by the main agent, see `01-diary.md` Step 1) design doc first; then the
book's C sound unit forked into `runtime/`, checked sample for sample against the book's JS unit on our three ROMs;
runtime integration for every engine with the GBRV-004 gate; a P4 sound driver with console commands, a key and the
status bar; board cost with sound on and off; listening steps for the user.
**Inferred user intent:** The games with their music on the PicoCalc, built the way the book builds it, and verified.
**Commit (code):** N/A

### What I did
- Fast-forward of the worktree branch to main (baf44c6 -> 220b0dc): the worktree had none of GBRV-002..005.
- `ln -s <main>/roms roms`; copied `build/games/{sml,sml2,metroid2}/prof` and `build/hir/ref` from the main tree.
- Read `imports/one-machine-many-targets/book/chapters/14-sound.md`, `lib/gb/apu.js`, `lib/apu/apu.c`,
  `lib/gb/full.js`, `tools/apu/samples.js`, the sound parts of `lib/hir/devices.js` (1529-1620, 1785-1820) and the
  book's `Timer` (`lib/gb/machine.js:145-177`).
- Read our `runtime/gb.h`, `gb_core.c`, `gb_run.c`, `host/main.c`, `Makefile`, `tools/recompile-game.sh`,
  `firmware/main/app_main.c`, GBRV-002 script 19, GBRV-004 scripts 15/16/40 and its design doc §2.7-2.8 and §6,
  `hir/gbx.c` (how the book's images reach our devices) and `hir/ours/gbt.js` (the `gb_t` offsets our compiler bakes in).
- Delegated a read-only survey of the PicoCalc's audio hardware to an Explore subagent (ds-js-os, local PicoCalc
  documents, ESP-IDF 5.4.2 drivers).

### Why
- The design doc must say where the unit joins our runtime and what it does to frame hashes; that needs the code.

### What worked
- Every engine reaches the sound registers through one function: page 0xFF is never in the page tables, so the
  interpreter, our gcc regions, `ours`/`oursc` and the book's images (`hir/gbx.c` `gbx_dev_rd/wr` -> `gb_read8`) all
  end in `gb_read_slow`/`gb_write_slow` -> `io_read`/`io_write` with the exact T of the access. `grep -i apu` over
  `recomp hir runtime host firmware tools costmodel` finds only `runtime/gb_core.c` and `runtime/gb.h`.

### What didn't work
- My first attempt to write this entry with a shell heredoc was refused by the worktree guard ("this command names git
  in a form too complex to verify that it stays inside the worktree"): the entry's text mentioned a git command. I
  write diary entries with the editor tools from now on.

### What I learned
- Today: `io_write` stores 0xFF10-0xFF3F in `g->apu[]`; `io_read` returns them with the same read masks as the book's
  `MASK`, and NR52 as `0x70 | power` with the channel bits always 0. The book's unit sets NR52's bits 0-3 for the
  channels that are on, and at power-up channel 1 is on: NR52 reads 0xF1 there, 0xF0 here. A power-off also clears
  NR10-NR51 in the book's unit and ignores writes but length; ours keeps every write. Those are the only differences
  the CPU can see, so frame hashes can change only through NR52 reads or reads of registers written while off. The
  other registers' power-up values read the same through the masks in both.
- The book's frame sequencer starts at T = 8192 because its timer starts with DIV's counter at 0. Ours starts at
  0xABCC (`gb_reset`: `div_base = -0xabcc`, DIV reads 0xAB), so DIV's bit 4 first falls at T = 0x1434 = 5172. The
  fork must take the first step from our DIV, not from the book's constant.
- `lib/apu/apu.c` compares times with `<` on uint32_t; our `g->cyc` wraps every 2^32 T-cycles (1,024 s). The fork
  needs times relative to a base that is moved forward now and then.
- Our runtime and `FullMachine` are not cycle-identical (GBRV-002 `log/02-diary-hir-backend-survey.md`: a constant
  36 T-cycle offset of VBlank after SML turns the LCD back on), so our samples cannot be compared with
  `FullMachine`'s directly; the comparison must be at the unit: the same accesses at the same T into both units.
- The lockstep check copies the whole `gb_t` and runs the interpreter on the copy: the sound unit's state must live
  in `gb_t`, or the copy's writes would reach the real unit a second time.
- The Explore subagent's findings (cited in the design doc §6): audio left = P4 GPIO23, right = GPIO22 (PicoCalc
  V2.0 schematic nets PWM_L GP26 / PWM_R GP27; the P4 adapter pin map maps GP26->GPIO23, GP27->GPIO22); an RC filter,
  a headphone jack, two AW8010 class-D amplifiers whose enable and headphone switching belong to the keyboard STM32;
  ds-js-os has no audio code; the P4 has no DAC; I2S0's PDM TX in two-line DAC mode outputs both channels on two
  pins from DMA.

### What was tricky to build
- N/A (reading only)

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- First sequencer step for our DIV phase: `8192 - (0xABCC & 0x1FFF) = 8192 - 0x0BCC = 0x1434 = 5172`.

## Step 2: The design doc, written and uploaded

Before writing I measured what our games read and write in the sound unit (a scratch copy of the runtime with
counters in `io_read`/`io_write`, 8,000 frames of the standard input), because that decides whether frame hashes can
change. Then I wrote the intern guide (`design-doc/01-intern-guide-...md`, 13 sections) and uploaded it.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Design doc first: the unit, the join with our runtime, reads and masks, frame hashes,
the PicoCalc's audio hardware, the P4 output path, cost, verification, risks; then reMarkable.
**Inferred user intent:** A reviewable plan before code, readable by an intern.
**Commit (code):** N/A (docs are committed with the code below)

### What I did
- Scratch counter build in `/tmp/claude-1000/s/143966256292/scratchpad/cnt` (not in the repo):
  `./cnt ROM --frames 8000 --keys K --monkey 77:500 --hash-every 0 --renderer none`.
- Read `esp_driver_i2s/i2s_pdm.c` and `i2s_common.c` (ESP-IDF 5.4.2) to see how the PDM TX clock is really made.
- Wrote the guide; uploaded with `remarquee upload bundle ... --name "GBRV-005 Sound intern guide"
  --remote-dir /ai/2026/12/04/GBRV-005 --toc-depth 2 --non-interactive`: "OK: uploaded GBRV-005 Sound intern
  guide.pdf -> /ai/2026/12/04/GBRV-005".

### Why
- The access counts tell whether the re-baselining of §5.3 is likely; the I2S clock code decides the sample rate.

### What worked
- Counts (8,000 frames): SML 6,046 sound writes, Metroid II 10,715 and 214 reads of NR51, SML2 18,129; no DIV writes,
  no NR52 reads in any game.

### What didn't work
- My first counter run printed only the stats line: `./cnt ... 2>&1 >/dev/null | tail -1` in zsh (MULTIOS) sent
  stdout to the pipe as well; rerun with `>/dev/null 2>err.txt`.

### What I learned
- `i2s_pdm_tx_calculate_clock` computes `bclk = rate x 64 x (fp / fs)` with integer division and the P4 workaround
  then writes an integer-only divider (`i2s_ll_tx_set_raw_clk_div(..., mclk_div, 1, 1, 0, 0)`). With the DAC default
  `fs = rate / 100 = 327` the ratio 2.94 becomes 2, so the stream would run at about 22.3 kHz; `fs = 480` (ratio
  exactly 2) is right. The default I2S source on the P4 is XTAL, 40 MHz (`clk_tree_defs.h:341`), too slow for
  32,768 Hz ("sample rate is too large"); the APLL (5.3-125 MHz) works: 2 x 54,525,952 Hz.
- With sound on, letting `i2s_channel_write` block paces the emulator by the audio clock: no second clock, no drift,
  no resampling.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The PDM clock reasoning (design doc §7.2) is from reading the driver; the board must confirm the rate.

### What should be done in the future
- N/A

### Code review instructions
- Read the design doc §4-§7.

### Technical details
- reMarkable: `/ai/2026/12/04/GBRV-005/GBRV-005 Sound intern guide`.

## Step 3: The fork (`runtime/gb_apu.c`) and V1: identical to the book's JS unit on our three ROMs

I forked `lib/apu/apu.c` into `runtime/gb_apu.{c,h}` with a provenance header listing six changes (state in a struct
in `gb_t`, a time base with rebasing, the first sequencer step as a parameter, no trap on a full buffer, mute, the log
interface dropped). The book's code is otherwise line for line. Then V1: a node script runs the book's `FullMachine`
with its JS unit on each ROM and records every access and every frame's samples; a C program replays the trace
through the fork. 10,000 frames per game, every stage: identical.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 2(a): fork with provenance; samples equal to the book's JS unit (FullMachine with
apu) on our three ROMs over many frames, by a ticket script.
**Inferred user intent:** The sound unit we ship is the book's, provably.
**Commit (code):** (with Step 4)

### What I did
- `runtime/gb_apu.h`, `runtime/gb_apu.c`.
- `scripts/01-fullmachine-trace.js ROM FRAMES KEYS SEED:START PREFIX`: `FullMachine(rom, { engine: 'blocks', apu: true })`
  with our input (the start keys and a JS port of `runtime/gb_script.c`'s monkey), wrapping the unit's `write`,
  `div`, `read`, `take`; writes `PREFIX.trace` (`P/W/D/R/F` lines, T unwrapped) and `PREFIX.s16`. 600 frames/s.
- `scripts/02-apu-replay.c PREFIX`: replays through the fork, with a muted twin whose state must equal the unit's at
  every frame end and which must make no samples.
- `scripts/03-v1-fork-vs-js.sh [FRAMES] [GAMES]`: traces for the three games, replays with stage 4 (default), stages
  1-3, and stage 4 rebasing every 2^20 T-cycles (`-DGB_APU_REBASE=(1u<<20)`).

### Why
- Our runtime and FullMachine are not cycle-identical, so the unit is compared on FullMachine's own access streams.

### What worked
- `03-v1-fork-vs-js.sh 10000`, all `"result":"identical"`: SML 5,505,462 samples, 7,650 writes; Metroid II
  5,496,186 samples, 13,151 writes, 280 reads; SML2 5,567,952 samples, 21,769 writes; for stage4, stage1, stage2,
  stage3 and (after the fix below) rebase20 (`"base":703779840` etc.: about 670 rebases each).

### What didn't work
- First compile: the provenance header contained a path with `--*/scripts`, whose `*/` closes the C comment. Reworded.
- `rebase20` on 600 frames: `frame 100: the muted unit's state differs`. My replayer ran the unit in intermediate
  steps but the muted twin only at frame ends, so they rebased at different calls (different `base`, same meaning).
  Fixed by stepping both alike.
- `rebase20` on 10,000 frames: `*** buffer overflow detected ***: terminated` on SML and Metroid II (ASan did not
  report it; glibc's fortified `memcpy` did). Cause: the replayer's intermediate steps started at
  `T - n*128` of the frame and could go back in time behind a write that had already advanced the unit; after a
  rebase, `cyc - base` for a time before the base wraps to about 2^32, and the unit ran a very long way. The contract
  says times never go back, and the runtime keeps it; but I made the fork robust anyway: `unit_time()` takes a time
  behind the unit as "now" (two instructions per call). The replayer now steps from the previous frame end.

### What I learned
- The book's lazy-equivalence is what makes chunking (advance to T1, then T2) and rebasing exact; V1 confirms both.

### What was tricky to build
- Mute must leave the same state as the full spans. Stage 3/4's `span` clocks the noise's LFSR in its runs and leaves
  `ch[3].next` past the last run, then `clocks_to` brings every channel to the span's end; `span_mute` calls
  `clocks_to` alone, which applies the same clocks (by `lfsr_clocks`). The muted twin in V1 checks it word for word.

### What warrants a second pair of eyes
- `runtime/gb_apu.c` `catch_up`, `unit_time`, `gb_apu_run`'s rebase, `span_mute`.

### What should be done in the future
- N/A

### Code review instructions
- `diff <(sed -n '/^static uint32_t freq/,$p' imports/one-machine-many-targets/book/lib/apu/apu.c) <(sed -n '/^static uint32_t freq/,$p' runtime/gb_apu.c)`
  shows the fork's changes.
- `ttmp/.../scripts/03-v1-fork-vs-js.sh 10000`.

### Technical details
- Trace lines: `P first_seq`, `W T addr v`, `D T`, `R T addr v`, `F T n`; `.s16` is the frames' samples in order.

## Step 4: The unit in the runtime; V2 against the book's JS unit; frame hashes unchanged

The hooks went into `io_read`, `io_write` (sound registers and DIV), `gb_reset` and the end of `gb_run_frame` (and its
copy `gbx_run_frame` in `hir/gbx.c`); `g->apu[]` is gone and `gb_apu snd` is the last field of `gb_t`. The host got
`--sound on|off`, `--wav`, `--sound-hash`, `--sound-trace`. Then the two checks that matter: the interpreter's frame
hashes against the reference lists (identical, sound on and off), and V2, our runtime's trace replayed through the
book's JS unit (identical).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 2(b): integration in all engines, the GBRV-004 §6 gate, re-baselining if hashes
change.
**Inferred user intent:** Sound without breaking anything the earlier tickets proved.
**Commit (code):** (below, after the gate)

### What I did
- Edits by a script file (`/tmp/claude-1000/s/143966256292/scratchpad/edit_runtime.py`, `edit_host.py`): `gb.h`,
  `gb_core.c`, `gb_run.c`, `hir/gbx.c`, `Makefile`, `firmware/main/CMakeLists.txt`, `host/main.c`.
- Added `runtime/gb_apu.c` to the source lists of GBRV-002 script 21 and GBRV-004 scripts 03, 15, 26.
- `scripts/04-apu-replay.js PREFIX`: replays our host's `--sound-trace` through `lib/gb/apu.js`, its first step set
  from the trace's `P` line.
- `make -s cpu-test`: "cpu-test: PASS" (1,462,272 vectors, both builds).

### Why
- §5.3 of the design doc: a real unit could change what games read.

### What worked
- Interpreter frame hashes, 8,000 frames, `--sound on` and `--sound off`, against `build/hir/ref/GAME-interp.txt`:
  identical for all three games.
- V2, 8,000 frames: SML 4,387,619 samples, 6,046 writes; Metroid II 4,388,512 samples, 10,715 writes, 214 reads;
  SML2 4,387,060 samples, 18,129 writes: all `"result":"identical"`; the trace's `P` line is `P 5172`.

### What didn't work
- The worktree guard refused a long inline `python3 - <<EOF` edit ("this command is too complex to verify that it
  stays inside the worktree"); I moved the edit into a script file and ran it.
- `host/main.c:119: error: redefinition of 'put32'`: the PNG writer has a big-endian `put32`; mine is `put32le`.
- My sed adding `gb_apu` to GBRV-002 script 21 appended a `# comment` to a one-line `for ...; do cc ...; done`,
  commenting out the loop body; caught on inspection and fixed before running it.

### What I learned
- Frame hashes did not change: no game reads NR52 in this input, and Metroid II's NR51 reads return what it wrote.
  So the reference lists stay valid; no re-baselining is needed for this input.

### What was tricky to build
- `gb_t`'s layout: the old `apu[0x30]` sat before `prog`, `lcache`, `stats`; removing it moves `stats.region_blocks`,
  which `hir/ours/gbt.js` bakes into `ours` modules with `_Static_assert`s. The modules must be regenerated (their
  scripts do).

### What warrants a second pair of eyes
- `host/main.c` `sound_frame`: the trace's `F` time is `g->cyc` after `gb_run_frame`, the same time the runtime ran
  the unit to.

### What should be done in the future
- N/A

### Code review instructions
- `runtime/gb_core.c` (search `gb_apu_`), `runtime/gb_run.c` end of `gb_run_frame`, `hir/gbx.c` end of
  `gbx_run_frame`, `runtime/gb.h` end of `struct gb`.

### Technical details
- Host listening: `build/host/gbrv-host ROM --frames 1800 --keys K --wav out.wav` (gain 32 by default).

## Step 5: The GBRV-004 gate on the host, every engine; V6 (every engine makes the same samples)

Short form: a routine validation with no surprise. With the unit in the runtime, every check of the GBRV-004 §6 gate
gives what it gave before, and every host engine makes the same samples as the interpreter.

### Evidence and commits
- `make -s cpu-test`: "cpu-test: PASS".
- `tools/recompile-game.sh GAME` x3 (`build/snd/gate-recompile.log`): lockstep 163,512 / 182,408 / 238,730 blocks,
  `"lockstep_fail":0`; "equivalence: IDENTICAL over 8000 frames" for SML, Metroid II, SML2.
- GBRV-002 `scripts/19-hash-lists.sh check build/hir/ref`: all six lists "identical", exit 0.
- GBRV-004 `scripts/15-ours-host-build.sh GAME --keep-c` x3, then `scripts/16-ours-check.sh` (`build/snd/gate-ours.log`):
  compiled and interp "identical (8000 frames)" for all three games, lockstep 0 failures. The modules were
  regenerated for the new `gb_t` layout (their offsets moved with `g->apu[]` gone).
- `scripts/05-v6-engines-sound.sh 8000`: gcc and oursc "samples identical; frames = interp" on all three games;
  the interpreter's per-frame sample lists saved as `build/snd/ref/GAME-sound.txt` (last chained hashes: SML
  0df5d38d, Metroid II ad6a8e9b, SML2 94d707f5). `bookc` (the book's Host IR on the host) had no binary yet: being
  generated (Step 8).
- Commit: see Step 7.

### Noteworthy decisions or failures
- `gb_apu_hash` now takes a seed (`GB_APU_HASH0` to start), so the host and the board can print a chained hash of
  every sample so far beside each frame's own; a sparse print on the board then still covers every sample.
- The host WAV gets a one-pole DC blocker (0.998, about 10 Hz): the unit's silent DACs sit at -15 each, so the raw
  level is a large negative offset (mean -9,000 to -12,000 at gain 32) that clicks at start and stop. Only the WAV;
  hashes and the board are untouched (the P4's PDM path has its own high-pass). 40 s WAVs of the three games are in
  `build/snd/wav/` (not committed).

### Remaining requirements and next action
- The firmware (Step 6) and the board (Step 7).

## Step 6: The firmware driver: I2S0 PDM on GPIO23/22, audio-clock pacing, `sound`/`volume`, F10, status bar

I wrote `firmware/main/sound.{c,h}` as designed (§7): I2S0 PDM TX in two-line DAC mode, APLL clock, `fs = 480`, 6 DMA
buffers of 256 samples, `auto_clear`, `on_sent` and `on_send_q_ovf` counters. `app_main.c` hands each frame's samples
to it; with sound on (and no turbo) the write blocks while the DMA is full and the `esp_timer` pacing is skipped.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 2(c): a P4 sound driver, console commands, a key, the status bar, `#SND` lines.
**Inferred user intent:** Hear the games on the PicoCalc, with a switch and a volume.
**Commit (code):** see Step 7

### What I did
- `sound.c`: `sound_init` (I2S0 master, `I2S_CLK_SRC_APLL`, fp 960 / fs 480, bclk_div 13, slot
  `I2S_PDM_TX_SLOT_DAC_DEFAULT_CONFIG(16BIT, STEREO)`, `dout` GPIO23, `dout2` GPIO22, no clock pin), `sound_play`
  (scale by 4 x volume, `i2s_channel_write` with 200 ms or 0 timeout), `sound_tone`, statistics.
- `app_main.c`: `sound_init` in `app_main` (on by default if it works); `apply_sound` sets `G.snd.mute`;
  `load_game` restores the mute after `gb_init` zeroes the machine; the emu loop takes the samples after
  `offer_frame` and, with sound on, plays them waiting and skips the timer pacing; `run` plays without waiting and,
  with `sound hash on`, prints `#SND frame hash chained n`; its summary gets `"sound"` and `"scum"`; commands
  `sound [on|off]`, `sound tone [HZ] [MS]`, `sound hash on|off`, `sound clear`, `volume 0-16`; the bottom bar's right
  side shows `SND 8` / `SND OFF` (the LCD rate moved to the help page); the help page lists F10.
- `kbd.c`/`kbd.h`: F10 (0x90, the keyboard firmware's `KEY_F10`, `keyboard.h:59`) -> `KBD_CMD_SOUND`.
- `CMakeLists.txt`: `sound.c`, `esp_driver_i2s`, `${RT}/gb_apu.c`.
- `tools/fw-build.sh`: built 3,906,000 bytes; partition table sha256 72721dc3... identical to the main tree's.

### Why
- Audio-clock pacing plays every sample once with no resampling and no second clock to drift against.

### What worked
- The second build.

### What didn't work
- First build: `app_main.c:91:3: error: 'status_dirty' undeclared (first use in this function)`: my `apply_sound`
  was inserted above the status-bar declarations; moved below them.

### What I learned
- N/A

### What was tricky to build
- `gb_init` does `memset(g, 0, sizeof *g)`, so the unit's `mute` (kept across `gb_reset` by `power_up`) is lost on
  every `load_game`; the firmware sets it again from the driver's state.

### What warrants a second pair of eyes
- The emu loop's `continue` after a waiting `sound_play` skips the timer pacing and resets `deadline`; turning sound
  off resumes timer pacing from "now".

### What should be done in the future
- N/A

### Code review instructions
- `firmware/main/sound.c`; `app_main.c` (search `GBRV-005`, `sound_`).

### Technical details
- DMA: 6 x 256 x 4 bytes = 6 KB internal; `gb_t` is now 112,336 bytes (boot log); internal heap free 179,803 bytes.

## Step 7: Board session — rate, V7 (board = host, samples included), V8 (cost); I wedged the keyboard

Session 12:51-12:56 under the lease (`tools/board-lock.sh acquire sound` ... `release sound`). The driver came up, the
DMA plays exactly 32,768 samples a second, every frame and sample hash on the board equals the host's, and sound costs
58-121 us a frame. But the keyboard controller stopped answering, most likely because of my own reset: the PicoCalc
needs a power cycle by the user.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 2(c) on the board, and task 3's lease rules.
**Inferred user intent:** Proof on the chip, and its cost.
**Commit (code):** see the commit after this step

### What I did
- `python3 -I tools/gbrv.py flash build/fw/gbrv-p4.bin` (app only, via `hold`): "Hash of data verified."
- `python3 -I tools/gbrv.py reset 7` to read the boot log: `I (2118) sound: I2S0 PDM TX: 32768 Hz from the APLL, L
  GPIO23 R GPIO22, 6 x 256 samples`, then `W (2744) kbd: keyboard controller not answering; recovery 1`.
- `sound clear`, 10 s, `sound`: `"accepted":341794,"sent":1335,"played_hz":32768.0,"underruns":0`.
- V7, `scripts/06-board-sound.py check GAME 3000 50 MODE`: SML compiled, Metroid II compiled, SML2 compiled, SML2
  interp: each "60 frame hashes, 0 differ; 60 sample hashes (chained over all 1,644,546 / 1,645,387 / 1,643,935
  samples), 0 differ".
- V8, `scripts/06-board-sound.py bench metroid2,sml,sml2 3000 none,pie compiled,interp` (`build/snd/board-bench.txt`).
- `sound tone 440 1500`; `game sml`, `press start 5`, `sound clear`, 20 s, `sound`: `"played_hz":32768.0,
  "underruns":0,"dropped":0,"write_us_max":22755`; `stats`: `"fps":59.73 "emu_us":650 "load":0.039`.

### Why
- V7/V8 of the design doc; the rate check confirms §7.2's clock reasoning.

### What worked
- V8, us per frame (sound off -> on), the frames identical in every pair:

  | game | renderer | compiled | interp |
  |---|---|---|---|
  | Metroid II | none | 227.5 -> 286.0 (+58.5) | 853.1 -> 912.4 (+59.3) |
  | Metroid II | pie | 671.5 -> 731.4 (+59.9) | 1298.8 -> 1359.4 (+60.6) |
  | SML | none | 202.4 -> 280.3 (+77.9) | 644.3 -> 724.0 (+79.7) |
  | SML | pie | 557.4 -> 636.4 (+79.0) | 998.4 -> 1078.8 (+80.4) |
  | SML2 | none | 270.2 -> 389.1 (+118.9) | 1071.8 -> 1192.3 (+120.5) |
  | SML2 | pie | 629.2 -> 749.4 (+120.2) | 1429.8 -> 1550.3 (+120.5) |

  Sound costs 0.35-0.72% of a 16.74 ms frame, the same whatever the engine and the renderer.

### What didn't work
- **The keyboard wedged.** From the boot after my `gbrv.py reset` on, `kbd: keyboard controller not answering;
  recovery N` every 4 s (N = 11 at 12:53), `"kbd":0` in `stats`. GBRV-001's diary (`log/01-diary.md:314`) records that
  a reset during keyboard polling wedges the controller; `gbrv.py reset` pulses EN without sending `hold` first. I did
  not check the keyboard after the flash (which does send `hold`), so I cannot exclude that it was already wedged,
  but my reset is the likely cause. Per AGENTS.md the user must power-cycle the PicoCalc. I finished the console-only
  checks (V7, V8; they do not use the keyboard) in the same 5-minute session, then released the lease.
- The first loop of three V7 checks printed only traceback fragments (my `tail -2 | head -1` cut the message); rerun
  one by one they passed. They ran while the background `ours` gate was rebuilding `build/host/gbrv-host-*`.

### What I learned
- The APLL clock reasoning was right: `played_hz` 32,768.0, measured from the DMA's finished buffers.
- With audio pacing the game runs at 59.73 frames a second (32,768 / 548.6), the DMG's own rate.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Whether the PDM stream actually reaches the speakers: nobody can hear it but the user (see the report).

### What should be done in the future
- `tools/gbrv.py reset` should send `hold` before pulsing EN (not changed here: a tools change for the main agent).

### Code review instructions
- `ttmp/.../scripts/06-board-sound.py`.

### Technical details
- Lease: acquired 12:51:29, released 12:56:32.

## Step 8: The book's engine on the host; what sound costs in host instructions

Two loose ends on the host. The book's Host IR engine (`bookc`, GBRV-002 Phase B) also makes the interpreter's
samples. And the host instruction counts that GBRV-004 uses as its CPU-only metric move with this change: I measured
by how much, against a binary of this branch's parent built from the same generated regions, and found that my own
host code computed the chained sample hash on every frame (as costly as the samples); it now does so only with
`--sound-hash`.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Complete V6 for every engine the host can run; record the cost.
**Inferred user intent:** No engine left unchecked; numbers others can compare against.
**Commit (code):** b9dc35c — "Host: the chained sample hash only with --sound-hash (it cost as much as making the
samples)"

### What I did
- `node hir/build.js --rom SML --name sml --flat` then GBRV-002 `scripts/21-hir-host-build.sh sml` (O2 204,485
  instructions of Host IR, 19.7 MB of C, built at -O1 in 25 s); `scripts/05-v6-engines-sound.sh 8000 sml`.
- GBRV-002 `scripts/03-instr-count.sh GAME 3000 --renderer none [--sound off]`; baseline: `git archive` of 220b0dc's
  `runtime host` into the scratchpad, built with this branch's `build/games/GAME/gen` and counted the same way.
- `valgrind --tool=callgrind` on SML (3,000 frames), `callgrind_annotate --auto=yes`.

### Why
- The Stage 2/3 agents compare host instruction counts; after the merge their baseline moves.

### What worked
- `sml bookc: samples identical; frames = interp` (`{"gbx":{"slices":135095,...}}`).
- Counts (x86 instructions per frame): before 42,052 / 58,300 / 84,839; `--sound off` 47,804 / 61,261 / 88,511;
  `--sound on` 70,265 / 73,710 / 122,866 (SML / Metroid II / SML2). The 220b0dc binaries give exactly the main
  tree's `build/track-a/main-merged.txt` numbers.

### What didn't work
- First counts with sound on were 90,561 / 94,016 / 143,154: `sound_frame` chained `gb_apu_hash` over every frame's
  2,196 bytes whether or not `--sound-hash` was given. Fixed (b9dc35c).
- A `git show` loop and a `git archive | tar` were refused by the worktree guard as too complex; `git archive -o FILE`
  alone, then `tar` in a separate command, worked.
- My first commit message for b9dc35c claimed the WAV DC blocker, which was already in f62bd8b; I amended the
  message (my own, unpushed commit).

### What I learned
- In SML the noise channel often has a period below 128 T-cycles, so stage 4 adds it one sample at a time; the hottest
  line is `x4 = JUMP_LO[x4 & 255] ^ JUMP_HI[x4 >> 8]` (7.4 M of 82.9 M instructions in the unit over 3,000 frames).
  Muted, `clocks_to` still steps the LFSR 14 clocks at a time (about 70 jumps a span for a period of 8), which is
  most of the 3-6k instructions a frame of `--sound off`.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Whether the muted upkeep (3-6k host instructions a frame) matters to GBRV-004's comparisons; a lazy LFSR for the
  muted case would remove most of it.

### What should be done in the future
- Optional: a cheaper `lfsr_clocks` for long runs (a jump table by powers of two), which would help both mute and the
  spans' `clocks_to`.

### Code review instructions
- `ttmp/.../scripts/05-v6-engines-sound.sh`; design doc §13.4.

### Technical details
- Callgrind: `catch_up` inclusive 82,927,298 of 210,774,134 instructions for 3,000 SML frames with sound on.

## Step 9: Results section, upload, report

Short form: the guide's §5.3 got its outcome, §7.4 the controls as built, and a new §13 with every number of
Steps 3-8; uploaded as a new document; tasks and changelog updated with docmgr.

### Evidence and commits
- `remarquee upload bundle ... --name "GBRV-005 Sound intern guide with results" --remote-dir /ai/2026/12/04/GBRV-005`:
  "OK: uploaded GBRV-005 Sound intern guide with results.pdf -> /ai/2026/12/04/GBRV-005".
- `docmgr task add/check` (9 done, 2 open: the user's listening, and the book/ours engines on the board, whose images
  this branch did not build); `docmgr changelog update` x2; `index.md` overview.

### Noteworthy decisions or failures
- No re-baselining: the reference lists are still right after the change (§13.2).

### Remaining requirements and next action
- The user power-cycles the PicoCalc (wedged keyboard) and listens (design doc §13.6; the report's steps).
- The main agent merges this branch; the `ours` modules are regenerated for the new `gb_t` layout by their scripts.
