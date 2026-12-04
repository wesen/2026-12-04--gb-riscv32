---
Title: 'Diary: cache'
Ticket: GBRV-007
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
LastUpdated: 2026-12-04T17:12:56.272731781-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cache

The subagent that measures GBRV-007 item 3 (L2 instruction misses per frame, and whether A4 part 2 and A6 are worth
building). Branch `worktree-agent-ac84b64839e2a7877`. Steps in chronological order.

## Step 1: The task, the worktree, and what was already known

The main agent handed me GBRV-007 item 3's measurement. I read AGENTS.md, item 3 of this ticket's design doc,
GBRV-003's design doc (the model, its calibration, §13 results), GBRV-004 design-doc/01 §5.3/§6.4/§6.6/§13 and
design-doc/02 §7-§9 (Stage 2, the three-game firmware script 33), and GBRV-008's §8 and §10. My worktree was at
a350de2, before GBRV-008's levers 1 and 5 (sound synthesis on core 0); I fast-forwarded the branch to main (2ec5a77) so
that the "realistic" condition (sound on) measures today's firmware.

### Prompt Context
**User prompt (verbatim):** "One cheap measurement (half a day on the board): L2 instruction misses per frame for each
game. It decides whether the two cache experiments are worth building. SML2 is the candidate."
**Assistant interpretation:** Measure, per game and engine (gcc, ours), the P4's instruction-fetch cost through the
L1 and the 256 KB L2 in an isolated and a realistic condition; get the cost model's split; bound the gain with a 512 KB
(and a 128 KB) L2 build; write a go/no-go for A4 part 2 (cold blocks in a cold section, hottest regions first) and A6
(hot code in internal RAM) into item 3 of the design doc. No experiment is built.
**Inferred user intent:** Spend a day on the cache experiments only if instruction fetch from PSRAM is a real share of
the frame.
**Commit (code):** N/A

### What I did
- `git merge --ff-only main` (a350de2 -> 2ec5a77).
- ROMs: a real `roms/` directory in the worktree holding symlinks to the main tree's three ROM files (the directory
  is ignored by `roms/` in .gitignore; a symlink named `roms` would not be, since a trailing-slash pattern matches only
  directories). Profiles and hash lists copied from the main tree: `build/games/GAME/prof/*.txt`,
  `build/games/GAME/hashes.txt` (build outputs, ignored).
- `docmgr doc add --ticket GBRV-007 --doc-type log --title "Diary: cache"` -> this file.

### Why
- GBRV-004's script 28 regenerates the regions from the ROM and the training profiles, so the worktree needs both.

### What worked
- `git status --short` afterwards shows only this diary as new.

### What didn't work
- A first combined command (`mkdir roms && ln ... && cp ... && git status --short`) was refused by the worktree guard:
  "this command names git in a form too complex to verify that it stays inside the worktree". Ran the git part alone.

### What I learned
- GBRV-008 §8 read the counters as miss counts ("L1 I-misses rise by 600-1,900 per frame and L2 misses by 40-140:
  small at 12-160 cycles each"). The task brief warns against that reading; Step 2 settles it.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
- Data from GBRV-008 phase 1 given in the brief (gcc, old sound path, sound off, renderer none, per frame): SML 73,016
  cycles, l1i_m 14,821, l2i_m 428; Metroid II 82,141 / 18,143 / 842; SML2 97,395 / 16,707 / 811.

## Step 2: What the cache counters count (from GBRV-003's calibration, no board)

The `#PERF` line's `l1i_m` and `l2i_m` are not miss counts. GBRV-003's `code` kernel executes a known number of 64-byte
lines of straight-line code, so its records give the counters per line fetched: `l1i_m` grows by the fetch stall minus
one cycle (11.05 per line served by the L2, 163.1 from PSRAM, 1,381 from flash), `l2i_h` by exactly 2.00 per L1 line
miss, and `l2i_m` by 79 per line from PSRAM, while the L2 miss adds 152 CPU cycles: about 1.92 cycles per unit. The
data side behaves the same way. So SML2's 811 "L2 misses" a frame are about 10 L2 line misses, about 1,560 cycles or
1.6% of its 97,395-cycle frame; the L1 I-misses (about 1,500 lines a frame at 12 cycles) are the large part, about 19%.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** "Find out what the counters count" before converting them into time.
**Inferred user intent:** No conclusions from a misread counter.
**Commit (code):** see the commit after the board steps

### What I did
- `scripts/02-counter-semantics.py` reads GBRV-003's `various/cal-v0-cal3.jsonl`, `cal-l2-128.jsonl`,
  `cal-flashxip.jsonl` and prints, per footprint of the `code` kernel, the stall per line and each counter per line;
  and the same for the `chase` kernel on the data side.
- `python3 -I ttmp/.../scripts/02-counter-semantics.py`

### Why
- The kernel's line count is known by construction (F/64 lines per pass, 16 instructions per line), so each counter's
  unit can be read off without assumptions.

### What worked
- Code kernel, L2 256 KB, PSRAM XIP (per line fetched):

  | footprint | stall | l1i_m | l2i_h | l2i_m | (stall - L2-hit stall) / l2i_m |
  |---|---|---|---|---|---|
  | 24-196 KB (L2 hits) | 12.03-12.14 | 11.02-11.08 | 2.00-2.01 | 0 | |
  | 256 KB | 14.37 | 13.35 | 2.00 | 1.199 | 1.94 |
  | 384-512 KB (PSRAM) | 164.1 | 163.1 | 2.00 | 79.05 | 1.92 |
  | flash XIP, 384-512 KB | 1,382 | 1,381 | 2.00 | 686 | 2.00 |

- Data side (`chase`, PSRAM heap): per miss (= l2d_h / 2) 8.9-9.0 cycles with `l1d_m` 7.0 when the L2 hits; 155
  cycles with `l1d_m` 153 and `l2d_m` 76.7 when it misses.

### What didn't work
N/A

### What I learned
- `l1i_m` (CACHE_L1_IBUS1_ACS_MISS_CNT) = stall cycles - about 1 per missed line; the IDF header calls it "the number
  of missing", which the kernels contradict. `l2i_h` (CACHE_L2_IBUS1_ACS_HIT_CNT) counts L2 accesses, 2 per line, hit
  or miss. `l2i_m` = L2 service time in units of about 2 CPU cycles (half the CPU clock, like the HP SRAM). GBRV-003
  §13.1 already noted "MISS_CNT counts stall cycles"; it did not give the units or the per-line numbers.
- Formulas used from here on, per frame: L1 I line misses through the L2 = `l2i_h/2`; I-fetch stall cycles = `l1i_m +
  l2i_h/2` (+ misses to internal memory: ROM, IRAM, not seen by the L2); L2 part = `1.92 * l2i_m`; L2 I line misses =
  `l2i_m / 79`.
- With the brief's numbers: L2-miss stall SML 822 cycles (1.1%), Metroid II 1,617 (2.0%), SML2 1,557 (1.6%): about 5,
  11 and 10 L2 instruction line misses a frame.

### What was tricky to build
N/A

### What warrants a second pair of eyes
- The +1 per line between stall and `l1i_m` is read from straight-line code; in games a miss may overlap with other
  stalls. The 512 KB build (Step 5+) checks the L2 part directly.

### What should be done in the future
- Correct GBRV-008 §8's reading of the counters (an attributed note there, by whoever owns that doc).

### Code review instructions
- `scripts/02-counter-semantics.py`; the kernel itself: `firmware/main/calibrate_k.S` (`kernel code`, `cal_code_block`)
  and `calibrate.c` (`A_CODE`).

### Technical details
N/A

## Step 3: The firmwares: the three-game base, L2 128 KB, and why 512 KB needs G in PSRAM

I built GBRV-004's three-game firmware (gcc and `ours` with the Stage 2 options for all three games) into
`build/fw-3g`, and variants from copies of its sdkconfig. A 512 KB L2 cannot link as the firmware is: IDF's linker
script gives `sram_high` a length of `0x80000 - CONFIG_CACHE_L2_CACHE_SIZE`, which is zero at 512 KB, and the 158 KB
`.dram1.bss` that lives there (G alone is 112,336 bytes) has nowhere to go. So the 512 KB measurement runs with G (and
the LCD's 23 KB `last` picture) in PSRAM, against a control with the same change at 256 KB. I also added an optional
32 KB copy of the `code` calibration kernel in internal RAM, because the model's cost of an L1 I-miss served by internal
RAM (`i.sram`) is a guess (8, "guess; not measured" in p4-v1.json) and it decides what A6 can gain per miss.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** "A direct upper bound ... a larger L2 ... if the internal RAM left still boots", and the
128 KB slope.
**Inferred user intent:** As Step 1.
**Commit (code):** see the commit after the board steps

### What I did
- `scripts/01-fw-l2-builds.sh base` (wraps GBRV-004 `scripts/33-fw-three-games.sh build/fw-3g`; region text identical
  to GBRV-004's: gcc SML 364,742, Metroid II 532,006, SML2 885,610 bytes; ours 446,760 / 685,430 / 1,114,426).
- Firmware changes, all behind defines that default off (the default build is unchanged in behaviour):
  - `GBRV_CAL_IRAM`: `calibrate_k.S` gets `cal_code_iram` (8,192 `addi`, 32 KB, `.pushsection .iram1.gbrv_cal_iram`),
    and `calibrate.c` runs `code` from it when MEM is `iram` (`cal run code 0 SIZE - iram`).
  - `GBRV_G_PSRAM`: `EXT_RAM_BSS_ATTR` on `static gb_t G` (app_main.c) and on `last` (lcd.c); needs
    `CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY=y`.
- Incremental rebuild of the base after those edits (bin sha256 74740d1e... -> 55ef1747...: the app descriptor's build
  time; nothing else is compiled differently with the defines off).
- Variants (`scripts/01-fw-l2-builds.sh NAME KCONFIG CMAKE_DEFS`), each in `build/fw-3g-NAME` with its own sdkconfig:
  - `l2-128`: `CONFIG_CACHE_L2_CACHE_128KB=y;CONFIG_CACHE_L2_CACHE_256KB=n`, `GBRV_DEFS=GBRV_CAL_IRAM`
  - `g256`: `CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY=y`, `GBRV_DEFS=GBRV_G_PSRAM`
  - `g512`: the same plus `CONFIG_CACHE_L2_CACHE_512KB=y;CONFIG_CACHE_L2_CACHE_256KB=n`
  - `l2-512`: 512 KB alone (expected not to link).

### Why
- Measuring at 512 KB without moving anything is impossible (link), so the honest comparison is g512 against g256: same
  data placement, only the L2 size differs. g256 against the base shows what moving G costs by itself.
- The internal-RAM kernel is in the l2-128 build only, where internal RAM is plentiful (sram_high grows by 128 KB);
  internal memory is not cached by the L2, so the L2 size does not matter for it.

### What worked
- Every build so far: "partition table identical to build/fw-3g" (sha256 72721dc3...571d30, the table GBRV-004 recorded).
- Internal RAM (`idf.py size`, DIRAM used / total): base 269,849 / 445,392 (.bss 170,008, .text 87,060); l2-128
  302,679 / 576,464 (.text 119,890: the 32 KB kernel is in IRAM); g256 134,601 / 445,392 (135,376 bytes of .bss now in
  PSRAM).

### What didn't work
- `l2-512` (512 KB, nothing moved) does not link, as expected: `ld: error: --enable-non-contiguous-regions discards
  section `.sbss.s_func_arg' from `esp-idf/esp_system/libesp_system.a(esp_ipc.c.obj)'` and the same for every other
  .bss/.sbss input section that no longer fits.
- `g512` linked (DIRAM 134,601 of 183,248) but boot-looped on the board; see Step 5.

### What I learned
- `components/esp_system/ld/esp32p4/memory.ld.in`: `SRAM_LOW` 0x4FF00000-0x4FF2CBD0 (183,248 bytes, RWX, fixed: the
  2nd-stage bootloader's area follows), `SRAM_HIGH` from 0x4FF40000, length `0x80000 - L2 size` (RW only). Code can
  only go to sram_low; a larger L2 takes everything from sram_high.

### What was tricky to build
- `.balign 64` in the IRAM block: harmless there (the `.flash.text` restriction of GBRV-003 Step 4 is about IDF's
  rodata reservation).

### What warrants a second pair of eyes
- G in PSRAM changes the data side: G's lines now go through the L2 on an L1 D-miss (D-side L2 hit 8.2 cycles vs
  internal SRAM 9.0 in p4-v1, so per miss about the same) and compete with code for the L2. g256 measures that.

### What should be done in the future
N/A

### Code review instructions
- `git diff` of `firmware/main/{app_main.c,lcd.c,calibrate.c,calibrate_k.S}`; `scripts/01-fw-l2-builds.sh`.

### Technical details
- Logs: `build/fw-3g-base-build.log`, `build/fw-variants.log`, `build/fw-3g-NAME.log` (ignored build outputs).

## Step 4: Board session 1 — base and L2 128 KB; internal RAM is no faster than an L2 hit; the counters saturate

Lease 17:26:14-17:33:00. The base firmware (L2 256 KB) gives the first answer: per frame, instruction fetch stalls are
18-26% of the isolated frame, but almost all of that is L1 I-misses served by the L2 at 12 cycles; the part spent on L2
misses (fetches from PSRAM) is 1.0-1.8% for gcc and 1.6% / 3.1% / 6.2% for `ours` on SML / Metroid II / SML2: `ours`'
larger code (SML2: 1,114 KB of region text against gcc's 886 KB) is what makes SML2 the candidate. The internal-RAM
kernel then showed that an L1 I-miss served by HP SRAM costs 12.15 cycles, the same as one served by the L2 (12.13).
During the 128 KB runs the counters stopped counting: they saturate at 2^32.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Measure the counters per game, engine and condition; the 128 KB slope; the I-side SRAM
cost.
**Inferred user intent:** As Step 1.
**Commit (code):** see the commit after Step 6

### What I did
- `tools/board-lock.sh acquire cache`; `python3 -I tools/gbrv.py flash build/fw-3g/gbrv-p4.bin` (7,134,832 bytes in
  63.5 s); `python3 -I tools/gbrv.py monitor 6` (boot fine: "gbrv-p4: 3 games, gb_t 112336 bytes").
- `python3 -I scripts/03-board-cache-bench.py various/board-base.jsonl base` (3 games x gcc, ours x iso, real, m1off x
  2 runs of 3,000 frames; console output in `various/board-base.txt`).
- Flash `build/fw-3g-l2-128/gbrv-p4.bin`; `scripts/04-board-cal-iram.py various/cal-iram-l2-128.jsonl`;
  `scripts/03-board-cache-bench.py various/board-l2-128.jsonl l2-128`.
- `tools/board-lock.sh release cache`; `scripts/07-counter-saturation.py` on both JSONL files.

### Why
- m1off (path 1, MUTE) is the condition the cost model can run exactly; iso (path 0, LAZY) and real (PIE, sound on,
  synthesis on core 0) are the ones the brief asked for.

### What worked
- Repeats agree within 0.1-0.6 us everywhere. Base, iso, us per frame (gcc / ours): SML 191.5 / 176.9, Metroid II
  220.3 / 202.9, SML2 262.1 / 246.3. L2 I part (1.92 * l2i_m) of the frame: SML 1.3% / 1.6%, Metroid II 1.8% / 3.1%,
  SML2 1.5% / 6.2%; whole I-fetch stall 22.9 / 24.5, 23.8 / 26.4, 18.4 / 24.1%.
- Internal-RAM kernel (`various/cal-iram-l2-128.txt`), stall per line fetched: iram 24 KB 12.15, 32 KB 12.17; the
  same code in PSRAM (L2 hits) 12.18 / 12.13; at 8 KB (fits L1) 0.09 / 0.12. `l2i_h` stays 0.01 per line for the
  iram block: those fetches never reach the L2.

### What didn't work
- `l1i_m` read 0 per frame from `l2-128 sml2 gcc m1off #1` on (and #0 was low: 40,952 against iso's 48,438).
  `scripts/07`: the running total of `l1i_m` over that session's runs reached 0.99 x 2^32. The counters saturate at
  0xFFFFFFFF (a wrap would still give right differences); the base session reached only 0.45 x 2^32 and is valid.
  GBRV-003's `"l1i_h": 0` in its bench records was the same effect on the hit counter.
- A combined `release; python3 - <<EOF ...` command was refused by the worktree guard ("too complex to verify");
  wrote the check as `scripts/07-counter-saturation.py` instead.

### What I learned
- A6's premise (internal RAM avoids the L2) holds, but internal RAM serves an L1 miss no faster than the L2 does, so
  hot code in internal RAM gains only the L2 misses it removes, nothing per L1 miss.
- At 128 KB the L2 part of the frame is 15% (SML) to 35-38% (Metroid II); the I-fetch stall reaches 50%.

### What was tricky to build
N/A

### What warrants a second pair of eyes
- The real condition runs unpaced: core 0 synthesizes about 4x more samples per second than in play, so its L2
  traffic is overstated against play.

### What should be done in the future
- Firmware: clear the counters at the start of every measured span (Step 5).

### Code review instructions
- `various/board-base.txt`, `various/board-l2-128.txt`, `various/cal-iram-l2-128.txt`.

### Technical details
- `cal info` free internal heap after boot: base 160,539 bytes, l2-128 258,783, g256 295,695.

## Step 5: The counter fix; board sessions 2 and 3 — L2 512 KB boots after smaller LCD buffers

I made `run` and every calibration measurement clear the cache counters first (`cal_perf_clear`, the write-trigger
clear bits of `CACHE_L1/L2_CACHE_ACS_CNT_CTRL_REG`), rebuilt all four firmwares incrementally (`scripts/08`), re-ran
SML2 on the 128 KB firmware, and ran the G-in-PSRAM pair. g512 boot-looped first (`assert failed: lcd_init lcd.c:100
(bounce[i])`): its internal heap had 67,991 bytes free before the LCD's two 20 KB DMA buffers, but the largest block
was 31,744. With 10 KB buffers (8 Game Boy lines per SPI transaction, only in the G-in-PSRAM builds) it boots; I
rebuilt and re-ran g256 with the same change so the pair differs only in the L2 size. Last, the fixed base again, so
that the model runs exactly the ELF that was measured.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** As Steps 3-4.
**Inferred user intent:** As Step 1.
**Commit (code):** see the commit after Step 6

### What I did
- `firmware/main/calibrate.{c,h}`: `cal_perf_clear()`; called in `run_script` before the first read and in `measure`
  after the warm-up. `firmware/main/lcd.c`: under `GBRV_G_PSRAM`, `GB_ROWS_PER_CHUNK` 8 (CHUNK = rows x 1280 =
  10,240; `lcd_text_colors` writes 10,240 bytes into `bounce[0]`, so 4 rows would overflow it); `lcd_fill` uses CHUNK
  instead of a literal 20480; a log line with the internal DMA heap before the allocation.
- `scripts/08-fw-rebuild.sh build/fw-3g`, `...-l2-128`, `...-g256`, `...-g512` (partition table identical each time).
- Session 2 (lease 17:34:38-17:41:49): flash l2-128; `scripts/03 ... various/board-l2-128-fix.jsonl l2-128fx --games
  sml2`; flash g256; `scripts/03 ... various/board-g256.jsonl g256 --conds iso,real`; flash g512 -> boot loop
  (`various/boot-g512.txt`); released the lease for the rebuild.
- Session 3 (lease 17:43:33-17:51:33): flash g512 (boots: `various/boot-g512b.txt`); `scripts/03 ...
  various/board-g512.jsonl g512 --conds iso,real`; flash g256 (same LCD change); `scripts/03 ...
  various/board-g256b.jsonl g256b --conds iso,real`; flash the fixed base; `scripts/03 ... various/board-base-fix.jsonl
  basefx`.

### Why
- g512 against g256b is the clean comparison: identical binaries except the L2 size.

### What worked
- g512 boot: "lcd: internal DMA heap before the bounce buffers: 67991 free, largest block 31744", then "ST7365P on
  spi2 at 60000 kHz".
- The fixed base reproduces the first base within 0.2 us on every row (e.g. SML gcc iso 191.7 against 191.5, SML2
  ours iso 246.6 against 246.3).
- g512 against g256b, iso, us per frame (gcc / ours): SML 188.8 / 173.6 against 198.0 / 182.9; Metroid II 215.2 /
  195.4 against 229.6 / 210.1; SML2 258.0 / 231.5 against 271.2 / 252.3. With G in PSRAM the larger L2 also removes
  G's data misses (l2d_m 1,170 -> 185 on SML2 ours), so the I part is read from the counters (Step 6).
- g512 is faster than the base (G in internal RAM) on every row: SML2 ours iso 231.5 against 246.6.

### What didn't work
- First g512 boot: `assert failed: lcd_init lcd.c:100 (bounce[i])`, `rst:0xc (SW_CPU_RESET)`, repeating
  (`various/boot-g512.txt`), the boot loop GBRV-002/GBRV-004 saw before.
- On the 128 KB firmware the same source with the counter fix runs SML2 gcc iso at 365.6 us against 355.7 before
  (l2i_m 18,882 against 17,138): the fix moved the code by a few dozen bytes, and at 128 KB the L2's set conflicts
  depend on that. At 256 KB the same shift changes nothing (0.2 us).

### What I learned
- At 128 KB the result depends on the link layout by about 3%: layout matters once the code does not fit the L2.

### What was tricky to build
- The heap had enough bytes in total but not two contiguous 20 KB blocks.

### What warrants a second pair of eyes
- The G-in-PSRAM builds also draw the LCD in 8-line transactions (core 0 only); g256b and g512 share that.

### What should be done in the future
N/A

### Code review instructions
- `firmware/main/calibrate.c` (`cal_perf_clear`, `measure`), `app_main.c` (`run_script`), `lcd.c` (`CHUNK`).

### Technical details
- Board logs: `various/board-*.{jsonl,txt}`, `various/cal-iram-l2-128.{jsonl,txt}`, `various/boot-g512*.txt`.

## Step 6: The model, the A6 what-if, and the decision written into the design doc

With the board done (lease released 17:51:33), I ran the cost model on exactly the ELF that was measured: 3 games x
gcc/ours x L2 128/256/512 KB, condition m1off. At 256 KB its frame is within -2.9% to 0.0% of the board's, but it sees
16-23% fewer L1 I-misses and only 26-42% of the board's L2 I-misses, so I used it for differences between layouts and
the board for the size of the L2 part. The A6 what-if (64 KB of the functions with the most L1 misses per byte, fetched
from internal RAM at the measured 12.15 cycles) removes 78% of SML2 ours' L2 I-misses in the model, mostly by freeing
L2 room: 5.9 us a frame in the model, about 11.8 us on the board's larger L2 part. The results are §3.1 of
`design-doc/01-design.md`: A6 go for SML2 on ours only; A4 part 2 no-go as specified; L2 512 KB as a third option.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** The cost model's split against the board; the per-game gains of A4 part 2 and A6;
go/no-go, written into GBRV-007's design doc.
**Inferred user intent:** As Step 1.
**Commit (code):** see Step 7

### What I did
- `bash scripts/06-model-runs.sh basefx build/fw-3g/gbrv-p4.elf various/board-base-fix.jsonl
  costmodel/params/p4-v1.json "131072 262144 524288"` (18 runs, 62-104 s each, 6 at a time; log
  `build/cache/model-runs-basefx.log`; heap offsets from the fixed-base session, `snd.mute` at 107,916 by gdb).
- `bash scripts/10-a6-whatif.sh basefx build/fw-3g/gbrv-p4.elf various/board-base-fix.jsonl`: a params copy with
  i.sram = 12.15; per game and engine a greedy 64 KB selection by L1 misses per byte (53-64 functions, 62.5-62.9 KB
  placed), and the model with and without it.
- `scripts/09-tables.py` (Tables 1-5 from the board JSONL files and the model reports) and `scripts/11-fill-tables.py`
  (puts them into the doc's `{Tn}` placeholders). Wrote §3.1.
- Looked up what A4 part 2 is (GBRV-004 design-doc/01 §6.4) and how `ours` is built for the firmware (GBRV-004
  scripts/33: `--chain --enter --ra '{"shrinkWrap":false}'`, so `--cold` is off; GBRV-004 log/02: `--cold` "Kept as
  an option, effect small", measured only in instructions).
- `readelf -S` on the base ELF: `.iram0.text` 87,060 + `.dram0.data` 12,781 + `.dram0.bss` 11,368 bytes in SRAM_LOW
  (heap from 0x4ff1b2e8 to 0x4ff2cbd0), so about 71 KB of executable internal RAM is free.

### Why
- The brief asks for the decision with estimated gains; the 512 KB run gives the ceiling for anything on the L2 side,
  and the model gives what a layout change does inside that ceiling.

### What worked
- Model at 256 KB against the board (m1off), us per frame: SML gcc 201.4 / 205.6, ours 187.3 / 191.2; Metroid II gcc
  224.2 / 227.6, ours 205.4 / 210.4; SML2 gcc 271.5 / 271.5, ours 250.1 / 257.6.
- A6 what-if, model, us per frame without / with 64 KB in internal RAM: SML gcc 201.4 -> 201.1, ours 187.3 -> 186.3;
  Metroid II gcc 224.2 -> 223.4, ours 205.4 -> 204.0; SML2 gcc 271.5 -> 270.3, ours 250.1 -> 244.2 (L2 I-misses 16.8
  -> 3.8 a frame; the selection itself held 23% of them).
- Ceilings (Table 5): L2 side, isolated, 2.0-5.3 us (1.0-2.6%) except SML2 ours 13.5 us (5.5%); line density (L1
  side) 7.1-12.2 us (3.8-5.5%) for every game.

### What didn't work
- My first `sed` switching script 09's output to µs also rewrote the calls `us(...)` to `µs(...)`; fixed with
  `sed -i 's/µs(/us(/g'` before running it.
- A heredoc writing several scratch files was refused by the worktree guard ("this command is too complex to verify
  that it stays inside the worktree"); wrote the section with Edit and the tables with script 11 instead.
- The block labels of `ours` are `.L` labels, so the ELF has no addresses for slow paths and exits: I could not split
  the 30% of unexecuted bytes in executed lines into what A4 part 2 would move and what `--cold` would move.

### What I learned
- Never-executed code in its own lines costs nothing (never fetched); A4 part 2 can only act on line density, and gcc
  (with `__builtin_expect` on the memory slow paths in `runtime/gb.h`) reaches the same 71-74% density as ours.
- For SML2 ours the L2 problem is a working set just above capacity: freeing 64 KB removes most of the misses in the
  model, as 512 KB does on the board.
- Correction to Step 4 (this agent, Step 6): "core 0 synthesizes about 4x more samples per second than in play" was
  wrong and not measured. #CORE0 shows 62-126 us of core-0 work per emulated frame and frames of 0.5-0.7 ms: the same
  work per frame as in play, about 28-31x as often per second. Script 03's docstring is corrected.

### What was tricky to build
- Keeping the 512 KB comparison clean: g512 against g256b (same binary, same LCD change, only the L2 size differs), and
  the base against g512's counters for the ceiling of the shipping firmware.

### What warrants a second pair of eyes
- The A6 board estimate (11.8 us) applies the model's 78% to the board's L2 part; the model sees far fewer L2 misses,
  so the true value lies somewhere between the model's 5.9 us and that.
- The 512 KB firmware's picture was not checked by eye (8-line LCD transactions); the frame hashes match.

### What should be done in the future
- Decide on L2 512 KB (internal heap 55 KB instead of 161 KB after boot) before building A6.
- If A6 is built: per game, preferably as a hot image placed by GBRV-006's loader; acceptance is a board bench of SML2
  ours before and after.

### Code review instructions
- `design-doc/01-design.md` §3.1; `scripts/09-tables.py` (formulas in its docstring and before Table 5);
  `scripts/10-a6-whatif.sh`; `scripts/05-model-icache.js` (`--iram`, density).
- Reproduce the tables from the repository root: `python3 -I <ticket>/scripts/09-tables.py` (needs
  `build/cache/report-*`, i.e. scripts 06 and 10 first).

### Technical details
- Model reports: `build/cache/report-basefx-GAME-ENGINE-L2.json`; A6: `report-basefx-a6{0,65536}-GAME-ENGINE-262144.json`
  and the selections `a6sel-basefx-GAME-ENGINE-65536.json` (build outputs, not committed).

## Step 7: Commit and hand-back

Committed the firmware changes (the counter clear, on by default; the `GBRV_G_PSRAM` and `GBRV_CAL_IRAM` measurement
variants, off by default), scripts 01-11, the board logs in `various/`, design-doc §3.1 and this diary in my branch
`worktree-agent-ac84b64839e2a7877`; not merged. The board lease is released (17:51:33); the board was left running
the base firmware `build/fw-3g` with the counter fix.

### Evidence and commits
- 92f8187 — "GBRV-007 item 3: L2 instruction misses per frame, and go/no-go for A4 part 2 and A6".
- `git status` before the commit: only my files; `build/` and `roms/` not staged.

### Noteworthy decisions or failures
- Step 4's "4x" claim is corrected in Step 6 (about 28-31x, same work per frame).

### Remaining requirements and next action
- For the main agent: decide on L2 512 KB versus A6 for SML2 on `ours` (design-doc §3.1, "Decision").
