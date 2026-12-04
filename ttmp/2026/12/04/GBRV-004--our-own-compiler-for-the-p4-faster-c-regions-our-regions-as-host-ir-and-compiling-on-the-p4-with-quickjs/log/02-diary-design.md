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

## Step 6: New assignment — implement Stage 0; a plan that needs no change to gb.h

The main agent merged my branch into main (0252ac3) and asked me to implement Track B Stage 0 (guide §7.1, tasks
B0.1-B0.5) in this worktree, host only, while it does Track A in another worktree (it will change `runtime/gb.h`,
`gb_core.c`, `gb_run.c`, `gb_interp.c`, `recomp/emit.js`, `regions.js`, `discover.js`). It asked for new files where
possible, minimal additive changes to `gb.h`, and no edits to `emit.js` or `regions.js`. Reading the book's
specializer, lowering, `toC` and the passes' memory model showed that Stage 0 needs no change to `gb.h` at all, which
is a better answer to that constraint than the guide's D1/D2.

### Prompt Context
**User prompt (verbatim):** see Step 1 ("... then implement"); relayed by the main agent: "please continue with Track B
Stage 0 (your §7.1, tasks B0.1-B0.5) in your worktree. [...] Host only: no board, no serial port [...] put Stage 0 in
new files where you can (a new emitter, e.g. recomp/emit-hir.js, reusing discover/regions); keep any change to
runtime/gb.h minimal and additive [...] do not edit emit.js or regions.js. [...] Acceptance as in your doc: make
cpu-test; the six hash lists identical (build/hir/ref copies); host instruction counts compared with the C path."
**Assistant interpretation:** Build the Stage 0 generator and host build; verify against the reference hash lists;
compare host instruction counts with the C regions.
**Inferred user intent:** An own-IR path that is proven equal to the C path before any backend work.
**Commit (code):** pending

### What I did
- `git merge main`: already up to date (0252ac3).
- Read the book's `lib/sem/specialize.js` (whole), `lib/hir/sem.js` (whole), `lib/hir/c.js` (whole), `ir.js`
  `FuncBuilder`, `passes.js` `modref`, `gvn`, `forwardLoads`; `spec.js` EI/DI/RETI/HALT/STOP/illegal; `hir/c32.js`.

### Why
- The guide's D1 (a fixed-width `gb_t` prefix) and D2 (32-bit page tables) would touch `gb.h`, which the main agent is
  changing in parallel.

### What worked
- The plan (it replaces D1/D2 of the guide; the guide gets a note when Stage 0 passes):
  - **Offsets per target, from the C compiler**: `hir/ours/gbt-layout.c` gives `offsetof` of every field the module
    touches (run on the host; compiled with `-S` for RV32), so `gb_t` stays as it is.
  - **Page tables as they are**: the module reads `rmap[page]` with a 32-bit load at stride `sizeof(void *)`; on
    little-endian x86-64 that is the pointer's low half, and the whole pointer when every guest memory is below 4 GB.
    The host build is non-PIE (`gb_t G` is static in `host/main.c`) and `host/main.c` is compiled with
    `-Dmalloc=...` into a static low arena (the ROM is `malloc`ed there), so no source change is needed.
  - **Memory regions**: guest bytes (WRAM, HRAM, pages) are `ram`; `gb_t` fields are `state`; `resync` is `io`
    (never cached, like `volatile`). The host stand-ins of `gb_read_slow`/`gb_write_slow` access memory through a
    non-`gaddr` base, so `modref` marks them `any` and `forwardLoads` forgets every loaded field after a slow call.
  - **Semantics**: `specializeBlock(machine, code, pc, { maxInstrs: 1 })` per instruction; for bank-0 blocks a copy of
    the machine whose 0x4000-0x7FFF reads are `shared`, so banked ROM reads are not folded; HALT, STOP, illegal from
    our `sm83.js` semantics; EI, DI, RETI map IME/EIP to `g->ime`/`g->ei_pending`.

### What didn't work
- N/A

### What I learned
- An access's time in the book's lowering is `cyc` before its tick, the same convention as our `TICK` before `RD`.
- `toC` prints host functions as static functions with their stand-in bodies; they must be replaced by forwarders
  (as `hir/c32.js` does).

### What was tricky to build
- N/A yet.

### What warrants a second pair of eyes
- Region functions are defined as `uint32_t f(uint32_t, uint32_t)` by `toC` and declared as `uint16_t f(gb_t *,
  unsigned)` by the tables' header in another translation unit: compatible in both ABIs only because the pointer fits
  in 32 bits. To revisit if LTO is ever used.

### What should be done in the future
- Write `hir/ours/*`, a host build script (15+), then the checks.

### Code review instructions
- N/A yet.

### Technical details
- N/A

## Step 7: Stage 0 runs all three games identically; why its code is larger, and narrow locals

Stage 0 exists as new files under `hir/ours/` (layout, lowering fork, generator, printer, driver, low-memory arena) and
scripts 15-23. It reproduces both 8,000-frame hash lists of all three games, lockstep finds no difference, `make
cpu-test` passes, and a new differential test runs every SM83 instruction (1,151 operand/bank variants of 511 opcodes)
through `emit.js` and Stage 0 on 200 random states each with no difference. Then the cost: with the book's O2 the
region code costs +16.7% host instructions for SML (+6.8% of the total), and RV32 text is +32% to +41% per game. I
traced that to 8-bit masks gcc cannot see through, and printing the registers as `uint8_t` locals (`--opt none`) brings
SML to +2.4% of the total.

### Prompt Context
**User prompt (verbatim):** see Step 6.
**Assistant interpretation:** Build and validate Stage 0, then compare it with the C path.
**Inferred user intent:** As Step 6.
**Commit (code):** see the commit after this step ("GBRV-004 Track B Stage 0: ...").

### What I did
- `hir/ours/gbt.js`: `gb_t` offsets from the compiler (`cc` run for the host; `riscv32-esp-elf-gcc -S` for RV32, read
  from the `.word` table). Host `rmap` 40, `wmap` 2088, `ptr` 8; RV32 `rmap` 36, `wmap` 1060, `ptr` 4.
- `hir/ours/sem.js`: the fork of the book's `emitExpr`/`emitStmts` (locations through the caller, ticks ×4, the access
  time `cyc` before its own M-cycle, addresses as `{c}` or `{v}`).
- `hir/ours/module.js`: `regionsModule` (emit.js `emitRegion`'s control flow in Host IR), `machineOf` (the bus:
  constant WRAM/HRAM direct, 0xFE00-0xFFFF slow, otherwise a 32-bit load of the page pointer at stride `ptr`),
  `blockBody`, `blockFunction` (emitBlock's shape, for the test), `residualOf` (`specializeBlock(..., {maxInstrs: 1})`;
  a bank-0 copy of the machine whose ROMX reads are `shared`; it checks length and maximum cycles against `sm83.js`).
- `hir/ours/print.js` (toC plus checked edits: forwarders for `rd_slow`/`wr_slow`, region functions global, optional
  narrow locals), `hir/ours/build.js` (driver; reuses `discover.js`, `regions.js`, `emit.js emitProgram` for the
  tables), `hir/ours/lowmem.c` (a 64 MB static arena; `host/main.c` compiled with `-Dmalloc=gbrv_lo_malloc ...`).
- Scripts: 15 build (non-PIE, both Stage 0 and the C path the same way), 16 checks, 17 cachegrind counts, 18-20 the
  differential test, 21 RV32 text, 22 RV32 instruction mix, 23 the source of `zext.b`.

### Why
- The test covers instructions the games never run; the hash lists cover the region structure.

### What worked
- `16-ours-check.sh`: all three games, compiled and interp lists identical; lockstep 178,213 / 204,350 / 260,558
  region calls, 0 failures (the same call counts as the C path: the structure is the same).
- `make cpu-test`: PASS. `20-ours-optest.sh`: `optest: 1151 variants x 200 states: 0 variants differ`.
- Generation: SML 8.3 s and 426 MB; Metroid II 14.8 s; SML2 21.1 s and 550 MB (O2 is 85% of it).
- Host instructions per frame, CPU only, non-PIE both (`17-ours-count.sh`, O2): SML 48,326 vs 45,266 (1.0676);
  Metroid II 68,225 vs 64,181 (1.0630); SML2 100,446 vs 96,055 (1.0457). Callgrind for SML: everything outside the
  region functions costs the same; the regions cost 21,435 vs 18,373 per frame (+16.7%).
- The book's passes do not matter to gcc: SML with no passes 145,052,212, O1 144,980,694, O2 144,974,363 instructions;
  x86 text 770,928 / 770,792 / 770,784 bytes.
- Per instruction on RV32 Stage 0 is smaller (`20-ours-optest.sh`): C 23,522 instructions, Stage 0 22,872 (-2.8%)
  over the 1,151 variants; x86 +12.1%. Folded ROM reads (`LD A, [$3412]` 26 -> 8) and the never-mapped page 0xFF help;
  DAA, `SBC A, A`, `LD [C], A` are +6 or +7.
- Narrow locals (`--opt none`: registers `uint8_t`, SP and npc `uint16_t`): SML 139,100,568 instructions against the
  C path's 135,789,459 (+2.4%), x86 region text 648,262 against 580,989 (+11.6%, was +32.7%); hash lists identical,
  lockstep 0 failures.

### What didn't work
- `20-ours-optest.sh`'s first count cut functions at local labels: `objdump` prints `<.L1354>:` headers in RV32
  objects, so `c_op_593` (`LDH A, [$44]`) counted 9 instructions. Fixed: `.L` labels stay in their function.
- A compound command to compare histograms was refused by the worktree guard ("too complex to verify that it stays
  inside the worktree"); it became script 22.
- `join: /dev/fd/63:10: is not sorted: gbrv_sml_r10 8666` in script 22: `export LC_ALL=C`.

### What I learned
- RV32 text, whole regions (O2, `21-ours-rv32-size.sh`): SML 371.3 -> 499.8 KB (+34.6%), hot set +42.2%; Metroid II
  559.0 -> 788.0 KB (+41.0%), hot set +50.4%; SML2 920.3 -> 1211.8 KB (+31.7%), hot set +41.1%. The ratio grows with
  region size (median 1.12-1.13, 90th percentile 1.35-1.50).
- In the five most-grown SML regions (`22-ours-insn-mix.sh sml`): 13,493 -> 20,120 instructions; `zext.b` 431 ->
  3,144, `lw` +861, `lbu` +647, `j` +590, `sw` +434. In region 10, 760 of 856 `zext.b` are on the `out` block's byte
  stores of the guest registers (`23-zext-sources.py`): values that are `uint32_t` in C, joined over hundreds of exit
  edges, where gcc cannot prove the upper bits clear. The C path's `uint8_t A` tells it.

### What was tricky to build
- `toC` names the locals `l_<name>` in a single `uint32_t` declaration; the narrow printing replaces that declaration
  per function and fails loudly if it does not find it.

### What warrants a second pair of eyes
- `resync` is read as a plain load from the `io` region; `toC` prints no `volatile`. Correct while it is only changed by
  calls (which gcc must assume clobber `*g`); if anything ever sets it asynchronously, the printer must add `volatile`.

### What should be done in the future
- Mirror Track A's resync semantics (main agent's message: branch `track-a`), then re-run 16, 17, 21.
- Stage 1: the book's backend sees the same 32-bit values without types; it needs a known-bits or demanded-bits pass
  to remove the masks gcc removes only with narrow types.

### Code review instructions
- Start at `hir/ours/module.js` `regionFunction` next to `recomp/emit.js` `emitRegion`; then `machineOf` against
  `runtime/gb.h` `gb_read8`/`gb_write8` and `emit.js` `specialize`.
- Run `scripts/15-ours-host-build.sh sml`, `16-ours-check.sh sml`, `20-ours-optest.sh`.

### Technical details
- `optest` memory model: pages 0x00-0xBF mapped (writes below 0x8000 slow), WRAM and echo in `gb_t`, 0xFE00-0xFFFF
  slow; the slow path logs (R/W, address, value, time) and keeps HRAM, IE and IF in `gb_t`.

## Step 8: Stage 0 on Track A's runtime; acceptance met with narrow locals; a gap in A2's reasoning

Committed Step 7 as 0c8994e (after `git merge main`, which brought only GBRV-003's opt-in `GB_HRAM_ALIGN` in `gb.h`).
The main agent then reported Track A on branch `track-a` and asked Stage 0 to mirror it. I merged it and changed the
generator. Stage 0 reproduces all six lists again, in both printings, with the C path's region-call counts. Against
Track A's C path, narrow locals meet B0.4's bounds (instructions within ±5%, text within ±10%). A scan for the edge
case I worried about found blocks where A2's single horizon test would miss a ROMX switch. The recorded runs never
take that path.

### Prompt Context
**User prompt (verbatim):** see Step 6. The main agent's message: "Track A A1, A2, A3, A5 (EI part) and A4 part 1 are
committed on branch `track-a` [...] `git merge track-a` into your branch whenever convenient. What your Stage 0
emitter must mirror: `g->resync` is a bit set [...] Writes that set ALL also clamp `g->horizon` [...] `again` tests
`(g->resync & GB_RESYNC_ALL) || ...`, then stores `g->resync = 0` [...] One-block regions have no switches (emit.js
`emitSingle`) [...] Use the track-a numbers as the C path you compare Stage 0 against."
**Assistant interpretation:** Merge `track-a`, change `hir/ours/module.js` to the new semantics, re-validate, compare
with the new C path.
**Inferred user intent:** Stage 0 must stay the same program as the C path while the runtime changes under it.
**Commit (code):** see the commit after this step ("GBRV-004 Stage 0 follows Track A ...").

### What I did
- `git merge track-a` (6bbd83b..76fe87a; `recomp/emit.js`, `discover.js`, `runtime/gb.h`, `gb_core.c`, `gb_interp.c`,
  `gb_ppu.c`).
- `hir/ours/module.js`: `inBank0` and the resync test after a write (`resync & GB_RESYNC_ALL` for bank-0 blocks),
  `again` tests only `GB_RESYNC_ALL` then stores 0 to `resync`, the L-check is the horizon test alone,
  `singleFunction` (emitSingle's shape with its self-loop), `regionBlocksAdd` shared. `hir/ours/gbt.js` reads
  `GB_RESYNC_ALL` from `gb.h`.
- Script 15 regenerates the C path with the current recompiler (and `--keep-c`); 16/17 take variants; 21 takes `--opt`;
  new 24 (the edge-case scan).

### Why
- The C path to compare against is Track A's; the hash lists stay the reference (Track A does not change them).

### What worked
- `16-ours-check.sh` (O2 and `-none`), all three games: compiled and interp lists identical; lockstep 163,512 /
  182,408 / 238,730 region calls, 0 failures; the C path's lockstep gives the same three counts.
- `20-ours-optest.sh`: 0 of 1,151 variants differ. `make cpu-test`: PASS.
- `17-ours-count.sh`, CPU only, per frame (C path non-PIE): SML none 43,100 / O2 44,457 / C 41,793 (1.0313 / 1.0637);
  Metroid II 59,668 / 61,891 / 57,986 (1.0290 / 1.0673); SML2 86,602 / 88,657 / 84,460 (1.0254 / 1.0497).
- RV32 text (06, then 21): C 349.1 / 520.9 / 851.6 KB. Narrow: +6.7% / +7.1% / +6.9% (hot sets +8.2% / +8.4% /
  +7.1%). O2: +25.9% / +27.6% / +22.1% (hot sets +31.2% / +35.6% / +27.8%).

### What didn't work
- `15-ours-host-build.sh metroid2 --no-gen --opt none` failed: `ls: cannot access
  'build/games/metroid2/ours-none/*.c': No such file or directory` (`--no-gen` skipped Stage 0's generation too). Added
  `--keep-c`.

### What I learned
- Interpretation alone (`--no-blocks`) costs about 5% more host instructions per frame on Track A's runtime: SML
  121,527 -> 127,631, Metroid II 167,089 -> 174,847, SML2 220,997 -> 231,492 (same non-PIE builds). Probably the OAM
  DMA check per step; reported, not investigated.
- `24-romx-tail-check.js`: blocks outside bank 0 that END with a write that may reach the MBC (through HL, DE or BC)
  and fall through to a known successor in their region: 7 in SML (e.g. 3:4af8 `LD [HL], $ff`), 9 in Metroid II
  (1:56d9 `LD [HL], A`), 9 in SML2 (4:56f9 `LD [DE], A`). `emit.js` tests resync only after a write that is not the
  block's last; since A2 the L-check no longer reads resync, and a GB_RESYNC_ROMX write does not clamp the horizon,
  so such a write into 0x2000-0x3FFF would let the region run on in the old bank's code. The hash lists show these
  writes do not hit the MBC in the recorded runs. Stage 0 mirrors `emit.js` and has the same gap.

### What was tricky to build
- Nothing new.

### What warrants a second pair of eyes
- The A2 gap above (for the main agent: test resync after a may-switch write also when it is a block's last
  instruction, or clamp the horizon for ROMX too).

### What should be done in the future
- B0.5 on the board (`engine oursc`, needs `gbt.js` to see the firmware's defines, e.g. `GB_HRAM_ALIGN`).
- Stage 1: the book's backend sees only 32-bit values; it needs known-bits (or narrow local types) to drop the masks.

### Code review instructions
- `git diff 0c8994e -- hir/ours/module.js` against `git diff 0c8994e -- recomp/emit.js`.

### Technical details
- N/A

## Step 9: Stage 0 mirrors the resync test after a block's last write (track-a b07076b)

The main agent fixed the gap from Step 8 on `track-a` (b07076b: `emit.js` now tests resync after a resync-capable write
also when it is a block's last instruction, `if (test) goto out;` with npc already set) and moved A3's DMA step out of
line (4133f38). I merged `track-a` and changed `blockBody` the same way (after the last instruction no npc store).
Rebuilt all three games in both printings (`15-ours-host-build.sh GAME`, then `--keep-c --opt none`) and ran
`16-ours-check.sh` for both: compiled and interp lists identical for SML, Metroid II and SML2, lockstep 163,512 /
182,408 / 238,730 region calls with 0 failures, the same for both printings.

### Evidence and commits
- Background run output: `sml compiled: identical (8000 frames)` ... `sml2 lockstep: "lockstep_blocks":238730,"lockstep_fail":0`, twice.
- Commit: see the commit after this step ("GBRV-004 Stage 0: resync test after a block's last write too ...").

### Noteworthy decisions or failures
- None. The main agent's new instruction (Stage 1, B1.1-B1.3, host only) starts in Step 10.

### Remaining requirements and next action
- Stage 1: hir/ours/asm.js (the book's backend for our module), the interpreter check, the 8-bit masks, firmware prep.

## Step 10: Stage 1 — our module through the book's RV32 backend, checked in the book's RV32 interpreter

The main agent asked for Stage 1 (guide §7.2, B1.1-B1.3, host only). I wrote a printer for our module through Phase
B's allocation driver, a bare-metal build of our whole emulator for the book's RV32 interpreter, and a runner that
compares every frame's hash line with our reference lists. SML's Stage 1 code passed at the first run: 300 frames,
then all 8,000, identical, with the interpreter's calling-convention checks on. The book's backend runs about 22% more
RV32 instructions in the regions than gcc's C path; 8-bit masks are a small part of that.

### Prompt Context
**User prompt (verbatim):** see Step 1. The main agent's message: "Please continue with Stage 1 (your §7.2,
B1.1-B1.3), host only. [...] Wire the book's backend to our module [...] Produce a .S per game that assembles with
riscv32-esp-elf-gcc (sizes, undefined symbols = only our runtime's). B1.2: the host check of the printed RV32 in the
book's RV32 interpreter, against our hash lists or FullMachine [...] Remove the 8-bit masks, either with known-bits
tracking in the backend or by narrow types. Report which you chose and why, with the size and instruction-count
effect. Prepare, but do not flash, the firmware integration for SML as an `engine ours` [...] scripts from 25"
**Assistant interpretation:** Print Stage 1 assembler, check it by running it, deal with the masks, prepare the board.
**Inferred user intent:** Know whether our own backend path works and what it costs before any board time.
**Commit (code):** pending

### What I did
- `hir/ours/asm.js`: `toAsmOurs` — `hir/rv32/index.js allocateModule` (the book's selection with symbols kept, its
  allocator and clean-up), printed like `hir/asm.js` but with each region function global in `.text.<name>`, host
  functions mapped to `gb_read_slow`/`gb_write_slow`, no data globals, jump tables in `.rodata.<file>.jt`.
- `hir/ours/build.js --backend book [--norvc]`; `hir/ours/bits.js` (`--post fold,bits`, default for the book backend):
  constant add chains folded, `and`s removed where known bits make them copies (forward analysis, OR-join, fixpoint).
- `hir/ours/rvmain.c`: `rv_main(frames, no_blocks)` over the runtime, the ROM and per-frame keys in memory, hash
  fields into `rv_out`; `memcpy`/`memset`/`memmove`/`memcmp` as byte loops (`-fno-tree-loop-distribute-patterns`).
- Scripts: 25 (joypad bytes from `gb_script.c` natively), 26 (the RV32IM program: runtime + driver + tables + regions as
  `ours`, `c` or `interp`; rv32i libgcc for `__ctzsi2`; text from 0x100, data after; checks for RVC), 27 (run in
  `tools/host/rv32-interp.js` with `checks: true`, compare with `build/hir/ref`, instruction counts by part and, with
  `mix`, the regions' dynamic mnemonic mix).

### Why
- The book's interpreter has no system calls and separate code and data spaces; a self-contained program that writes
  its results to memory needs nothing but `run()`.
- Known bits rather than narrow types: the book's IR has no types; adding them would change its IR and every pass.

### What worked
- `sml interp` 60 frames identical (29,614,742 RV32 instructions, 637 ms); `sml c` 300 frames identical; `sml ours`
  300 frames identical, then 8,000: `sml ours: 8000 frames identical to the reference; 3041570473 RV32 instructions
  (380196/frame: ... regions 19275)`; `sml c` 8,000 identical, regions 15,805/frame (+22.0% for Stage 1).
- The first Stage 1 file assembles with the P4's flags; undefined: `gb_read_slow`, `gb_write_slow`.
- Dynamic region mix, SML 300 frames, C vs Stage 1 per frame: addi 3,145 / 7,510, lw 2,282 / 3,694, sw 1,159 / 2,519,
  lui 742 / 1,826, j 850 / 1,482, mv 1,062 / 1,473, zext.b 1,146 / 1,299.
- fold + bits on SML (300 frames): regions 35,411 -> 34,117/frame (-3.7%), text 824,000 -> 812,372 bytes (rv32im);
  statically on 2 files bits removes 87 `and`s (8 of them `andi 255`): -0.15%; fold collapses 4,845 add links: -1.2%.

### What didn't work
- First link: `undefined reference to '__ctzsi2'` (from `gb_service_interrupt`); no rv32im multilib exists, so the
  link uses the rv32i libgcc (`-print-libgcc-file-name` with `-march=rv32i_zicsr_zifencei -mabi=ilp32`).
- An edit command with CMake `${...}` text was refused by the worktree guard; done with the Edit tool.

### What I learned
- The masks are not Stage 1's problem: the book's backend inserts no zero-extensions of its own (gcc did, at joins), and
  few of the IR's masks are redundant. The excess is elsewhere: tick additions computed on the fast path (they feed only
  the slow calls), large `gb_t` offsets rebuilt per access (`li t3, 43123; add t3, a0, t3; lbu t3, 0(t3)`), no jump
  threading of the constant npc after a conditional jump (`li s4, 16125; ... li t1, 16121; beq s4, t1, ...`), edge
  copies printed as `addi rd, rs, 0`, and spills.

### What was tricky to build
- The interpreter's code space starts at 0: text is linked from 0x100 so no function pointer is NULL.

### What warrants a second pair of eyes
- `rvmain.c`'s memory routines are byte loops; `gb_init`'s `memset` of `gb_t` is slower than libc's but only counted
  under `libc` (856 instructions per frame on average).

### What should be done in the future
- Stage 2 candidates, measured above: sink pure values into the one successor that uses them, split large offsets into
  a shared upper part, thread constant block parameters through compare-only joins.

### Code review instructions
- `hir/ours/asm.js` against `hir/asm.js`; `hir/ours/bits.js` transfer functions; scripts 26 and 27.

### Technical details
- Interpreter speed: about 57-60 M instructions/s (3.04 G in 51.5 s), with checks and counts on.

## Step 11: all three games pass B1.2; four cheap clean-ups take 15% off the region code; firmware engines ours/oursc

With folding and known bits, Stage 1 ran all three games for 8,000 frames in the book's interpreter, identical to our
lists. I then tried the cheap fixes Step 10 pointed at, measuring each on SML (300 frames, dynamic RV32 instructions
in the regions), and kept all four. Split large `gb_t` offsets: 34,117 -> 32,855. Sink values into the only successor
that uses them: -> 31,884. Thread edges whose constant arguments decide the next branch: -> 30,102. Against the C
path's 25,980 that is +15.9%, down from +36.3% with no clean-up. I also prepared the firmware (engines `ours` and
`oursc` for SML) and built it without flashing.

### Prompt Context
**User prompt (verbatim):** see Step 10.
**Assistant interpretation:** As Step 10.
**Inferred user intent:** As Step 10.
**Commit (code):** see the commit after this step ("GBRV-004 Stage 1: ...").

### What I did
- `hir/ours/module.js` `machineOf` `at()`: with `L.split12` (set by build.js for the book backend only) an offset
  beyond 12 bits becomes `add %g, upper` (4 KB multiple) plus a 12-bit offset in the access; C output unchanged
  (regenerated SML Stage 0 C: no difference).
- `hir/ours/bits.js`: `sink` (pure values used only in one successor with one predecessor move there, repeatedly) and
  `thread` (edges into compare-only blocks decided by constant arguments go past them); default for the book backend
  `thread,fold,bits,sink`, then the book's `cfg`, `gvn`, `dce`.
- Firmware: `gbrv_games.h` fields `ours`/`oursc`; `main/CMakeLists.txt` `GBRV_OURS_GAMES` (default sml) links
  `build/games/GAME/{ours,oursc}-fw/` (region code, bank tables, `layout_check.c`); `app_main.c` engines `ours`, `oursc`
  (same dispatcher, another `gb_program`; `use_program` empties the lookup cache; programs must match the ROM's CRC).
- `hir/ours/gbt.js` `defines` and `layoutCheck` (static asserts of every offset); build.js `--tag`, `--defines`.
- Scripts 28 (prepare `ours-fw`/`oursc-fw` with the firmware's `GBRV_DEFS`, optionally build into `build/fw` with
  sdkconfig there), 29 (B1.1 sizes and undefined symbols per game).

### Why
- Each clean-up attacks a measured excess from Step 10's mix; each is a Host IR to Host IR pass, so it serves the
  book's backend and needs no change to the book.

### What worked
- 8,000 frames, fold+bits (before the last three clean-ups), all identical:
  - SML: ours 19,275 vs c 15,805 region instructions/frame (+22.0%);
  - Metroid II: 23,675 vs 18,255 (+29.7%);
  - SML2: 33,414 vs 29,151 (+14.6%).
- SML 300 frames after each clean-up: split12 32,855 (text 790,632); sink 31,884 (782,588); thread 30,102
  (775,552); all identical.
- Firmware (`28-ours-firmware-prep.sh sml --build`, fold+bits configuration): `gbrv-p4.bin binary size 0x4abf30
  bytes ... 0x3540d0 bytes (42%) free`; linked region text gcc 353,722, oursc 388,458, ours 515,304 bytes.

### What didn't work
- Threading at first broke SSA: `Error: Host IR: 2305 error(s) gbrv_sml_ours_r0/join78: br uses %2892 before its
  definition`. The new edge made the skipped block stop dominating blocks that still used its values; fixed with a
  reachability check (no block reachable from the target without passing the skipped block may use its values).

### What I learned
- After the clean-ups the remaining excess is mostly spills (SML 300 frames, per frame: lw 3,719 vs 2,282, sw 2,544 vs
  1,159): register allocation over our large region functions, Stage 2's subject.
- The firmware's region code is compiled with ESP-IDF's flags: oursc is +9.8% text there, against +6.9% at -O2.

### What was tricky to build
- Threading's safety condition (above). Values defined outside the skipped block can be passed on unchanged: they
  dominate it, hence every predecessor.

### What warrants a second pair of eyes
- `app_main.c` swaps `G.prog` at run time; `gb_run_frame` must not keep anything else derived from the program.

### What should be done in the future
- Board (GBRV-003 owns it now): flash `build/fw` (app only), `engine gcc|oursc|ours`, 8,000-frame hash lists and
  the bench for SML.

### Code review instructions
- `hir/ours/bits.js` (four passes), `hir/ours/module.js` `at()`, `firmware/main/app_main.c` `engine_program`.

### Technical details
- Final 8,000-frame numbers and per-game sizes: Step 12.

## Step 12: final Stage 1 numbers — B1.1 and B1.2 pass on all three games

With the final pipeline, the same checks ran on all three games: the RV32IM build (26), 8,000 frames in the book's
interpreter (27), and per-game assembler for the firmware (29, RVC and relaxation). Every game is identical to our
reference list, and the only undefined symbols are the runtime's two slow paths. The pipeline is the book's O2, then
`thread,fold,bits,sink`, then the book's cfg/gvn/dce, with split offsets. Region code runs 4.8% to 10.4% more RV32
instructions than gcc's, but its text is 36% to 41% larger: saves and copies around the slow-path calls, which rarely
run.

### Prompt Context
**User prompt (verbatim):** see Step 10.
**Assistant interpretation:** As Step 10.
**Inferred user intent:** As Step 10.
**Commit (code):** see the commit after this step ("GBRV-004 Stage 1: ...").

### What I did
- `26-ours-rv32-elf.sh GAME ours` and `27-ours-rv32-check.js GAME ours 8000 mix` for the three games (the C path's runs
  from Step 11 are unchanged: same runtime, same tables); `29-ours-asm-size.sh` after re-running 06 for the C sizes
  (after b07076b); `22-ours-insn-mix.sh sml 265 book` (now takes a variant).
- Merged main (GBRV-003 documents only: no code).

### Why
- B1.1 asks for a `.S` per game that assembles, with sizes and undefined symbols; B1.2 for the interpreter check.

### What worked
- 8,000 frames, all identical. Region RV32 instructions per frame, Stage 1 against C (fold+bits only, Step 11):
  - SML 16,837 vs 15,805: +6.5% (was +22.0%);
  - Metroid II 20,155 vs 18,255: +10.4% (was +29.7%);
  - SML2 30,540 vs 29,151: +4.8% (was +14.6%).
- Whole program per frame (runtime, PPU, hash and all), Stage 1 against C: SML 377,759 vs 376,727; Metroid II 406,971
  vs 405,070; SML2 403,961 vs 402,572.
- `29-ours-asm-size.sh`, region text with RVC before linking:
  - SML 488,564 vs 358,230 bytes (+36.4%), jump tables 63,656 bytes, generated in 13 s;
  - Metroid II 744,596 vs 533,890 (+39.5%), jump tables 85,760, 18 s;
  - SML2 1,228,600 vs 872,402 (+40.8%), jump tables 106,048, 27 s.
  - Undefined in every game: `gb_read_slow gb_write_slow`.

### What didn't work
- N/A

### What I learned
- Static mix, SML, all 265 regions: C 124,164 instructions, Stage 1 176,248; sw +20,047, lw +18,737, mv +11,214
  (50,000 of the 52,084 extra). Dynamically lw/sw differ by about 1,100 per frame, so the extra text is mostly saves,
  restores and copies around the slow calls. The book's allocator puts values that cross rare calls in caller-saved
  registers and stores them around each call; gcc keeps the guest registers in callee-saved ones.
- Jump tables (the `again` switch and the entry switch) are 13-17% on top of the text; gcc's tables are in `.rodata`
  too and are not counted on its side either.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The board will show whether +36-41% text costs more than the +5-10% instructions save; the P4's 16 KB I-cache makes
  text size matter.

### What should be done in the future
- Stage 2: the allocator's choice for values that cross cold calls (callee-saved, or one save at the cold block's
  entry), the jump tables' size, then the board.

### Code review instructions
- `build/ours/rv32elf/GAME-ours/summary.json` holds every number above (perFrame, mix).

### Technical details
- Interpreter runs: 44-48 s per 8,000 frames (about 65-70 M RV32 instructions/s).
- Firmware rebuilt with the final pipeline (`28-ours-firmware-prep.sh sml --build`, not flashed): image 4,869,680
  bytes; linked (relaxed) SML region text gcc 353,722, oursc 388,458 (+9.8%), ours 486,336 bytes (+37.5%).
- For the board (B0.5, B1.3), once GBRV-003 releases it: flash `build/fw` (app only, partition table unchanged); on
  the console `engine ours` (or `oursc`, `gcc`); GBRV-002 `scripts/24-board-hash-list.py sml ours compiled
  build/hir/ref/sml-compiled.txt 8000`; `tools/gbrv.py bench` keeps the engine set on the console. If that firmware
  is built with GBRV_DEFS (GBRV-003 uses GB_HRAM_ALIGN=4), run 28 with the same GBRV_DEFS: `layout_check.c` fails the
  build otherwise.

## Step 13: Stage 2 begins — merge, two subagents, the guide's skeleton, a first allocator experiment

The main agent merged Stages 0-1 into main (220b0dc) and assigned Stage 2: a new intern guide (numbered 02) with
predictions from GBRV-003's cycle model, then implementation, aiming to beat gcc's 188.3 µs on SML with `ours`,
with Metroid II and SML2 on `ours` on the board too. I merged main, ran one allocator experiment, and delegated two
measurements to subagents: the model's baseline, and a census of region-to-region transitions. Meanwhile I wrote the
guide's skeleton, with prediction slots.

### Prompt Context
**User prompt (verbatim):** "Do the other stages, use subagents when appropriate. diary, docmgr, design doc, as
usual." (relayed by the main agent with the assignment: "Design doc first. A new intern guide for Stage 2 in
GBRV-004 [...] for each technique, a prediction from GBRV-003's model before you build it, and the acceptance tests.
Upload the guide to reMarkable at /ai/2026/12/04/GBRV-004, then implement. [...] The goal is to beat gcc's 188.3 µs on
SML, or to show with evidence why not. Bring Metroid II and SML2 to `ours` on the board too, within the 8 MB
partition [...] Before any serial or flash use: `tools/board-lock.sh acquire stage2` [...] scripts 30-39")
**Assistant interpretation:** Measure first (model, census), write the guide with predictions, upload, then build
and measure the techniques in order of predicted gain.
**Inferred user intent:** A self-hosted compiler path that is not slower than gcc, decided by evidence.
**Commit (code):** pending

### What I did
- `git merge main` (1b10167): Track A, Stages 0-1, HRAM aligned by default, the book's v4 workspace, GBRV-005 docs.
- Rebuilt the firmware (`28-ours-firmware-prep.sh sml --build`): 42% free; SML region text gcc 353,678, oursc
  388,458, ours 486,336 bytes.
- `hir/ours/asm.js`/`build.js`: `--ra JSON` passes options to the book's allocator. Script 28: `OURS_ARGS`, `FW_DIR`.
- Subagent 1 (cost model): add engines ours/oursc to `costmodel/gbrun.js`, the baseline (SML gcc/oursc/ours) and the
  `callSaves:false` variant; scripts 35-37, its own diary. Subagent 2 (census): instrumented host dispatcher, region
  transitions per frame (chainable, static/inside/dynamic targets, one-entry cache hit rate); scripts 38-39.
- `docmgr doc add` gave `design-doc/02-stage-2-intern-guide-...md` (the number 02 as required); skeleton written.

### Why
- The guide's predictions need the model's attribution; the chaining design needs the transition census.

### What worked
- `--ra '{"callSaves":false}'`, SML in the interpreter, 8,000 frames identical: text (whole program, rv32im)
  775,552 -> 609,084 bytes; regions 16,837 -> 17,360 instructions/frame (+3.1%; lw 1,772 -> 2,316, sw 1,070 -> 1,451).

### What didn't work
- N/A

### What I learned
- The book's allocator has no pinning; its options are holes, coalesce, callSaves, remat, frequencies, shrinkWrap,
  floor, share, calleeSteal.
- The coordinator's board firmware dropped the book images (`GBRV_HIR_GAMES=none`) to fit SML's ours and oursc.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Fill the guide's predictions from the subagents' results.

### Code review instructions
- N/A

### Technical details
- Script numbers: 30-34 mine, 35-37 the model subagent, 38-39 the census subagent.

## Step 14: Chaining between regions (T2, T3) — dispatcher instructions on SML 4,530 -> 870 per frame

The transition census (subagent, `log/04`, `various/stage2-transitions.md`) came back: 57-94 region calls per frame,
90-97.5% of returns followed at once by the next region call, 72-83% of those to a successor known at generation
time, and a one-entry cache per exit site hits 91-99% of the rest. I built chaining behind `--chain`: a known
successor in another region is entered by a tail call after the same horizon test as a jump inside a region; a PC
known only at run time goes, through a tail call, to a small C helper that reads the dispatcher's own lookup cache.
SML in the RV32 interpreter: identical on 8,000 frames, dispatcher 4,530 -> 870 instructions per frame, regions plus
dispatcher plus helpers 21,367 -> 17,855 (gcc's C path: 20,335).

### Prompt Context
**User prompt (verbatim):** see Step 13
**Assistant interpretation:** Build the Stage 2 technique with the largest predicted share first and gate it.
**Inferred user intent:** Beat gcc on the board with our own backend.
**Commit (code):** pending

### What I did
- `--cold` (asm.js): cold blocks (slow paths, exits) printed after the hot ones. `scripts/30-mir-block-ends.js`
  showed every allocated block ends in an explicit `j`/`jr`/`jalr` (6,816 blocks), so the order is free. SML:
  identical, regions 16,837 -> 16,802 instructions per frame, text unchanged. Kept as an option, effect small.
- `hir/ours/module.js` `chainExits`: one exit block per chained region, `exit(fn, x)`: the stores of `out`, then
  `%r = calli fn(g, x); ret %r`. `out` itself becomes `exit(gbrv_<tag>_chain_ret, npc)`. Known successors in other
  regions (`exitTo`): horizon test with the target block's maxcyc, `g->resync = 0`, `exit(<region>, entry)`. A
  region's `again` switch default: `exit(_chain_look, npc)`; a one-block region's other exits (not HALT/STOP/EI):
  `exit(_chain_dyn, npc)` (the dispatcher's checks are in the helper).
- `hir/ours/chain.js`: the helpers as C, one copy per program (`ours_chain.c` in the output directory; the firmware's
  `ours*.c` glob and script 26 compile it). `_look` reads `g->lcache` as `lookup()` does and tail-calls `e->fn`.
- `hir/ours/asm.js` `tailCalls()`: after allocation, a block `... pcopy; callr rX; [lw ra|s*, k(sp)]*; [addi sp];
  jalr zero, 0(ra)` becomes `... mv t1, rX; [restores]; jr t1` (`tail sym` for a direct call); anything else
  between the call and the return throws.
- `hir/ours/print.js`: the stand-ins `tail_<sym>` removed and renamed for the C printer, so the host's Stage 0 build
  of the same module runs the lockstep check (gcc makes the calls sibling calls).
- `hir/ours/gbt.js`: lcache, rom0_bank and the lookup constants (first used by an inline version of the lookup,
  replaced by the helper; kept, checked by layout_check.c).
- Scripts: 15 `--chain` (suffix -chain), 26 compiles `ours*.c`, 27 a `chain` part, 28 `OURSC=0`, `OURS_GAMES`,
  `HIR_GAMES`, 31 the gate (host 15+16, interpreter 26+27, game by game).

### Why
- Every chained transition skips the dispatcher's loop (about 90 RV32 instructions per round trip by the
  interpreter's per-part counts: 2,543 instructions for 28 fewer returns per frame with static chaining alone).

### What worked
- SML, interpreter, 8,000 frames identical in all three versions:

  | SML, RV32 instructions per frame | regions | dispatcher | helpers | total | text |
  |---|---:|---:|---:|---:|---:|
  | Stage 1 (`--cold`) | 16,802 | 4,530 | — | 377,723 | 776,012 |
  | static chaining | 16,407 | 1,987 | — | 374,785 | 817,820 |
  | + run-time lookup inline in each region | 17,012 | 870 | — | 374,273 | 864,808 |
  | + run-time lookup in C helpers (kept) | 16,469 | 870 | 516 | 374,246 | 806,592 |
  | gcc C path | 15,805 | 4,530 | — | 376,727 | 569,516 |

- Host, Stage 0 with `--chain`: SML compiled and interpreted lists identical, lockstep 21,865 region calls, 0 fail
  (about 5.5 dispatcher-level calls per frame left).

### What didn't work
- `node .../build.js ... --chain`: `SyntaxError: Identifier 'chain' has already been declared` (the `again` helper
  in regionFunction had the same name); renamed `check`.
- `Error: hir/ours/asm: no runtime function for host function tail_gbrv_sml_ours_r24`: the tail_ test came after the
  HOST lookup in fsym; reordered.
- print.js: `expected exactly one declaration of tail_gbrv_sml_ours_r100`: renaming `tail_gbrv_sml_ours_r10` by
  split/join had also renamed the prefix of `..._r100`; now a word-boundary regex.
- The worktree guard refuses heredocs into `node -e`/files with `${...}`; multi-line edits went through Python
  scripts in the scratchpad.

### What I learned
- Only 46 region returns per frame on SML in the interpreter's run (ret count), 6 after chaining: the dispatcher
  round trip is expensive (about 90 instructions) but rare.
- The inline lookup made every region about 25 instructions longer for about 15 dynamic transitions per frame; the
  shared C helper costs the same per transition and nothing per region.

### What was tricky to build
- The tail call: the book's IR and allocator have none. The allocator's own shape after a call that is returned
  at once is regular enough to rewrite after allocation; the check refuses anything it does not recognise.
- One exit block per region: storing at each exit separately doubled the store sequences.

### What warrants a second pair of eyes
- The equivalence argument: a chained static exit skips the dispatcher's checks for the same reason a jump inside a
  region does (recomp/regions.js CHAIN kinds; an event cannot be due since cyc + maxcyc <= horizon <= next_event).
- `_chain_look` reads `g->lcache` without filling it; a hit is lookup()'s own answer.

### What should be done in the future
- The model's prediction for chaining, then the board.

### Code review instructions
- `hir/ours/module.js` chainExits; `hir/ours/asm.js` tailCalls; `hir/ours/chain.js`.
- `bash scripts/31-stage2-gate.sh sml -- --chain`.

### Technical details
- The chained exits per region: one `exit` block; per known external successor a 4-instruction horizon test.

## Step 15: Chaining passes the gate on all three games; a threading bug; T4a (no callee-saved saves in regions)

The gate (`scripts/31-stage2-gate.sh`, host Stage 0 with lockstep plus the RV32 interpreter) passes with `--chain` on
SML, Metroid II and SML2, after a fix in the edge-threading clean-up that chaining exposed. Then T4a: a region keeps
no callee-saved register for its caller; one entry routine per dispatcher call saves them. It passes the
interpreter's calling-convention checks on SML (8,000 frames identical) and saves 437 instructions per frame there.

### Prompt Context
**User prompt (verbatim):** see Step 13
**Assistant interpretation:** Gate every technique on all three games; add what the census and the model point to.
**Inferred user intent:** see Step 13
**Commit (code):** pending

### What I did
- `scripts/31-stage2-gate.sh "metroid2 sml2" -- --chain`: SML2 passed; Metroid II failed in hir/ours/build.js:
  `Error: Host IR: 22 error(s)  gbrv_metroid2_ours_r15/join126: br uses %3182 before its definition`.
  Bisected with `--post fold,bits,sink` (passes) and `--post thread` (fails); a debug script
  (scratchpad `stage2-thread-debug.js`, with an `onThread` hook added to `threadEdges`) found the first bad step:
  `P else125 J join126 T C106`. After that edge went to C106, join126 had no predecessor left; an unreachable block
  that uses values of other blocks fails IR.verify (no dominator), and with chaining the joins pass the registers on.
  Fix: `threadEdges` removes unreachable blocks after each round (the book's cfg pass did it later before).
- Gate again, `"metroid2 sml" -- --chain`: PASS (and SML2 from the first run).
- T4a (`--enter`, with `--chain`, book backend): `hir/ours/asm.js stripSaves` deletes the allocator's prologue
  stores and epilogue loads of s0-s11 (exactly the pairs `mf.saved` lists at 4*k(sp)); each region becomes a 12-byte
  wrapper (`auipc t1, 0`; far jump to `gbrv_<tag>_enter`) and a body `gbrv_<tag>_r<i>_body`, where chained exits
  jump. `hir/ours/chain.js chainS`: the entry routine (saves ra and s0-s11 once, jumps to t1 + 12), `_chain_ret`
  (restores them and returns), `_chain_look`/`_chain_dyn` in assembler that end in `_chain_ret` on a miss, so the
  only return through ra is the entry routine's own.
- `--farcall`: slow-path calls as `auipc t1; jalr ra, lo(t1)` (the model subagent found ours' regions lie more than
  1 MiB from gb_read_slow, so `call` stays `auipc ra; jalr ra, N(ra)`, which the P4 treats as a return plus a call).

### Why
- After chaining, the remaining cost per transition is the frame: about 8-9 saves and as many restores of s-registers
  per region entered (`savesStripped`: 406 instructions in the first 24 regions of SML), entry loads and exit stores.

### What worked
- `26-ours-rv32-elf.sh sml ours --chain --enter --farcall`, `27 ... 8000 mix`: `8000 frames identical to the
  reference; 373809/frame` with the interpreter's call/return checks on (s0-s11, sp, ra at every call and return).
  Regions 16,469 -> 15,729; the assembler helpers (no symbol sizes yet: "instructions outside function symbols")
  818 against the C helpers' 515; net -437 per frame. Text 806,592 -> 798,920.

### What didn't work
- The threading failure above (now fixed).

### What I learned
- The book's interpreter checks every call/return pair, so a custom convention inside compiled code must still look
  like one call and one return to the C side. Jumps (no link) are free of checks; that shaped the entry routine.

### What was tricky to build
- Making the end of a chain return through the entry routine only: the C helpers' `return npc` would have returned
  through ra to the dispatcher with the s-registers clobbered, hence the helpers in assembler.

### What warrants a second pair of eyes
- `stripSaves` relies on the save area holding only the prologue's saves (offsets 0..4*saved.length); spill slots
  are above it (regalloc.js slotOff).

### What should be done in the future
- The model on firmware ELFs for `--chain` and `--chain --enter --farcall`, then the board.

### Code review instructions
- `hir/ours/asm.js` stripSaves and the wrapper; `hir/ours/chain.js` chainS; `hir/ours/bits.js` threadEdges' last
  loop.

### Technical details
- Wrapper: `.option push; norvc; norelax; auipc t1, 0; 1: auipc t2, %pcrel_hi(enter); jalr zero, %pcrel_lo(1b)(t2)`
  — 12 bytes whatever the file's RVC setting, so `_chain_look` finds the body at `e->fn + 12`.

## Step 16: Predictions from the model (before the board); sound merged; shrinkWrap:false under T4a

The model (GBRV-003, p4-v1) on the firmware ELFs: SML ours 191.8 µs per frame (Stage 1) -> 175.3 with chaining
-> 173.9 with chaining, T4a and far calls through t1, against gcc's 185.2. Written into the guide (§3.5, §4.1-4.5)
before any board run. The far calls cost more than they save in the model and are dropped. The model subagent's
report put half of Stage 1's gap on saves around slow calls (1,138 instructions per frame); with T4a the
callee-saved registers are free for a region, and the allocator's `shrinkWrap: false` then moves the values that
cross slow calls into them: SML's regions 15,729 -> 15,251 instructions per frame, now under gcc's 15,805.

### Prompt Context
**User prompt (verbatim):** see Step 13
**Assistant interpretation:** Predict before measuring; then measure.
**Inferred user intent:** see Step 13
**Commit (code):** 8ca7dd0 — "GBRV-004 Stage 2: region chaining (T2/T3), entry routine (T4a), far calls through t1"

### What I did
- Firmware builds with `scripts/28` (`OURS_ARGS`, `FW_DIR`): build/fw-chain (`--chain`), build/fw-enter
  (`--chain --enter --farcall`); both 42% free. Model runs (`scripts/36`, labels chain, enter) and reports (`37`).
- Committed 8ca7dd0, then merged main (6fcf07c: GBRV-005 sound; `gb_apu snd` is now gb_t's last field; scripts 15
  and 26 already list runtime/gb_apu.c on main). Everything generated after the merge is regenerated by the scripts.
- Script 28: `OURSC_ARGS` puts a second Stage 1 variant into the `oursc` slot, so one firmware holds two variants
  for the board. build/fw-ab: ours `--chain --enter`, oursc the same plus `callSaves:false`; model running.
- Interpreter (post-merge, sound on): `--chain --enter --ra '{"callSaves":false}'` regions 16,087 (text 634,688);
  `--chain --enter --ra '{"shrinkWrap":false}'` regions 15,251 (lw 1,298, sw 461; text 683,936), 8,000 frames
  identical, interpreter checks on.
- build/fw-s2 (building): ours `--chain --enter --ra '{"shrinkWrap":false}'`, oursc `--chain` — the board firmware.
- Gate of that variant on Metroid II and SML2 started (`scripts/31 ... -- --chain --enter --ra ...`).

### Why
- `regalloc.js`: a value whose calls are "rare" (cheaper to save around them than to save a callee-saved register
  at every entry) is put in a caller-saved register first. Under T4a a callee-saved register costs nothing at entry,
  so that reasoning no longer holds; `shrinkWrap: false` turns it off (and the shrink-wrapped call frame, which
  needs a function without callee-saved registers anyway). `callSaves: false` goes further (no caller-saved register
  across a call at all) and spills.

### What worked
- Model, SML (µs/frame, instructions/frame): Stage 1 191.8 / 47,095; `--chain` 175.3 / 42,574 (dispatcher 21.2 ->
  4.5 µs, dispatcher-level region calls 56.7 -> 5.7 per frame); `--chain --enter --farcall` 173.9 / 42,041. All
  3,000 guest clocks equal to the host's.

### What didn't work
- `OURS_ARGS='... --ra {"callSaves":false}'`: script 28's `eval` strips the inner double quotes and build.js's
  JSON.parse fails (only "Node.js v24.18.0" reached the log through `tail -1`); the arguments need
  `"--ra '{\"callSaves\":false}'"` (the model subagent noted the same).
- `--farcall`: +83 `jalr` events per frame (+0.8 µs) against -24 `ret.miss` (-0.3 µs) in the model. Dropped.
- The worktree guard refused this diary entry as a heredoc (quotes inside); written through a scratch file.

### What I learned
- Sound (GBRV-005) adds about 19,000 RV32 instructions per frame to "other" and 370 to the slow paths in the
  interpreter's run; the region and dispatcher counts are unaffected, so those stay comparable across the merge.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- The model's treatment of `jalr ra, lo(t1)` (an unpredicted indirect jump) versus `jalr ra, N(ra)` (a return then a
  call) decides `--farcall`; neither was measured on the chip by GBRV-003 (its subagent's caveat).

### What should be done in the future
- Board: fw-s2 (gcc, ours = final variant, oursc = chaining alone), hash lists and benches.

### Code review instructions
- `build/costmodel-stage2/model-{chain,enter}-sml-ours.txt`; `scripts/37-stage2-model-report.js chain:ours
  enter:ours --diff chain:ours/enter:ours`.

### Technical details
- Interpreter, SML, region instructions per frame: Stage 1 16,837; `--chain` 16,469; `--chain --enter --farcall`
  15,729; `+ callSaves:false` 16,087; `--chain --enter --ra shrinkWrap:false` 15,251; gcc 15,805.

## Step 17: The final variant passes the gate on all three games; predictions for the board firmware; guide uploaded

The Stage 2 options `--chain --enter --ra '{"shrinkWrap":false}'` pass the gate on SML, Metroid II and SML2, with
cpu-test and the opcode differential test. The model on the board firmware (sound included) predicts SML at 241.5 µs
per frame for ours against 256.1 for gcc. The guide, with every prediction, went to the reMarkable before any board
run.

### Prompt Context
**User prompt (verbatim):** see Step 13
**Assistant interpretation:** Gate, predict, upload, then the board.
**Inferred user intent:** see Step 13
**Commit (code):** bc3e17c — "GBRV-004 Stage 2: model predictions, shrinkWrap:false under T4a, three-game firmware script"

### What I did
- `scripts/31-stage2-gate.sh "metroid2 sml2" -- --chain --enter --ra '{"shrinkWrap":false}'`: PASS (SML's run in
  Step 16). `make cpu-test`: PASS. `scripts/20-ours-optest.sh`: `optest: 1151 variants x 200 states: 0 variants
  differ`.
- build/fw-s2 (SML: gcc; ours = final; oursc slot = `--chain` alone): 40% free. Model (`scripts/36 s2`).
- `scripts/33-fw-three-games.sh` -> build/fw-3g: ours for all three games, oursc (chaining alone) for SML, no Stage
  0 for Metroid II and SML2, no book image: 0x6cc2b0 bytes, 15% free.
- `scripts/34-model-game.sh` (36 for any game): Metroid II and SML2, gcc and ours, on fw-3g (running).
- Guide predictions (§4.4) written; `remarquee upload bundle ... --name "GBRV-004 Stage 2 intern guide"
  --remote-dir /ai/2026/12/04/GBRV-004`: `OK: uploaded GBRV-004 Stage 2 intern guide.pdf -> /ai/2026/12/04/GBRV-004`.
- Board lease: `tools/board-lock.sh acquire stage2 8` -> `held by stage3 ... not acquired`; waiting again.

### Why
- Predictions first, then the board, as the assignment asks.

### What worked
- Interpreter, region RV32 instructions per frame, final variant against gcc: SML 15,251 / 15,805; Metroid II 17,943
  / 18,255; SML2 27,706 / 29,151; plus the helpers (803-855) and the dispatcher (339-879) against gcc's dispatcher
  (about 4,500 on SML).
- Model, fw-s2, SML, 3,000 frames, guest clocks equal: gcc 256.1 µs (67,421 instructions), oursc slot (chaining
  alone) 247.8, ours (final) 241.5 (63,016; region code 94.6 µs, dispatcher 4.6, entry routine and helpers 3.8).

### What didn't work
- The A/B firmware (ours `--chain --enter`, oursc `+ callSaves:false`) was built but its model run was stopped after
  `shrinkWrap:false` replaced both; fw-ab is not used.

### What I learned
- After the merge, sound synthesis is about 69.6 µs of the model's SML frame ("other"): every engine pays it, so the
  board's absolute numbers are no longer comparable with Step 10's 188.3; gcc is measured again in the same firmware.
- In the three-game firmware gcc's SML regions are 364,742 bytes against 353,678 in the SML-only one: with more text
  between them and the slow paths, the linker can relax fewer calls to `jal`.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Board session: fw-s2, then fw-3g.

### Code review instructions
- `build/costmodel-stage2/model-s2-sml-{gcc,ours,oursc}.txt`.

### Technical details
- N/A

## Step 18: On the chip — ours beats gcc on all three games (4.6-7.7%), every hash list equal

One board session (lease stage2, 14:06-14:17). On the SML-only firmware with sound off, SML runs at 187.9 µs per
frame on ours against 202.6 on gcc in the same firmware (and under the pre-sound 188.3 of the assignment). On the
three-game firmware ours is 4.6-7.7% faster than gcc on SML, Metroid II and SML2, sound on or off. All 8,000-frame
hash lists equal the host's. The model's predicted differences held within 1.2 µs on SML and Metroid II.

### Prompt Context
**User prompt (verbatim):** see Step 13
**Assistant interpretation:** Measure on the board under the lease, after the predictions.
**Inferred user intent:** see Step 13
**Commit (code):** pending (results)

### What I did
- `tools/board-lock.sh acquire stage2 30` -> `acquired by stage2` (14:06; stage3 and main-listen held it before).
- `python3 -I tools/gbrv.py flash build/fw-s2/gbrv-p4.bin` (`Hash of data verified`); `cmd games`: SML ours=yes
  oursc=yes.
- `scripts/32-board-bench.py sml ours,oursc 3000 2 --hashes 8000`, then `sml gcc ...` (various/stage2-board-bench.txt).
- Flashed build/fw-3g; `32 ... metroid2,sml2 ours,gcc 3000 2 --hashes 8000`, `32 ... sml ours,oursc,gcc ...`
  (various/stage2-board-bench-3g.txt); `cmd "sound off"`, `32 ... sml,metroid2,sml2 gcc,ours 3000 2`, `cmd "sound
  on"` (stage2-board-bench-3g-soundoff.txt).
- Flashed fw-s2 again; sound off; `32 ... sml gcc,ours,oursc 3000 2` (stage2-board-bench-s2-soundoff.txt); sound on.
- `tools/board-lock.sh release stage2` -> `released by stage2`.
- Results section §9 in the guide.

### Why
- One firmware per question: fw-s2 has SML's three variants with SML's code near the slow paths; fw-3g is the
  three-game firmware the assignment asks for.

### What worked
- Hash lists, 8,000 frames, "0 differ": SML gcc, ours, oursc (both firmwares); Metroid II gcc, ours; SML2 gcc, ours.
- µs per frame (gcc / ours / chaining alone):

  | | sound on | sound off |
  |---|---|---|
  | fw-s2 SML | 280.2 / 265.1 / 273.1 | 202.6 / 187.9 / 195.8 |
  | fw-3g SML | 281.4 / 266.6 / 278.2 | 203.6 / 189.3 / — |
  | fw-3g Metroid II | 286.1 / 268.1 | 227.8 / 210.2 |
  | fw-3g SML2 | 390.0 / 371.9 | 270.6 / 252.1 |

- Model differences against the board: SML chaining -8.3 / -7.1, SML Stage 2 -14.6 / -15.1, Metroid II -17.9 /
  -18.0, SML2 -23.1 / -18.1 µs.

### What didn't work
- The first run of script 32 printed the hash-list script's last line (the run summary), not its verdict; fixed to
  print the "... differ" line and the exit status, and run again.

### What I learned
- gcc on SML is 202.6 µs with sound off in today's firmware against 188.3 in Step 10's: the sound unit runs (muted)
  in every engine. The comparison that counts is within one firmware.
- The model is 8-9% under the board now that sound is in the frame (it was -1.7%), but its differences between
  engines held.
- Chaining alone gains less in the three-game firmware (278.2 against gcc's 281.4) than in the SML-only one (273.1
  against 280.2): its text is larger (513,230 bytes) and lies farther away.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- SML2: the model said -23.1 µs and the board -18.1; that run used heap addresses from GBRV-003's V0 firmware.

### What should be done in the future
- T4b, near calls to the slow paths, direct entries instead of the entry jump table (guide §9.5).

### Code review instructions
- `various/stage2-board-bench*.txt`; guide §9.

### Technical details
- The bench's `hash=ba80e5c5` is the same for every game with renderer none (no picture is drawn); the hash lists
  are run with the renderer the firmware had.

## Step 19: Results uploaded; the default Stage 1 options re-gated after the threading fix

The guide with its results section went to the reMarkable under a new name, and the default options (Stage 1, no
chaining) pass the gate again after Step 15's change to the edge threading, on the merged main with sound.

### Evidence and commits
- `remarquee upload bundle .../design-doc/02-...md --name "GBRV-004 Stage 2 intern guide with results"
  --remote-dir /ai/2026/12/04/GBRV-004`: `OK: uploaded GBRV-004 Stage 2 intern guide with results.pdf ->
  /ai/2026/12/04/GBRV-004`.
- `scripts/31-stage2-gate.sh "sml metroid2 sml2"` (default options): host Stage 0 lists identical and lockstep 0
  failures (163,512 / 182,408 / 238,730 region calls), interpreter 8,000 frames identical; `gate: PASS`.
- docmgr: tasks 2aan (B2.1, rewritten to what was built) and l2et (B2.3, three games in 8 MB) checked; sxif (B2.2)
  now lists what is left (T4b, near calls, direct entries); changelog entry; files related to the guide.
- Commits: 8ca7dd0, bc3e17c, f279ece; this step's in the next one.

### Noteworthy decisions or failures
- hir/ours/build.js's defaults stay Stage 1's (no chaining); Stage 2 is `--chain --enter --ra
  '{"shrinkWrap":false}'`, so the Stage 3 agent working in parallel sees no change in its defaults.

### Remaining requirements and next action
- Report to the main agent.
