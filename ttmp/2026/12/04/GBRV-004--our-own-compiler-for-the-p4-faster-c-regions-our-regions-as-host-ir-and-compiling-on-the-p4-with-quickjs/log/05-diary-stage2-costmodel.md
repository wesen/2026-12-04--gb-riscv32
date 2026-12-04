---
Title: 'Diary: stage2 cost model'
Ticket: GBRV-004
Status: active
Topics:
    - gbrv
    - recompiler
    - riscv
    - esp32-p4
    - host-ir
    - compiler
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Subagent diary: GBRV-003's P4 cycle model applied to Stage 1 (engines ours/oursc) before Stage 2 is designed."
LastUpdated: 2026-12-04T12:27:35.138736042-05:00
WhatFor: "The model's view of Stage 1 against gcc, and a callSaves:false prediction, as input for Stage 2."
WhenToUse: "Before designing or judging Stage 2 backend work (slow-path calls, pinned registers, chaining)."
---

# Diary: stage2 cost model

Subagent diary (role: stage2-costmodel). Entries in chronological order.

## Step 1: Task, reading, and what the model needs to run ours

The main agent asked for the cycle model's (GBRV-003) view of Stage 1 before designing Stage 2. I read the model's
driver (costmodel/gbrun.js), the firmware's engine switch (firmware/main/app_main.c), the games table
(firmware/main/gbrv_games.h) and GBRV-003's diary and scripts, to find what has to change for engines ours/oursc.

### Prompt Context
**User prompt (verbatim):** (the main agent's brief to this subagent)

"You work in the git worktree /home/manuel/code/wesen/2026-12-04--gb-riscv32/.claude/worktrees/agent-a61935f39c93366fa
(run every command from there; never cd elsewhere; plain single commands, the worktree guard refuses compound ones).
Read AGENTS.md first: the diary is mandatory (your own file, see below), ROMs never enter git or docs, host only.

Context. This repo recompiles Game Boy games to RV32 for an ESP32-P4. Ticket GBRV-004 (ttmp/2026/12/04/GBRV-004--*/)
builds "our own compiler": our regions as the book's Host IR, printed by the book's RV32 backend ("Stage 1", firmware
engine `ours`) or as C for gcc ("Stage 0", engine `oursc`), next to the original gcc C path (engine `gcc`). Board
results, SML, CPU only (renderer none), µs per Game Boy frame: gcc 188.3, oursc 190.2, ours 195.2. Ticket GBRV-003
built a calibrated cycle model of the P4 that runs the firmware ELF itself: costmodel/ (CLI in costmodel/gbrun.js,
header lines 1-40), params costmodel/params/p4-v1.json, documentation in ttmp/2026/12/04/GBRV-003--*/design-doc/01-*.md
§8 and §13 (validation runs: 3,000 frames, keys from tools/gbrv.py START, monkey 77:500, renderer none; within 8% of
the board at L2 256 KB), its diary log/01-diary-cost-model.md has the exact commands (including where `--info
CAL.jsonl` comes from). I am about to design Stage 2 (backend work: slow-path calling convention/shrink-wrapping,
pinned guest registers, chaining between regions) and need the model's view of Stage 1 and predictions.

Your tasks:
1. costmodel/gbrun.js knows engines gcc|book|bookc|interp. The firmware (firmware/main/app_main.c, already changed)
now has engines 3 `ours` and 4 `oursc`: `engine_book` 3/4, programs gbrv_games[i].ours / .oursc (gb_program pointers,
applied by apply_mode -> engine_program/use_program, which empties G.lcache), region functions named
gbrv_sml_ours_r<N> and gbrv_sml_oursc_r<N> (gcc's are gbrv_sml_r<N>). Extend gbrv.js's engine mapping (and its
grouping of functions, so these region functions count as compiled code) minimally; note in a comment why (GBRV-004
Stage 2). Do not edit hir/, firmware/, runtime/, recomp/.
2. Baseline: copy build/fw/gbrv-p4.elf (just built from this branch, merged main; HRAM aligned by default) to
build/costmodel-stage2/base.elf and run the model for SML with engines gcc, oursc, ours (3,000 frames, the validation
settings). Report µs/frame against the board numbers above, instructions/frame, and a breakdown per group (compiled
region code, dispatcher gb_run_frame and lookups, slow paths gb_read_slow/gb_write_slow, devices, interpreter, other)
and per event class for the region code (retire, i.l2/i.psram, d.*, br.*). Also: region calls per frame, and the ten
regions with the largest cycle difference ours vs gcc (names map 1:1: gbrv_sml_ours_r12 vs gbrv_sml_r12), with their
instruction counts and i-fetch events.
3. One variant: build a firmware where Stage 1 uses the book allocator's option callSaves:false (values that cross
calls take callee-saved registers; on the host it cut region text by about 23% and added 3% executed instructions).
Command (one at a time, about 4 minutes, it uses ESP-IDF): `OURS_ARGS='--ra {"callSaves":false}' FW_DIR=build/fw-cs
bash ttmp/2026/12/04/GBRV-004--*/scripts/28-ours-firmware-prep.sh sml --build` (expand the glob to the one
directory). Then run the model for ours on build/fw-cs/gbrv-p4.elf and report the predicted change against the base
ours, with the same breakdown. After that, rebuild the default firmware once more (plain `bash
.../28-ours-firmware-prep.sh sml --build`) so build/games/sml/ours-fw is back to the default variant.
4. Put a short results file in the GBRV-004 ticket's various/ directory (e.g. various/stage2-model-baseline.md with the
tables) and keep your diary: create it with `docmgr doc add --ticket GBRV-004 --doc-type log --title "Diary: stage2
cost model"` (rename to log/NN-diary-stage2-costmodel.md if needed), format as AGENTS.md says. Scripts you write go to
the GBRV-004 scripts/ folder numbered 35, 36, 37 only.

Rules: no board, no serial port, no flashing. One model run or build at a time (other agents share the machine). Do
not commit anything; I will commit your files. Do not touch other files in the ticket. If something cannot be done
(e.g. the model cannot run ours), stop and report exactly why with the error text.

Final report (at most 300 words), via your handback: the baseline table (model vs board for gcc/oursc/ours), the
breakdown for ours vs gcc (where the 7 µs go), the callSaves:false prediction, the files you changed/created, and any
caveat."

**Assistant interpretation:** Teach the model's driver the two new engines, run SML gcc/oursc/ours at the validation
settings on the current firmware, break the difference down, predict the callSaves:false variant, and write it up.
**Inferred user intent:** A cost-model baseline for Stage 1 so that Stage 2's backend work can be aimed at the cycles
that actually separate ours from gcc, and later judged against the same model.
**Commit (code):** N/A (the main agent commits)

### What I did
- Read costmodel/gbrun.js, costmodel/index.js, costmodel/rv32p4.js (sym, profile, funcAt), firmware/main/app_main.c
  lines 195-270 (engine_program, use_program, apply_mode, load_game), firmware/main/gbrv_games.h, runtime/gb_core.c
  gb_init, runtime/gb.h (gb_t tail, gb_stats), GBRV-003 scripts 06/08/10 and its diary steps 8-12.
- `docmgr doc add --ticket GBRV-004 --doc-type log --title "Diary: stage2 cost model"` created
  `log/05-diary-stage2-cost-model.md` (04 is taken by another agent's diary in this worktree); renamed to
  `log/05-diary-stage2-costmodel.md` as the brief asked.

### Why
- The driver re-creates load_game/apply_mode itself; any change in the games table or the engine switch has to be
  mirrored there.

### What worked
- N/A (reading only).

### What didn't work
- N/A

### What I learned
- `gbrv_games` entries grew from 7 to 9 words (ours, oursc); `nm -S` gives the table 0x90 bytes = 4 entries x 36. The
  driver's fixed stride of 28 would read garbage for every game after the first.
- This firmware links no book image (all `hir` fields 0), so `gbx.c` is not linked: `gbx_use`, `gbx_slice` and
  `gbx_stat` do not exist in the ELF and the driver's unconditional `m.call("gbx_use", ...)` would throw `no symbol`.
- `gb_init` memsets `gb_t` and stores `prog`; calling it with `gm.ours` gives the same state as the firmware's
  `gb_init(gm->prog)` followed by `use_program(gm->ours)` (which only sets `prog` and empties `lcache`, already empty).
- Stage 1 .S files define only sized region functions (265 `.type ... @function` with `.size`), and call only
  `gb_read_slow` (1,457 sites) and `gb_write_slow` (1,396 sites); the profile can attribute them by name.
- The group regex `^gbrv_[a-z0-9]+_r\d+` does not match `gbrv_sml_ours_r12` (the `_ours` part), so ours/oursc code
  would land in "other".
- `gb_stats.blocks_run` counts region calls (runtime/gb_run.c line 98), the driver already reports it.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The heap addresses (`--info`) can only come from GBRV-003's hram4 board run (bench-hram4.jsonl); no #CALINFO exists
  for this firmware. The new PSRAM image ends at 0x484a0000, below the old rom_copy/miss_bits/tb addresses, so they
  do not overlap code, but cache-set placement of the ROM copy differs from what the chip does now.

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- Base ELF symbols: `G` 0x4ff40000 size 0x1a520 (107,808, as hram4); `sc.2` 0x4ff18fe0; `gbrv_games` 0x4835e5f4 size
  0x90; PSRAM image `.ext_ram.dummy` ends 0x484a0000; internal heap starts 0x4ff1a9a8 (the model's stack, 0x4ff310f0 -
  512, is in it).

## Step 2: The model's driver runs ours and oursc; per-function event classes without touching the core

gbrun.js now selects the program for engines ours/oursc, reads the 9-word games table, survives a firmware without
the book's gbx.c, and groups `gbrv_GAME_ours_rN` / `gbrv_GAME_oursc_rN` as region code. A 120-frame smoke run of ours
on the base ELF matched the host's guest clock on every frame. Because the model counts event classes only globally,
I wrote a wrapper (scripts/35) that attributes every event and class cycle to the executing function, without
changing the model's core; it reproduces the plain run exactly and sums back to the run's per-class totals.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 1 (engine mapping, grouping) plus what task 2 needs for a per-class breakdown of
region code and per-region i-fetch events.
**Inferred user intent:** see Step 1
**Commit (code):** N/A (the main agent commits)

### What I did
- costmodel/gbrun.js (diff of about 25 lines): `--engine ours|oursc`; `gb_init(G, rom, n, gm.ours|gm.oursc)`;
  games-table stride from the `gbrv_games` symbol size (28 for old ELFs, 36 now); `gbx_use` only if linked;
  `use_blocks` 1 for gcc/ours/oursc; groups `ours regions` / `oursc regions`; `module.exports = { groupOf, main }`.
  Comments say GBRV-004 and why.
- `cp build/fw/gbrv-p4.elf build/costmodel-stage2/base.elf` (built 12:23:59, after ours-fw at 12:22:40; the
  uncommitted hir/ours changes only add the `--ra` option, default unchanged).
- `bash ttmp/.../GBRV-003--*/scripts/10-gb-offsets.sh build/costmodel-stage2/base.elf` ->
  `{"use_blocks":107700,"span":74876,"on_miss":107784,"slice":107796,"fb":51808,"lcd_on":74853,"cyc":20,"frames":74868,"hram":43080}`
  (identical to the hram4 board run's offsets).
- Smoke: `node costmodel/gbrun.js --elf build/costmodel-stage2/base.elf --params costmodel/params/p4-v1.json --info
  ttmp/.../GBRV-003--*/various/bench-hram4.jsonl --off build/costmodel-stage2/off-base.json --game sml --engine ours
  --frames 120 --hashes build/games/sml/hashes.txt` -> `sml ours: 120 frames, 211.9 us/frame, 60964 instr/frame, CPI
  1.251, guest clocks 120 equal, 1 s`.
- scripts/35-model-attrib.js: patches `costmodel/index.js`'s `loadFirmware` before requiring gbrun.js, wraps the
  machine's `ev` and `evCyc` Float64Arrays in Proxies whose `set` adds each delta to the function at `m.lastPc`
  (stubs: to the caller at `ra`), starts at gbrun's `resetProfile`; then checks the per-class sums against `--out`.
- scripts/36-stage2-model-runs.sh LABEL ELF [ENGINES]: offsets, then gcc/oursc/ours one after the other through 35.
- scripts/37-stage2-model-report.js RUN... --diff A/B: markdown tables (baseline vs board, groups, region-code
  classes, ten regions by cycle difference with instructions, i-fetch events and text bytes).
- Started `bash .../scripts/36-stage2-model-runs.sh base build/costmodel-stage2/base.elf` (background, one at a time).

### Why
- The brief asks for event classes of the region code and i-fetch events per region; the model only has global class
  counters and per-PC cycles. A wrapper keeps the validated core untouched.

### What worked
- Same 120 frames through 35: identical line (`211.9 us/frame, 60964 instr/frame`, same stats) and `attribution: 119
  functions, 9274998 cycles attributed, run total 9153806.621946895 cycles, largest per-class difference
  4.3655745685100555e-11`.
- 37 on that run against itself: region code 121.8 µs from the profile and 121.8 from the class sums.

### What didn't work
- N/A

### What I learned
- The model's class cycles add up to about 1.3 % more than its total cycles over a whole run (9,274,998 vs 9,153,807
  here; gbrun's own "by class" line shows the same); for the region code alone the two agree (121.8 / 121.8 µs). I
  did not chase where the difference comes from.
- The attribution costs about 7x host time (7 s instead of 1 s for 120 frames).
- First look (120 frames, ours): 32.4 region calls per frame, 3.8 µs per call; two regions (r7, r27) take 76 of
  122 µs of region code with 2 and 1 i-fetch misses per frame: hot loops. Slow paths gb_read_slow + gb_write_slow
  30.7 µs.

### What was tricky to build
- gbrun.js destructures `loadFirmware` from `./index` at load time, so the patch has to replace the export before
  gbrun.js is first required; and a stub's charges must go to its caller, not be cached per PC (the stub's PC is
  shared by all callers).

### What warrants a second pair of eyes
- Instructions per group come from the profile, which gives ROM stubs (memcpy etc.) no instructions; the group
  instructions add up to about 1,000 per frame less than the run's total (60,964 vs 59,941 here).

### What should be done in the future
- N/A

### Code review instructions
- `git diff costmodel/gbrun.js`; scripts 35-37 in the GBRV-004 scripts/ folder. Reproduce: the smoke command above.

### Technical details
- Board numbers parsed by 37 from various/board-bench-gcc-tracka.txt and various/board-bench-ours.txt.

## Step 3: Region calls counted; a first 60-frame comparison finds far calls in ours and oursc

I stopped the first base run after two minutes to add call counts (executions of each function's first instruction)
to scripts/35, re-tested on 60 frames, and restarted the 3,000-frame runs. The 60-frame comparison showed `ret.miss`
events in ours' region code that gcc's has none of; the cause is code placement: most of ours' and all of oursc's
calls to the slow paths are `auipc ra` + `jalr ra, N(ra)` because their text lies more than 1 MiB from
gb_read_slow/gb_write_slow, while gcc's regions (linked first) reach them with `jal`.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 2, the "where do the µs go" part.
**Inferred user intent:** see Step 1
**Commit (code):** N/A

### What I did
- Stopped background task bgmw6wagl (TaskStop; `pgrep -af "35-model-attrib|36-stage2-model-runs"` showed nothing left).
- scripts/35: `entries` per function = `d.n` of the decoded instruction at the function's address (since
  resetProfile). scripts/37: slow-path calls per frame and cycles per call; a `calls` column for the ten regions.
- `FRAMES=60 bash .../scripts/36-stage2-model-runs.sh test build/costmodel-stage2/base.elf gcc ours` ->
  `sml gcc: 60 frames, 192.7 us/frame, 57403 instr/frame, CPI 1.208, guest clocks 60 equal` and
  `sml ours: 60 frames, 225.6 us/frame, 67061 instr/frame, CPI 1.211, guest clocks 60 equal`.
- Restarted: `bash .../scripts/36-stage2-model-runs.sh base build/costmodel-stage2/base.elf` (background bbgfb30kk).
- Looked for the `ret.miss` source: `riscv32-esp-elf-objdump -d` of base.elf, jump/call forms per family:
  gcc regions 2,766 `jal` + 252 `ret`; ours 2,295 `jalr N(ra)` (after `auipc ra`), 557 `jal`, 265 `ret`, 168 `jr REG`
  (jump tables); oursc 2,772 `jalr N(ra)`, 0 `jal`, 252 `ret`.
- `nm -n`: gb_read_slow 0x480946fa, gb_write_slow 0x48094968; gcc regions 0x481252b8-0x4817b7ee (all within the
  ±1 MiB of `jal`), ours 0x4817b848-0x481f26bc (only its start is), oursc 0x481f2722-0x48251430 (none is).

### Why
- Calls per region and per slow path are needed to turn µs into "cycles per call" for Stage 2's calling-convention
  work.

### What worked
- In the 60 frames (startup, not representative): ours' region code +34.2 µs over gcc, of which retire +26.8
  (+9,658 instructions), ret.miss +3.4 (298 events), hz.load +2.8; slow paths and devices unchanged.

### What didn't work
- The first base run was thrown away (stopped by me, no result).

### What I learned
- The model treats `jalr ra, N(ra)` (rd = rs1 = ra) as a RAS pop and a push: the pop mispredicts (ret.miss 4.14
  cycles). That differs from the pseudo-code in GBRV-003's design doc §8 ("if rs1 == x1 and rd != x1 (a return) ...
  else pen.jalr; push"), but it is what the calibration fitted: board kernel `callfar8` 66.01 cycles per iteration,
  model 63.51 (-3.8 %), with 8 ret.hit + 8 ret.miss per iteration (`build/cm/calrun-final.jsonl` in the main checkout).
  So a far call costs about 5 cycles more than a `jal` call on the chip too (GBRV-003 diary: "auipc+jalr ra: +5 per
  call+return").
- The pop also drops the region's own return address from the 4-entry RAS, so the region's final `ret` can miss too.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Whether the chip loses the caller's RAS entry on `jalr ra, N(ra)` as the model does is not measured by any kernel
  (callfar8's returns all hit in both).

### What should be done in the future
- Stage 2: place our region text within 1 MiB of the slow paths (link order), or give each region file a near veneer;
  then the model's ret.miss in region code should go to about zero.

### Code review instructions
- The objdump/awk command in the main agent's report file (various/stage2-model-baseline.md, method section).

### Technical details
- RAS: 4 entries (costmodel/params/p4-v1.json `ras.entries`); jalr handling costmodel/rv32p4.js lines 464-472.

## Step 4: Baseline — the model puts ours 6.6 µs behind gcc (board: 6.9), all of it in the region code

The three 3,000-frame runs finished with every guest clock equal to the host's. The model is 1.7-2.7 % below the board
for all three engines, and reproduces the ours − gcc gap (model +6.6 µs, board +6.9 µs) but not oursc's (model
−0.1 µs, board +1.9 µs). Everything outside the region code is the same within 0.4 µs; the region code is +7.5 µs:
+1,337 instructions per frame (retire +3.7 µs), more i-fetch misses to L2/PSRAM (+2.2 µs), load-use stalls (+0.8),
jump tables and far calls (+0.9), partly offset by fewer branch mispredictions (−0.8).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 2.
**Inferred user intent:** see Step 1
**Commit (code):** N/A

### What I did
- `bash .../scripts/36-stage2-model-runs.sh base build/costmodel-stage2/base.elf` (background), then
  `node .../scripts/37-stage2-model-report.js base:gcc base:oursc base:ours --diff base:gcc/base:ours`.
- Added `--mix` to scripts/35 (the region code's executed instruction mix from the per-PC counts; without
  `--attrib` the Proxy is not installed and the run is not slowed down); 36 passes `--mix`; 37 prints a mix table.
  Tested: 60 frames of ours, mix only, 1 s, identical line to before (`225.6 us/frame, 67061 instr/frame`).
- Started the callSaves:false build (Step 5).

### Why
- The mix separates what Stage 2's techniques act on (stack saves/restores, moves, far calls) from the rest.

### What worked
- `sml gcc: 3000 frames, 185.2 us/frame, 45759 instr/frame, CPI 1.457, guest clocks 3000 equal, 128 s`
- `sml oursc: 3000 frames, 185.1 us/frame, 45321 instr/frame, CPI 1.470, guest clocks 3000 equal, 163 s`
- `sml ours: 3000 frames, 191.8 us/frame, 47095 instr/frame, CPI 1.466, guest clocks 3000 equal, 177 s`
- Attribution checks: per-class differences 4.7e-9, 1.1e-8, 3.0e-8 cycles (float rounding).
- 56.7 region calls per frame in all three (blocks_run 170,107 / 3,000); gb_read_slow 37 and gb_write_slow 44 calls
  per frame, the same in all three, costing the same per call (36-38 and 88-89 cycles).

### What didn't work
- N/A

### What I learned
- Over the whole 3,000 frames the region code is 95-102 µs, the dispatcher 21.5 µs (56.7 calls × about 136 cycles),
  devices 45 µs and the slow paths 17 µs. Per region call: gcc 1.67 µs, oursc 1.69, ours 1.81.
- oursc pays the far calls (99 ret.miss events/frame, +1.1 µs) and still ends 0.1 µs below gcc in the model because it
  executes 438 fewer instructions; the board says +1.9 µs. Its 10 % larger text (388,458 vs 353,678 B) costs only 12
  more L2 fetches per frame in the model; something the model does not see costs oursc about 2 µs on the chip.
- ours' i-fetch: +45 L2 fetches and +1 PSRAM fetch per frame; its text is 486,336 B (+37.5 % over gcc).
- In ours, ret.miss is only 36 events/frame (+0.4 µs) and jalr (jump tables, `jr REG`) 48/frame (+0.5 µs): far calls
  matter less over the whole run than in the 60-frame startup.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The board's oursc − gcc (+1.9 µs) is not reproduced (model −0.1 µs). The model's errors are all negative (−1.7,
  −2.7, −1.7 %), oursc's the largest; I-fetch from a larger text through L2 is the model's weakest part (GBRV-003 §13:
  the L2 128 KB runs were 8-22 % low).

### What should be done in the future
- N/A

### Code review instructions
- Rerun 37 on the JSONs in build/costmodel-stage2/ (they are not committed; 36 reproduces them in about 8 minutes).

### Technical details
- Host time: 128-177 s per 3,000-frame run with the attribution Proxy (about 1.5-2x a plain run).

## Step 5: callSaves:false — smaller text, but the model predicts +4.1 µs (slower)

The variant cut ours' region text by 16 % (486,336 -> 408,238 B) and added 645 instructions per frame (+2.9 % of the
region code, as the host said). The model predicts 196.0 µs/frame against 191.8 for the default: +4.1 µs. The extra
instructions are stack traffic (sp loads +701, sp stores +486 per frame, register moves −515), they bring 674 more
load-use stalls (+1.9 µs), and the allocator now puts jump-table targets in `t0` 124 times (`jr t0`): x5 is the
alternate link register, so the model (following the RISC-V hint table) treats those jumps as returns and
mispredicts them (ret.miss +68 per frame, +0.8 µs).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task 3.
**Inferred user intent:** see Step 1
**Commit (code):** N/A

### What I did
- Checked the brief's command first: `OURS_ARGS='--ra {"callSaves":false}' bash -c 'eval "extra=(${OURS_ARGS:-})";
  printf "[%s]\n" "${extra[@]}"'` prints `[--ra]` `[{callSaves:false}]` — the `eval` in script 28 strips the double
  quotes, and build.js's `JSON.parse` would fail. With the inner quotes that script 28's own comment shows it prints
  `[{"callSaves":false}]`. Built with: `OURS_ARGS="--ra '{\"callSaves\":false}'" FW_DIR=build/fw-cs bash
  ttmp/.../GBRV-004--*/scripts/28-ours-firmware-prep.sh sml --build > build/costmodel-stage2/build-fw-cs.log 2>&1`
  -> exit 0, `gbrv-p4.bin binary size 0x491e90 bytes ... (43%) free`, `gbrv_sml_ours 265 region functions, 408238 bytes
  of text` (gcc 353,678, oursc 388,458 unchanged).
- `cp build/fw-cs/gbrv-p4.elf build/costmodel-stage2/cs.elf`; `bash .../scripts/36-stage2-model-runs.sh cs
  build/costmodel-stage2/cs.elf ours` -> `sml ours: 3000 frames, 196.0 us/frame, 47741 instr/frame, CPI 1.478, guest
  clocks 3000 equal, 322 s` (gb_t offsets unchanged).
- Mix-only runs of the base ELF for gcc/oursc/ours (scripts/35 `--mix`, no Proxy): the same three lines as Step 4
  (185.2 / 185.1 / 191.8), 36-53 s each.
- objdump call forms in cs.elf: ours 711 near `jal` + 2,139 far (base 557 + 2,295); `grep` of the variant's .S files:
  265 `jalr zero, 0(ra)` (returns), 124 `jr t0`, 11 `jr t1`, 8 `jr a1`, ... (base: 94 `jr a1`, no `jr t0`).
- Started the plain default rebuild (`bash .../scripts/28-ours-firmware-prep.sh sml --build`).
- scripts/35's mix now splits stack stores into prologue ("store sp entry") and the rest, and stack loads into those
  in a run ending in `ret` ("load sp exit") and the rest (re-run after the rebuild, Step 6).

### Why
- The brief asked for the variant's predicted change; the split of stack traffic says whether Stage 2's savings are in
  prologues/epilogues (shrink-wrapping, fewer callee-saved registers per region) or around slow-path calls.

### What worked
- cs vs base ours, region code: +3.8 µs = hz.load +1.9, retire +1.8, ret.miss +0.8, i.l2 +0.7, br.nobtb −0.5, jalr
  −0.4, i.psram −0.2. Slow paths +0.3 µs, everything else unchanged.

### What didn't work
- The brief's literal `OURS_ARGS='--ra {"callSaves":false}'` would not have built the variant (quotes removed by
  `eval`); not run, checked with the printf test above.
- Appending this step with a shell heredoc was refused by the worktree guard ("this command is too complex to verify
  that it stays inside the worktree"); written with the editor instead.

### What I learned
- Smaller text did not buy fewer I-fetch misses here: i.l2 +21 per frame although the text is 16 % smaller; SML's hot
  region code fits L2 either way and the extra stack traffic dominates.
- `jr t0` is a hazard for any backend on this core: rs1 = x5 is a return hint. Stage 2 should keep x1/x5 out of
  indirect-jump bases.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Whether the P4 really pops its RAS on `jalr x0, 0(x5)` is not measured by any GBRV-003 kernel; the model follows
  the specification's hint table there (costmodel/rv32p4.js `src = d.rs1 === 1 || d.rs1 === 5`).

### What should be done in the future
- N/A

### Code review instructions
- `node .../scripts/37-stage2-model-report.js cs:ours --diff base:ours/cs:ours`.

### Technical details
- build/fw-cs/ is a separate ESP-IDF build directory (a full build, about 6 minutes on the shared machine).

## Step 6: Default firmware restored; stack traffic split by place; results file

The plain rebuild restored build/games/sml/ours-fw to the default variant. Its ELF is byte-identical to base.elf.
Afterwards the main agent asked me to skip that rebuild because it is building variants in this worktree. The rebuild
had already finished (about 12:58-13:02), before its own ours-fw files (13:06), so I told it so and built nothing
more. Splitting the region code's stack traffic by place shows where ours' extra instructions are: saves and
restores around slow-path calls. ours does about 9 of each per call and gcc about 1.8, and that accounts for 1,138 of
the 1,337 extra instructions per frame. Results are in `various/stage2-model-baseline.md`.

### Prompt Context
**User prompt (verbatim):** see Step 1. A later message from the main agent (verbatim): "Don't rebuild the default
firmware (your task 3's last step): skip it. I am building firmware variants in this worktree right now
(build/games/sml/ours-fw, build/fw-chain), and a rebuild would overwrite them. Finish with your results file, your
diary and your report. Thanks."
**Assistant interpretation:** Finish tasks 3-4; no more builds.
**Inferred user intent:** see Step 1; the main agent's message keeps its own builds safe.
**Commit (code):** N/A (the main agent commits)

### What I did
- `bash .../scripts/28-ours-firmware-prep.sh sml --build > build/costmodel-stage2/build-fw-default.log 2>&1` ->
  exit 0, `gbrv_sml_ours 265 region functions, 486336 bytes of text`, `gbrv-p4.bin` 4,870,160 bytes, 90 `jr a1` and no
  `jr t0` in ours00*.S. Then `cmp build/fw/gbrv-p4.elf build/costmodel-stage2/base.elf` printed `identical`.
- After the main agent's message: `ls -la` showed build/games/sml/ours-fw rewritten at 13:06:19-25 (its variant),
  and no build/fw-chain yet. I answered with SendMessage and started no build.
- scripts/35 mix: stack stores and loads classified as entry/exit/call/other on straight-line runs. Re-ran mix only,
  one at a time, for base:gcc, base:oursc, base:ours, cs:ours. All four repeated their earlier lines exactly (185.2 /
  185.1 / 191.8 / 196.0 µs, same instruction counts).
- `node .../scripts/37-stage2-model-report.js base:gcc base:oursc base:ours cs:ours --diff base:gcc/base:ours --diff
  base:ours/cs:ours --diff base:gcc/base:oursc > build/costmodel-stage2/report.md`. The tables went into
  `various/stage2-model-baseline.md`, with the method, the placement table (objdump), Stage 2 implications and caveats.
- Noticed while the runs went on: someone else (the main agent) added an "ours chain" group to costmodel/gbrun.js
  (`gbrv_GAME_(ours|oursc)_(chain_*|enter)`). Left as is. No such functions exist in base.elf or cs.elf.

### Why
- "Saves around calls" and "spills in the body" call for different Stage 2 techniques (slow-path calling
  convention against register pressure), so the mix had to separate them.

### What worked
- Per frame (region code), stores/loads through sp:

  | | entry/exit | around calls | other |
  |---|---|---|---|
  | gcc | 623 / 625 | 137 / 137 | 10 / 9 |
  | oursc | 644 / 650 | 155 / 155 | 19 / 12 |
  | ours | 519 / 514 | 706 / 706 | 0 / 6 |
  | ours callSaves:false | 856 / 846 | 7 / 1 | 849 / 1,080 |

### What didn't work
- N/A

### What I learned
- The extra saves come from the book's allocator, not from the Host IR: oursc (the same IR through gcc) is within 18
  saves per frame of gcc's C.
- callSaves:false trades cold-path saves for prologue saves and hot-path spills, which is worse on SML.

### What was tricky to build
- Classifying stack traffic without labels. The runs are cut at control transfers and at instructions that never ran.
  A store belongs to "call" if its run ends in a call. A load belongs to "call" if its run starts at a call's return
  point, which in address order is the call's fall-through.

### What warrants a second pair of eyes
- The categories are heuristics. A run entered by a jump in its middle is still classified as a whole.
- The task 3 rebuild ran before the main agent's "skip it" message arrived. It wrote build/fw/ (identical ELF) and
  build/games/sml/{gen,ours-fw,oursc-fw} with default contents. The timestamps say the main agent's ours-fw came
  after, but it should confirm its variant inputs.

### What should be done in the future
- Stage 2: measure on the board whatever the model predicts, especially the far-call/placement fix (link order),
  which needs no backend change.

### Code review instructions
- `various/stage2-model-baseline.md`; scripts 35-37; `git diff costmodel/gbrun.js`.

### Technical details
- Files: costmodel/gbrun.js (modified); scripts/35-model-attrib.js, 36-stage2-model-runs.sh,
  37-stage2-model-report.js; various/stage2-model-baseline.md; this diary. Build outputs (not committed):
  build/costmodel-stage2/{base,cs}.elf, model-*, attrib-*, mix-*, mixrun-*, report.md, build logs; build/fw-cs/.
