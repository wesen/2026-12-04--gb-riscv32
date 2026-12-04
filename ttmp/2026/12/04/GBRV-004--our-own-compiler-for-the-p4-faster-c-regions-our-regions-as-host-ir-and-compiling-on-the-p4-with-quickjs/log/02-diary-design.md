---
Title: 'Diary: design'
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
Summary: ""
LastUpdated: 2026-12-04T06:00:54.659602911-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: design

This diary belongs to the subagent that writes GBRV-004's intern guide (design doc) in the git worktree
`.claude/worktrees/agent-a61935f39c93366fa` (branch `worktree-agent-a61935f39c93366fa`). The main agent's diary is
`log/01-diary.md`; its Step 1 quotes the user's requests that led here.

## Step 1: Assignment received; worktree brought up to date; first reading

The main agent asked me to write the design doc of GBRV-004 and stop: an intern guide that explains the whole system
(our C-region pipeline, the runtime, the firmware's engines, the book's Host IR and backend, GBRV-002's Phase B) and
designs two tracks, faster C regions (Track A) and our own compiler, ending on the P4 under QuickJS (Track B). It
also asked for one measurement the analysis needs: why 5.6% of SML's M-cycles are interpreted in compiled mode, for
all three games. My worktree branch was created at an old commit (baf44c6), so the first thing was to fast-forward it
to `main` (6ad65ae), which holds GBRV-002, GBRV-003 and the GBRV-004 ticket.

### Prompt Context
**User prompt (verbatim):** "Create a new docmgr ticket with design doc, Create  a detailed analysis / design /
implementation guide that is for a new intern, explaining all the parts of the system needed to understand what it is,
with prose paragraphs and bullet point sand pseudocode and diagrams and api references and file references. It should
be very clear and technical. Store in the ticket and the nupload to remarkable.
 then implement" (relayed by the main agent; its earlier requests are quoted in `log/01-diary.md` Step 1)
**Assistant interpretation:** The design doc only (both tracks, pseudocode, diagrams, API and file references,
acceptance tests), stored in the ticket, uploaded to reMarkable at `/ai/2026/12/04/GBRV-004`, tasks.md filled in,
key files related; no implementation beyond measurements the analysis needs; no board.
**Inferred user intent:** A newcomer can pick up either track from the document alone.
**Commit (code):** N/A

### What I did
- `git merge --ff-only main` in the worktree: baf44c6 -> 6ad65ae (120 files).
- `ln -s /home/manuel/code/wesen/2026-12-04--gb-riscv32/roms roms` (ignored; ROMs stay out of git).
- `docmgr doc add --ticket GBRV-004 --doc-type log --title "Diary: design"` -> `log/02-diary-design.md`.
- Read GBRV-004 `log/01-diary.md`, GBRV-002's design doc, its main diary `log/03-diary.md` Steps 6-9, and the Phase B
  diary `log/02-diary-hir-backend-survey.md` Steps 2, 9-13.
- Scanned the compile path for Node APIs: `Buffer` (base64 in `ir.js:340`, `passes.js:661`, `rv32/emit.js`,
  `c.js:56`, `runtime.js:41`, `hir/asm.js:177`), CommonJS `require` throughout, `fs`/`path` in `hir/module.js` (profile
  reading) and in the book's `devices.js:1610` and `host.js:19`.
- Found that ds-js-os already compiles on the P4 under QuickJS: `firmware/port/esp32p4/main/typed_cache_p4.c` ("The
  compiled-module cache on the P4"), `typed_compile_heap.c` (QuickJS arenas), `candela_slot.S` (a 64 KB `.text` slot of
  `ebreak` words with four entry trampolines). That is a precedent for Stage 3.

### Why
- The doc must take its numbers from GBRV-002's records, not from the brief.

### What worked
- The fast-forward was clean; the worktree had no local changes.

### What didn't work
- N/A

### What I learned
- The worktree started at baf44c6, before GBRV-002; without the fast-forward none of `hir/` existed here.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Delegate the Stage 3 investigation (ds-js-os precedent, QuickJS on the host) to a parallel subagent; measure the
  interpreted-cycle split myself.

### Code review instructions
- N/A

### Technical details
- Profiles used later: `/home/manuel/code/wesen/2026-12-04--gb-riscv32/build/games/{sml,metroid2,sml2}/prof/monkey1-6.txt`
  (copied into this worktree's `build/`, never written in the main tree).

## Step 2: Why compiled mode still interprets — measured for all three games

Track A item 1 asked which causes make up the interpreted 5.6% of SML's M-cycles, for all three games. I wrote an
instrumented copy of the dispatcher that charges every interpreted run to the reason the dispatcher sent it to the
interpreter, checked that the copy decides exactly as `gb_run_frame` (identical 8,000-frame hash lists for all three
games), and ran it on the board bench's input. By T-cycles the split is misleading (three quarters are the OAM DMA wait
loop in HRAM, which `gb_interp_run` already skips in O(1)), so I also measured the *cost* of each cause in host
instructions with callgrind, through one non-inlined wrapper function per cause. Result: interpretation costs 5.6%
(SML), 6.8% (Metroid II) and 15.2% (SML2) of the host's CPU-only instructions, and the dominant cause is not missing
code but **bank switches**: an MBC write sets `resync`, the block stops after it, and the rest of the block up to the
next transfer is interpreted. Undiscovered ROM code and WRAM code cost nothing in these runs.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Measure the split of interpreted cycles on the host, per cause, for SML, Metroid II and
SML2; the main agent's ~30 µs (15%) for SML was an estimate to verify.
**Inferred user intent:** Fix what actually costs, not what the share of cycles suggests.
**Commit (code):** see the commit after this entry (scripts 01-04 only; the runtime is untouched)

### What I did
- Rebuilt the three games in the worktree with the main tree's profiles: `tools/recompile-game.sh sml|metroid2|sml2`
  (lockstep 0 failures; "equivalence: IDENTICAL over 8000 frames" for each); then GBRV-002 `scripts/19-hash-lists.sh
  check build/hir/ref`: all six lists identical to the main tree's references.
- `scripts/01-coverage-blocks.js`: the recompiler's discovery and block cutting over the same profiles, written as one
  line per block (addresses only).
- `scripts/02-coverage-run.c`: a copy of `gb_run_frame` (6ad65ae) linked into `host/main.c` with
  `-Dgb_run_frame=cov_run_frame`; it classifies each interpreter call: `ram_hram`, `ram_other`, `horizon_refused`,
  `irq_return_mid_block` (through the `on_irq` hook), `resync_bank` / `resync_other` (the previous run stopped at this
  PC on `resync`, with / without a ROM bank change), `horizon_continuation`, `mid_block_other`, `rom_not_in_any_block`,
  `after_ei`. One `noinline` wrapper per cause so callgrind attributes host instructions to causes.
- `scripts/03-coverage.sh`: builds it per game, checks the 8,000-frame hash list against `build/hir/ref/GAME-compiled.txt`,
  then runs 3,000 frames of the bench input (`tools/gbrv.py bench`: START keys, monkey 77:500), renderer none.
- `scripts/04-coverage-cost.sh`: the same run under `valgrind --tool=callgrind`, a table per game.
- Proxy check: callgrind of `build/host/gbrv-host-sml` 3,000 frames CPU only: compiled 136,870,399, `--no-blocks`
  378,332,760 instructions: ratio 2.76, against 611.3 / 207.2 = 2.95 on the board (GBRV-002 log/03 Step 8).

### Why
- `compiled_share` counts T-cycles; the DMA wait loop is 640 T-cycles per frame done in one step, so cycles say
  nothing about cost. Host instructions per cause are the nearest thing to cost without the board.

### What worked
- 3,000-frame `compiled_share` of the copy: SML 0.9441, Metroid II 0.9503, SML2 0.9354; SML's matches the board's
  0.944 for the same input.
- Cost of interpretation, share of the run loop's host instructions (CPU only), and the bound on what compiling it would
  save (cost minus the same T-cycles at the regions' measured cost per T-cycle):

  | cause | SML | Metroid II | SML2 |
  |---|---|---|---|
  | resync after a bank switch | 2.14% | 5.29% | 14.04% |
  | HRAM code (OAM DMA routine) | 1.92% | 1.46% | 1.00% |
  | horizon refused | 0.49% | 0.00% | 0.02% |
  | mid-block after EI + the instruction after EI | 0.35% + 0.34% | 0 + 0.00% | 0.06% + 0.06% |
  | interrupt return into a block | 0.31% | 0.00% | 0.01% |
  | resync, other writes; horizon continuation | 0.02% | 0.00% | 0.02% |
  | ROM code in no block; WRAM code | 0; 0 | 0; 0 | 0; 0 |
  | **all** | **5.57%** | **6.76%** | **15.21%** |
  | saving bound if all were compiled | 4.49% | 5.23% | 12.79% |

- By T-cycles (SML): HRAM 74.2%, bank resync 16.5%, horizon refused 3.6%, IRQ return 2.3%, mid-block 1.8%, after EI 1.4%.

### What didn't work
- First build of the cost version: `02-coverage-run.c:158:89: error: 'sim_runs' undeclared (first use in this
  function)` — the counters were declared after `report()`; moved up.

### What I learned
- The ~30 µs (15%) estimate for SML is too high: by the host proxy SML spends about 5.6% interpreting (≈ 11 µs of
  207 µs) and could save at most ≈ 9 µs. SML2 is the game where coverage matters: ≈ 13% (≈ 40 µs of its 314.6 µs).
- Code discovery is complete for these inputs; the "hybrid loop with miss bits" is not what limits coverage today.
- In SML2 the continuations cluster in bank 0 around 0x3E17-0x3E45 (bank-switch helpers), 35 runs per frame.

### What was tricky to build
- Telling causes apart needs state across dispatches: a mid-block PC is an interrupt return if an interrupt was
  dispatched at that PC (the `on_irq` hook), a resync continuation if the previous run stopped there with `resync`
  set, a horizon continuation if it stopped there at the horizon; an interrupt in between cancels the continuation.

### What warrants a second pair of eyes
- The "if compiled" column charges the interpreted T-cycles at the regions' average cost per T-cycle (1.47-1.61 host
  instructions), which includes average device work; for IO-heavy continuations the real saving is smaller. The HRAM
  row's saving includes the DMA copy itself, which stays. Treat the savings as upper bounds.
- The copy of `gb_run_frame` must be kept in step if the dispatcher changes; script 03 fails loudly if not.

### What should be done in the future
- Design the fixes in the guide: bank-0 code continues across an upper-bank switch; the HRAM DMA routine as one
  dispatcher step; leaders after EI; entries at observed interrupt-return points.

### Code review instructions
- `scripts/02-coverage-run.c` `classify`, `note_stop`, `cov_run_frame`; reproduce with
  `bash scripts/03-coverage.sh` then `bash scripts/04-coverage-cost.sh` (needs `tools/recompile-game.sh GAME` first).

### Technical details
- Outputs (ignored): `build/coverage/GAME.json` (cycles per cause, top addresses), `cg-GAME.{out,incl.txt,json}`.
- Run-loop host instructions per frame, CPU only, bench input: SML 45,681, Metroid II 57,047, SML2 81,416.

## Step 3: Flags at interrupt entries, region size against heat, the dispatcher's cost, the workbench checked

Four smaller questions the design needs answers to, each settled with a script or a direct reading: (1) are the flags
live where interrupts are taken — yes, every handler the training runs executed pushes AF within its first three
instructions; (2) how much RV32 code the hot regions need — 154-265 KB for 90% of block executions, more than the
164 KB of free internal heap; (3) what the dispatcher itself costs — 12.5% of SML's host CPU-only instructions, the
bound on what chaining between regions can remove; (4) whether the compiler workbench's Typed IR suits a Game Boy
compiler — it does not (no byte loads or stores, no indirect calls), but its method and its P4 deployment do.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Track A items 3-5 and the workbench check of the brief, plus what Stage 0 and Stage 2 need.
**Inferred user intent:** Decisions in the guide rest on measurements, not on assumptions.
**Commit (code):** see the commit after this entry (scripts 05-06)

### What I did
- `scripts/05-flags-at-interrupts.js ROM PROFILES`: walks each interrupt handler the profiles executed (following
  JP/JR/CALL in bank 0) and reports, per flag, whether a read (or `PUSH AF`) or a write comes first.
- `scripts/06-region-heat-size.sh`: compiles each game's `gen/rgn*.c` with ESP-IDF 5.4's riscv32-esp-elf-gcc 14.2
  (`-O2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -ffunction-sections`), sizes each region with `nm -S`, and weighs
  it by the training heat at its blocks' first instructions.
- `callgrind_annotate --inclusive=no build/coverage/cg-sml-ratio.out` (the plain SML binary, compiled mode).
- Read the workbench: `src/typed/model.ts` (`ValueOp`), `src/typed/backend/{index,select,regalloc,run,encode}.ts`; and
  ds-js-os `firmware/port/esp32p4/main/typed_p4.c:122-139` (`typedRv32Load`).
- Non-PIE check (`build/nopie/t.c`): `cc -O2` gives statics at 0x5968c41b2060; `cc -O2 -fno-pie -no-pie` gives
  statics at 0x406060, a function at 0x4011a0, but `malloc(512 KB)` at 0x7e040c877010.

### Why
- Item 5 of Track A asked to verify or refute that flags are live at interruptible points.
- Item 3 needs the size of the hot set against the internal-RAM budget.
- Stage 0's x86 check needs every address the module computes to fit in 32 bits.

### What worked
- Flags: SML vectors 40, 48, 50, 60: `PUSH AF` at instruction 0 or 1; Metroid II and SML2 vector 40: at instruction 2;
  no flag written before it in any handler.
- Region text (RV32, before linking) and the hot set:

  | | SML | Metroid II | SML2 |
  |---|---|---|---|
  | regions / text | 264 / 371.3 KB | 521 / 559.0 KB | 942 / 920.3 KB |
  | one-block regions (never executed) | 108, 33.7 KB (35) | 266, 63.6 KB (141) | 569, 146.3 KB (444) |
  | regions never executed in training | 67, 45.3 KB | 198, 84.8 KB | 608, 301.6 KB |
  | hottest regions for 90% / 99% of block executions | 29, 154.3 KB / 64, 212.9 KB | 42, 195.7 KB / 101, 299.9 KB | 49, 265.3 KB / 96, 387.2 KB |

- Dispatcher: `gb_run_frame` exclusive 17,056,004 of 136,870,399 instructions (12.46%) for SML, 3,000 frames CPU only;
  182,311 region calls running 1,225,725 blocks (6.7 per call).
- Workbench: `ValueOp` has `load`, `load16u`, `call` and no indirect call; selection emits `lw`/`lhu`/`flw` and
  `sw`/`sh`/`fsw` only (`select.ts:570, 805`): no byte loads or stores; `run.ts:93` builds
  `{ image, entries, relocations: [], imports: [] }` for its own emulator; I found no ELF or assembler output and no
  compressed-instruction encoder; its allocator is a plain linear scan (`regalloc.ts` header), simpler than the book's
  (holes, coalescing, frequency-weighted spills, IPRA, shrink-wrapping).

### What didn't work
- My first attempts ran these as compound shell commands; the worktree guard refused them ("this command is too
  complex to verify that it stays inside the worktree"); I split them into single commands.

### What I learned
- The hot code of SML (99%: 213 KB) fits in the 256 KB L2 cache already; L2 caches only flash and PSRAM (GBRV-003
  §3.3), so code in internal RAM saves only L2 misses. Whether that pays is a board question.
- A third of SML2's region text (302 KB) was never executed in training.
- The main agent's reading of the workbench holds; one more gap matters most for us: no 8-bit memory access.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Script 05 follows only constant bank-0 control flow; a handler reached through a banked target would be cut short.
  For these games every handler reached `PUSH AF` before any such transfer.

### What should be done in the future
- Write the guide.

### Code review instructions
- Run scripts 05 and 06; compare with the tables above.

### Technical details
- `build/regsize/GAME/sizes.txt`: function name and size, one line each.

## Step 4: The Stage 3 survey came back; its central claims re-checked against ESP-IDF and our sdkconfig

I had delegated the Stage 3 evidence (the ds-js-os precedent, our compile path under a host QuickJS, firmware
options) to a subagent working in this worktree with its own diary (`log/03-diary-quickjs-feasibility.md`, scripts
10-14). Its findings: ds-js-os compiles RV32 on the P4 with its own `compiler/typed` and loads the code into a PSRAM
heap block; our compile path runs under host QuickJS after six shims and prints byte-identical `.S`; one region costs
0.3-4.6 s on the host QuickJS, about 40-48 times that on the P4; our XIP-from-PSRAM firmware's PMP forbids executing
heap memory. I checked the claims the design rests on, and corrected one.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Stage 3 of the guide must cover QuickJS portability, per-region compiling, executable
memory, one firmware for both, and a test plan.
**Inferred user intent:** A P4 compiler whose feasibility is known, not guessed.
**Commit (code):** see the commit after Step 5 (the subagent's diary and scripts 10-14 are committed with mine; it
committed nothing itself, as asked)

### What I did
- Read the subagent's report and its diary's step list and key numbers (`log/03`, Steps 1-6).
- Read ESP-IDF 5.4.2 `components/esp_hw_support/port/esp32p4/cpu_region_protect.c:150-244`.
- `grep` of our `build/fw/sdkconfig` (main tree, read only) and ds-js-os's `firmware/port/esp32p4/sdkconfig` for
  `XIP_FROM_PSRAM`, `PRE_CONFIGURE_MEMORY_PROTECTION`, `PMP_IDRAM_SPLIT`.
- Checked the cache and heap APIs I cite: `esp_mm/include/esp_cache.h` (`ESP_CACHE_MSYNC_FLAG_DIR_C2M`,
  `_INVALIDATE`, `_TYPE_INST`), the ROM's `Cache_WriteBack_Addr`/`Cache_Invalidate_Addr` (`esp_rom/esp32p4/include/
  esp32p4/rom/cache.h:566, 630`), `heap/port/esp32p4/memory_layout.c:43` (`MALLOC_CAP_EXEC` on L2MEM).

### Why
- The executable-memory question decides whether Stage 3 can run at all in our firmware; the subagent marked its
  reading as untested.

### What worked
- Confirmed: ours has `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y`, `CONFIG_SPIRAM_XIP_FROM_PSRAM=y`,
  `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION=y`, `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y` (sdkconfig lines 1303,
  1305, 1309, 1365); ds-js-os has XIP off and the other two on. In `cpu_region_protect.c` with these settings: entry 7
  RX over our PSRAM code, entry 9 R over rodata, entry 10 RW over the PSRAM heap (lines 202-217); with the IDRAM split,
  entry 4 RX over IRAM text and entry 5 RW over DRAM (183-185). So neither heap executes as configured.

### What didn't work
- N/A

### What I learned
- The heap already tags internal RAM `MALLOC_CAP_EXEC`; the PMP split is what forbids execution.
- **Correction to the survey's option A** (recorded here, not in its diary): it estimated "8.0-8.2 MB against the 8 MB
  partition", comparing decimal megabytes with an 8 MiB partition. GBRV-002 log/03 Step 8 recorded the firmware with
  all engines at 7,085,776 bytes, "0x13e130 bytes (16%) free" = 1,302,832 bytes; QuickJS (721,696 B) plus 0.25-0.4 MB
  of bytecode fits in that, and dropping the book's two engines (about 1.8 MB each, Steps 7-8) frees about 3.6 MB.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The P4 compile times (1-4 minutes per region) are host QuickJS times multiplied by a factor calibrated on one
  ds-js-os compile (52 ms host, 2.50 s device); the subagent's own repeats varied ±30% on the shared host.

### What should be done in the future
- The executable-memory micro-test (a `ret` in each candidate memory) is the first BOARD step of Stage 3.

### Code review instructions
- `cpu_region_protect.c:174-225` next to the guide's §7.4.2 table.

### Technical details
- N/A

## Step 5: The guide written, related, uploaded; tasks filled

I wrote the intern guide (`design-doc/01-intern-guide-faster-c-regions-our-regions-as-host-ir-and-a-compiler-on-the-p4.md`,
1,366 lines): the system today (§2), the book's Host IR and backend (§3), Phase B and its structure costs (§4), the
measurements of Steps 2-4 (§5), Track A in eight items (§6), Track B in four stages plus the workbench verdict (§7),
expectations (§8), the task list (§9), risks, references and a glossary. Uploaded to reMarkable; tasks.md, index.md,
changelog and the doc's related files filled in through docmgr.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Deliver the document, upload it, fill in the tasks, relate files, commit, report.
**Inferred user intent:** The main agent can start Track A from the guide and the task list.
**Commit (code):** see the commit that follows this entry

### What I did
- `docmgr doc add --ticket GBRV-004 --doc-type design-doc --title "Intern guide: faster C regions, our regions as Host
  IR, and a compiler on the P4"`; wrote it in parts.
- `scripts/07-fill-tasks.sh` (docmgr task add, 27 tasks + the design-doc task); `docmgr task check` for the design doc,
  A0 and A7.
- `scripts/08-relate-files.sh` (docmgr doc relate, 20 files with notes).
- `remarquee upload bundle ... --name "GBRV-004 Intern Guide Faster C Regions and Our Own Compiler" --remote-dir
  "/ai/2026/12/04/GBRV-004" --toc-depth 2 --non-interactive`: "OK: uploaded GBRV-004 Intern Guide Faster C Regions and
  Our Own Compiler.pdf -> /ai/2026/12/04/GBRV-004".

### Why
- The task list mirrors §9 so the main agent can check items off as it implements them.

### What worked
- Upload on the first try.

### What didn't work
- Appending the guide's sections with a shell heredoc was refused by the worktree guard ("this command is too complex
  to verify that it stays inside the worktree"); I appended with the file-edit tool instead.

### What I learned
- The design's main decisions: A1 (split `resync` into `ALL` and `ROMX`) first, as the largest measured gain; Stage 0
  keeps our dispatcher and tables and changes only how region bodies are produced; Stage 2 is tested first in C (GCC
  global register variables, sibling calls) before any backend work; Stage 3 targets option A (QuickJS in our
  firmware), with host-only compiling (D) the default until the compiler is 20-50x cheaper.

### What was tricky to build
- Keeping A1 correct with a cheaper L-check: the argument that direct jumps need not test `GB_RESYNC_ROMX` rests on
  two properties of today's code (stack writes never resync; bank-0 blocks have no banked known successors), now
  listed as a risk in §10.

### What warrants a second pair of eyes
- §6.1-6.2 (A1/A2) and §7.1 D4 (the specializer's folding of banked ROM reads from bank-0 code).

### What should be done in the future
- Implementation: Track A by the main agent; Track B Stage 0 next. Board steps after GBRV-003.

### Code review instructions
- Read §5 and §6 against `log/02` Steps 2-3; §7.4 against `log/03`.

### Technical details
- N/A
