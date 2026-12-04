---
Title: Design
Ticket: GBRV-008
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Why sound costs 58-121 us a frame on the emulator core when the book counts about 13,500 instructions (about 40 us), and the levers to cut it: attribute first, then synthesis on core 0 from a write log, frame-end batching, a muted fast path, the unit in internal RAM, a cheaper output path."
LastUpdated: 2026-12-04T15:46:53.954598813-05:00
WhatFor: "Planning and tracking the sound cost work"
WhenToUse: "Before changing the sound unit, its integration or the driver"
---

# Design: the cost of sound

## 1. The gap

On the board, sound with output on costs 58-121 µs per frame on the emulator core. These are GBRV-004 Stage 2
benches, gcc engine, same firmware, CPU only:

| Game | sound off | sound on | difference |
|---|---|---|---|
| SML | 202.6 | 280.2 | 77.6 |
| Metroid II | 227.8 | 286.1 | 58.3 |
| SML2 | 270.6 | 390.0 | 119.4 |

- **The book's count is lower.** Its tuned C unit (`lib/apu/apu.c`, stage 4 "noise") needs about 24 RV32 instructions
  a sample, about 13,500 a frame (book chapter 14 §14.6), which is roughly 40 µs at 360 MHz. So we pay 1.5-3x more than
  its count suggests.
- **Muted sound still costs.** "Sound off" is about 14 µs dearer than before the sound unit existed (gcc SML 188.3 µs
  before GBRV-005, 202.6 after), because the unit keeps its state current while muted.
- **The spread across games** (58 to 119 µs) suggests a part that grows with sound activity: writes per frame, spans
  cut short by writes.

This analysis was pasted by the user into the conversation (GBRV-008 log/01 Step 1) and is the basis of this design.

## 2. What the code does today (checked)

- **The stage.** `runtime/gb_apu.c` compiles stage 4 (`GB_APU_STAGE` defaults to 4; neither `Makefile` nor
  `firmware/main/CMakeLists.txt` overrides it), so the final stage is in use. Lever 3 of the analysis holds, with one
  exception: the volume is applied separately in the driver.
- **When the unit runs.** It is a lazy device brought up to date (synthesizing the samples up to that time) at:
  - every sound-register write (`gb_apu_write`);
  - every DIV write (`gb_apu_div`);
  - every sound-register read (`gb_apu_read`);
  - frame end (`gb_apu_run` from `gb_run_frame`).

  Synthesis is therefore interleaved with emulation in the caches.
- **The driver** (`firmware/main/sound.c sound_play`), on the emulator core after each frame:
  - converts each sample word into two int16 values multiplied by the volume (`4 * volume`) into a static buffer;
  - calls `i2s_channel_write`, which copies the samples into the DMA buffers (6 x 256 stereo samples, internal RAM).
- **Bench runs do not wait on the audio clock.** The `run` command calls `sound_play(..., wait = 0)`: what has no room
  is dropped. The 22.9 ms worst write time is from paced play, where blocking is how the audio clock paces the
  emulator; it is not a cost.

## 3. Levers, the biggest first

1. **Synthesis on core 0, from a log.**
   - The emulator core only logs each sound-register and DIV write as (time, address, value), as the book's compiled
     machine does: about 109 instructions per frame in the book.
   - Core 0, which mostly drives the LCD, turns the log into samples and feeds the driver.
   - NR52 reads still need the channels' status. Answer them from a state machine that the emulator core keeps without
     synthesis (§3.5), or flush the log to core 0 first. The book flushes it, and reads are rare: 16 in 600 frames.
   - **Price:** a lock-free hand-off between the cores (a ring of logs, one per frame) and up to one frame of extra
     latency.
2. **Batch at frame end.** Replay a frame's writes in one pass instead of catching up at every access, so the
   synthesis loop and its tables stay in the caches. This helps even on one core, and lever 1 gets it for free.
3. **The stage and the mixer** (checked, §2). Fold the volume into the unit's level tables, so the driver's per-sample
   multiply goes away, and the samples are written directly in the driver's format.
4. **The unit in internal RAM.** Place the synthesis loop (`IRAM_ATTR`) and the unit's state in internal RAM, if the
   attribution shows instruction or data misses there. The core-0 variant has its own caches.
5. **Muted means almost nothing.** When sound is off, do no synthesis and bring the unit's state up to date only when a
   game reads a sound register. A write still updates registers and the triggers' bookkeeping, but the length counters,
   envelopes and sweep advance lazily by whole sequencer steps. Target: most of the 14 µs.
6. **A cheap output path.**
   - Write samples straight into the DMA buffers (`i2s_channel_write` copies them; use the driver's preload, or a ring
     the DMA reads).
   - Size the buffers to absorb a frame plus jitter.
   - Never let the bench measure waiting (already true, §2).

## 4. First step: attribute before changing anything

Split the 58-121 µs into synthesis (catch-up at accesses and at frame end), the driver's conversion, the driver's copy,
and anything else. Three tools:

1. **Host, x86 proxy.** Callgrind on `build/host/gbrv-host-GAME` with sound on and off: inclusive cost of
   `gb_apu_write`, `gb_apu_div`, `gb_apu_read`, `gb_apu_run` and `gb_apu_take`, per frame, for all three games, plus
   the count of writes per frame.
2. **The cost model** (GBRV-003, `costmodel/`, parameters p4-v1). It runs the firmware ELF and attributes cycles per
   function. It reads 8-9% low with sound, but its split should point the right way.
3. **The board.** Bench three firmware modes: sound off; synthesis on with the driver bypassed (samples made and
   dropped); and sound on. The difference between the last two is the driver. The `#PERF` counters (cycles,
   instructions, L1/L2 hits and misses) for each.

Decision rule: if synthesis is most of it and the driver little, lever 1 alone (with 2 and 3) gets the emulator core
close to the book. If the driver is a large share, lever 6 first.

## 5. Acceptance

- **Samples unchanged.** The unit's samples stay identical to the book's JS unit: GBRV-005's host checks, its sample
  hash lists, and board against host.
- **Frames unchanged.** Frame hash lists are unchanged for all engines and games.
- **Board:** the emulator core's cost of sound with output on is within 10 µs of sound off for all three games (with
  lever 1), and sound off is within 3 µs of no sound unit at all (lever 5).
- **Ears:** no new underruns in 20 minutes of play (the driver's counter), and the user hears no change.

## 6. Phases

| Phase | Content | Estimate |
|---|---|---|
| 1 | attribution: host callgrind, cost model, board modes | half a day |
| 2 | levers 2 + 3: frame-end batching, volume in the tables, direct format | half a day to 1 day |
| 3 | lever 1: write log on core 1, synthesis on core 0, NR52 reads | 1-2 days |
| 4 | lever 5: muted fast path | half a day |
| 5 | levers 4 + 6 as the attribution warrants | half a day each |

## 7. References

- `runtime/gb_apu.c`, `runtime/gb_apu.h`, `runtime/gb_core.c` (sound hooks), `runtime/gb_run.c` (frame end),
  `firmware/main/sound.c`, `firmware/main/app_main.c` (`run`, `sound` commands).
- GBRV-005 design-doc/01 and log/02; book chapter 14 (`imports/one-machine-many-targets/book/chapters/14-sound.md`
  §14.3-14.6); `lib/hir/devices.js` (the book's write log).
- GBRV-003 design-doc §13 (the cost model, its limits).

## 8. Phase 1 results: attribution

**Host** (x86 proxy; `scripts/01-host-sound-attribution.sh`; callgrind, 3,000 bench frames, compiled, renderer none).
Instructions per frame:

| | SML | Metroid II | SML2 |
|---|---|---|---|
| frame-end synthesis, `gb_apu_run` from `gb_run_frame` | 25,419 | 12,279 | 32,957 |
| catch-up at sound-register writes, `gb_apu_write` (writes per frame) | 2,298 (1.1) | 2,579 (1.9) | 4,511 (2.3) |
| muted instead: frame end + writes | 4,818 + 438 | 1,757 + 652 | 2,099 + 1,016 |
| whole run, sound on / off | 70,258 / 47,797 | 73,693 / 61,244 | 122,854 / 88,500 |

**Board** (`scripts/02-board-sound-modes.py`; gcc engine, 3,000 bench frames, renderer none). µs per frame, with the
P4's `#PERF` counters per frame:

| | off (state only) | synth (samples, no driver) | on | synthesis | driver |
|---|---|---|---|---|---|
| SML | 202.8 (50,592 instr) | 260.5 (67,302) | 280.4 (73,120) | +57.7 µs, +16,710 instr | +19.9 µs, +5,818 instr |
| Metroid II | 228.2 (55,796) | 266.5 (66,089) | 286.8 (71,911) | +38.3, +10,293 | +20.3, +5,822 |
| SML2 | 270.5 (71,007) | 369.1 (100,693) | 389.3 (106,535) | +98.6, +29,686 | +20.2, +5,842 |

How to read it:
- **Synthesis is the bulk** and is already at frame end. Games write sound registers only 1-2 times a frame, so
  per-access catch-up is small, and lever 2 (frame-end batching) alone would gain little.
- **Synthesis costs 19 (Metroid II), 30 (SML) and 54 (SML2) RV32 instructions per sample**, for about 549 samples a
  frame. The book's 24 is its own test tune; our games keep the channels busier.
- **The driver is a constant 20 µs:** 10.6 instructions per sample for the volume multiply, the int16 split and
  `i2s_channel_write`'s copy.
- **It is instructions, not misses.** The added cycles per added instruction are about 1.24. L1 I-misses rise by 600-1,900
  per frame and L2 misses by 40-140: small at 12-160 cycles each.
  *Correction (main agent, after GBRV-007 item 3, design doc §3.1 there):* the P4's cache "miss" counters count stall
  cycles, not misses, and they saturate at 2^32 instead of wrapping. The 600-1,900 and 40-140 above are cycles per
  frame, not misses. That makes cache effects even smaller than stated, so the conclusion (instructions, not misses)
  stands. The firmware now clears the counters before each run.
- **Muted state-keeping costs about 14 µs** against the runtime before the sound unit (SML gcc 188.3 µs).

**Decision** (§4's rule). Synthesis is most of it and the driver is a constant 20 µs. Lever 1 takes both off the
emulator core: synthesis and the driver move to core 0, and the emulator core only logs. Lever 5 then removes most of
what stays (the muted unit kept for register reads). Making synthesis itself cheaper per sample (SML2: 54 instructions
per sample) and folding the volume into the tables (lever 3) remain worthwhile for total CPU, but not for the emulator
core.

The firmware gained `sound synth` for this measurement: the unit makes samples while the driver is off.

## 9. Implementation design: levers 1 and 5 (phases 3-4)

Written before the code (log/02, Step 2). Two units exist from now on: the **access unit** on core 1, which answers the
game's reads and logs what it is told, and the **sound unit** on core 0, which replays the log and makes the samples.

### 9.1 The log

Every call the access unit receives that moves sound time is appended as an 8-byte event `{cyc, op, v}`, `cyc` being
the runtime's time as the call received it:

| op | event | replayed as |
|---|---|---|
| 0x00-0x2f | write of `v` to 0xFF10 + op | `gb_apu_write` |
| `DIV` | DIV written | `gb_apu_div` |
| `READ` | NR52 read (the only read that catches the unit up) | `gb_apu_read(0xFF26)` |
| `RUN` | frame end; `v` = what to do with the frame's samples | `gb_apu_run`, then take the samples |
| `RESET` | the machine was reset; `cyc` = the first frame-sequencer step | `gb_apu_reset` |
| `MUTE` | from here on the sound unit makes samples (`v` = 0) or only keeps its state (`v` = 1) | `a->mute = v` |

`runtime/gb_apu.c` appends the first four itself (`gb_apu_write`, `gb_apu_div`, `gb_apu_read` of NR52, `gb_apu_run`)
when the unit has a log attached (`a->log`); the application appends `RESET` and `MUTE`. The log is portable: a pair
of pointers (`p`, `end`) into room the owner provides and a callback that hands a full stretch over and provides new
room. `gb_apu_apply(a, ev)` replays one event. **The replayed unit receives exactly the calls, with exactly the times,
that the logging unit received**, so its samples are today's samples: no reasoning about laziness is needed for that.
(Only NR52 reads are logged among reads; other reads do not touch the unit's time.)

### 9.2 The access unit (lever 5)

A new mode `GB_APU_LAZY` (`a->mute = 2`). It keeps what reads can see: the registers, the channels' `on` flags, the
length counters, the sweep and the envelopes, all of which change only at accesses and frame-sequencer steps. It keeps
no timers (`next`, `pos`, the noise register, the wave buffer): they only shape samples. So:

- catching up to T is running the frame sequencer's steps before T (`sequence`), no spans;
- a frame end does nothing, except a catch-up when the sequencer is more than 32 steps behind (so that no single access
  pays for minutes of steps) and the rebase near 2^30 (as today);
- per write: the steps since the last access, the register bookkeeping and triggers, and the log append.

The muted mode of today (`a->mute = 1`, timers clocked) stays for the sound unit when sound is off. The claim that the
lazy unit reads the same values as the full one is checked on the host for every read (§9.6).

### 9.3 The ring

Core 1 writes events straight into a slot of a ring in internal RAM: 8 slots of 127 events (8 KB), single producer
(core 1), single consumer (core 0). Counters: slots published and consumed, frames published and finished, each written
by one side (release) and read by the other (acquire). The P4 has one L1 data cache for both cores, so ordering is all
the ring needs. A frame normally fills part of one slot (1-3 writes and a `RUN`); at frame end the slot is published
even if not full; a slot that fills mid-frame is published as it is and the frame goes on in the next slot.

### 9.4 Core 0's task, pacing and wake-ups

The `snd` task, pinned to core 0 at priority 6 (above kbd 5, lcd 4, console 3, the P4 compiler 2), takes published
slots in order and replays them into the sound unit (internal RAM). At each `RUN`: the frame's samples are hashed if
asked (`#SND` lines are printed by core 0), handed to `sound_play` (waiting or not, as the frame says) or dropped
(`sound synth`), and the frame counts as finished.

- **Pacing stays audio-driven.** After publishing a paced frame (sound on, not turbo), core 1 waits until at most one
  frame is in flight (the one core 0 is writing): core 0's `i2s_channel_write` blocks on the audio clock, and core 1
  waits on core 0. That adds at most one frame (16.7 ms) of latency to today's 47 ms of DMA buffers.
- **Unpaced runs** (`run`, turbo, sound off) wait only when the ring is full, which the bench reports (count and µs).
- **Wake-ups.** Core 0 sleeps on a task notification with a 2 ms timeout when the ring is empty; core 1 notifies it
  only if it sleeps and the frame is paced, or half the ring is in flight, or core 1 itself waits. Core 0 notifies
  core 1 only when core 1 waits. Both use the flag-then-fence-then-check order so no wake-up is lost.

### 9.5 Failure modes and commands

- **Ring full:** core 1 blocks until core 0 frees a slot; events are never dropped, so samples stay identical.
- **Sound off / on / synth mid-run:** a `MUTE` event in the stream; the sound unit stays muted in today's muted mode
  while off, so turning it on resumes with the state an always-on unit would have, as today. The driver is enabled or
  disabled only after core 1 has drained the ring (core 0 idle), so core 0 is never inside `i2s_channel_write` then.
- **Game switch, reset, `run`:** `gb_init` clears the access unit (its log pointer too); `load_game` attaches the log
  again and appends `RESET`. Core 0 plays the old game's frames still in flight, then resets its unit, its frame count
  and its chained hash.
- **`sound tone`:** drains first, then writes to the driver from core 1 as before.
- **`sound path 1`** (A/B and fallback): the old path, synthesis on core 1. Switching drains the ring and copies the
  full unit's state across (core 0's unit into the access unit, or the reverse), so no sample is lost or changed.
- **Engines:** the book engine (`hir/gbx.c`) and the step mode call `gb_apu_run` like `gb_run_frame`: same `RUN`.
- **Host `--lockstep`:** the copy of the machine gets no log (its accesses are replays of the real ones).

### 9.6 Checks

- **Host:** `--sound-split` runs the access unit lazy with a log and replays it into a second unit at frame end, as
  core 0 does; its `--sound-hash` lists must equal today's (GBRV-005 script 05's references). `--sound-split-check`
  also replays the log up to every read and compares the value the lazy unit returned with the full unit's.
- **Board:** `#SND` from core 0 against the host (GBRV-005 script 06), frame hash lists (GBRV-002 script 24), the modes
  bench with core 0's own time per frame, and a 10-minute paced play test reading sound.c's underrun counter.

## 10. Results: levers 1 and 5 (phases 3-4)

Built as §9 describes, with two changes found on the board (log/02 Steps 4-5): the LAZY unit's catch-up takes its
sequencer steps in one pass without the envelopes (`seq_lazy`), and unpaced frames go to core 0 a slot at a time
(about 40 frames) while paced frames still go one by one. Branch `worktree-agent-af627e691d7a8711f`.

**The emulator core** (board, gcc engine, 3,000 bench frames, renderer none, µs per frame; `scripts/04`; "before" is
`sound path 1`, the old path, on the same firmware, and agrees with §8 within 2 µs):

| | no unit | off | synth | on | before: off | before: synth | before: on |
|---|---|---|---|---|---|---|---|
| SML | 189.0 | 190.6 | 191.1 | 191.5 | 205.0 | 259.9 | 280.1 |
| Metroid II | 218.0 | 220.2 | 220.5 | 220.8 | 227.6 | 265.0 | 285.3 |
| SML2 | 258.4 | 260.9 | 261.5 | 261.9 | 270.3 | 369.8 | 390.1 |

- Sound on costs the emulator core 0.6-1.0 µs over sound off (target 10; before 58-120) and 2.5-3.5 µs over no unit.
- Muted, the emulator core is 1.6-2.5 µs above no unit (target 3; before 9.6-16). The rest is the LAZY unit's frame
  sequencer and register bookkeeping (host: 221-295 x86 instructions a frame, `scripts/05`) and the log appends.
- Core 1 never waited on core 0 during these runs (the one wait per run is the drain after the timing).

**Core 0** (the same runs, its own cycle counter, µs per frame):

| | unit muted | unit with samples | conversion | copy (`i2s_channel_write`) | total with sound on |
|---|---|---|---|---|---|
| SML | 14.4 | 67.7 (21,036 instructions) | 14.1 | 4.0 | 85.8 |
| Metroid II | 7.8 | 42.7 (12,664) | 14.1 | 4.1 | 60.9 |
| SML2 | 9.8 | 106.4 (32,655) | 14.2 | 4.2 | 124.8 |

In paced play core 0's sound work is 0.4-0.7 % of the core (unit + conversion over wall time, `#CORE0LOAD`).

**Samples identical.** Host (`scripts/03`, 8,000 frames, three games, compiled and interpreted, slots of 127 and of 1
event, and with a rebase every 2^20 T-cycles): every sample hash list equals the list made before the change; the
lazy unit read the same value as the full unit at every read (Metroid II: 214) and at every frame end for all 48
registers and its whole kept state. Board: GBRV-005 `scripts/06 check` with the samples from core 0, 60 checkpoints
per game, chained over ~1.64 M samples each: 0 differ for all three games.

**Frames identical.** Host: GBRV-004 `scripts/40-track-a-gate.sh` (cpu-test PASS; lockstep 0 failures; 8,000-frame
lists compiled and interpreted identical for all three games). Board: GBRV-002 `scripts/24` (gcc, compiled, 8,000
frames): 0 differ for all three games.

**Play test** (`scripts/06`, paced, sound on, renderer pie): SML2 610 s, SML 122 s, Metroid II 122 s: 0 underruns,
32,768.0 samples/s played, 59.7 frames/s. Afterwards `sound off/on/synth`, `sound path 1/0`, `sound tone` and a game
switch during play: no stall, playback clean, 0 underruns over the next 16 s.

**Not done, and why.**
- Levers 3 and 6 (volume in the levels, samples straight into the DMA buffers) would now save core 0 at most the 18 µs
  of conversion and copy a frame, 0.1 % of core 0 in play; folding the volume into the levels would also change the
  unit's samples, which the hash checks compare. Not worth it now.
- The per-sample synthesis cost is unchanged (SML2: 59 instructions a sample, Metroid II 23, SML 38), now on core 0;
  making it cheaper matters only for total CPU or if core 0 gets busier.
- Turbo with sound on sends samples to core 0 in batches, so most are dropped in bursts (they were dropped frame by
  frame before); hand PLAY frames over one at a time if turbo audio matters.
- `GBRV_P4JIT` builds compile and link with the core 0 task (`GBRV-004 scripts/56`); not run on the board.

## 11. Why our games cost more per sample than the book's 24 instructions

**Question** (user, after levers 1 and 5 moved synthesis to core 0): did we find out why sound cost so much more than the
book's version? Is our fork of the unit slower, or do our games work it harder?

**Method** (host only):
- **The build.** `scripts/07-apu-cost-replay.js` compiles the book's `lib/apu/apu.c` and our `runtime/gb_apu.c` the
  same way, with the book's own build (`tools/host/tiers.js`: clang -O2, RV32IM). Our unit sits behind a small wrapper
  with the book's entry points.
- **The run.** Both units run on the book's RV32 interpreter and get the same sound-register accesses at the same
  times from a trace; every sample is checked against the trace's samples. The output is RV32 instructions per sample,
  the stage-4 counters from a second, counting build, and with `APU_PROFILE=1` a per-function profile (`-g`,
  `llvm-addr2line -i`).
- **The inputs.**
  - The book's own test: the tune ROM and its key script, 600 frames (`scripts/08-tune-trace.js`, the same run as the
    book's `tools/apu/samples.js`).
  - Our three games: 3,000 frames of the bench input (`gbrv-host --sound-trace`).
- **The fast channels.** `scripts/09-fast-channels.js` replays each trace through the book's JS unit and records, every
  sequencer step, which channels are live and which are clocked faster than once per sample.
- **The linker.** The system clang has no `ld.lld`; the one from esp-clang
  (`~/.espressif/tools/esp-clang/15.0.0-23786128ae/esp-clang/bin/ld.lld`) is put on PATH through `build/gbrv008/bin`.

**Result 1: our unit is not slower.** On the same input it does exactly the same work (equal stage counters: spans,
runs, samples made one by one, sequencer steps) with 2-13% fewer instructions:

| Input (samples) | the book's `apu.c` | our `gb_apu.c` |
|---|---|---|
| the book's tune (330,467) | 24.42 | 22.75 |
| SML (1,644,546) | 42.63 | 36.90 |
| Metroid II (1,645,387) | 19.11 | 18.57 |
| SML2 (1,643,935) | 50.65 | 45.21 |

RV32 instructions per sample, clang -O2, RV32IM. The book's own number for its tune is 24.

**Result 2: the input decides, through one property.**
- Stages 3 and 4 fill a span with runs of equal samples. But a live channel whose timer clocks faster than once a
  sample (period under 128 T-cycles) sends the whole span through `each()`, one sample at a time.
- In our games that channel is the **noise channel at high clock rates**: periods of 8 and 16 T-cycles in SML (8-16
  clocks per sample), and mostly 112 in SML2.

| Input | time with a channel faster than a sample | which | samples made one by one | ours, instr/sample |
|---|---|---|---|---|
| Metroid II | 1.5% | noise, period 8 | 1.5% | 18.57 |
| the book's tune | 12.1% | noise, period 16 | 11.7% | 22.75 |
| SML2 | 46.7% | noise (112: 77%, 8: 14%, 32: 9%); pulse 1 at 64/124 2.7% | 46.7% | 45.21 |
| SML | 50.8% | noise (8: 61%, 16: 39%), whenever it plays | 50.2% | 36.90 |

**The profile** (ours, instructions per average sample; `various/apu-cost-profile.txt`):
- **SML:** `each` 19.7, `span` 13.2. So a sample made one by one costs about 39 more than one in a run.
- **SML2:** `span` 15.6, `each` 15.5, plus the noise helpers: `lfsr_jump` 6.8, `noise_run` 2.3, `lfsr_clocks` 1.4.
  Period 112 does not divide 128, so stage 4's two-table jump does not apply and each sample clocks the register one or
  two steps.
- **Metroid II:** `span` 11.9; `each` 0.6.

**The gap, reconciled.** The book's figure is about 13,500 instructions a frame. At one instruction per cycle and
360 MHz that is the "about 40 µs" of §1. Phase 1 measured three factors on the board (gcc build):

| Game | board synthesis, instr/frame (x book's 13,544) | cycles per instruction | synthesis | driver | total |
|---|---|---|---|---|---|
| Metroid II | 10,293 (0.76x) | 1.34 | 38.3 µs | 20.3 µs | 58.6 µs (1.6x) |
| SML | 16,710 (1.23x) | 1.24 | 57.7 µs | 19.9 µs | 77.6 µs (2.1x) |
| SML2 | 29,686 (2.19x) | 1.20 | 98.6 µs | 20.2 µs | 118.8 µs (3.2x) |

The ratio column is against the book's 13,544 at one instruction a cycle, 37.6 µs. Three factors make up the 1.5-3x:
1. **The games' noise:** 0.76-2.19x the instructions.
2. **Cycles per instruction:** 1.2-1.34, where the book's estimate assumed 1.
3. **The driver:** a constant 20 µs, which the book's unit does not have.

None of the three is a defect in our fork. Since §10, synthesis and the driver run on core 0, so none of this costs the
emulator core any more.

**A negative result.** With a noise period dividing 128, every sample after the first is exactly `kc` clocks on.
Replacing `each()`'s division `(s - n4) / p4` by that test left the instruction count unchanged on SML (36.90 to 36.93)
and raised it on SML2 (45.21 to 48.65: the extra test costs at period 112). Not kept. On the P4 a division takes
several cycles, so the board might still gain a little, but it is not worth a branch.

**An exact speedup, not built.** For a fast noise channel whose period divides 128 (8, 16, 32 and 64: all of SML's
fast time), the sampled noise bits are the register's output sequence decimated by 128/p, a power of two.
- **The hypothesis to check.** The 15-bit and 7-bit registers are maximal-length (periods 32,767 and 127). A
  maximal-length binary sequence decimated by a power of two is the same sequence at another phase. If so, the sampled
  bits are produced by the same register clocked once a sample from a transformed state: a linear map, so two table
  lookups as in stage 4.
- **The change.** Such a channel could then go through the runs instead of `each()`. The true register is recomputed at
  the span's end with `lfsr_clocks`.
- **What it would gain.** Up to about half of `each()`'s 39 instructions per sample (random noise still changes about
  every second sample). That would cut SML's synthesis by roughly a quarter. Period 112 (SML2) is not covered.
- **Priority.** Since synthesis runs on core 0 at 0.4-0.7% of that core, this is only worth building for its own
  interest, or if core 0 gets busy.
