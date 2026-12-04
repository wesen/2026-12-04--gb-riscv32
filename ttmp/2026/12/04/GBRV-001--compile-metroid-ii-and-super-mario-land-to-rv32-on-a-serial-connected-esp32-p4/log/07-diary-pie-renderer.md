---
Title: 'Diary: pie-renderer'
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: log
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://firmware/main/CMakeLists.txt
      Note: GBRV_PIE define
    - Path: repo://firmware/main/app_main.c
      Note: console pie test / pie bench
    - Path: repo://runtime/ppu_span.c
      Note: sprites_words/ppu_span_sprites/ppu_window_line shared with the PIE renderer
    - Path: repo://runtime/ppu_span_pie.c
      Note: the PIE span renderer, self-test and bench
    - Path: repo://ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/08-pie-span-host-check.c
      Note: host check with emulated PIE
    - Path: repo://ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/09-pie-vs-words-hashes.py
      Note: board hash comparison words vs pie
    - Path: repo://ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/10-span-stats.c
      Note: span and sprite statistics per frame
ExternalSources: []
Summary: "PIE span renderer for the ESP32-P4: design, board self-test, hash equality with words on metroid2/sml/sml2, timings; PIE costs ~2.5 cycles per operation and q3 is not saved by ESP-IDF 5.4.2."
LastUpdated: 2026-12-04T02:52:50.458603136-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: pie-renderer

Subagent diary for the PIE span renderer on GBRV-001: a Game Boy PPU span renderer that uses the ESP32-P4's real PIE
SIMD instructions, checked pixel for pixel against `ppu_span_words` on the board and measured there. Format from
`/AGENTS.md`. This agent owns the serial port and `build/fw` until it reports back.

## Step 1: Take the assignment, read the renderers, PIE facts and the FreeRTOS PIE save code

I read the existing renderers (`runtime/ppu_span.c`, `ppu_span.h`), the book's section 12.4 (the PIE *model*:
eleven operations in custom-0 encodings), the firmware hooks (`firmware/main/CMakeLists.txt` already picks up
`runtime/ppu_span_pie.c`; `app_main.c` already has `#ifdef GBRV_PIE` for `renderer pie` and F6), the platform
reference's PIE section, and the FreeRTOS port's lazy PIE context switch in ESP-IDF 5.4.2. The toolchain accepts
every PIE mnemonic I plan to use (assembled and disassembled a probe file; see Technical details).

The key finding is a limit in ESP-IDF itself: `pie_save_regs`/`pie_restore_regs` in
`components/freertos/FreeRTOS-Kernel/portable/riscv/portasm.S` save and restore q0, q1, q2, q4, q5, q6, q7 and
**not q3** (same in 5.5.4). The renderer therefore does not use q3. Its restore also swaps SAR and FFT_BIT_WIDTH
(it writes the low 4 bits, which hold FFT_BIT_WIDTH, into SAR and vice versa); SAR_BYTES, which `esp.src.q` uses,
is restored correctly.

### Prompt Context
**User prompt (verbatim):** "You are the PIE-renderer subagent on ticket GBRV-001 (the PIE span renderer task) in
/home/manuel/code/wesen/2026-12-04--gb-riscv32. [...] ## Goal Write a span renderer for the Game Boy PPU that uses
the ESP32-P4's real PIE SIMD instructions, prove it pixel-identical to the existing `ppu_span_words` on the board,
and measure it. [...] ## Deliverable - runtime/ppu_span_pie.c (or .S + .c), the CMake/define change, any small
app_main.c change needed. Commit at a validated boundary [...] Final report to me (<= 300 words): commit hash,
verification result per game (hash equality), bench numbers (us/frame words vs pie vs none per game), what PIE
instructions you used, any limits (alignment, context-switch state) and your diary path." (abridged here only in
the middle; the full brief is the main agent's message that started this subagent)
**Assistant interpretation:** Implement `ppu_span_pie` with real `esp.*` instructions, enable it with a GBRV_PIE
define, show identical `#HASH` lines against `words` for metroid2, sml and sml2 on the board, bench it.
**Inferred user intent:** Find out what the P4's SIMD unit buys for the picture on real hardware, not on the
book's model, without risking correctness.
**Commit (code):** N/A (reading only)

### What I did
- Read `runtime/ppu_span.c` (ref, span, packed, words, and the model `ppu_span_vec`), chapter 12 section 12.4.
- `grep -n "pie" ~/esp/esp-idf-5.4.2/components/freertos/FreeRTOS-Kernel/portable/riscv/portasm.S` and read
  `pie_save_regs`/`pie_restore_regs` (lines 259-325).
- Checked `build/fw/compile_commands.json`: every file is compiled with
  `-march=rv32imafc_zicsr_zifencei_xesppie -mabi=ilp32f ... -O2`.
- Assembled a probe of the instructions with `riscv32-esp-elf-gcc -march=rv32imafc_zicsr_zifencei_xesppie
  -mabi=ilp32f -c syn.S` and disassembled it: all accepted.
- The emulator struct `gb_t G` is a static in internal SRAM (`app_main.c:39`), `struct ppu` has
  `fb[...] __attribute__((aligned(16)))`, so `G.ppu` and `fb` are 16-byte aligned and each 160-byte line starts on
  a 16-byte boundary (160 = 10 x 16). `vram` is at offset 0 of the struct, also 16-aligned.
- The emu task is pinned to core 1 (`xTaskCreatePinnedToCore(emu_task, ..., 1)`), the LCD task to core 0.

### Why
The renderer must not depend on state the RTOS may lose, and its loads/stores must meet PIE's alignment rules.

### What worked
The toolchain needs no extra flags; ESP-IDF already builds with `xesppie`.

### What didn't work
N/A

### What I learned
- ESP-IDF 5.4.2 enables PIE lazily per task: the first PIE instruction of a task traps, the handler gives the core's
  PIE unit to that task and saves the previous owner's registers (minus q3). Interrupt handlers may not use PIE.
  If only the emu task ever uses PIE (true here: GCC never emits PIE by itself), nothing is ever saved and even q3
  would survive; avoiding q3 makes the renderer safe even if another task on core 1 starts using PIE.

### What was tricky to build
N/A yet.

### What warrants a second pair of eyes
The q3 omission in IDF's save routine: confirm it is not compensated elsewhere (I found no other save of q3).

### What should be done in the future
Report the q3 omission upstream if it is still present in current ESP-IDF.

### Code review instructions
N/A (no code yet).

### Technical details
Probe assembled (all accepted): `esp.vldbc.16.ip`, `esp.vldbc.8.ip`, `esp.vld.128.ip`, `esp.vst.128.ip`,
`esp.vld.l.64.ip`, `esp.vld.h.64.ip`, `esp.andq`, `esp.orq`, `esp.xorq`, `esp.notq`, `esp.vcmp.eq.u8`,
`esp.vunzip.8`, `esp.vzip.8`, `esp.src.q`, `esp.src.q.qup`, `esp.movx.w.sar.bytes`, `esp.movx.r.sar.bytes`,
`esp.zero.q`, `esp.ld.128.usar.ip`, `esp.movi.32.q`, `esp.vst.l.64.ip`, `esp.srci.2q`, `esp.slci.2q`.

## Step 2: Write ppu_span_pie.c, check it on the host with emulated PIE, build, and pass the board self-test

I wrote `runtime/ppu_span_pie.c`. It is the book's `ppu_span_vec` re-thought for the real instruction set: instead
of the model's 2 KB mask table (`EXPM`, four 8-byte loads per 16 pixels) it loads each tile row's two bytes with
one `esp.vldbc.16.ip` straight from VRAM (broadcast to all eight halfwords), turns them into bit masks with
`esp.andq` + `esp.vcmp.eq.u8` against a constant `BITS = {80 80 40 40 .. 01 01}`, and separates the planes of two
tiles with one `esp.vunzip.8`. The palette is the model's xor formula, with the C and S0 terms compiled out when they
are zero (BGP 0xe4 needs neither). `esp.src.q.qup` does the fine scroll and moves the current vector into the
previous one in one instruction. The span's ends are kept by saving the bytes outside it and putting them back. The
sprite pass is the word renderer's, shared through a new `ppu_span_sprites` (and `ppu_window_line`) in
`runtime/ppu_span.c`, where `sprites_words` is `always_inline` so `ppu_span_words` itself compiles as before.

The same source compiles on the host with `PIE_EMULATE` (operations emulated in C) in
`scripts/08-pie-span-host-check.c`; it passed first time. The first firmware build failed in the assembler (address
register class, below); after binding each pointer to t3-t6 it built, and on the board `pie test` found every
operation as assumed and 6,300 random cases (~140,000 spans) identical to `ppu_span_words`.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Build the renderer and prove the instructions mean what the code assumes before
spending board time on game runs.
**Inferred user intent:** A correct PIE renderer, verified on hardware.
**Commit (code):** N/A yet

### What I did
- `runtime/ppu_span_pie.c`: `ppu_span_pie`, a row kernel in four variants (C term on/off x S0 term on/off), and
  `ppu_span_pie_selftest(seed, n)`: checks vldbc.16, vldbc.8, andq/orq/xorq, vcmp.eq.u8, vunzip.8 and src.q.qup
  (all 16 shifts) against expected bytes, then n random machine states (random VRAM/OAM/fb/registers, half the
  sprites near visible lines, BGP 0xe4 half the time), each drawn as random lines cut into up to five spans with
  registers (scx, scy, bgp, wx, lcdc, obp0) changed between spans, by `ppu_span_words` into one copy and
  `ppu_span_pie` into another; compares the whole frame buffer and the window/sprite state.
- `runtime/ppu_span.c/.h`: `sprites_words` (always_inline), `ppu_span_sprites`, `ppu_window_line`.
- `firmware/main/CMakeLists.txt`: `target_compile_definitions(${COMPONENT_LIB} PRIVATE GBRV_PIE)` when
  `ppu_span_pie.c` exists. `firmware/main/app_main.c`: console `pie test [CASES] [SEED]` (prints `#PIE PASS|FAIL`)
  and the help line.
- Host: `cc -O2 -Wall -DGBRV_PIE -Iruntime -o $O/pie-check $S/08-pie-span-host-check.c runtime/ppu_span.c` then
  `pie-check 1 3000` -> `pie: 3000 random cases, 66566 spans, 0 cases differ` / `q3 untouched` / `PASS`; seeds 2,
  3, 12345 with 5000 cases: PASS. Mutation check (keeping one head byte too few): `300 random cases, 6515 spans,
  158 cases differ` / `FAIL`, so the test can fail.
- `tools/fw-build.sh` (no recompile job was running: `ps -eo args | grep -E "gbrv-recomp|region-cap-sweep|
  recompile-game"` minus shells was empty), `python3 -I tools/gbrv.py flash`, then
  `python3 -I tools/gbrv.py cmd pie test 300 1`, `... pie test 3000 2`, `... pie test 3000 99`.

### Why
A wrong guess about an operand order (which register gets the even bytes, which half `src.q` reads first) would
show up as wrong pictures far away from the cause; testing each operation alone first localises it.

### What worked
- Board: `pie: operations ok`, `pie: 300 random cases, 6515 spans, 0 cases differ`, `#PIE PASS`; then
  `3000 random cases, 66663 spans, 0 cases differ` (seed 2) and `3000 random cases, 66920 spans, 0 cases differ`
  (seed 99).
- The semantics assumed from the ESP32-S3 EE instructions hold on the P4: `esp.vunzip.8 qa, qb` puts the even
  bytes of {qb:qa} in qa and the odd ones in qb; `esp.src.q.qup qd, qa, qb` gives bytes SAR_BYTES.. of {qb:qa}
  and then sets qa = qb; `esp.vldbc.16.ip` broadcasts the little-endian halfword.

### What didn't work
- First firmware build (`tools/fw-build.sh`, rc=2):
  `runtime/ppu_span_pie.c:70: Error: illegal operands `esp.vldbc.8.ip q4,s5,0'` and
  `runtime/ppu_span_pie.c:106: Error: illegal operands `esp.vst.128.ip q6,a6,0'`. Probing every register with the
  assembler showed PIE's address operand accepts only x8-x15 and x24-x31. GCC 14.2 has no constraint for that
  class (`"cr"` gives `error: impossible constraint in 'asm'`), so each memory operation binds its pointer to a
  local register variable (`register const void *pr_ __asm__("t3")`, t3-t6).
- The first `cmd` after flashing printed `unknown command � (try help)` (a garbage byte from the reset); the
  command itself ran.

### What I learned
PIE load/store/SAR instructions encode the address register in 4 bits (x8-x15, x24-x31), like RVC's 3-bit fields
plus x24-x31. Inline asm must pin such operands with register variables.

### What was tricky to build
Keeping one source for the board and for a host emulation: the PIE operations are macros (`PIE_AND`, `PIE_SRCQUP`,
...) whose meaning is defined twice, as `esp.*` asm and as C loops; the board self-test checks that the two agree.

### What warrants a second pair of eyes
- The head/tail save-restore writes bytes outside the span and puts them back; safe because the LCD task only reads
  a copy made at the end of a frame (`offer_frame` on the emu task).
- The renderer keeps q0-q2 (palette) and q4 (BITS) across C statements in one call; GCC never emits PIE itself.

### What should be done in the future
N/A

### Code review instructions
Start at `runtime/ppu_span_pie.c` (`shade16`, `row_body`), compare `ppu_span_pie` with `ppu_span_words` in
`runtime/ppu_span.c`; run the host check (command in the script header) and `pie test 3000 2` on the board.

### Technical details
Register probe: `for i in $(seq 0 31); do printf "  .text\n  esp.vld.128.ip q1, x$i, 0\n" > t.S;
riscv32-esp-elf-gcc -march=rv32imafc_zicsr_zifencei_xesppie -mabi=ilp32f -c t.S -o t.o && printf "x%d " $i; done`
-> `x8 x9 x10 x11 x12 x13 x14 x15 x24 x25 x26 x27 x28 x29 x30 x31`. Firmware image after the fix:
`build/fw/gbrv-p4.bin` 3522672 bytes, sha256 `ddb44d4d...ea99e91`; partition table sha256 `72721dc3...86571d30`
(unchanged table, app-only flash at 0x10000).

## Step 3: First game comparison and bench; find where the time goes; choose the sprites with PIE too

With the first renderer flashed, `scripts/09-pie-vs-words-hashes.py metroid2,sml,sml2 3000 10` gave 300 equal
hashes per game, and `tools/gbrv.py bench` showed pie well ahead of words but less than the background alone
promised. To see why I counted spans on the host (`scripts/10-span-stats.c`: ~150 spans per frame, 93-97 % of
them whole lines, so per-span overhead is not it) and added `pie bench [FRAMES]`, which times the renderers alone on
the current picture with and without sprites, the sprite choice alone, and single PIE operations. The answer: the
background with PIE costs ~74k cycles a frame against ~272-297k for words (3.2 vs 11.8-12.9 cycles per pixel), and
the sprite pass, identical in both, was most of what was left; in it, `choose_sprites` (40 OAM entries scanned per
line) cost 411 cycles per line, ~59k a frame.

So I wrote `choose_sprites_pie`: OAM's forty y bytes gathered with three `esp.vunzip.8` per 16 entries and
range-tested with `esp.vcmp.gt.u8`/`esp.vcmp.lt.u8`, then the same first-ten/stable-x insertion as the original.
226 cycles per line instead of 412. The per-operation timings explain why it is not better: every PIE operation
costs 2-3.4 cycles, and scalar instructions do not overlap with them.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Measure the renderer properly and spend effort where the time is.
**Inferred user intent:** An honest number for what PIE buys, and the renderer as fast as is reasonable.
**Commit (code):** N/A yet

### What I did
- `python3 -I scripts/09-pie-vs-words-hashes.py metroid2,sml,sml2 3000 10` (first renderer).
- `python3 -I tools/gbrv.py bench metroid2,sml,sml2 3000 words,pie,none` (first renderer).
- `scripts/10-span-stats.c` on the host (interpreted, same key script as the board), then extended it to count
  sprite rows drawn and rows drawn behind the background.
- `pie bench 200` after `run 1500 <start keys> 77:500 0` in each game; `choose_sprites_pie` and its tests
  (`esp.vcmp.gt.u8`/`lt.u8` in the operation check; a crowd of forty sprites in a 24-line band with few x values in
  a quarter of the random cases; `spr[]` compared too).
- Mutation checks of the new test (host): `y + 17` -> `y + 16`: 378 of 1000 cases differ; limit 10 -> 9: 39 differ;
  `>` -> `>=` in the x sort: 137 differ.

### Why
The first bench showed the sprite pass, not the background, deciding pie's cost.

### What worked
- First renderer, hashes: `metroid2 words vs pie: 300 hashes (144 distinct pictures), 0 differ`, `sml ... 300
  hashes (139 distinct pictures), 0 differ`, `sml2 ... 300 hashes (188 distinct pictures), 0 differ`.
- First renderer, `tools/gbrv.py bench` (us/frame, compiled / interp): metroid2 words 3195.0/1994.2, pie
  2628.3/1438.6, none 1861.7/933.7; sml words 1746.2/1646.2, pie 1202.9/1095.2, none 707.4/693.7; sml2 words
  3884.4/2276.5, pie 3310.6/1735.3, none 2706.0/1322.3. Hashes equal between words and pie in every row.
- Host span counts (3000 frames): metroid2 149.0 spans/frame, 94.7 % whole lines, 105.1 sprite rows/frame (48.8
  behind the background, 390 px); sml 150.4, 93.3 %, 30.4 rows (0 behind); sml2 140.5, 97.4 %, 57.8 rows (1.0).
  The host's final frame hashes (304fffc7, 3146913e, 4b8fb0ed) equal the board's.
- `pie bench 200` (cycles/frame, first renderer): metroid2 words 414922 / pie 196528 with sprites, 297047 / 75015
  without; sml 331621 / 139662, 272205 / 73172; sml2 339692 / 146700, 272301 / 73980.
- With `choose_sprites_pie`: pie with sprites metroid2 174977, sml 120658, sml2 122990; choice alone
  `choose_sprites=scalar cycles/line=411.2`, `choose_sprites=pie cycles/line=224.2`. Board `pie test 1000 5`: PASS.

### What didn't work
- The first op-timing table macro, `OPTIME(..., X16(PIE_UNZIP(5, 6)))`, did not compile on the host:
  `error: macro "X4" passed 2 arguments, but takes just 1` (the emulated operation expands to a comma expression);
  fixed with variadic `X4(...)`/`X16(...)`.
- An empty timing loop was optimised away (`nothing (loop only) 0.00 cycles/op`); dropped.

### What I learned
`#PIEOPS` on the board (cycles per operation, 16 in a row, 64 times): andq dependent 2.49, andq independent 2.49,
vcmp.eq.u8 2.48, vunzip.8 2.49, src.q.qup 2.49, vld.128 3.41, vldbc.16 3.33, vst.128 2.00; vldbc.16 + dependent andq
5.30 per pair (no extra stall for the dependency); 2 scalar addi 3.48 per pair; andq + 2 addi 6.21, andq + 4 addi
9.52, vldbc.16 + 2 addi 5.85. PIE throughput is about one operation per 2.5 cycles, latency is hidden, and scalar
work adds to it instead of overlapping. The background kernel (12 PIE operations and ~14 scalar ones per 16 pixels
for BGP 0xe4) therefore costs ~47 cycles per 16 pixels, as measured (3.2 cycles per pixel).

### What was tricky to build
The sprite choice must give exactly the original order (first ten in OAM order, then a stable sort by x); the
vector part only replaces the forty y tests, the insertion stays scalar and identical.

### What warrants a second pair of eyes
`choose_sprites_pie` reads 32 bytes past the end of OAM (the third group's last two vectors), inside struct ppu;
their lanes are never used.

### What should be done in the future
- The sprite drawing (still `ppu_span_words`'s, per pixel, with `color_at` for each opaque pixel of a sprite behind
  the background) is now the largest part of pie's cost in metroid2 (~68k of ~175k cycles/frame in the bench).
- `vsub.u8` wrap-around semantics were not needed and not checked.

### Code review instructions
`choose_sprites_pie` in `runtime/ppu_span_pie.c` against `choose_sprites` in `runtime/ppu_span.c`.

### Technical details
`pie bench` runs on `G.ppu` itself (internal SRAM, as in play) and restores it from a heap copy afterwards; the
cycle counter is `esp_cpu_get_cycle_count()` (its words figure, 331k cycles = 921 us at 360 MHz, agrees with the
in-game difference words - none of 952-1039 us).

## Step 4: Final build verified on the board, benched, committed

The final firmware (renderer, PIE sprite choice, `pie test`, `pie bench` with per-operation timings) passed every
check on the board, and the bench shows the renderer's own cost per frame cut to 0.38-0.56 of words'. The board is
left on sml, renderer words, compiled, `lcd mhz 60`.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Verify the exact binary that is committed; bench words, pie and none; commit only my
files.
**Inferred user intent:** A validated commit and numbers the main agent can quote.
**Commit (code):** see the commit that adds this step — "GBRV-001: PIE span renderer (ppu_span_pie) ..."

### What I did
- Host: `pie-check 1 5000` -> `5000 random cases, 110300 spans, 0 cases differ`, `q3 untouched`, `PASS`;
  `runtime/ppu_span.c` alone with the host Makefile's flags (`-std=gnu11 -O2 -Wall -Wextra -Wno-unused-parameter`):
  no warnings.
- `tools/fw-build.sh` -> `build/fw/gbrv-p4.bin` sha256 `f628d0f52875d3f49cb00e4d899b67da4961000a708eb849101e2deecad31e56`
  (partition table unchanged, `72721dc3...86571d30`); `python3 -I tools/gbrv.py flash`.
- Board: `pie test 3000 1` and `pie test 3000 2026`: `operations ok`, `0 cases differ` (66326 and 66462 spans).
- `python3 -I scripts/09-pie-vs-words-hashes.py metroid2,sml,sml2 3000 10` (exit status 0).
- `pie bench 200` in each game after `run 1500`; `python3 -I tools/gbrv.py bench metroid2,sml,sml2 3000
  words,pie,none`; then `renderer words`, `mode compiled`, `game sml`, `lcd mhz 60`, `stats` ->
  `"game":"sml","mode":"compiled","renderer":"words",...,"lcd_khz":60000`.

### Why
The commit must be the binary that was verified; the bench is the number the task asked for.

### What worked
- Hashes (3000 frames, one every 10, compiled): `metroid2 words vs pie: 300 hashes (144 distinct pictures), 0
  differ; last 304fffc7 / 304fffc7`, `sml ... 300 hashes (139 distinct pictures), 0 differ; last 3146913e /
  3146913e`, `sml2 ... 300 hashes (188 distinct pictures), 0 differ; last 4b8fb0ed / 4b8fb0ed`. The bench's final
  hashes are also equal for words and pie in interpreted mode.
- `tools/gbrv.py bench` (us/frame; compiled / interp):

  | game | words | pie | none | renderer = X - none, words -> pie |
  |---|---|---|---|---|
  | metroid2 | 3083.8 / 1991.9 | 2509.9 / 1378.8 | 1771.2 / 933.0 | 1313 -> 739 / 1059 -> 446 |
  | sml | 1851.1 / 1646.2 | 1229.1 / 1054.5 | 770.6 / 694.6 | 1081 -> 459 / 952 -> 360 |
  | sml2 | 3833.3 / 2278.2 | 3241.1 / 1683.1 | 2703.7 / 1321.9 | 1130 -> 537 / 956 -> 361 |

- `pie bench 200` (renderer alone, cycles/frame at 360 MHz; with sprites / background only): metroid2 words
  414644 / 296908, pie 177656 / 74922; sml words 332018 / 271891, pie 123528 / 75178; sml2 words 339787 / 271975,
  pie 125757 / 72744. Sprite choice per line: scalar 480.7 / 411.1 / 449.1, pie 265.4 / 226.1 / 226.7.

### What didn't work
N/A in this step.

### What I learned
In play the renderer costs more than alone (e.g. sml words 1081 us in play vs 922 us alone; more in compiled mode
than interpreted), which points at cache competition with the game code. With the gen code present at build time,
`none` compiled was slower than `none` interpreted for metroid2 (1771 vs 933 us) and sml2 (2704 vs 1322 us); that is
the recompiler's business (the main agent's region sweep), not the renderer's.

### What was tricky to build
N/A (see Steps 2-3).

### What warrants a second pair of eyes
- ESP-IDF 5.4.2 (and 5.5.4) `pie_save_regs` skips q3; the renderer avoids q3, but any future PIE code in this
  firmware must too, or only ever run in one task per core.
- `pie bench` restores `G.ppu` from a heap copy; run it only from the console (emu task), as now.

### What should be done in the future
- Sprite drawing is the largest remaining part of pie's cost (metroid2: ~100k of ~178k cycles/frame with the choice
  included); a PIE sprite blend or a line buffer of background colours for sprites behind the background
  (metroid2: ~390 such pixels/frame, each a `color_at`) would be next.
- A `renderer pie` switch for the host build is not possible (PIE does not run on x86); the host check uses the
  emulation in `scripts/08-pie-span-host-check.c`.

### Code review instructions
- `runtime/ppu_span_pie.c` (renderer, `choose_sprites_pie`, self-test, bench), `runtime/ppu_span.c/.h` (shared
  sprite pass), `firmware/main/CMakeLists.txt`, `firmware/main/app_main.c` (`pie test`, `pie bench`, help line).
- Reproduce: host check (command in `scripts/08-pie-span-host-check.c`); on the board `pie test 3000 1`, then
  `python3 -I scripts/09-pie-vs-words-hashes.py`, then `python3 -I tools/gbrv.py bench metroid2,sml,sml2 3000
  words,pie,none`.

### Technical details
PIE instructions in the renderer: `esp.vldbc.16.ip`, `esp.vldbc.8.ip`, `esp.vld.128.ip`, `esp.vst.128.ip`,
`esp.andq`, `esp.orq`, `esp.xorq`, `esp.vcmp.eq.u8`, `esp.vcmp.gt.u8`, `esp.vcmp.lt.u8`, `esp.vunzip.8`,
`esp.src.q.qup`, `esp.movx.w.sar.bytes`. Registers q0-q2, q4-q7 (never q3). Address operands bound to t3-t6.
