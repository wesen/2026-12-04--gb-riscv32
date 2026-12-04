---
Title: 'Diary: device-fastpaths-survey'
Ticket: GBRV-002
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
DocType: log
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://ttmp/2026/12/04/GBRV-002--region-based-compilation-for-the-gb-to-rv32-recompiler-book-chapter-13-training-heat-and-flow-groups-of-blocks-device-fast-paths/reference/02-device-fast-paths-the-book-s-chapter-13-options-versus-our-runtime.md
      Note: the reference doc this diary produced
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T02:26:23.167475984-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: device-fastpaths-survey

Subagent diary for the device fast-path survey on GBRV-002: compare the three device options of the book's
Chapter 13 (`quiet`, `lines`, `dma` of `machine(rom, opts)` in `lib/hir/devices.js`) with our runtime's PPU,
scheduler and OAM DMA (`runtime/gb_ppu.c`, `runtime/gb_core.c`, `runtime/gb_run.c`), measure on the host where
device time goes for SML, Metroid II and SML2, and rank concrete changes. Research only: no commits, no serial
port, no edits to `runtime/`, `recomp/`, `host/`, `firmware/`; scratch files only under `build/devsurvey/`.
Format from `/AGENTS.md`.

## Step 1: Take the assignment, read the book's devices and our runtime

The main agent spawned me as a research subagent. I read `AGENTS.md`, created this diary with
`docmgr doc add --ticket GBRV-002 --doc-type log --title "Diary: device-fastpaths-survey"` (docmgr numbered it
`log/01-diary-device-fastpaths-survey.md`: the ticket had no log yet), then read Chapter 13 §13.3-13.5 and the
whole PPU/timer/bus/DMA/run part of `lib/hir/devices.js`, and our `gb.h`, `gb_ppu.c`, `gb_core.c`, `gb_run.c`
and `host/main.c`.

### Prompt Context
**User prompt (verbatim):** "You are a research subagent on ticket GBRV-002 in /home/manuel/code/wesen/2026-12-04--gb-riscv32. Read AGENTS.md first and obey it. The diary is mandatory: `docmgr doc add --ticket GBRV-002 --doc-type log --title \"Diary: device-fastpaths-survey\"` and write entries in the AGENTS.md format as you work. Do NOT commit, do NOT touch the serial port or the board, do NOT modify runtime/, recomp/, host/, firmware/ (the main agent is changing recomp/ and the dispatcher right now). You may create scratch files under build/devsurvey/ only.

## Context
This repo compiles Game Boy games (Super Mario Land, Metroid II, Super Mario Land 2) to C → RV32 for an ESP32-P4. The runtime (portable C) is runtime/gb_core.c (memory map, MBC1, timer, serial, interrupts, scheduler: gb_catch_up, gb_reschedule, gb_service_events), runtime/gb_ppu.c (lazy PPU timing; calls a span renderer from runtime/ppu_span.c), runtime/gb_run.c (dispatcher with an event horizon). The updated book workspace was just imported at imports/one-machine-many-targets/book/. Its new Chapter 13 (chapters/13-machine.md, read §13.3-13.5) writes the devices in Host IR (lib/hir/devices.js, 1,744 lines; options `quiet`, `lines`, `dma` of `machine(rom, opts)`) and measures three fast paths that cut device cost from ~41-55k to ~18-28k RV32 instructions per frame:
1. STAT's line examined only when a source is selected (`quiet`);
2. the rest of a PPU line in one step (`lines`): line start, two modes and one span, instead of stopping at each point;
3. OAM DMA from WRAM a word at a time (`dma`).
Also note §13.3: nextEvent computed by arithmetic per source; time in M-cycles; the PPU keeps its position as it moves.

## Goal
Determine which of these apply to OUR runtime and what they would gain, with evidence:
- Read devices.js for exactly how each option works (cite line numbers) and chapters/13-machine.md for the measured numbers.
- Read our gb_ppu.c/gb_core.c and describe how our PPU catch-up, STAT handling, next-event computation and OAM DMA currently work (cite lines). Our OAM DMA already copies 160 bytes at once via gb_peek; check whether a WRAM fast path (memcpy) applies.
- Measure on the host where the device time goes for our three games. Build a profiling binary into build/devsurvey/ (e.g. `gcc -O2 -pg` or use `perf stat`/`perf record` if available, or count calls with a copy of the runtime compiled with counters under build/devsurvey/ — do not edit the real runtime files). Use the existing host binaries build/host/gbrv-host-GAME (e.g. `./build/host/gbrv-host-sml \"roms/Super Mario Land (World) (Rev 1).gb\" --frames 20000 --keys 100:start:5 --monkey 77:500`; metroid2 keys \"300:start:5,400:start:5\", sml2 keys \"200:start:5,300:a:5,400:start:5\"; ROM names in tools/gbrv.py ROMS). Report the share of time in gb_ppu_catch_up / stat_update / gb_catch_up / gb_service_events / renderer / blocks / interpreter.
- Board numbers to anchor you (µs per Game Boy frame, renderer none = no drawing): Metroid II compiled 588, SML 420, SML2 1183; drawing with the words renderer adds 1.0-1.2 ms.

Write a reference doc: `docmgr doc add --ticket GBRV-002 --doc-type reference --title \"Device fast paths: the book's Chapter 13 options versus our runtime\"` with: how each book option works (with pseudocode), how our runtime does the same thing today, host measurements of where device time goes per game, and a ranked list of concrete changes to gb_ppu.c/gb_core.c with expected gain and risk (each must keep frame hashes identical; say how to verify: tools/recompile-game.sh GAME equivalence + lockstep, and `make cpu-test`). Mark measured vs derived numbers.

Final report to me (<= 350 words): doc path, the ranked recommendations with evidence, and anything in the book's devices that our runtime does differently in a way that could affect correctness."

**Assistant interpretation:** Explain the book's three device options from the source, contrast them with our
runtime line by line, profile our three games on the host to find the device share, and write a ranked,
verifiable list of changes into a new GBRV-002 reference doc.
**Inferred user intent:** Decide, with evidence rather than by analogy with the book, whether the Chapter 13
device fast paths are worth porting into our C runtime, and flag any semantic differences that could bite.
**Commit (code):** N/A (research only; the main agent commits)

### What I did
- Read `chapters/13-machine.md` (129 lines): the device cost table at lines 64-69 and the remaining-cost table at
  75-79; the whole-frame table at 89-99.
- Read `lib/hir/devices.js`: header 12-29, `WHOLE_LINE` 145-185, `ppu_stat_line` 203-249 (the `quiet` branch
  205-216), `ppu_line_start` 261-293, `ppu_advance` 297-388 (the `lines` branch 315-325), `ppu_until` 392-405,
  `ppu_next` 410-512, `ppu_write` 572-634, timer 641-784, `catch_up`/`set_horizon` 792-827, `dma` 970-1013 (the
  `dma` branch 974-997), `peek` 1016-1064, `rd_far`/`wr_far` 1070-1179, `run` 1357-1439, `machine()` 1538-1549.
- Read our `runtime/gb.h` (203 lines), `gb_ppu.c` (148), `gb_core.c` (341), `gb_run.c` (125) and `host/main.c`.
- Checked tools: `perf` is installed but `/proc/sys/kernel/perf_event_paranoid` is 4, so unprivileged `perf` is
  unavailable; `valgrind`/`callgrind_annotate` and `gprof` are available.

### Why
- The book's options are written against the book's device code; whether they pay off here depends on how our
  C already does the same thing, so both sides had to be read before measuring.

### What worked
- Our runtime already has the shape the book's options aim for in several places (details in Step 2).

### What didn't work
- `perf`: `cat /proc/sys/kernel/perf_event_paranoid` → `4`. I will use callgrind (instruction counts, comparable
  in kind to the book's RV32 instruction counts) and call counters in a copied runtime instead.

### What I learned
- The book's `ppu_next` (devices.js 416-422) returns "never" when IE enables neither VBlank nor STAT; our
  `gb_ppu_next_event` (gb_ppu.c 69-73) always includes the start of VBlank, because our frame ends there.
- The book's `catch_up` (devices.js 792-806) returns early when both devices are already at t; ours calls the
  PPU, timer and serial catch-ups every time (gb_core.c 109-113).

### What was tricky to build
N/A (reading only).

### What warrants a second pair of eyes
N/A yet.

### What should be done in the future
- Measure (Step 2 onward).

### Code review instructions
N/A (no code).

### Technical details
- Book option defaults: `quiet = true, lines = true, dma = true` (devices.js 1544-1546).

## Step 2: Snapshot the runtime, profile with callgrind, count device events

I copied the runtime, `host/main.c` and the three games' generated C into `build/devsurvey/` (HEAD `ec709db`; the
main agent was already editing `gb.h`/`gb_run.c` for regions, so a snapshot keeps my numbers stable), built one
binary per game, checked that its frame hashes equal the real `build/host/gbrv-host-GAME` binaries, and measured
three ways: wall clock, callgrind instruction counts per function, and a counter build that records why and how
often the PPU is caught up. The device picture differs from the book's: our PPU timing is ~16-17k x86
instructions a frame, about the book's 15k, but the cartridge (bank remapping, SML2's cartridge-RAM writes) costs
as much again and is not one of the book's three options.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Measure where device time goes on the host for the three games.
**Inferred user intent:** Evidence for which fast paths matter here.
**Commit (code):** N/A

### What I did
- `build/devsurvey/src/` = copies of `runtime/*`, `host/main.c` (patched only to add `--renderer none`, a span
  function that draws nothing, like the firmware's); `build/devsurvey/games/GAME/{gen,registry.c}` = copies of
  `build/games/GAME/`. `build/devsurvey/build.sh base` builds `bin/base-GAME` with the Makefile's flags
  (`-std=gnu11 -O2 -g`).
- Equivalence of the snapshot: `bin/base-GAME ROM --frames 8000 --keys START --monkey 77:500 --hash-every 1` vs the
  same with `build/host/gbrv-host-GAME`: "sml snapshot == real binary (8000 frames)", same for metroid2 and sml2;
  all three also equal `build/games/GAME/hashes.txt`.
- Wall clock, 20,000 frames, best of 3 (`--renderer none` / `words`): SML 4.55 / 19.2 µs per frame, Metroid II
  8.45 / 30.3, SML2 13.3 / 32.75. Board (GBRV-001 diary Step 9) none: 420 / 588 / 1183 µs, i.e. 92x / 70x / 89x.
- `valgrind --tool=callgrind` on `bin/base-GAME`, 20,000 frames, none and words; `build/devsurvey/cgsum.py` groups
  self cost by function name into categories (blocks `bNN_XXXX`, dispatcher, interpreter, PPU timing, scheduler,
  MBC remap, bus slow path, renderer) and drops the one-time `gb_crc32` of the ROM at start.
- Counter build: `build/devsurvey/cnt/` = the runtime copy with `devcnt.h` counters (catch-up calls by caller,
  loop iterations by branch, spans, whole lines, `stat_update` calls and STAT sources, IE, next-event source,
  OAM DMA source, MBC writes, slow writes, IO registers); `build-cnt.sh` builds `bin/cnt-GAME`; counters go to
  stderr at exit. Its hashes over 20,000 frames equal `bin/base-GAME`'s for all three games.

### Why
- callgrind counts instructions, the same kind of number as the book's RV32 counts (x86 instead of RV32), and is
  exact and repeatable; `perf` is not available (paranoid = 4).
- The counters explain the instruction counts: how many lines, how many state changes, why the PPU is caught up.

### What worked
- Self cost per frame, x86 instructions, renderer none (excluding gb_crc32): SML 59,085, Metroid II 82,142,
  SML2 111,942. PPU timing (`gb_ppu_catch_up` + `stat_update` + PPU read/write/next) 17,282 / 16,746 / 16,018
  (29.3 / 20.4 / 14.3 %). MBC remap (`gb_map_rom` + `map_eram`) 4,191 / 8,440 / 16,457 (7.1 / 10.3 / 14.7 %).
  Bus slow path 3,285 / 4,378 / 17,698 (5.6 / 5.3 / 15.8 %). Scheduler (service/catch-up/reschedule/timer)
  420 / 94 / 100. Dispatcher `gb_run_frame` self 16,800 / 29,014 / 31,786 (28-35 %). Blocks 9,096 / 14,628 /
  20,270. Interpreter 7,624 / 8,449 / 9,224. With `words` the renderer adds ~231k / 258k / 249k a frame.
- Counters per frame (20,000 frames, seed 77): ~442 `stat_update` calls and ~590 loop iterations in
  `gb_ppu_catch_up` (m2->3 ~143, span ~143-151, m3->0 ~143, end-of-line ~153); 145-149 of 154 lines are passed
  whole by one catch-up call; 141-142 whole-line spans.
- STAT sources: SML selects only LYC (STAT = 0x40) on all 440 calls; Metroid II and SML2 select none (all calls
  would take the book's `quiet` exit).
- next_event: SML 3.07 service calls a frame (VBlank 1.02, LYC 1.03, timer 1.09); Metroid II and SML2 1.0
  (VBlank only). Catch-ups by caller: SML STAT reads 10.3, service 3.1, PPU writes 3.1, VRAM writes 2.7, DMA 1.0;
  Metroid II VRAM writes 19.0, STAT reads 9.5, PPU writes 6.4; SML2 VRAM writes 24.5, PPU writes 5.4, LY reads 3.5.
- OAM DMA: one a frame in all three; SML and Metroid II from WRAM, SML2 from cartridge RAM (A000-BFFF).
- MBC: writes to 2000-3FFF 6.0 / 16.3 / 16.3 a frame, bank really changed 5.3 / 10.6 / 14.2; `gb_map_rom` runs on
  every change (128 page pointers), `map_eram` (32 pages, a `%` each) on every MBC write.
- SML2 writes cartridge RAM 366.7 times a frame, all through `gb_write_slow` (ERAM has no `wmap` entry so that
  the slow path can set `eram_dirty`).

### What didn't work
- My first `cgsum.py` grouped by file and counted inlined `gb.h` code of block functions as "gb.h"; regrouped by
  function name (block functions are `bNN_XXXX`).

### What I learned
- Our PPU already keeps its position (`line_t`, `ly`, `ppu_now`), finds next events by arithmetic and draws one
  span per line, so of the book's options only `quiet` and `lines` touch our hot path, and only the PPU third of
  the device cost. The cartridge costs are ours alone: the book's `cart_write` stores a bank number, ours
  rewrites the page table.
- The dispatcher's own loop (`gb_run_frame` self, ~60-80 x86 instructions per block dispatch) is the largest
  single item; it is the main agent's area (regions), not a device.

### What was tricky to build
- Attributing a catch-up to its caller without changing signatures: a global `dc_cu_why` set just before the
  call and reset inside `gb_ppu_catch_up` (`gb_catch_up` passes through to it first).
- Attributing next_event to its source: recompute VBlank, LYC and mode candidates exactly as
  `gb_ppu_next_event` does and compare.

### What warrants a second pair of eyes
- x86 instruction counts are a proxy for RV32: the ratios between categories should carry over better than the
  absolute numbers; board time also includes cache misses on generated code, which callgrind does not see.

### What should be done in the future
- Prototype the changes in a copy and measure them (Step 3).

### Code review instructions
- `build/devsurvey/build.sh`, `build-cnt.sh`, `cgsum.py`, `cnt/runtime/devcnt.h`; outputs in `build/devsurvey/out/`
  (`cg-base-GAME-{none,words}.out`, `cnt-GAME.txt`).

### Technical details
- Run: `bin/cnt-GAME ROM --frames 20000 --keys START --monkey 77:500 --hash-every 1 --renderer words 2> out/cnt-GAME.txt`.
- Blocks run per frame (stats): SML 203, Metroid II 347, SML2 390; lookups (dispatches) SML 251 a frame.

## Step 3: Prototype every candidate in a copy, prove the hashes identical, count what each saves

To turn the profile into numbers for each recommendation, I wrote the candidates as compile-time switches in a
third copy of the runtime (`build/devsurvey/fast/runtime`, never the real `runtime/`), built one binary per
switch and game, and checked each against the snapshot. Every switch kept every frame hash, `cyc`, and the run
statistics identical, and lockstep and the CPU vectors still pass with all of them on.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Turn the ranked list into measured, verified gains rather than estimates.
**Inferred user intent:** Recommendations the main agent can apply with confidence.
**Commit (code):** N/A

### What I did
- Switches in `fast/runtime/gb_ppu.c`: `FP_QUIET` (the book's `quiet`: `stat_update` returns with the line low
  when STAT selects no source), `FP_MODEQUIET` (at a mode change inside a line, skip `stat_update` when no mode
  source is selected: LY and LYC are unchanged, so the line cannot change), `FP_LINES` (the book's `lines`: when
  t is at or past the line's end, mode 3, the rest of the line in one span, mode 0, next line, in one iteration).
- In `fast/runtime/gb_core.c`: `FP_DMA` (OAM DMA source page mapped in `rmap` → one `memcpy` of 160 bytes; the
  160 bytes never cross a 256-byte page), `FP_MBC` (remap only the ROM half whose bank changed; skip `map_eram`
  for 2000-3FFF writes; a mask instead of `%` per page), `FP_ERAMW` (enabled cartridge RAM also in `wmap`, so
  block writes take the fast path; `eram_dirty` set when it is mapped writable).
- In `fast/runtime/gb_interp.c`: `FP_DMAWAIT`, found through a second counter run (interpreter calls by PC
  region): all three games run the standard HRAM DMA routine, ~40.7 `gb_interp_run` calls a frame from HRAM, of
  which ~38.7 start at `DEC A; JR NZ,-3` (3D 20 FD), 77 instructions and ~615 T-cycles a frame. The switch does the
  taken passes whose DEC ends before the horizon at once (A, Z=0, N=1, H as DEC8, cyc, stats), leaving the last
  pass and any pass that reaches the horizon to the interpreter.
- `build-fast.sh VARIANT -DFP_...` for quiet, modeq (quiet+modequiet), lines, ppu (all three PPU), dma, mbc,
  eramw, mbceramw, dmawait, all (all but dmawait), all2 (everything).
- Checks, against `bin/base-GAME` (default `words` renderer, so the hashes cover the pictures):
  - each single variant, 8,000 frames seed 77: 21 of 21 "identical (8000 frames)";
  - all, 20,000 frames seed 77: "IDENTICAL hashes+cyc over 20000 frames" x3; seeds 1 and 5, 8,000 frames: equal x6;
    `--no-blocks` 8,000 frames: equal x3;
  - all2 and dmawait, 20,000 frames: "identical over 20000 frames" x6; all2 `--no-blocks`: equal x3;
  - final stats line (minus seconds/fps), base vs dmawait: same md5 for all three games;
  - lockstep, 4,000 frames seed 99: all and all2 `"lockstep_fail":0` for all three games;
  - CPU vectors: `tests/cpu/cpu_vectors.c` built against the prototype with every switch (`bin/cpu_vectors_*_fast`):
    "500 opcodes, 1462272 vectors ... 0 mismatching vectors" for both the logged-bus and flat builds.
- RV32: `rv32.sh` compiles `gb_ppu.c`/`gb_core.c` (base and all) with the IDF 14.2 compiler at -O2; static size of
  `gb_ppu_catch_up.part.0` 173 → 178 instructions, `stat_update` 47 → 49, `gb_write_slow` 423 → 456.

### Why
- A measured instruction count per change, with equivalence evidence, is what the main agent needs to decide.

### What worked
- callgrind, x86 instructions per frame, renderer none, 20,000 frames (base SML 59,085 / Metroid II 82,142 /
  SML2 111,942): quiet +3,065 / -958 / -992; modeq -2,238 / -2,828 / -2,837; lines -3,455 / -3,351 / -3,454;
  all (without dmawait) -10,682 (-18.1 %) / -14,340 (-17.5 %) / -36,531 (-32.6 %). The rest in Step 4.

### What didn't work
- `quiet` alone made SML slower (+3,065 x86 a frame): SML selects LYC, so the test never exits early, and the
  larger `stat_update` was no longer inlined into `gb_ppu_catch_up` (callgrind: `stat_update` self 80.3M → 158.4M
  Ir over 20,000 frames). The early exit has to be a test at the call site (or `FP_MODEQUIET`'s form), not a
  bigger callee.
- A zsh pitfall in my own check loop: `$mode` holding "--monkey 1:500" was passed as one argument ("unknown option
  --monkey 1:500") and both sides failed identically; I reran with the seed as its own word before believing it.

### What I learned
- SML2 runs its OAM DMA from cartridge RAM, so a WRAM-only DMA fast path (the book's) would miss it; the page
  table's `rmap[v]` covers WRAM, cartridge RAM, ROM and VRAM in one test.

### What was tricky to build
- `FP_DMAWAIT`'s bound: pass j's DEC ends at cyc + 16(j-1) + 4, the only point inside a pass where the interpreter
  would stop for the horizon, so k = (room - 5) / 16 + 1 passes (room = horizon - cyc > 4), at most A - 1.

### What warrants a second pair of eyes
- `FP_DMAWAIT` assumes the dispatcher has already done its checks (events, halt, EI, interrupts) before calling
  `gb_interp_run`, and that nothing can change IF or IME before the horizon; true for `gb_run.c` as snapshotted,
  and must stay true if the main agent's dispatcher changes.
- `FP_ERAMW` changes `eram_dirty` from "written" to "enabled"; only `host/main.c --sav` reads it today.

### What should be done in the future
- Measure the remaining variants (Step 4) and write the reference doc.

### Code review instructions
- `build/devsurvey/fast/runtime/{gb_ppu.c,gb_core.c,gb_interp.c}`: search for `FP_`.

### Technical details
- Interpreter by region (20,000 frames, `out/cnt2-GAME.txt`): ROM 7.2 / 10.6 / 14.4 calls a frame, HRAM 40.9 /
  40.7 / 40.4; the idiom 38.9 / 38.7 / 38.4 calls, 618 / 616 / 611 T-cycles a frame.

## Step 4: Measure the rest, write the reference doc, check the conventions against the book

I measured the remaining variants (mbc, eramw, mbceramw, dmawait, all2) with callgrind, timed base against all2 on
the host, and wrote `reference/02-device-fast-paths-the-book-s-chapter-13-options-versus-our-runtime.md`. While
writing §7 I read `lib/gb/machine.js`'s `advance` and found a real convention difference: the book processes a
change point only once time is past it, ours as soon as time reaches it.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Finish the measurements and write the reference doc with the ranked list.
**Inferred user intent:** A decision document the main agent can act on.
**Commit (code):** N/A

### What I did
- `./cg.sh mbc eramw mbceramw dmawait all2`, then `python3 cgtable.py ... > out/cgtable.md` (run from
  `build/devsurvey`: the script uses relative paths, so the first attempt from the repository root printed
  nothing useful; rerun by hand).
- Host wall clock, best of 5, 20,000 frames, base → all2 (load average ~5): none SML 4.6 → 3.9 µs, Metroid II
  9.0 → 6.3, SML2 11.3 → 7.8; words 22.8 → 22.75, 28.05 → 25.65, 35.8 → 29.8.
- Derived board ranges: low = x86 saved × 1.3 / 360 MHz; high = x86 saved × the game's board ns per host x86
  instruction (420 µs / 59,085 = 7.11 ns, 588 / 82,142 = 7.16, 1183 / 111,942 = 10.57).
- Wrote the reference doc; `docmgr doc relate` for both docs; `docmgr doctor --ticket GBRV-002`: "All checks
  passed".

### Why
- The doc is the deliverable; the conventions section answers the "differences that could affect correctness"
  part of the request.

### What worked
- x86 instructions per frame, renderer none: mbc -2,668 / -5,729 / -12,823; eramw alone +428 / +863 / -13,655;
  mbc+eramw -2,668 / -5,729 / -27,893; dmawait -6,676 / -6,640 / -6,579; all2 41,727 (-29.4 %) / 61,161
  (-25.5 %) / 68,832 (-38.5 %).
- After all2 the dispatcher is the largest item left (15.7k / 27.9k / 30.7k), then PPU timing (~9-11k, ~60-70
  x86 per line).

### What didn't work
- `FP_ERAMW` without `FP_MBC` costs SML and Metroid II a little (`map_eram` runs on every MBC write and now
  stores `wmap` too); recorded in the doc as "apply together".

### What I learned
- `lib/gb/machine.js` 45: "advance to T: process every dot d with now <= d < T", and 94-96: "A change point
  exactly at `now` has not been processed yet". Ours applies the point at dot t when catch-up reaches t
  (`gb_ppu.c` 40-43, 54-56, 59-63) and services events at `cyc >= next_event` (`gb_run.c` 55); our header comment
  (`gb_ppu.c` 5-6) states the book's rule. Since `make cpu-test` aligns our access times with the book's spec,
  this is a one-M-cycle offset in when STAT/LY/IF changes are seen and interrupts are taken, invisible to our
  interpreter-vs-blocks checks.
- The book's timer counts a tick at k = 0 after a DIV write (`tim_index` ceiling, `tim_write` sets only `base`);
  ours does not.

### What was tricky to build
- Keeping derived and measured numbers apart in the doc: every number carries [M], [B] or [D].

### What warrants a second pair of eyes
- The boundary-convention finding (doc §7.1): a design decision for the main agent/user, not something to
  change in passing, since changing it moves `cyc` and possibly hashes.
- The 1.3 RV32-per-x86 factor in the low board estimate is an assumption, not a measurement.

### What should be done in the future
- Port the ranked changes one at a time into `runtime/` (main agent), each verified against the pre-change
  `build/games/GAME/hashes.txt`, then bench on the board with renderer none.

### Code review instructions
- Read the doc §6 (recommendations) and §7 (conventions); the prototype code is in
  `build/devsurvey/fast/runtime/` (search `FP_`).

### Technical details
- Outputs: `build/devsurvey/out/cgtable.md`, `cg-VARIANT-GAME-none.out`, `cnt-GAME.txt`, `cnt2-GAME.txt`.
