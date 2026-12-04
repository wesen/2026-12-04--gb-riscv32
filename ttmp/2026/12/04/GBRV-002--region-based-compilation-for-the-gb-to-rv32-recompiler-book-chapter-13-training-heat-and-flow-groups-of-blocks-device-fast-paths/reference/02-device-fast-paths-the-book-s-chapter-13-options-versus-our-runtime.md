---
Title: 'Device fast paths: the book''s Chapter 13 options versus our runtime'
Ticket: GBRV-002
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://imports/one-machine-many-targets/book/chapters/13-machine.md
      Note: measured device costs (13.4-13.5)
    - Path: repo://imports/one-machine-many-targets/book/lib/hir/devices.js
      Note: the book's quiet/lines/dma options
    - Path: repo://runtime/gb_core.c
      Note: MBC remap, cartridge RAM slow path, OAM DMA, scheduler
    - Path: repo://runtime/gb_interp.c
      Note: gb_interp_run, where the DMA wait-loop fast path goes
    - Path: repo://runtime/gb_ppu.c
      Note: 'PPU catch-up, stat_update, next event: where lines/quiet apply'
    - Path: repo://runtime/gb_run.c
      Note: dispatcher order of checks the wait-loop fast path relies on
ExternalSources: []
Summary: 'The book''s quiet/lines/dma device options read against runtime/gb_ppu.c and gb_core.c, host profiles of SML, Metroid II and SML2, and seven prototyped fast paths (all frame-hash identical) ranked by measured gain: together -29/-26/-39 % of the host instructions per frame when not drawing.'
LastUpdated: 2026-12-04T02:44:40.264404158-05:00
WhatFor: Deciding which device fast paths to port into the runtime, in what order, and how to prove each keeps every frame identical.
WhenToUse: Before changing gb_ppu.c, gb_core.c or the interpreter's handling of the OAM DMA routine; when comparing our devices with the book's lib/hir/devices.js.
---

# Device fast paths: the book's Chapter 13 options versus our runtime

## Summary

Chapter 13 of the book measures three device options of `machine(rom, opts)` in `lib/hir/devices.js`: `quiet`,
`lines` and `dma`. Our runtime already does what §13.3 describes: the PPU keeps its position, and each event
source's next time comes from arithmetic. It already draws one span per line. Of the three options, `lines`
applies as written. `quiet` applies to Metroid II and SML2 but not to SML, which selects the LYC source, so it
works better in a slightly wider form. `dma` applies in a wider form too, because SML2 runs its DMA from
cartridge RAM. Two other device costs matter more to us than anything in the book: bank switching, which rewrites
the page table, and SML2's writes to cartridge RAM, which all take the slow path. A fourth fast path comes from
the book's §13.4 remark on hypersimulation: OAM DMA's wait loop in HRAM.

I prototyped every candidate in a copy of the runtime and checked each one. All of them kept the frame hashes,
the `cyc` value of every frame and the run statistics identical. Lockstep and the CPU vectors also pass. With all
of them on, the instructions a frame when not drawing fell as follows:

| | SML | Metroid II | SML2 |
|---|---|---|---|
| x86 instructions per frame, renderer none [M] | 59,085 → 41,727 (−29.4 %) | 82,142 → 61,161 (−25.5 %) | 111,942 → 68,832 (−38.5 %) |
| host wall clock per frame, renderer none [M] | 4.6 → 3.9 µs | 9.0 → 6.3 µs | 11.3 → 7.8 µs |
| board per frame, renderer none: 420 / 588 / 1183 µs [B]; expected saving [D] | 63-123 µs | 76-150 µs | 156-456 µs |

Ranked recommendations, from §6:

1. Cartridge mapping: remap only the ROM half that changed, call `map_eram` only for writes that can change it,
   and use a mask instead of `%`. Then map enabled cartridge RAM for writes too. Saves 2.7k / 5.7k / 27.9k.
2. OAM DMA's wait loop, `DEC A; JR NZ,-3` in HRAM, done in one step up to the horizon. Saves 6.6-6.7k in all
   three games.
3. PPU: the rest of a line in one step (`lines`), and `stat_update` skipped when it cannot change anything
   (`quiet` and its mode-change form). Saves 6.3-6.9k.
4. OAM DMA as one `memcpy` when `rmap[v]` maps the source page. Saves 1.7k.

The renderer is a different scale: `words` costs ~231-258k x86 instructions a frame on the host and 1.0-1.2 ms on
the board. None of these changes touches it.

**Legend.** [M] measured on the host: x86-64, gcc -O2 (the Makefile's flags), 20,000 frames, input
`--keys START --monkey 77:500`, with callgrind instruction counts or counters. [B] measured on the board, from the
GBRV-001 diary, Step 9. [D] derived from those numbers. x86 counts stand in for RV32 counts. Ratios between
categories carry over better than absolute numbers.

## 1. How it was measured

- **Snapshot.** `build/devsurvey/src/` holds copies of `runtime/*` and `host/main.c` at HEAD `ec709db`. The main
  agent is editing `gb.h`/`gb_run.c` for regions; `gb_ppu.c` and `gb_core.c` are unchanged at HEAD.
  `build/devsurvey/games/GAME/` holds copies of `build/games/GAME/{gen,registry.c}`. The one change to `main.c`
  is `--renderer none`, a span function that draws nothing, as in the firmware.
  - The snapshot binaries reproduce the real `build/host/gbrv-host-GAME` hashes for 8,000 frames. They also
    match `build/games/GAME/hashes.txt`.
- **Instruction counts.** `valgrind --tool=callgrind` over 20,000 frames. `cgsum.py` groups self cost by function:
  - blocks are the `bNN_XXXX` functions;
  - the dispatcher is `gb_run_frame`, with `lookup` inlined;
  - the interpreter is `interp` and `gb_interp_run`;
  - PPU timing is `gb_ppu_*` and `stat_update`;
  - the scheduler is `gb_service_events`, `gb_catch_up`, `gb_reschedule`, timer and serial;
  - MBC remap is `gb_map_rom` and `map_eram`;
  - the bus slow path is `gb_read_slow` and `gb_write_slow`;
  - the one-time `gb_crc32` of the ROM at start is excluded.
- **Counters.** `build/devsurvey/cnt/` is the snapshot with `devcnt.h` counters. It records catch-ups by
  caller, loop iterations, spans, `stat_update` calls and STAT sources, the source of `next_event`, DMA sources,
  MBC writes, slow writes and interpreter calls by PC region. Its hashes equal the snapshot's for 20,000 frames.
- **Prototypes.** `build/devsurvey/fast/runtime/` is the snapshot with seven compile-time switches, `FP_*`.
  `build-fast.sh VARIANT -DFP_...` builds `bin/VARIANT-GAME`.
- `perf` is unavailable: `perf_event_paranoid` is 4.

## 2. The book's three options

Time in `devices.js` is in M-cycles. A line is 114 M-cycles; mode 3 starts at 20 and mode 0 at 63 (header,
lines 24-29). The options default to on (lines 1538-1549).

### 2.1 `quiet`: STAT's line looked at only when a source is selected

`ppu_stat_line` (lines 202-249) computes the STAT interrupt line from LYC=LY and the three mode sources. On a
rising edge it requests IF bit 1. `ppu_set_mode` (251-256) and `ppu_line_start` (258-293) call it at every mode
change and line start. The option (205-216) adds an early exit:

```
ppu_stat_line():
  s = stat
  if quiet and (s & 0x78) == 0 and line == 0: return      # no source, line low: nothing can change
  up = (s&0x40 && ly==lyc) || (s&0x08 && mode==0) || (s&0x20 && mode==2) || (s&0x10 && mode==1)
  if up and not line: request(1)
  line = up
```

### 2.2 `lines`: the rest of a line in one step

Without the option, `ppu_advance(t)` (295-388) walks the change points of the current line. These are x = 0 (line
start), 20 (mode 3) and 63 (mode 0); the line ends at 114. Each loop pass handles the point at x, steps to the
next point or to t, and draws a span for the pixels it passed. With the option, a branch at the top of each pass
(315-325) jumps to `WHOLE_LINE` (143-185) when the line's end is at or before t:

```
ppu_advance(t):
  while now < t:
    y, x = py, px;  vis = y < 144
    if lines and now + (114 - x) <= t:                   # this line ends by t
      if x == 0: ppu_line_start(y)
      if vis and x <= 20: set_mode(3)
      if vis and x < 60: ppu_draw(y, x < 20 ? 0 : 4*(x-20), 160)    # the rest of the pixels, one span
      if vis and x <= 63: set_mode(0)
      now += 114 - x;  px = 0;  py = (y + 1) % 154
      continue
    ... the point-by-point path (326-387)
```

### 2.3 `dma`: OAM DMA from WRAM a word at a time

`dma(v, t)` (968-1013) copies 160 bytes from `v << 8` through `peek` (1015-1064), one byte per call. The option
(974-997) copies 40 words straight from RAM when the source lies in C000-DFFF:

```
dma(v):
  src = v << 8
  if dma and src - 0xC000 < 0x2000:
    for i in 0, 4, .., 156: OAM32[i] = WRAM32[src - 0xC000 + i]
    return
  for i in 0 .. 159: OAM[i] = peek(src + i)
```

### 2.4 The book's numbers (`chapters/13-machine.md`, lines 64-69 and 75-81)

RV32 instructions per frame of the devices, with the regions engine, on the book's two games:

| Devices | `snake` | `breakout` |
|---|---|---|
| as the full machine writes them | 40,879 | 54,500 |
| + `quiet` | 34,460 | 48,081 |
| + `lines` | 18,046 | 31,657 |
| + `dma` | 18,197 | 27,716 |

`lines` saves ~16.4k a frame on both games. That is about 106 RV32 instructions per line, because the book's
per-point path goes through Host IR calls. What is left of the devices, 15,050 / 15,800, is "mostly the PPU: 154
line starts a frame, and a call to draw each of 144 lines" (line 81).

### 2.5 §13.3's design points, and ours

| §13.3 (`devices.js`) | Our runtime |
|---|---|
| Time in M-cycles; `horizon` = next event + 1 (header 24-29) | T-cycles, wrapping `uint32_t`, compared with `BEFORE` (`gb.h` 11-13, 27). Nothing to gain by switching. |
| The PPU keeps its position (py, px) as it moves | Already: `line_t`, `ly`, `ppu_now`, `drawn` (`gb.h` 117-122); `dot = ppu_now - line_t` (`gb_ppu.c` 36) |
| `nextEvent` per source by arithmetic (`ppu_until`, 390-405; `ppu_next`, 407-512; `tim_next`, 715-738) | Already: VBlank, LYC and mode boundary in `gb_ppu_next_event` (`gb_ppu.c` 69-90); timer overflow in `timer_next` (`gb_core.c` 90-96); serial in `gb_reschedule` (115-121) |
| `catch_up(t)` returns early when both devices are at t (791-806) | `gb_catch_up` always calls PPU, timer and serial (`gb_core.c` 109-113). It runs only 1-3 times a frame [M], so this does not matter. |

## 3. Our runtime today

### 3.1 PPU catch-up (`runtime/gb_ppu.c` 33-66)

`gb_ppu_catch_up(g, t)` loops while `ppu_now` is before `t`. Each pass handles one segment of the line:

- dot < 80 of a visible line: if `t` reaches dot 80, set mode 3 and call `stat_update` (38-43);
- dot < 252: draw pixels `drawn .. min(t - line_t - 80, 160)` as one span; if `t` reaches dot 252, set mode 0 and
  call `stat_update` (44-56);
- otherwise, at the line's end: `line_t += 456`, `ly` advances, and `line_start` sets mode 2, or mode 1 with the
  VBlank request and `frame_done` at line 144, then calls `stat_update` (19-31 and 57-64).

A visible line passed whole therefore costs four passes (m2→3, span, m3→0, end of line) and three `stat_update`
calls. The book's `lines` collapses exactly these four passes into one.

### 3.2 STAT (`gb_ppu.c` 11-17)

`stat_update` evaluates all four sources on every call, with no early exit. It is also called on writes to STAT
(133) and LYC (137). STAT reads (95-97) and LY reads (100) first catch the PPU up.

### 3.3 Next event and the scheduler

- `gb_ppu_next_event` (`gb_ppu.c` 69-90) always includes the start of VBlank, whatever IE holds, because our
  frame ends there. If IE enables STAT, it adds the next mode boundary when any mode source is selected, and the
  start of line LYC when the LYC source is selected.
- `gb_reschedule` (`gb_core.c` 115-121) takes the minimum of the PPU, timer and serial events.
- `gb_service_events` (123-126) is `gb_catch_up(g->cyc)` followed by `gb_reschedule`.
- The dispatcher calls it when `cyc` reaches `next_event` (`gb_run.c` 55-58). Blocks and the interpreter stop at
  `horizon` = min(`next_event`, frame limit) (`gb_run.c` 85).

### 3.4 Who else catches the PPU up

- STAT and LY reads (`gb_ppu.c` 96, 100);
- every PPU register write (113);
- VRAM writes (`gb_core.c` 241);
- OAM writes (252);
- OAM DMA (212);
- IF reads and writes, and IE writes (184, 210, 255-256), through `gb_catch_up`.

### 3.5 OAM DMA (`gb_core.c` 211-218)

The PPU is caught up first. Then 160 calls of `gb_peek(g, src + i)` (`gb.h` 188-195), each a page-table lookup.
The 160 bytes always lie in one 256-byte page, `v`, because `src = v << 8` and 160 < 256.

### 3.6 The cartridge (`gb_core.c` 14-70, 242-248)

- `mbc_write` calls `gb_map_rom` on every bank change (66). That rewrites 128 page pointers, 64 for each ROM
  half, even when only one half changed.
- It calls `map_eram` on every MBC write, including writes to 2000-3FFF (69). `map_eram` rewrites 32 pages and
  computes a `%` for each one (14-25).
- Cartridge RAM is never in `wmap`, so the slow path can set `eram_dirty` (16). Every write therefore calls
  `gb_write_slow`, which recomputes the bank and takes a `%` (242-248).

## 4. Where the time goes: host profiles

### 4.1 Self cost by category, renderer none [M]

x86 instructions per frame, with the share of the frame:

| | SML | Metroid II | SML2 |
|---|---|---|---|
| dispatcher (`gb_run_frame`, `lookup`) | 16,800 (28.4 %) | 29,014 (35.3 %) | 31,786 (28.4 %) |
| PPU timing (`gb_ppu_catch_up`, `stat_update`, reads, writes, next) | 17,282 (29.3 %) | 16,746 (20.4 %) | 16,018 (14.3 %) |
| compiled blocks | 9,096 (15.4 %) | 14,628 (17.8 %) | 20,270 (18.1 %) |
| interpreter | 7,624 (12.9 %) | 8,449 (10.3 %) | 9,224 (8.2 %) |
| MBC remap (`gb_map_rom`, `map_eram`) | 4,191 (7.1 %) | 8,440 (10.3 %) | 16,457 (14.7 %) |
| bus slow path (`gb_write_slow`, `gb_read_slow`) | 3,285 (5.6 %) | 4,378 (5.3 %) | 17,698 (15.8 %) |
| scheduler (`gb_service_events`, `gb_catch_up`, `gb_reschedule`, timer) | 420 (0.7 %) | 94 (0.1 %) | 100 (0.1 %) |
| total | 59,085 | 82,142 | 111,942 |

- With the `words` renderer, `row_words`, `choose_sprites` and `ppu_span_words` add ~231k / 258k / 249k a frame.
  That is about four fifths of the host frame.
- Wall clock, best of 3 [M]: none 4.55 / 8.45 / 13.3 µs a frame; words 19.2 / 30.3 / 32.75 µs.
- Board none [B]: 420 / 588 / 1183 µs. That is 7.1 / 7.2 / 10.6 ns per host x86 instruction [D].
- In `gb_service_events`, the inclusive cost for SML is 15.9k a frame over 3.07 calls: nearly all of the PPU's
  work happens in the catch-up at an event.

### 4.2 Device events per frame, counter build [M]

| per frame | SML | Metroid II | SML2 |
|---|---|---|---|
| `gb_ppu_catch_up` calls | 20.3 | 38.9 | 36.3 |
| … at events (`gb_service_events`) | 3.1 | 1.0 | 1.0 |
| … STAT reads / LY reads | 10.3 / 0.1 | 9.5 / 2.0 | 0.9 / 3.5 |
| … VRAM writes / PPU register writes / DMA | 2.7 / 3.1 / 1.0 | 19.0 / 6.4 / 1.0 | 24.5 / 5.4 / 1.0 |
| loop passes: m2→3, span, m3→0, end of line | 144, 151, 144, 154 | 144, 150, 144, 154 | 142, 143, 142, 152 |
| lines passed whole by one catch-up call (of 154) | 148.7 | 145.3 | 146.9 |
| spans (whole-line spans) | 150.3 (141.8) | 149.3 (142.1) | 143.0 (141.6) |
| `stat_update` calls | 440.7 | 441.6 | 435.6 |
| … of them that `quiet` would end at once | 0 | 441.6 | 435.6 |
| STAT sources selected | LYC only (STAT = 0x40) | none | none |
| `next_event` sources | VBlank 1.0, LYC 1.0, timer 1.1 | VBlank 1.0 | VBlank 1.0 |
| OAM DMA (source) | 1.0 (WRAM) | 1.0 (WRAM) | 1.0 (cartridge RAM) |
| MBC writes to 2000-3FFF; bank changed | 6.0; 5.3 | 16.3; 10.6 | 16.3; 14.2 |
| `gb_map_rom` / `map_eram` calls | 5.3 / 8.1 | 10.6 / 16.3 | 14.2 / 16.3 |
| cartridge-RAM writes through `gb_write_slow` | 0.4 | 0 | 366.7 |
| `gb_interp_run` from HRAM (of them `DEC A; JR NZ,-3`) | 40.9 (38.9) | 40.7 (38.7) | 40.4 (38.4) |
| T-cycles in that wait loop | 618 | 616 | 611 |

What the counters show:

- **The PPU is caught up whole lines at a time.** About 145-149 of the 154 lines are passed whole by a single
  catch-up call, so `lines` covers nearly every line.
- **`quiet` helps Metroid II and SML2 only.** SML selects LYC, so its test never ends a call early. A mode-change
  form helps all three games: with no mode source selected, a mode change cannot change the STAT line. That
  covers 288 of SML's 441 calls.
- **The cartridge and the DMA wait loop cost more than the book's options.** Neither is in the book: the book's
  cartridge only stores a bank number, and the book counts the HRAM routine as CPU.

## 5. Each candidate, prototyped and measured

Each switch is in `build/devsurvey/fast/runtime` (search for `FP_`). x86 instructions per frame, renderer none,
20,000 frames, and the change from the snapshot [M]:

| variant | SML | Metroid II | SML2 |
|---|---|---|---|
| base (snapshot) | 59,085 | 82,142 | 111,942 |
| `FP_QUIET` (the book's `quiet`) | 62,150 (+3,065, +5.2 %) | 81,184 (−958) | 110,950 (−992) |
| `FP_QUIET` + `FP_MODEQUIET` | 56,846 (−2,238) | 79,314 (−2,828) | 109,105 (−2,837) |
| `FP_LINES` (the book's `lines`) | 55,629 (−3,455) | 78,791 (−3,351) | 108,488 (−3,454) |
| all three PPU switches | 52,815 (−6,270, −10.6 %) | 75,269 (−6,874, −8.4 %) | 105,029 (−6,913, −6.2 %) |
| `FP_DMA` (memcpy from `rmap[v]`) | 57,340 (−1,744) | 80,405 (−1,738) | 110,218 (−1,725) |
| `FP_MBC` | 56,417 (−2,668, −4.5 %) | 76,413 (−5,729, −7.0 %) | 99,119 (−12,823, −11.5 %) |
| `FP_ERAMW` alone | 59,512 (+428) | 83,005 (+863) | 98,288 (−13,655) |
| `FP_MBC` + `FP_ERAMW` | 56,417 (−2,668) | 76,413 (−5,729) | 84,050 (−27,893, −24.9 %) |
| `FP_DMAWAIT` | 52,409 (−6,676, −11.3 %) | 75,502 (−6,640, −8.1 %) | 105,363 (−6,579, −5.9 %) |
| all except `FP_DMAWAIT` | 48,403 (−18.1 %) | 67,802 (−17.5 %) | 75,412 (−32.6 %) |
| all | 41,727 (−29.4 %) | 61,161 (−25.5 %) | 68,832 (−38.5 %) |

- **`quiet` as a test inside `stat_update` slowed SML down.** SML selects LYC, so the test always fails, and the
  larger function stopped being inlined into `gb_ppu_catch_up`: `stat_update` self cost went from 80.3M to
  158.4M over 20,000 frames. Put the test where it is cheap: at the mode changes (`FP_MODEQUIET`) or as an
  inline guard.
- **`FP_ERAMW` alone costs SML and Metroid II a little.** The extra `wmap` stores in `map_eram` run on every MBC
  write until `FP_MBC` removes those calls. Apply the two together.
- **What is left after all of them.** Self cost per frame [M]:

  | | SML | Metroid II | SML2 |
  |---|---|---|---|
  | dispatcher | 15.7k | 27.9k | 30.7k |
  | PPU timing | 11.0k | 9.9k | 9.1k |
  | blocks | 9.1k | 14.6k | 18.5k |
  | bus slow path | 2.9k | 5.4k | 6.4k |
  | interpreter | 2.1k | 2.9k | 3.6k |

  PPU timing is now ~60-70 x86 instructions per line, close to the book's "154 line starts and 144 draw calls".
  The dispatcher, the main agent's regions work, is the largest item left.
- **Host wall clock, best of 5, base → all [M].** Renderer none: SML 4.6 → 3.9 µs, Metroid II 9.0 → 6.3, SML2
  11.3 → 7.8. Renderer words: 22.8 → 22.75, 28.05 → 25.65, 35.8 → 29.8. The machine had a load average of about
  5, so take these as indicative.

### 5.1 Equivalence evidence [M]

- **Frame hashes.** The default `words` renderer is used, so the hashes cover the pictures. They are compared with
  the snapshot as `"frame","hash","cyc"` for every frame:
  - each single variant, 8,000 frames, seed 77: 21 of 21 identical;
  - all except `FP_DMAWAIT`, and all, 20,000 frames, seed 77: identical for all three games;
  - all except `FP_DMAWAIT`: seeds 1 and 5 identical, and `--no-blocks` identical, over 8,000 frames;
  - all: `--no-blocks` identical over 8,000 frames.
- **Run statistics.** The final stats line, without seconds and fps, is byte-identical between the snapshot and
  `FP_DMAWAIT` for all three games: `blocks_run`, `interp_insns`, `interp_cycles`, `halt_cycles`, `irqs` and the
  rest.
- **Lockstep.** All except `FP_DMAWAIT`, and all, 4,000 frames, seed 99: `"lockstep_fail":0` for all three games.
- **CPU vectors.** `tests/cpu/cpu_vectors.c` built against the prototype with every switch, both the logged-bus and
  the flat build: "500 opcodes, 1462272 vectors (93978 data accesses), 0 mismatching vectors in 0 opcodes".

## 6. Ranked recommendations

The board estimates [D] give a range for each change:

- **low:** saved x86 instructions × 1.3 RV32 instructions per x86 instruction ÷ 360 MHz, at 1 instruction a cycle.
  Device code is small and hot in cache.
- **high:** saved x86 instructions × the board's average time per host x86 instruction for that game.

### 1. Cartridge mapping: `FP_MBC`, then `FP_ERAMW` (`gb_core.c` 14-25, 45-70)

- **Change:**
  - In `mbc_write`, remap only the ROM half whose bank changed, keeping `resync = 1` on each change.
  - Call `map_eram` only for writes at 0000-1FFF and 4000-7FFF. Writes to 2000-3FFF only set `mbc_lo`, which
    `map_eram` does not read.
  - In `map_eram`, replace `% eram_size` with `& (eram_size - 1)`. The sizes are powers of two: 0x800, 0x2000 and
    0x8000, after the clamp at `gb_init` 281.
  - Then map enabled cartridge RAM in `wmap` as well (`wmap[p] = rmap[p]`), and set `eram_dirty = 1` when it is
    mapped writable.
- **Gain:** 2.7k / 5.7k / 27.9k x86 a frame [M]; 10-19 / 21-41 / 100-295 µs on the board [D]. SML2's 367
  cartridge-RAM writes a frame stop calling `gb_write_slow`.
- **Risk: low.** The page pointers are byte-for-byte the same as before.
  - `eram_dirty` now means "enabled since load", not "written". Only `host/main.c --sav` reads it, at the end of
    `main`; the firmware does not save cartridge RAM.
  - If a firmware save is ever added, compare a checksum at save time instead, so as not to write flash on every
    RAM enable.
  - `host/main.c`'s `clone_into` already relocates `wmap` pointers into `gb_t`, so lockstep keeps working.

### 2. OAM DMA's wait loop: `FP_DMAWAIT` (`gb_interp.c` 43; depends on `gb_run.c` 55-102)

- **Change:** at entry to `gb_interp_run`, if PC ≥ 0x8000 and the bytes are 3D 20 FD (`DEC A; JR NZ,-3`), do `k`
  taken passes at once:
  - `k = min(A_passes - 1, (room - 5) / 16 + 1)`, with `room = horizon - cyc > 4`, and A = 0 counting as 256
    passes;
  - A −= k; Z = 0; N = 1; H as DEC8 sets it, `(A & 0xF) == 0xF`;
  - `cyc += 16k`, and `interp_insns` and `interp_cycles` updated;
  - return with PC at the DEC.

  The last pass, and any pass whose DEC would reach the horizon, are left to the interpreter. The dispatcher
  therefore sees the same instruction boundaries at and after the horizon. Before the horizon nothing can
  change: IF changes only at events or by writes, and the dispatcher has already checked halt, EI and pending
  interrupts.
- **Gain:** 6.7k / 6.6k / 6.6k x86 a frame [M]; 24-47 / 24-48 / 24-70 µs [D]. It removes about 37 of the ~41
  round trips a frame through the dispatcher and `interp()`. All three games run this same wait loop from HRAM.
  It is the usual OAM DMA routine (§4.2).
- **Risk: medium.** It is an idiom in the CPU path, and it relies on the dispatcher's order of checks in
  `gb_run.c`, which the main agent is changing. Keep it disabled when `on_insn` profiling is on, as the prototype
  does under `GB_PROFILE`. The block engine is not involved, because code in RAM is always interpreted.

### 3. PPU: `FP_LINES`, `FP_MODEQUIET` and `FP_QUIET` (`gb_ppu.c` 11-17, 33-66)

- **Change:**
  - **lines:** at the top of each pass in `gb_ppu_catch_up`, if `t` is at or past `line_t + 456`, do the rest of
    the line in one pass: for a visible line, mode 3 if dot < 80; if dot < 252, `span(drawn, 160)` when
    `drawn < 160`, then mode 0; then advance to the next line and call `line_start`. The side effects come in the
    same order as the four passes they replace.
  - **mode-quiet:** at the two mode changes inside a line, call `stat_update` only if `stat & 0x38`. LY and LYC do
    not change within a line, so without a mode source the line value cannot change.
  - **quiet:** in `stat_update`, `if (!(s & 0x78)) { stat_line = 0; return; }`. This is exact, because the line is
    0 when no source is selected.
- **Gain:** 6.3k / 6.9k / 6.9k x86 a frame [M]; 23-45 / 25-49 / 25-73 µs [D].
- **Risk: low to medium.** This is the PPU's core loop, but every frame and `cyc` stayed identical. Check that
  `stat_update` stays inlined, or put the guard at the call site; §5 shows what happens otherwise. Also update the
  header comment (see §7.1).

### 4. OAM DMA as one copy: `FP_DMA` (`gb_core.c` 211-218)

- **Change:** `const uint8_t *pg = g->rmap[v]; if (pg) memcpy(g->ppu.oam, pg, 0xa0); else` the existing loop.
  - This is identical to 160 `gb_peek` calls, because all 160 bytes share the page `v`.
  - It covers WRAM, cartridge RAM (SML2), ROM and VRAM.
  - The book's WRAM-only test would miss SML2.
- **Gain:** 1.7k x86 a frame [M]; 6-12 / 6-12 / 6-18 µs [D].
- **Risk: very low.**

### 5. Not recommended

- **`quiet` alone, as an extra test inside `stat_update`.** It costs SML 3k a frame on the host (§5).
- **An early return in `gb_catch_up` like the book's.** It runs 1-3 times a frame.
- **Moving time to M-cycles.** It brings no gain here.

### How to verify each change

`tools/recompile-game.sh GAME` checks blocks against the interpreter of the same runtime: lockstep over 4,000
frames, and 8,000 frames of hashes with and without blocks. A device change that is wrong in the same way for both
engines would still pass. So also compare against the runtime before the change:

1. Before changing anything, keep the 8,000-frame hashes:
   `cp build/games/GAME/hashes.txt /tmp/GAME.before` for sml, metroid2 and sml2.
2. Apply the change. Run `make cpu-test` and expect "cpu-test: PASS". Then run `tools/recompile-game.sh GAME`
   and expect "lockstep ... fail 0" and "equivalence: IDENTICAL over 8000 frames".
3. Run `cmp build/games/GAME/hashes.txt /tmp/GAME.before`. It must be identical: hash and `cyc` for every frame.
4. On the board, `tools/gbrv.py compare` should give 60 of 60 hashes, and the bench gives the µs per frame with
   renderer none.

## 7. Where the book's devices differ from ours in ways that could affect correctness

These are modelling choices, not bugs that the fast paths introduce; every prototype kept our behavior. They
matter if traces are ever compared with the book's machine, or against hardware.

1. **When a change point becomes visible: one dot earlier in ours.**
   - The book's full machine "process[es] every dot d with now <= d < T" (`lib/gb/machine.js` 45). A change point
     exactly at `now` "has not been processed yet" (94-96). `devices.js` keeps this with
     `horizon = next event + 1` (header 27-29).
   - So a read at exactly the M-cycle of mode 3, mode 0 or a line start sees the old mode or LY in the book.
   - Our `gb_ppu_catch_up(t)` applies the change at dot `t` when `t` reaches it (`gb_ppu.c` 40-43, 54-56, 59-63).
     A read at that cycle sees the new mode or LY.
   - Our dispatcher services an event when `cyc >= next_event` (`gb_run.c` 55). An interrupt requested at
     M-cycle e is therefore taken at an instruction boundary exactly at e; the book takes it only after T > e.
   - Our timer counts a tick at `div_base + kP` once `t >= ` that time (`gb_core.c` 79); `tim_index` in
     `devices.js` (655-665) counts it only once t is past it.
   - Our header comment, "processes every dot before t" (`gb_ppu.c` 5-6), describes the book's rule, not the code.
   - Our access times match the book's specification, which `make cpu-test` checks. So this is a real one-M-cycle
     offset in when STAT, LY and IF changes become visible and when interrupts are taken. It cannot show up in our
     checks, which compare our two engines with each other. Decide which convention is intended and fix either
     the comment or the code. Changing the code will change `cyc`, and possibly hashes.
2. **Mode-source events.** When any mode source is selected, we wake at every mode boundary (`gb_ppu.c` 76-81).
   The book finds each selected source's own point (`ppu_next`, 465-501). Ours is correct but costs extra
   `gb_service_events` calls in a game that uses HBlank or OAM STAT interrupts. None of our three games does.
3. **VBlank as an event.** We always schedule the start of VBlank, because our frame ends there. The book's
   `ppu_next` returns "never" when IE enables neither VBlank nor STAT (416-422), and its frame ends at the first
   catch-up after line 144. Both are fine; only where a frame ends differs.
4. **DMA from E000-FFFF.** Our `gb_peek` reads echo RAM for E0-FD (through `rmap`), and for page FF returns 0xFF
   for registers and HRAM for FF80-FFFE. The book's `peek` calls `io_read` for registers (1061-1063). Neither
   matches hardware for sources at or above E0, and no game uses them.
5. **A DIV write and TIMA.** The book counts TIMA's k-th tick at `base + k * period` for k >= 0, and `tim_index`
   is the ceiling of `(t - base) / period` (`devices.js` 638-640, 655-665). A DIV write sets `base = t` and leaves
   `tim.now = t` (767-769), so the book counts one extra tick right after every DIV write while the timer runs.
   Ours sets `div_base = tima_t = cyc` (`gb_core.c` 206), and its first tick comes one period later. Hardware does
   either, depending on the selected DIV bit at the moment of the write. Neither model reproduces it. The
   counters saw DIV writes in fewer than 1 % of frames in our three games.

## 8. Reproduce

```bash
cd build/devsurvey   # scratch; nothing here is committed
./build.sh base                         # bin/base-GAME from src/ (snapshot of runtime/ + host/main.c + games)
./build-cnt.sh                          # bin/cnt-GAME, counters to stderr at exit
./build-fast.sh all2 -DFP_QUIET -DFP_MODEQUIET -DFP_LINES -DFP_DMA -DFP_MBC -DFP_ERAMW -DFP_DMAWAIT
./cg.sh all2                            # callgrind, 20,000 frames, renderer none -> out/cg-all2-GAME-none.out
python3 cgsum.py out/cg-base-sml-none.out 20000   # categories
python3 cgtable.py quiet modeq lines ppu dma mbc eramw mbceramw dmawait all all2
./rv32.sh                               # RV32 -O2 static sizes of the device files (IDF 14.2 compiler)
```

- ROM names and start keys are in `games.sh`, from `tools/gbrv.py` ROMS and START.
- The outputs are in `build/devsurvey/out/`: `cg-*.out`, `cnt-GAME.txt`, `cnt2-GAME.txt` and `cgtable.md`.
- RV32 static sizes, -O2, base → all switches: `gb_ppu_catch_up.part.0` 173 → 178 instructions, `stat_update`
  47 → 49, `gb_write_slow` 423 → 456 [M]. The code grows little; the gains are in passes and calls avoided.
