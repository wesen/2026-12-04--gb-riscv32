---
Title: Design
Ticket: GBRV-007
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
Summary: "The smaller open items after GBRV-002..005, each with evidence, a plan, an acceptance test and an estimate: ours as the default engine, save games on the SD card, cache experiments, pinned guest registers, the interpreter slowdown, cost model v2, the HALT bug, the miss loop, interrupt-return entries, the PPU timing convention, housekeeping. Sound cost has its own ticket, GBRV-008."
LastUpdated: 2026-12-04T15:44:47.113507159-05:00
WhatFor: "Picking up any of the smaller open items"
WhenToUse: "Before working on one of the items; to see what is still open"
---

# Design: the smaller leftovers

Each item below says what it is, the evidence, the plan, how to accept it and a rough estimate. They are independent;
the order is a suggestion (value against effort). The cost of sound has its own ticket, **GBRV-008**, and the
self-contained compiler is **GBRV-006**. Both are referenced, not repeated, here.

Every change to the runtime or the compilers passes the usual gate: `make cpu-test`; `tools/recompile-game.sh GAME`
(lockstep 0, compiled = interpreted over 8,000 frames); GBRV-002 `scripts/19-hash-lists.sh check build/hir/ref`; and,
for engines on the board, GBRV-002 `scripts/24-board-hash-list.py` against the host lists.

## 1. `ours` as the default engine (decided by the user)

- **Evidence.** Stage 2 (GBRV-004 design-doc/02) beats gcc on the board by 4.6-7.7% on all three games, with identical
  hash lists: SML 187.9 against 202.6 µs per frame with sound off.
- **Plan.**
  - Make Stage 2's options (`--chain --enter --ra '{"shrinkWrap":false}'`) the defaults of `hir/ours/build.js`.
  - Build the three-game firmware with `ours` for every game (Stage 2's `fw-3g` script: 7.1 MB of 8).
  - Start `app_main.c` on `engine ours`, falling back to gcc for a game without an `ours` program.
  - Show the engine in the status bar as today.
  - GBRV-006 later replaces the linked engine with images from the SD card.
- **Acceptance.** Gate; board hash lists for all three games on `ours`; bench shows the Stage 2 numbers.
- **Estimate.** Half a day.

## 2. Save games on the SD card

- **Evidence.** Metroid II and SML2 are MBC1+RAM+BATTERY cartridges with 8 KB of save RAM each (ROM header bytes 0x147
  and 0x149); SML has none. The runtime keeps cartridge RAM in memory only, so every power cycle loses the saves.
  `gb_t.eram_dirty` today means "enabled" (GBRV-002's MBC fast path maps enabled cartridge RAM for writes), so it cannot
  tell us that the RAM changed.
- **Plan.**
  - Path `/gbrv/<rom-crc>/save.sav` on the SD card: the same card and directory as GBRV-006's code images. The user
    chose the SD card for compiled code; the same is proposed for saves.
  - Load at game start; if the file is missing, keep RAM as it is now.
  - Writes bypass the slow path, so detect changes by content, not per write. When a game disables cartridge RAM (the
    MBC1 RAM-enable register, which games write after saving), and at most every few seconds otherwise, compute a CRC of
    the 8 KB; if it differs from the last saved one, hand a copy to core 0.
  - Core 0 writes a temporary file and renames it over the old one, so a power cut leaves either the old or the new
    save.
  - Console commands `save`, `save status`.
- **Acceptance.**
  - A host test: a scripted save in each game, then a restart that loads it, with frames identical to an uninterrupted
    run from that point.
  - On the board: save, power-cycle, the save is there.
  - The CRC check costs less than 1 µs per frame on average.
- **Estimate.** 1-1.5 days (needs the SD card driver, shared with GBRV-006).

## 3. The cache experiments (GBRV-004 A4 part 2 and A6)

- **Evidence.**
  - Hot code covering 99% of training executions: SML 201 KB, Metroid II 282 KB, SML2 362 KB, against a 256 KB L2
    (GBRV-004 design-doc/01 §13.1).
  - With the L2 at 128 KB, SML ran 25% slower (208.1 to 261.4 µs, GBRV-003 §13).
  - The region sizes overstate what is cached: only executed 64-byte lines occupy the cache.
  - Internal RAM: about 96 KB usable, at half the CPU clock.
- **Plan.**
  1. Measure first: L2 instruction misses per frame for each game from the `#PERF` line (`l2i_m`) over the bench's
     3,000 frames, and the cost model's I-miss attribution.
  2. Only if SML2's L2 instruction misses are a real share: put never-executed blocks in a separate cold section, and
     order regions hottest first. This is cheap with GBRV-006's own image layout.
  3. Hot code in internal RAM only if (2) leaves misses.
- **Estimates of the gain** (not measured): SML 0-2%, Metroid II 2-5%, SML2 5-15%.
- **Acceptance.** The measurement, then the board bench before and after.
- **Estimate.** Half a day for the measurement; 1 day per experiment.

### 3.1 Results of the measurement (step 1, 2026-12-04)

Measured on the board and in the cost model (diary `log/02-diary-cache.md`, scripts `scripts/01`-`11`, board logs in
`various/`). Bench: 3,000 unpaced frames of the bench input (`run 3000 START 77:500 0`), two repeats (they agree within
0.6 µs), core 1's counters over the run. Firmware: `build/fw-3g` (GBRV-004's three-game firmware, L2 256 KB) unless a
column says otherwise. Conditions:

- **isolated**: renderer none, sound off (sound path 0: only the LAZY unit on the emulator core).
- **realistic**: renderer pie, sound on, synthesis and the driver on core 0, which shares the L2. Core 0 does the same
  work per emulated frame as in play (62-126 µs), only about 30 times as often per second.
- **model config**: renderer none, sound path 1, unit MUTE: what the cost model runs (Table 3).

**What the counters count** (script 02, from GBRV-003's calibration kernels). The `#PERF` "miss" counters of core 1's
instruction bus count stall cycles, not misses:

- `l1i_m` grows by the stall minus 1 cycle per L1 line miss, and `l2i_h` by 2 per L1 line miss.
- `l2i_m` counts the L2-miss stall in units of 1.92 CPU cycles: 79 units (152 cycles) per 64-byte line from PSRAM.

Per frame, then: L1 I line misses = `l2i_h`/2; I-fetch stall = `l1i_m` + `l2i_h`/2; its L2-miss part = 1.92 × `l2i_m`;
L2 I line misses = `l2i_m`/79. The counters saturate at 2^32 instead of wrapping (one session of runs reached it);
`run` and every calibration now clear them first (`cal_perf_clear`, `firmware/main/calibrate.c`). GBRV-008 §8 read
`l1i_m` and `l2i_m` as miss counts; the rises it quotes are 600-1,900 and 77-270 cycles a frame, so its conclusion
(instructions, not misses) holds more strongly.

**Internal RAM serves an L1 I-miss no faster than the L2.** A 24-32 KB code kernel in `.iram0.text` stalls
12.15-12.17 cycles per line; the same code in PSRAM, served by L2 hits, 12.13-12.18 (script 04). Code in internal RAM
saves only the L2 misses it avoids, and the L2 room it frees.

**Table 1: instruction fetch per frame on the board (L2 256 KB).**

| game | engine | condition | µs | instructions | L1 I line misses | I-fetch stall | of it L2 misses | L2 I line misses |
|---|---|---|---:|---:|---:|---:|---:|---:|
| SML | gcc | isolated | 191.7 | 46,776 | 1,179 | 43.9 µs (22.9%) | 2.5 µs (1.3%) | 6.0 |
| SML | gcc | realistic | 548.2 | 163,491 | 1,305 | 49.6 µs (9.0%) | 3.0 µs (0.5%) | 7.1 |
| SML | ours | isolated | 176.9 | 42,342 | 1,151 | 43.2 µs (24.4%) | 2.8 µs (1.6%) | 6.7 |
| SML | ours | realistic | 529.0 | 159,052 | 1,277 | 49.0 µs (9.3%) | 3.4 µs (0.6%) | 8.1 |
| Metroid II | gcc | isolated | 220.1 | 53,977 | 1,400 | 52.4 µs (23.8%) | 3.9 µs (1.8%) | 9.3 |
| Metroid II | gcc | realistic | 665.5 | 200,385 | 1,546 | 60.4 µs (9.1%) | 5.8 µs (0.9%) | 13.8 |
| Metroid II | ours | isolated | 202.9 | 48,179 | 1,360 | 53.5 µs (26.4%) | 6.3 µs (3.1%) | 14.9 |
| Metroid II | ours | realistic | 648.8 | 194,585 | 1,491 | 62.1 µs (9.6%) | 9.3 µs (1.4%) | 22.1 |
| SML2 | gcc | isolated | 262.2 | 68,755 | 1,270 | 48.3 µs (18.4%) | 4.1 µs (1.5%) | 9.6 |
| SML2 | gcc | realistic | 623.5 | 187,777 | 1,335 | 53.2 µs (8.5%) | 5.7 µs (0.9%) | 13.6 |
| SML2 | ours | isolated | 246.6 | 60,395 | 1,265 | 59.5 µs (24.1%) | 15.2 µs (6.2%) | 36.0 |
| SML2 | ours | realistic | 607.5 | 179,417 | 1,334 | 67.6 µs (11.1%) | 19.7 µs (3.2%) | 46.8 |

At 256 KB the I-fetch stall is 18-26% of an isolated frame, but nearly all of it is L1 misses served by the L2 at
about 12 cycles a line. L2 instruction misses take 1.3-1.8% of the isolated frame on gcc and 1.6% / 3.1% / 6.2% on
`ours` (SML / Metroid II / SML2); in the realistic frame 0.5-1.4%, SML2 on `ours` 3.2%. Only SML2 on `ours` has a real
share: 36-47 lines from PSRAM a frame, against 6-22 for the others.

**Table 2: L2 size** (µs per frame; the L2 instruction-miss part of the frame in brackets).

| game | engine | condition | 128 KB | 256 KB (base) | 256 KB, G in PSRAM | 512 KB, G in PSRAM | 512 vs 256 (G in PSRAM) | of it instructions | bound for the base: all L2 I-misses removed |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| SML | gcc | isolated | 228.9 (15.4%) | 191.7 (1.3%) | 197.9 (2.4%) | 188.8 (0.3%) | -9.1 µs (-4.6%) | 4.1 µs | 2.0 µs (1.0%) |
| SML | gcc | realistic | 601.3 (8.0%) | 548.2 (0.5%) | 557.1 (1.2%) | 544.3 (0.1%) | -12.8 µs (-2.3%) | 6.2 µs | 2.5 µs (0.4%) |
| SML | ours | isolated | 217.5 (17.9%) | 176.9 (1.6%) | 182.9 (2.8%) | 173.6 (0.4%) | -9.3 µs (-5.1%) | 4.5 µs | 2.1 µs (1.2%) |
| SML | ours | realistic | 591.9 (9.8%) | 529.0 (0.6%) | 538.2 (1.4%) | 524.8 (0.1%) | -13.4 µs (-2.5%) | 6.8 µs | 2.7 µs (0.5%) |
| Metroid II | gcc | isolated | 341.2 (34.7%) | 220.1 (1.8%) | 229.6 (3.9%) | 215.2 (0.4%) | -14.4 µs (-6.3%) | 8.1 µs | 3.1 µs (1.4%) |
| Metroid II | gcc | realistic | 819.0 (17.9%) | 665.5 (0.9%) | 684.5 (2.5%) | 658.2 (0.2%) | -26.2 µs (-3.8%) | 15.9 µs | 4.7 µs (0.7%) |
| Metroid II | ours | isolated | 329.2 (38.3%) | 202.9 (3.1%) | 210.1 (4.7%) | 195.4 (0.5%) | -14.7 µs (-7.0%) | 9.0 µs | 5.3 µs (2.6%) |
| Metroid II | ours | realistic | 806.6 (19.2%) | 648.8 (1.4%) | 661.8 (2.5%) | 637.2 (0.2%) | -24.5 µs (-3.7%) | 15.6 µs | 8.2 µs (1.3%) |
| SML2 | gcc | isolated | 365.6 (27.5%) | 262.2 (1.5%) | 271.1 (3.0%) | 258.0 (0.5%) | -13.1 µs (-4.8%) | 6.9 µs | 2.9 µs (1.1%) |
| SML2 | gcc | realistic | 759.8 (17.0%) | 623.5 (0.9%) | 640.3 (2.3%) | 616.6 (0.2%) | -23.7 µs (-3.7%) | 13.7 µs | 4.4 µs (0.7%) |
| SML2 | ours | isolated | 392.7 (39.3%) | 246.6 (6.2%) | 252.2 (6.7%) | 231.6 (0.7%) | -20.7 µs (-8.2%) | 15.1 µs | 13.5 µs (5.5%) |
| SML2 | ours | realistic | 772.1 (22.4%) | 607.5 (3.2%) | 619.1 (4.1%) | 586.8 (0.4%) | -32.4 µs (-5.2%) | 23.1 µs | 17.4 µs (2.9%) |

- **128 KB**: L2 misses take 15-39% of the isolated frame (SML +19-23%, Metroid II +55-62%, SML2 +39-59%; GBRV-003
  measured +25% for SML). Here the layout matters: the same source moved by a few dozen bytes ran SML2 gcc at 355.7
  and 365.6 µs. At 256 KB the same shift changed nothing (0.2 µs).
- **512 KB** links only with G (112 KB) and the LCD's picture (23 KB) in PSRAM, and boots only with 10 KB instead of
  20 KB LCD DMA buffers (`GBRV_G_PSRAM`, build `fw-3g-g512`; free internal heap after boot 54,907 bytes against
  160,539). Against the same firmware at 256 KB the isolated frame gains 4.6-8.2%: 4.1-15.1 µs of it from
  instructions, the rest from G's data misses. L2 instruction misses fall to 0.3-0.7% of the frame.
- The last column is the ceiling for anything on the L2 side (A6, and A4 part 2's L2 effect) on the shipping
  firmware: all its L2 instruction misses removed.
- 512 KB with G in PSRAM is faster than the shipping firmware on every row: isolated 1.5-3.7%, SML2 on `ours` 6.1%
  (246.6 to 231.5 µs); realistic 0.7-1.8%, SML2 on `ours` 3.4%.

**Table 3: the board against the model** (model config; the model on the same ELF, parameters p4-v1).

| game | engine | L2 | board µs | model µs | error | board instr | model instr | I-fetch stall board / model | L2 I part board / model | L1 I misses board / model | L2 I misses board / model |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| SML | gcc | 128 KB | 245.4 | 218.4 | -11.0% | 50,736 | 50,442 | 81.1 / 47.6 µs | 37.6 / 15.9 µs | 1,209 / 931 | 89.4 / 37.8 |
| SML | gcc | 256 KB | 205.6 | 201.4 | -2.0% | 50,711 | 50,442 | 44.8 / 32.4 µs | 2.4 / 0.8 µs | 1,210 / 931 | 5.7 / 1.9 |
| SML | gcc | 512 KB | - | 201.0 | | | 50,442 | - / 32.1 µs | - / 0.5 µs | - / 931 | - / 1.2 |
| SML | ours | 128 KB | 236.4 | 209.2 | -11.5% | 46,305 | 46,017 | 86.3 / 54.6 µs | 43.5 / 21.1 µs | 1,187 / 987 | 103.1 / 50.0 |
| SML | ours | 256 KB | 191.2 | 187.3 | -2.1% | 46,277 | 46,017 | 44.4 / 34.6 µs | 2.8 / 1.1 µs | 1,188 / 987 | 6.7 / 2.7 |
| SML | ours | 512 KB | - | 186.5 | | | 46,017 | - / 34.1 µs | - / 0.6 µs | - / 987 | - / 1.4 |
| Metroid II | gcc | 128 KB | 353.4 | 292.8 | -17.1% | 55,927 | 55,651 | 175.6 / 105.2 µs | 123.0 / 67.2 µs | 1,427 / 1,119 | 291.9 / 159.3 |
| Metroid II | gcc | 256 KB | 227.6 | 224.2 | -1.5% | 55,848 | 55,651 | 53.5 / 39.0 µs | 4.0 / 1.1 µs | 1,430 / 1,119 | 9.5 / 2.5 |
| Metroid II | gcc | 512 KB | - | 223.4 | | | 55,651 | - / 38.6 µs | - / 0.6 µs | - / 1,119 | - / 1.4 |
| Metroid II | ours | 128 KB | 339.1 | 287.8 | -15.1% | 50,130 | 49,864 | 179.6 / 121.0 µs | 128.6 / 82.3 µs | 1,394 / 1,141 | 305.1 / 194.9 |
| Metroid II | ours | 256 KB | 210.4 | 205.4 | -2.4% | 50,050 | 49,864 | 54.6 / 40.7 µs | 6.3 / 2.0 µs | 1,395 / 1,141 | 14.9 / 4.8 |
| Metroid II | ours | 512 KB | - | 203.7 | | | 49,864 | - / 39.4 µs | - / 0.7 µs | - / 1,141 | - / 1.6 |
| SML2 | gcc | 128 KB | 378.4 | 313.9 | -17.0% | 71,198 | 70,909 | 152.5 / 76.1 µs | 104.3 / 41.7 µs | 1,312 / 1,012 | 247.7 / 98.9 |
| SML2 | gcc | 256 KB | 271.5 | 271.5 | +0.0% | 71,131 | 70,909 | 49.7 / 35.7 µs | 4.1 / 1.4 µs | 1,309 / 1,012 | 9.7 / 3.3 |
| SML2 | gcc | 512 KB | - | 270.6 | | | 70,909 | - / 35.1 µs | - / 0.8 µs | - / 1,012 | - / 1.8 |
| SML2 | ours | 128 KB | 407.9 | 361.6 | -11.4% | 62,867 | 62,560 | 208.9 / 154.1 µs | 160.7 / 117.1 µs | 1,296 / 1,091 | 381.3 / 277.4 |
| SML2 | ours | 256 KB | 257.6 | 250.1 | -2.9% | 62,772 | 62,560 | 62.6 / 44.1 µs | 17.0 / 7.1 µs | 1,305 / 1,091 | 40.4 / 16.8 |
| SML2 | ours | 512 KB | - | 243.4 | | | 62,560 | - / 38.0 µs | - / 1.0 µs | - / 1,091 | - / 2.3 |

At 256 KB the model's frame is within -2.9% to 0.0% of the board's, but it sees less instruction fetch: 16-23% fewer
L1 I-misses, and 26-42% of the board's L2 I-misses. At 128 KB it is 11-17% fast, because it sees about half of the L2
misses. Possible causes (not checked): core 0 and interrupts sharing the L2, the replacement policies. The model's
split at 256 KB: I-fetch stall 13-20% of the frame (board 18-26%), of it L2 misses 0.4-2.8% (board 1.2-6.6%). The
ranking is the same: SML2 on `ours` is the only case where L2 misses matter. Use the model for differences between
layouts (the A6 what-if below) and the board for the size of the L2 part.

**Table 4: executed code in the model** (L2 256 KB, 3,000 bench frames).

| game | engine | lines executed (KB) | executed bytes / bytes of those lines | L1 I-misses left if every line held only executed code | region code: KB, density |
|---|---|---:|---:|---:|---:|
| SML | gcc | 235 | 72% | 77% | 208 KB, 74% |
| SML | ours | 270 | 71% | 76% | 242 KB, 72% |
| Metroid II | gcc | 264 | 70% | 71% | 246 KB, 71% |
| Metroid II | ours | 305 | 71% | 73% | 286 KB, 71% |
| SML2 | gcc | 327 | 71% | 73% | 306 KB, 72% |
| SML2 | ours | 387 | 70% | 72% | 366 KB, 70% |

Of the bytes in executed lines, 70-72% are executed at least once in the 3,000 frames. A line with no executed byte is
never fetched, so code that never runs costs nothing when it has lines of its own: SML2's 608 never-executed regions
(302 KB, GBRV-004) are not in the cache today. The loss is in lines that executed and unexecuted code share. If every
fetched line held only executed code, 72-77% of the L1 I-misses would remain.

**Table 5: ceilings and the A6 what-if** (shipping firmware, L2 256 KB).

| game | engine | L2 ceiling, isolated | L2 ceiling, realistic | line-density ceiling (L1), isolated / % of realistic | A6 64 KB: model | A6: model L2 I-misses removed | A6 on the board L2 part, isolated |
|---|---|---:|---:|---:|---:|---:|---:|
| SML | gcc | 2.0 µs (1.0%) | 2.5 µs (0.4%) | 7.4 µs (3.9% / 1.3%) | 0.3 µs (0.1%) | 41% | 1.0 µs (0.5%) |
| SML | ours | 2.1 µs (1.2%) | 2.7 µs (0.5%) | 7.1 µs (4.0% / 1.3%) | 1.0 µs (0.5%) | 46% | 1.3 µs (0.7%) |
| Metroid II | gcc | 3.1 µs (1.4%) | 4.7 µs (0.7%) | 12.2 µs (5.5% / 1.8%) | 0.8 µs (0.3%) | 43% | 1.7 µs (0.8%) |
| Metroid II | ours | 5.3 µs (2.6%) | 8.2 µs (1.3%) | 11.0 µs (5.4% / 1.7%) | 1.4 µs (0.7%) | 61% | 3.8 µs (1.9%) |
| SML2 | gcc | 2.9 µs (1.1%) | 4.4 µs (0.7%) | 9.9 µs (3.8% / 1.6%) | 1.2 µs (0.5%) | 29% | 1.2 µs (0.4%) |
| SML2 | ours | 13.5 µs (5.5%) | 17.4 µs (2.9%) | 10.8 µs (4.4% / 1.8%) | 5.9 µs (2.4%) | 78% | 11.8 µs (4.8%) |

The L2 ceiling is from Table 2. The line-density ceiling is the model's share of L1 I-misses in region code that would
go if each line held only executed bytes, times the board's L1 stall (isolated). A6 is script 10's what-if: the 64 KB of
functions with the most L1 I-misses per byte, fetched from internal RAM at the measured 12.15 cycles a line. Its last
column applies the model's share of removed L2 misses to the board's L2 part.

**Decision.**

- **Only SML2 on `ours` has a real L2 share.** For SML, Metroid II and SML2 on gcc, removing every L2 instruction
  miss would gain 2.0-5.3 µs (1.0-2.6%) of an isolated frame and 0.4-1.3% of a realistic one. That is below what a
  day's experiment is worth. The plan's estimates were high: the measured ceilings are 1.0-1.2% for SML (estimate
  0-2%), 1.4-2.6% for Metroid II (estimate 2-5%), and 1.1% / 5.5% for SML2 on gcc / `ours` (estimate 5-15%).
- **A6 (hot code in internal RAM): go for SML2 on `ours` only.** Estimated gain 6-12 µs a frame: 2.4-4.8% of the
  isolated frame, at most 2.9% of the realistic one. In the model, 64 KB of hot code removes 78% of SML2 `ours`' L2
  instruction misses. The moved code held only 23% of them; the rest of the gain comes from the L2 room it frees.
  - For the other games the gain is 0.3-3.8 µs (at most 1.9%): no-go.
  - It has to be per game. 64 KB is about what internal RAM can give: SRAM_LOW, the only executable internal RAM, has
    about 71 KB free (183,248 bytes, of which IDF uses 87 KB for code and 24 KB for data). So it is either a linker
    fragment for one game, or better a per-game hot image that GBRV-006's loader places in internal RAM.
- **A4 part 2 (zero-heat blocks in a cold section, hottest first): no-go as specified.** Never-executed code in its own
  lines is never fetched, so moving it changes neither the L2 nor the L1. What A4 part 2 could recover is line
  density.
  - The density ceiling (every fetched line full of executed bytes) is 7-12 µs per isolated frame for every game:
    3.8-5.5%, or 1.3-1.8% of a realistic frame. That ceiling assumes byte-exact layout.
  - gcc's regions already have their memory slow paths out of line (`__builtin_expect` in `runtime/gb.h`), and they
    reach the same density (71-74%) as `ours` (70-72%). Moving whole cold blocks is likely to recover little.
  - If a check is wanted, the cheap one is `ours`' `--cold` option: slow paths and exits printed after the hot blocks.
    It was built in Stage 1 and is not in Stage 2's options; its cache effect was never measured. One rebuild and a
    bench; script 05 reports the new density.
- **A third option the measurement found: L2 512 KB.** It is a configuration, not code, and it is faster than the
  shipping firmware on every game and engine: 1.5-3.7% isolated, 6.1% for SML2 on `ours`. It costs internal RAM:
  55 KB of internal heap free after boot instead of 161 KB. Save games (SD card) and GBRV-009's OS need some of that.
  It deserves a decision before A6 is built: for SML2 on `ours` it gains about as much as A6's upper estimate, and it
  gains for every game.

## 4. Guest registers pinned across regions (Stage 2 leftover)

- **Evidence.** GBRV-004 design-doc/02: the remaining region entry and exit loads and stores, up to about 7 µs per SML
  frame by the cost model. Not built because it needs a fork of the book's register allocator (pre-coloured registers
  across calls into chained regions).
- **Plan.** Fork `lib/hir/rv32/regalloc.js` into `hir/rv32/`. Reserve s-registers for A, the flags and HL across the
  chained-region calling convention. Predict with the cost model first.
- **Acceptance.** Gate, opcode differential test, board bench against Stage 2.
- **Estimate.** 2-3 days.

## 5. The interpreter after Track A

- **Evidence.** Interpreter-only runs are 1% dearer on the host (SML 126,125 to 127,444 host instructions per frame)
  and about 2% on the board (630.8 to 643.4 µs), after moving A3's DMA step out of line (GBRV-004 log/01 Steps 9-10).
  The interpreter still runs 3-5% of compiled mode's cycles.
- **Plan.** Cost model attribution of `gb_interp_run` before and after Track A. Candidates: the HRAM check at every
  entry, code layout, `gb_resync_all`'s extra store.
- **Acceptance.** Back within 0.5% of the pre-Track A cost, or the reason recorded.
- **Estimate.** Half a day.

## 6. Cost model p4-v2 (GBRV-003 leftovers)

- **Evidence.**
  - The model reads 8-9% low since sound: new code it was not calibrated with.
  - It is 8-29% optimistic for the L2 128 KB and flash-XIP builds.
  - Its validation runs V4-V7 (region caps, device fast paths) were never run.
- **Plan.**
  - Add the sound unit's kernels to the calibration.
  - Add a set-conflict L2 kernel and core 0's L2 traffic (the LCD task).
  - Refit as p4-v2; rerun the L2 128 KB and flash validation; run V4-V7.
- **Acceptance.** Within 8% on all builds, or the remaining misfit explained.
- **Estimate.** 2 days.

## 7. The HALT bug

- **Evidence.** On the DMG, `HALT` with IME = 0 while an interrupt is already pending does not halt, and the byte after
  `HALT` is read twice: the PC fails to increment once. The runtime has no such case (no match for it in `runtime/`);
  the book's machine has one (its state's `HBUG` field).
- **Plan.**
  - Implement it in the instruction table (`recomp/sm83.js`), so the interpreter and the compiled blocks both get it.
    `HALT` already ends blocks, and the next instruction runs in the interpreter.
  - Check against the book's spec (`make cpu-test` covers the opcode) and a public HALT-bug test ROM run on the host
    (untrusted input: run it in our emulator only).
- **Acceptance.** The test ROM's result; gate; hash lists unchanged for our three games, or the change explained.
- **Estimate.** Half a day.

## 8. Dispatcher misses fed back into the profiles (GBRV-004 A8)

- **Evidence.** The firmware keeps miss bits (`misses [clear]`), and `recomp/discover.js` reads `M` lines as leaders,
  but nothing collects them. In recorded runs discovery missed nothing (`rom_not_in_any_block` = 0), so this is a
  safety net for play the training never saw.
- **Plan.** `tools/gbrv.py misses GAME` writes the board's misses to `build/games/GAME/prof/board-misses.txt`;
  `recompile-game.sh` already reads every profile there.
- **Acceptance.** A board session with a miss, recompiled, the miss gone.
- **Estimate.** Half a day.

## 9. Entries at interrupt returns (GBRV-004 A5 part 2)

- **Evidence.** SML spends 0.31% of host instructions interpreting the rest of a block after `RETI` returns into its
  middle (GBRV-004 design-doc/01 §5.1).
- **Plan.**
  - The profiler records return points (`R bank pc n`).
  - The recompiler gives the hottest a secondary entry in the region switch, with a table entry for the rest of the
    block's `maxcyc`.
- **Acceptance.** The coverage script (GBRV-004 scripts 03-04) shows the cause near zero; gate.
- **Estimate.** 1 day. Lowest value here.

## 10. The PPU timing convention

- **Evidence.** Our PPU applies a mode change when time reaches the change point; the book's applies it once time is
  past it (one M-cycle later). The book also ticks TIMA once more on a DIV write. Our three games do not care (hash
  lists match the book's FullMachine where compared). The user has not decided which is right.
- **Plan.**
  - Run public PPU and timer timing test ROMs on the host in both conventions (a build switch).
  - Keep the one the tests confirm.
  - Report to the user before changing the default, because it changes the hash lists.
- **Acceptance.** The tests' results, recorded; the user's decision.
- **Estimate.** 1 day.

## 11. Housekeeping

- **Worktrees.** Remove the four merged worktrees under `.claude/worktrees/` (track-a and three agent worktrees). Their
  branches stay, and all their commits are in main.
- **Diary numbering.** GBRV-004 has two `log/04-*` files (Stage 2's helper and Stage 3, written in separate
  worktrees). Renumber one in a commit that updates the references.
- **docmgr.** Add the topics `gbrv`, `recompiler`, `host-ir`, `compiler` and `sound` to the vocabulary, so that
  `docmgr doctor` is quiet.
- **Estimate.** An hour.
