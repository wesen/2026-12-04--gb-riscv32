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
