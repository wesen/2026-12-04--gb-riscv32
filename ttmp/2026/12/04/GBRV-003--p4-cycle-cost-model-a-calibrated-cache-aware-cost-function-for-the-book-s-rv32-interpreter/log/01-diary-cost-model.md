---
Title: 'Diary: cost-model'
Ticket: GBRV-003
Status: active
Topics:
    - esp32-p4
    - riscv
    - performance-model
    - gameboy
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T05:47:17.208754365-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cost-model

This is the diary of the `cost-model` subagent of ticket GBRV-003 (launched by the main agent from GBRV-002 diary
Step 9). Entries are in chronological order, oldest first.

## Step 1: The request, the ticket, and the state of the board

The main agent launched me to design, build, calibrate and validate a cycle cost model for the ESP32-P4: a
deterministic function that estimates P4 CPU time for RV32 code, keeping the book's virtue (exact, repeatable, runs
on a PC) while pricing what the chip pays (caches, backing memories, pipeline hazards, branch prediction). I read
AGENTS.md, the GBRV-002 guide and its diary (Steps 3-9 hold the board numbers), the book's cost unit (preface §P.5),
its RV32 interpreter, our runtime, glue and firmware, then created this ticket.

### Prompt Context
**User prompt (verbatim):** "launch an agent on a new docmgr ticket to create a detailed design doc for a better model
with all the things you listed above, and then have them implement it while keeping a diary. this is valuable
research."
**Assistant interpretation:** (the main agent's brief, condensed) New ticket GBRV-003; a detailed intern-level design
doc for a P4 cycle model with eight parts (whole program in the model; per-kind instruction costs; L1 I, L1 D and L2
caches with real addresses and backing memories; RVC fidelity; calibration on the chip by micro-benchmarks;
validation without refitting against board measurements; output with a breakdown and the glue-vs-structure answer;
limits); commit it, upload it to reMarkable (/ai/2026/12/04/GBRV-003); then implement, calibrate, validate, update
the doc with results and re-upload. Own diary, every script numbered in the ticket's scripts/.
**Inferred user intent:** A cost function that would have shown, before building on the chip, what the book's
instruction count missed (code size, placement, glue), usable as a second unit in the book and for future questions
such as the GBA idea.
**Commit (code):** N/A

### What I did
- Read AGENTS.md (diary, repository and hardware rules), GBRV-002's guide (§8 board tables), its diary Steps 3-9, the
  book's preface §P.5, chapters 11 and 13 (the passages on clang and on uncounted devices), and
  `imports/.../book/tools/host/rv32-interp.js` (515 lines: RV32IMF, per-word counts, calling-convention checks).
- Read our runtime (`runtime/gb.h`, `gb_run.c`), the book-engine glue (`hir/gbx.h`, `hir/gbx.c`), the firmware
  (`firmware/main/app_main.c`, `CMakeLists.txt`, `sdkconfig.defaults`) and `tools/gbrv.py`.
- `docmgr vocab add --category topics --slug performance-model ...`; `docmgr ticket create-ticket --ticket GBRV-003
  --title "P4 cycle cost model: a calibrated, cache-aware cost function for the book's RV32 interpreter" --topics
  esp32-p4,riscv,performance-model,gameboy`; `docmgr doc add` for this diary and the design doc.
- Board check: `python3 -I tools/gbrv.py cmd stats` → `"game":"sml","mode":"compiled","renderer":"pie",...,
  "kbd":1,"heap_int":131247`; `cmd "engine gcc"` → `engine gcc, mode compiled`. This is the state to restore at the
  end: SML, compiled, gcc engine, pie renderer, keyboard working.

### Why
- The diary rule of AGENTS.md; the board state is recorded first so it can be restored exactly.

### What worked
- The board answers on `/dev/serial/by-id/usb-1a86_USB_Single_Serial_5B61091051-if00` (ttyACM0).

### What didn't work
- A `find / -iname "*esp32-p4*technical*"` for a local copy of the TRM ran past the 120 s tool timeout and was stopped;
  I downloaded the TRM instead (Step 2).

### What I learned
- The firmware already links every engine the brief names for SML (gcc regions, the book's `.S` image, the book's IR
  through `toC` and gcc, the interpreter), selectable at run time by `engine` and `mode`.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Step 2: the P4's microarchitecture from the TRM and the IDF sources.

### Code review instructions
- N/A

### Technical details
- Board numbers to validate against (GBRV-002 diary Step 8, `bench sml 3000 none`, µs per frame): gcc 207.2, bookc
  335.0, book 414.6, interp 611.3.

## Step 2: The P4 as documented — TRM, IDF sources, and the firmware ELF

Before designing anything I collected what the chip's documentation and the IDF sources say about the HP core and
its memory system, and what the firmware's own object code looks like. The two findings that shape the design: the
HP core has standard hardware counters (`mcycle`, `minstret`, and three event counters: conditional-branch
mispredictions, conditional branches, stores) and the cache controller has per-bus hit/miss counters; and the
firmware ELF already holds every engine with the exact addresses the chip runs them at.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Find the cache geometries, policies and what is cached (TRM, IDF `soc/`, `hal/`
`cache_ll.h`, `ext_mem_defs.h`), and check for Espressif's custom performance counters.
**Inferred user intent:** A model whose structure comes from the documentation and whose numbers come from the chip.
**Commit (code):** N/A

### What I did
- Downloaded the ESP32-P4 TRM (v1.0) into my scratchpad (`curl -sSL -o p4trm.pdf
  https://documentation.espressif.com/esp32-p4_technical_reference_manual_en.pdf`, 24,205,763 bytes; not committed)
  and converted it with `pdftotext -layout` (438,881 lines).
- Read TRM §2.2 (features), §2.12 (branch prediction, RAS, `mhcr`), the CSR table, `mhpmevent8/9/13`, §4.6
  (pipeline and hazards, in the PIE chapter), §9.3.2 (internal memory), §9.3.3 (external memory and caches), and the
  PMA attribute bits.
- IDF 5.4.2: `esp_rom/esp32p4/include/esp32p4/rom/cache.h` (L1/L2 geometry constants),
  `esp_system/port/soc/esp32p4/Kconfig.cache`, `soc/esp32p4/include/soc/{soc_caps.h,ext_mem_defs.h}`,
  `hal/esp32p4/include/hal/cache_ll.h`, `hal/cache_hal.c` (autoload state), `riscv/include/riscv/rv_utils.h`
  (`mhcr` 0x7c1, cycle count = `mcycle` on the P4), `esp_system/port/cpu_start.c` (branch prediction enabled at
  boot), `esp_hw_support/port/esp32p4/cpu_region_protect.c` (PMA entry 13: 0x40000000-0x50000000 RWX with attribute
  bits 0 = cacheable, write-back, write-allocate, read-allocate), `esp_system/ld/esp32p4/memory.ld.in` (text and
  rodata at 0x48000020 with `SPIRAM_XIP_FROM_PSRAM`, at 0x40000020 otherwise), `esp_rom/esp32p4/ld/esp32p4.rom.newlib.ld`
  (`memset`/`memcpy`/`memmove`/`memcmp` are ROM functions at 0x4fc00268-0x4fc00274),
  `soc/esp32p4/register/soc/cache_reg.h` (access counters).
- `riscv32-esp-elf-readelf -lS build/fw/gbrv-p4.elf`, `readelf -A`, `nm -S`, and the firmware's compile flags from
  `build/fw/compile_commands.json`.

### Why
- The model's structure (which caches, which sizes, which policies, which memories behind them) should come from the
  documentation; only latencies and penalties should come from calibration.

### What worked
- Geometry (ROM `cache.h`, TRM §9.3.3.2): L1 I-cache 16 KB, 4-way, 64 B lines, per core; L1 D-cache 64 KB, 2-way,
  64 B lines, shared, write-back or write-through; L2 128/256/512 KB, 8-way, 64 or 128 B lines, caching flash and PSRAM
  only. HP SRAM ("L2MEM", 768 KB minus the L2 cache) and HP ROM are cached by L1 only and run at half the CPU clock.
  HP SPM (8 KB at 0x30100000) is not cached and takes two cycles per access.
- Pipeline (TRM §2.1, §4.6): five stages F, D, E, M, W, in order, scalar; a taken branch that redirects fetch discards
  F and D ("costs two pipeline cycles"); interlocks per operand stage.
- Branch prediction (TRM §2.12): BHT 512 x 16 bit, indexed by 13 bits of global history, 2-bit counters; a 16-entry
  BTB "indexed by the last 16 bits of the PC" for BEQ..BGEU, C.BEQZ/C.BNEZ, JAL, J, C.J; "0 cycle penalty when
  prediction ... is correct"; a 4-entry return address stack (push on JAL/JALR with rd = x1, pop on JALR with
  rs1 = x1). IDF enables all three at boot (`esp_cpu_branch_prediction_enable`, `mhcr` bits RS, BFE, BTB).
- Counters (TRM CSR table): `mcycle` 0xB00, `minstret` 0xB02, `mhpmcounter8` (event 0x6, conditional branch
  mispredictions), `mhpmcounter9` (0x7, conditional branches), `mhpmcounter13` (0xB, stores). There is **no**
  Espressif PCER/PCMR/PCCR on the P4 HP core: 0x7E1 is `mexstatus`, and IDF defines `SOC_CPU_HAS_CSR_PC` only for
  other chips. The cache controller counts hits, misses, conflicts and next-level reads/writes per bus
  (`CACHE_L1_IBUS0/1_ACS_*`, `CACHE_L1_DBUS0/1_ACS_*`, `CACHE_L2_IBUS0/1_ACS_*`, `CACHE_L2_DBUS0/1_ACS_*`), enabled
  and cleared through `CACHE_L1_CACHE_ACS_CNT_CTRL_REG` and `CACHE_L2_CACHE_ACS_CNT_CTRL_REG`.
- The firmware ELF: text at 0x48000020 (4.36 MB, `.flash.text`), rodata from 0x48431000, `G` (the machine) in
  `.dram1.bss` at 0x4ff40000; `gb_run_frame`, `gb_init`, `gb_script_*`, `gbx_use`, `gbx_slice`, `apply_mode`,
  `set_renderer`, `on_miss`, `span_none`, `cur_game`, `rom_copy`, `sc.2` all have symbols; `run_script`,
  `load_game` and `offer_frame` were inlined.
- Compile flags: `-march=rv32imafc_zicsr_zifencei_xesppie -mabi=ilp32f -O2 -ffunction-sections -fno-jump-tables
  -fno-tree-switch-conversion`; `Tag_RISCV_arch: rv32i2p1_m2p0_a2p1_f2p2_c2p0_zicsr2p0_zifencei2p0_zmmul1p0_..._xesppie1p0`.
  So the code is RVC-compressed, has no Zcmp/Zcb, and has no jump tables (gcc turns every `switch` into compare
  chains).

### What didn't work
- `grep -rn ... --include=*.c --include=*.h` in zsh: "(eval):1: no matches found: --include=*.h" (zsh globbing of the
  unquoted pattern); I grepped specific files instead.

### What I learned
- The BTB has only 16 entries. For megabytes of compiled code almost every taken branch will miss it and pay the
  redirect, a cost the instruction count cannot see and that scales with the number of taken branches, not with code
  size.
- The hardware counters make component-level validation possible: the model's instruction count must equal
  `minstret` for the same run (minus interrupts), its stores and conditional branches must equal the HPM counters,
  and its predicted mispredictions and cache misses can be compared with the chip's.

### What was tricky to build
- N/A (reading)

### What warrants a second pair of eyes
- The BHT description is internally odd (512 x 16 bit = 4,096 two-bit counters, but a 13-bit index); the model will
  treat the index function as a calibrated choice.
- "HP ROM is accessed ... through the l2 cache" in §9.3.2 contradicts `CACHE_LL_LEVEL_INT_MEM = 1` in IDF; it does not
  matter much because ROM code (memcpy and friends) is modelled by stubs.

### What should be done in the future
- Confirm the autoload (hardware prefetch) state on the chip; confirm write-back/write-allocate on the chip with a store
  sweep.

### Code review instructions
- The TRM line ranges above; `rom/cache.h` lines 20-60.

### Technical details
- Memory map used by the model: 0x30100000 SPM (8 KB, uncached), 0x40000000-0x43FFFFFF flash via L1+L2,
  0x48000000-0x4BFFFFFF PSRAM via L1+L2, 0x4FC00000 HP ROM (L1), 0x4FF00000-0x4FFBFFFF HP SRAM (L1).

## Step 3: Design doc written, committed and uploaded

I wrote the design doc (intern guide) before any implementation, as the brief requires. Its central decision refines
the brief: instead of building a separate bare-metal image per engine, the model loads the firmware's own ELF, which
already holds every engine at the addresses the chip runs it at, and plays `main` by calling the firmware's functions
through the symbol table.

### Evidence and commits
- Commit 4073061 — "GBRV-003: P4 cycle cost model ticket and design doc (intern guide)".
- `remarquee upload bundle .../design-doc/01-design-a-calibrated-p4-cycle-model-for-rv32-code-intern-guide.md --name
  "GBRV-003 Design - P4 cycle cost model" --remote-dir "/ai/2026/12/04/GBRV-003" --toc-depth 2 --non-interactive` →
  "OK: uploaded GBRV-003 Design - P4 cycle cost model.pdf -> /ai/2026/12/04/GBRV-003".
- `docmgr doctor --ticket GBRV-003`: all checks passed. Ten tasks; the first (design doc) checked.

### Noteworthy decisions or failures
- Modelling the firmware ELF instead of separate bare-metal images: same compiler, flags (`-fno-jump-tables`) and
  link addresses as the chip, all four engines in one image; variants are firmware builds that are also measured.
- Validation configurations are re-measured on the board with the code that is modelled (the GBRV-002 numbers are
  from older code), and quoted for comparison only.
- `git status` showed `ttmp/.../GBRV-002-.../log/03-diary.md` modified by the main agent; I did not stage it.

### Remaining requirements and next action
- Step 2 of the plan: the executor (fork of `rv32-interp.js` with RVC), ELF loader and stubs; prove it by frame hashes.

## Step 4: The `cal` command on the board — first pipeline measurements

I added the calibration kernels (`firmware/main/calibrate_k.S`, 66 kernels in assembler), the `cal` console command
and the counters (`firmware/main/calibrate.c`), and a `#PERF` line with core 1's counters around every `run`. The
first quick set (`cal pipe` plus divide operands and jump tables) came back fully deterministic (median = minimum on
every kernel) and with several results no count could have predicted: a taken branch that misses the 16-entry BTB
costs exactly 2 cycles, a predicted return 1, an indirect jump 3, a misprediction 3, and a divide costs nothing extra.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Phase 2, calibration on the chip (design §6).
**Inferred user intent:** Parameters that come from the chip, measured with known instruction sequences.
**Commit (code):** (pending; committed with the executor)

### What I did
- `firmware/main/calibrate_k.S`: kernels as GNU as macros (`kernel`, `loop`, `endk`); `calibrate.c`: `cal info`,
  `cal list`, `cal run NAME [ITERS] [SIZE] [ARG] [MEM]`, `cal sweep NAME MEM`, `cal pipe`; counters `mcycle`,
  `minstret`, `mhpmcounter8/9/13` (events 0x6, 0x7, 0xB), the cache access counters of core 1's buses; each kernel
  warmed up once, then run 5 times with interrupts masked; best run reported with median and maximum.
- `firmware/main/app_main.c`: `cal` command, `cal_perf_init()` on the emulation task, `#PERF` around `run_script`'s
  loop. `firmware/main/CMakeLists.txt`: the new sources, `hal esp_hw_support` in PRIV_REQUIRES, and
  `GBRV_GAMES_DIR` / `GBRV_RUNTIME_DIR` (defaults unchanged) so variants can be built from other directories.
- `scripts/01-rvc-expand-check.sh` (36 RVC forms vs the assembler: 0 mismatches), `scripts/02-board-cal.py`
  (collects `#CAL` lines as JSON).
- Built with `tools/fw-build.sh` (7,628,960 bytes), flashed with `python3 -I tools/gbrv.py flash`.

### Why
- The kernels sit in the firmware so the board runs one firmware and the model can run the very same kernels from the
  ELF at the same addresses.

### What worked
- `cal info`: `"cpu_hz":360000000,"mhcr":"0x00001030"` (RAS, prediction, BTB on), all four autoload (prefetch) bits 0,
  line sizes 64, `"l2_size":262144`, `"G":"0x4ff40000"`, `"stack":"0x4ff31120"`.
- Pipeline (cycles per iteration, `various/cal-v0-quick.jsonl`):

  | Kernel | Instructions | Cycles | Reading |
  |---|---|---|---|
  | `alu_dep`, `alu_ind`, `lw_ind`, `lw_use2`, `sw_seq`, `sw_same`, `mul_ind`, `mul_use1`, `c_add`, `c_mix` | 34 | 34.02 | 1 IPC, loop branch hidden |
  | `lw_chain` (32 dependent loads) | 34 | 65.03 | load-use stall 1 cycle at distance 1, none at 2 |
  | `lw_add`, `lbu_add`, `lb_add`, `lhu_add` | 34 | 50.02 | narrow loads same as `lw` |
  | `mul_dep` | 34 | 65.02 | dependent `mul`: 1 stall |
  | `div_x`, `divu_x`, `rem_x`, `remu_x` (7 operand pairs each) | 50.03 | 50.11 | **no stall at all**, independent of operands |
  | `br_t24/32/64`, `j_16/32/64`, `br_t64_gap` | | | taken branch or jump missing the BTB: +2.00 each |
  | `br_t4/8/12/14` (back-to-back, BTB hit) | 6/10/14/16 | 10/16/23/26 | +0.6-0.8 per taken branch |
  | `loop` (addi; bnez) | 2 | 3 | +1 when a taken branch follows a taken branch after one instruction |
  | `tgt_al`, `tgt_mis` (jumps two instructions apart) | 25 / 33 | 25 / 33 | 0, also to targets at 2 mod 4 |
  | `depth1..4` / `depth5,6,8` | | +1 per level / +4 more per level beyond 4 | RAS of 4: predicted return +1, mispredicted +4 |
  | `jalr1` (8 indirect calls + returns) | 18 | 50 | indirect call +3 |
  | `br_nt` | 34 | 40 | 2.00 mispredictions per iteration (`mhpmcounter8`), 3 cycles each |
  | `br_rand` vs `lfsr_base` | 9.5 / 10 | 11.78 / 10 | 0.51 mispredictions per iteration; 3 cycles each + d=1 taken |

### What didn't work
- First build: `ld: section .flash.text VMA [48000040,484a9a7f] overlaps section .flash_rodata_dummy VMA
  [48000020,484b001f]` — the kernels' `.balign 64` raised the section's alignment and moved `.flash.text` off
  0x48000020, which IDF's rodata reservation does not follow. Fixed with `.balign 32`.

### What I learned
- The HP core's `mhcr` 0x7C1, `mexstatus` 0x7E1 and `mhint` 0x7C5 are T-Head CSR names (E906/E907 family); the
  pipeline numbers fit a T-Head-style 5-stage core.
- `br_nt` mispredicts twice per iteration although none of its 32 branches is ever taken: the BHT is indexed by global
  history (TRM), so the loop branch, seen after 32 not-taken branches, shares a counter with them.
- The divide result is ready for the next instruction. The `%` in `gbx.c` `after()` is therefore not the cost it was
  suspected to be (GBRV-002 diary Step 8); the model will say what is.

### What was tricky to build
- Taken branches that hit the BTB are not free when they come close together; the fractional costs of back-to-back
  branches (`br_t4..14`) do not fit a simple per-branch charge. The model will use a charge that depends on the
  distance to the previous taken transfer, calibrated here, and report the residuals.

### What warrants a second pair of eyes
- The divide result (no stall for 32-bit operands up to 0x7fffffff / 3). A pure `divu a2,a2,a3` chain is added in the
  next firmware revision to confirm it.

### What should be done in the future
- More kernels: pure divide chain, load-to-store-data dependency, store-then-load of the same word, taken branches at
  distance 2-4 with BTB hits; memory sweeps (running now).

### Code review instructions
- `firmware/main/calibrate_k.S` (each kernel's comment says what it isolates), `firmware/main/calibrate.c` `measure`.
- Reproduce: `python3 -I ttmp/.../scripts/02-board-cal.py OUT.jsonl --quick`.

### Technical details
- Kernel addresses are printed in every `#CAL` line (`"fn"`, `"a1"`, `"buf"`), so the model runs them at the same
  addresses with the same arguments.

## Step 5: The executor runs the firmware's own kernels

The model now exists as code under `costmodel/`: an RV32IMAFC executor (`rv32p4.js`, forked from the book's
`rv32-interp.js` and extended with the C extension from `rvc.js`), the caches (`cache.js`, `memsys.js`), the branch
predictor (`bpred.js`), an ELF reader (`elf.js`), host stubs for the chip's ROM routines (`stubs.js`) and the API
(`index.js`). `calrun.js` replays every `#CAL` record of the board in the model: same ELF, same kernel address, same
iterations and argument, same buffer contents at the same addresses, one warm-up, then the measured run.

The executor charges every cycle to an event class (`retire`, `hz.load`, `br.nobtb`, `br.mis`, `i.l2`, `d.psram`, ...)
whose cost comes from the parameter file. This replaces the design doc's per-latency parameters (`lat.*`, design §5):
memsys returns the path an access took and the executor charges that path's class, so every cost is a number the fit
can set. Recorded here as a deviation from the design; §13 of the design doc will say so.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Phase 2 part (1)-(4): an executor that runs the whole firmware code with RVC and caches.
**Inferred user intent:** a model that can be checked against the chip kernel by kernel before it is trusted on games.
**Commit (code):** pending; committed with the calibration (Step 6)

### What I did
- `costmodel/stubs.js`: memcpy/memset/memmove/memcmp at the ROM addresses of `esp32p4.rom.newlib.ld`, a base cost
  interpolated in a (bytes, cycles) table plus one data access per 64-byte line touched; later the libgcc soft-double
  and 64-bit helpers of `esp32p4.rom.libgcc.ld` / `rom.rvfp.ld` (flat 60 cycles, uncalibrated) and the string
  routines `gb_script` needs.
- `costmodel/params/p4-v0.json`: costs read off the kernels by hand, with the kernel each comes from.
- `costmodel/calrun.js`: `node costmodel/calrun.js --elf ELF --cal BOARD.jsonl --params P.json [--out M.jsonl]`.

### What worked
- First full replay of the quick set: 105 kernels in 13.6 s; instruction counts equal to the board's minus a constant
  52 (the counter reads inside `measure`), e.g. `j_16` board 360053 model 360001.
- Pipeline kernels within 0.2 % where the hand values apply (`div_x`, `mulx_x`, `c_add`, `j_16..64`, `br_base`,
  `br_pat16` including its 6255/6256 mispredictions).

### What didn't work
- `Error: unsupported instruction 0x0 (len 2) at 0x48011800 (cal_k_loop)`: the loader copied the rodata segment,
  whose first section `.flash_rodata_dummy` is a reservation that overlaps the text, over the code. Fixed by loading
  by section (allocated sections with contents; NOBITS zeroed), not by segment.
- `Error: unsupported instruction 0x0 (len 2) at 0x4fc00890 (__floatunsidf)` from `cal_chain_build`: libgcc's soft
  double routines are in ROM. Added as stubs.
- The first model of `br_g1` (taken branches to the very next instruction) was too cheap: the executor detected
  "taken" as `next != pc + len`, which is false for a branch to the next instruction. Now an explicit taken flag.
- `call8`, `depth1..4`: a RAS-predicted return counted as "the previous taken transfer" for the distance classes;
  the board says it does not (depth1 board 5.00, model 6.67). Returns no longer reset the distance.

### What I learned
- The model's instruction counts match the chip exactly; every cycle difference is a timing difference, never a
  different path.

### What was tricky to build
- Making every cost fittable: the cache code must not know latencies, only paths.

### What warrants a second pair of eyes
- `stubs.js`: the memcpy cost is a table measured with buffers in L1 plus per-line cache accesses; for the 127-byte
  HRAM copies of the book's glue this is the part that matters most.

### What should be done in the future
- N/A (continued in Step 6)

### Code review instructions
- `costmodel/rv32p4.js` `run()` (fetch, interlocks, branches, the stub path), `costmodel/memsys.js`.

### Technical details
- Loader: `loadElf` copies `elf.sections` with `flags & SHF_ALLOC` inside chip memories; `type 8` (NOBITS) zeroed.

## Step 6: Second firmware revision, more kernels, and the fit

The first kernels left four questions the model could not answer: whether a divide really has no result latency,
what a load feeding a store's data costs, what a store followed by a load of the same word costs, and what taken
branches cost at distances 1-5 with BTB hits. The second firmware revision adds kernels for each (`divu_chain`,
`ld_st`, `st_ld_same`, `st_ld_diff`, `br_g1/2/3/5`, `j_g1/2/3`, `callfar8`, `call_leaf3`), a read-only stride over
internal SRAM (`dstride sramro`, for L1 D misses served by SRAM) and a 23,040-byte memcpy (the picture copy of
`offer_frame`). Then the costs were fitted by non-negative least squares on the event counts the model produces.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Phase 2 part (5): calibration on the chip and a fit with residuals reported.
**Inferred user intent:** calibrated, not guessed, parameters — and honesty about what does not fit.
**Commit (code):** pending (next step)

### What I did
- `firmware/main/calibrate_k.S`, `calibrate.c`: the kernels above; `sramro` memory; memcpy up to 32 KB.
- Built (`tools/fw-build.sh`), archived the ELF/bin as `build/cm/elf/v0-cal2.{elf,bin}` (the first calibration's ELF
  had been overwritten by this build — from now on every flashed ELF is archived next to its data), flashed with
  `python3 -I tools/gbrv.py flash build/cm/elf/v0-cal2.bin` ("Hash of data verified"), `game sml`, then
  `scripts/02-board-cal.py various/cal-v0-cal2.jsonl` (259 records, about 10 minutes).
- Executor: `divToMd` (a mul/div consuming a divide result), `storeDataLate`, `storeLoadSame`; XIP data classes
  `d.xl2`/`d.xpsram` for loads from the image in PSRAM (text/rodata), which the board serves more slowly than heap PSRAM.
- `costmodel/fit.js` (NNLS by coordinate descent on relative errors, intercept = measurement overhead; stub tables
  derived from the memcpy/memset kernels after the fit); `scripts/03-bht-variants.sh` (BHT index functions);
  `scripts/04-calibrate.sh` (run kernels, fit, rerun) producing `costmodel/params/p4.json`.

### What worked
- New kernels (cycles per iteration, board): `divu_chain` 65.11 for 34 instructions — a divide feeding a divide
  stalls 1; feeding an ALU instruction, 0 (`div_x`). `ld_st` 34.03/34: store data is needed one cycle later than
  addresses. `st_ld_same` 66.02/34: +2 per store-then-load of the same word; `st_ld_diff` 34.02: none.
  `br_g1` 26.01/18, `br_g2` 26.01/26, `br_g3` 34/34: a taken branch with a BTB hit costs +1 when the previous taken
  transfer was 1 instruction earlier, nothing at 2 or more. `callfar8` 66.01/26 (auipc+jalr ra: +5 per call+return).
  `dstride sramro` 128-256 KB: 130.1 vs 58.3 per 8 loads: an L1 D miss to SRAM costs 9.0.
  memcpy 23,040 bytes: 14,767 cycles in every placement (sram, psram, s2p, p2s).
- Fit (196 kernels, 8 excluded and listed below): rms 1.81 %, worst 13.1 % (`call8`). Costs: br.hit0 0.53, br.hit1
  0.93, br.hit2 0.005, br.nobtb 2.00, br.mis 3.66, ret.hit 0.55, ret.miss 4.14, jalr 3.45, i.l2 12.16, i.psram 164.1,
  d.l2 8.13, d.psram 154.4, d.sram 8.99, s.l2 5.76, s.psram 163.5, d.xl2 11.2, d.xpsram 172.8, wb 0, overhead 214.

### What didn't work
- `node costmodel/calrun.js ...`: `Error: unsupported instruction 0x0 (len 2) at 0x4fc00890 (__floatunsidf)` (fixed,
  Step 5). Inline zsh loop over predictor variants failed — `ValueError: invalid literal for int() with base 10: ''`
  (zsh does not split `$v`); rewritten as `scripts/03-bht-variants.sh`.
- `cal sweep` SRAM sizes of 48 KB and up: `no buffer for sram 49152` (heap fragmented); `sramro` replaces them.
- Not representable, excluded from the fit and reported: `br_nt` (board 2.00 mispredictions per iteration, every BHT
  index function tried gives 1: ghr 8/10/12/13 bits, gshare, concat), `br_t16` (17 taken branches in a 16-entry BTB:
  board 38.0, model with LRU 52.0 = no hits; the board keeps some), `br_t4..14`, `j_4`, `j_8` (back-to-back taken
  branches, not additive: model -5 to -10 %).

### What I learned
- The divide unit returns 32-bit results without a stall for ALU consumers; the `%` in gbx.c `after()` costs one
  cycle of issue, not a divide latency.
- Loads from the XIP image in PSRAM cost more than heap PSRAM (L2 hit 11.2 vs 8.1, miss 173 vs 154).

### What was tricky to build
- Separating effects that only appear together (branch distance and BTB), which needed kernels at each distance.

### What warrants a second pair of eyes
- The intercept (214 cycles per measured run) absorbs the counter reads; kernels with few iterations depend on it.

### What should be done in the future
- A kernel for `__ctzsi2` (ROM), which `gb_service_interrupt` calls (2.8 times per frame in SML); now a flat guess.

### Code review instructions
- `costmodel/fit.js`; reproduce with `scripts/04-calibrate.sh build/cm/elf/v0-cal2.elf various/cal-v0-cal2.jsonl
  costmodel/params/p4-v0.json costmodel/params/p4.json`.

### Technical details
- Board data: `various/cal-v0-cal2.jsonl` (CALINFO taken with `game sml` loaded).

## Step 7: Games in the model, the V0 bench on the board, and an instruction gap that pointed at the HRAM copies

`costmodel/gbrun.js` runs a game's frames in the model the way `run 3000 KEYS 77:500 0` runs them on the board:
`gb_init` on a ROM copy at the board's heap address, the engine chosen as `apply_mode` does, `gb_script_keys` and
`gb_run_frame` per frame, `offer_frame`'s 23,040-byte copy every 32 frames. The board side is
`scripts/05-board-bench.py`, which now records the core's counters around each run (#PERF) and the `cal info` of
that game. The model's first comparison found a large difference in *instructions*, not cycles, for the book engines
— and the reason is the most important glue finding so far.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** parts (1), (6), (7): whole-program runs, the like-with-like V0 comparison, attribution.
**Inferred user intent:** know whether the model reproduces the measured engines before trusting its breakdown.
**Commit (code):** pending

### What I did
- `gbrun.js`; `scripts/05-board-bench.py various/bench-v0.jsonl v0 sml:gcc sml:book sml:bookc sml:interp
  metroid2:gcc metroid2:interp sml2:gcc sml2:interp` (firmware v0-cal2); `scripts/06-model-bench.sh` (the same runs
  in the model, two at a time).
- Frame hashes: `gbrun.js ... --renderer ppu_span_words --hashes build/games/sml/hashes.txt`: "hashes and clocks 1000
  equal" (SML, gcc). With renderer none nothing is drawn, so those runs compare the guest clock after every frame.

### What worked
- Board V0 (µs/frame, renderer none, 3000 frames): SML gcc 208.0, book 415.9, bookc 336.6, interp 631.6; Metroid II
  gcc 259.1, interp 850.9; SML2 gcc 319.8, interp 1076.7. (Interp 631.6 vs 611.3 in GBRV-002: a different firmware
  layout; every comparison here uses the ELF that ran.)
- First model numbers: SML gcc 203.7 (-2.1 %), interp 626.4 (-0.8 %), Metroid II gcc 248.5 (-4.1 %); guest clocks
  equal for all 3000 frames in every run. gb_stats equal to the board's (book: blocks_run 35276, interp_insns 280560,
  irqs 9018).
- The board's instruction count for bookc was 77,714 per frame, the model's 60,666: +4,246 branches, +4,494 stores,
  +8,575 L1 D accesses per frame on the board — the signature of a byte-copy loop of about 4 KB per frame. That is
  the two 127-byte HRAM copies per slice of `hir/gbx.c` (32 copies per frame): `gdb` says `&((gb_t*)0)->hram` is
  0xa845, an odd offset, and newlib's memcpy copies byte by byte unless both pointers are word-aligned. The
  calibration had measured memcpy only with aligned buffers.

### What didn't work
- `Error: unsupported CSR 0x300 at 0x4ff0c5f2 (xPortSetInterruptMaskFromISR)`: `gb_script_init` calls `sscanf`,
  whose newlib lock masks interrupts; the driver fills the `gb_script` struct itself instead.
- `Error: access to unmapped address 0xfffff8c8 (last pc 0x48096b48 in ppu_span_words ...)`: gp was 0; gcc relaxes
  small-data accesses to gp-relative. `loadFirmware` now sets gp to `__global_pointer$`.
- The groups "book image" and "bookc regions" were swapped: `gbx_program_sml.run` is `gbx_sml_run` (labels
  `gbx_sml_rgn_N`, the book's RV32 image), `gbx_program_sml_c.run` is `run` (toC's `rgn_N`). Fixed.
- `05-board-bench.py` first run: `KeyError: 'us_per_frame'` — it took `load_game`'s `#GBRV {"ev":"game"}` line for the
  run line. Fixed by matching `ev`.

### What I learned
- Stubs must report the instructions the ROM code retires, or the model's instruction count cannot be compared with
  minstret; added (`memcpyIns`, `memsetIns` from the same kernels).
- An unaligned 127-byte copy in a hot path: a cost no instruction count of the book's own code shows.

### What was tricky to build
- Reproducing `run_script` without FreeRTOS: everything the board does per frame had to be named and either run
  (`gb_script_keys`, `gb_set_keys`, `gb_run_frame`, the picture copy) or listed as a limit (the notify to the LCD task).

### What warrants a second pair of eyes
- The remaining gap of about 1,200-1,800 instructions per frame in gcc and interp runs, likely the LCD task or ISRs on
  the same core (a limit to measure, Step 9).

### What should be done in the future
- Firmware rev. 3: memcpy kernels with misaligned pointers (`cal run memcpy - N DOFF:SOFF sram`), a `__ctzsi2`
  kernel (gb_service_interrupt), and a build option `GB_HRAM_ALIGN` for the on-chip confirmation.

### Code review instructions
- `costmodel/gbrun.js` (the driver and `groupOf`), `scripts/05-board-bench.py`, `scripts/06-model-bench.sh`.

### Technical details
- gb_stats sits at `use_blocks + 8` (8-aligned): blocks_run, block_cycles, region_blocks, interp_insns, ...
- SML bookc model: 60,739 slices, 25,463 empty (8.5 empty slices per frame, each with one HRAM copy in).

## Step 8: Firmware rev. 3 — the misaligned memcpy measured, parameters frozen as p4-v1

Rev. 3 adds `cal run memcpy - N DOFF:SOFF sram` (byte offsets of destination and source), a `ctz` kernel (calls of
the ROM's `__ctzsi2`), and the build option `GB_HRAM_ALIGN` (runtime/gb.h, off by default; `GBRV_DEFS` in
firmware/main/CMakeLists.txt). The whole calibration was rerun on rev. 3 so that data and ELF belong together, then
the V0 bench on the board. The fitted parameters were then frozen as `costmodel/params/p4-v1.json` *before* any
validation run used them.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** calibrate what the games actually use (Step 7's finding) before validating.
**Inferred user intent:** a model whose parameters come from kernels, not from the games it is judged on.
**Commit (code):** c656346 — "GBRV-003: P4 cycle model (executor, caches, predictor, stubs), `cal` firmware command, calibration fit" (rev. 2 state; rev. 3 changes in the next commit)

### What I did
- `tools/fw-build.sh` (all generated game code rebuilt: gb.h changed), archived `build/cm/elf/v0-cal3.{elf,bin}`,
  flashed ("Hash of data verified"), `game sml`, `scripts/02-board-cal.py various/cal-v0-cal3.jsonl` (284 records),
  `scripts/05-board-bench.py various/bench-v0-cal3.jsonl v0 ...` (8 runs).
- `scripts/04-calibrate.sh build/cm/elf/v0-cal3.elf various/cal-v0-cal3.jsonl costmodel/params/p4-v0.json
  costmodel/params/p4.json`; copied to `p4-v1.json`.

### What worked
- memcpy of 127 bytes in SRAM (cycles per call / instructions per call): 0:0 148.5 / 128; 0:1 665.1 / 650;
  1:0 664.7 / 650; 0:2 667.3 / 650; 3:3 151.5 / 130. The ROM memcpy copies words when destination and source are
  equally aligned (after a head), byte by byte otherwise; 5.1 instructions and 5.2 cycles per byte.
- `__ctzsi2`: 15.3 cycles and 16 instructions per call (ctz kernel 29.01 cycles per iteration, model 29.00 after fit).
- Fit: 196 kernels, rms 2.02 %, worst 13.2 % (`call8`). All 283 kernels after the fit: misaligned memcpy within
  0.5 %; outside ±5 %: the 8 excluded branch kernels, call8 +13 %, call_leaf3 -7 %, dstride psram 256 KB -13 %
  (this run 142.7 per 8 loads, rev. 2 131.4: the 256 KB footprint sits on the L2 size), code 16 KB -6.7 %, small
  memcpy in SRAM -6..-17 % (the 3:3 placement averaged into the aligned table).
- Board V0 on rev. 3 (µs/frame): SML gcc 208.1, book 416.0, bookc 337.6, interp 630.8; Metroid II gcc 259.8,
  interp 850.3; SML2 gcc 320.6, interp 1075.0 — within 0.3 % of rev. 2.
- Model frame hashes (renderer ppu_span_words, v0-cal2 ELF): SML gcc, book, bookc "hashes and clocks 3000 equal".

### What didn't work
- `ctz` first modelled at 73.7 cycles per iteration against 29.0: `loadParams` drops keys starting with `_` (comment
  keys), so `__ctzsi2` never reached the stub. Renamed `ctzsi2`.
- The XIP data classes moved between rev. 2 and rev. 3 fits (d.xl2 11.2 -> 9.0, d.xpsram 172.8 -> 154.8): the
  difference between heap PSRAM and image PSRAM is smaller than one run's spread; weakly determined.

### What I learned
- The HRAM copies of `hir/gbx.c` cost 665 cycles each in the default layout; aligned they would cost about 150.

### What was tricky to build
- Keeping one ELF per data set: the model must run the binary that produced the counts.

### What warrants a second pair of eyes
- `fit.js` `--only` mode (for the flash classes) and the overhead bookkeeping in the stub derivation.

### What should be done in the future
- N/A

### Code review instructions
- `costmodel/stubs.js` memcpy (`(d ^ s) & 3`), `costmodel/fit.js`.

### Technical details
- Fitted (p4-v1): br.hit0 0.53, br.hit1 0.93, br.nobtb 2.00, br.mis 3.66, ret.hit 0.55, ret.miss 4.14, jalr 3.45,
  i.l2 12.21, i.psram 164.2, d.l2 8.22, d.psram 154.4, d.sram 8.99, s.l2 5.76, s.psram 163.5, d.xl2 9.04,
  d.xpsram 154.8, overhead 214.6; fixed: loadUse 1, mulUse 1, divUse 0, divToMd 1, storeDataLate 1, storeLoadSame 2.

## Step 9: V0 validated; the glue-vs-structure split; a prediction written down before the chip runs it

The frozen parameters (p4-v1) reproduce all eight V0 runs: mean absolute error 2.1 %, worst -7.0 % (SML bookc),
27 of 28 pairs in the same order, worst ratio error 7.0 %, and the guest clock equal to the host's after each of the
3000 frames in every run. Frame hashes equal the host's for SML (gcc, book, bookc, interp), Metroid II gcc and SML2 gcc
(renderer ppu_span_words, 3000 frames each). With the breakdown, the 128 µs gap between bookc and gcc splits into the
book's code and its glue, and the glue's largest item is the misaligned HRAM copy. This step records the model's
prediction for the build `hram4` (GB_HRAM_ALIGN=4) *before* it runs on the chip.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** parts (6) and (7): validation without refitting; the attribution; prediction, then
confirmation on the chip.
**Inferred user intent:** know where the time of the book's engines goes, and know the model is right about it.
**Commit (code):** this step's commit (prediction recorded before flashing hram4)

### What I did
- `scripts/06-model-bench.sh v0 build/cm/elf/v0-cal3.elf costmodel/params/p4-v1.json various/bench-v0-cal3.jsonl ...`;
  `scripts/09-compare.py various/bench-v0-cal3.jsonl various/model-v0`.
- `scripts/08-model-hashes.sh build/cm/elf/v0-cal2.elf various/bench-v0.jsonl 3000 ...` (all equal).
- `scripts/07-fw-variant.sh hram4 "" "GB_HRAM_ALIGN=4"`; `scripts/10-gb-offsets.sh build/cm/elf/hram4.elf` (gb_t
  offsets from the ELF's debug info: hram moves from 43077 to 43080); `GBRUN_OPTS="--off build/cm/off-hram4.json"
  scripts/06-model-bench.sh hram4pred build/cm/elf/hram4.elf costmodel/params/p4-v1.json various/bench-v0-cal3.jsonl`
  (heap addresses of rev. 3; the board has not run hram4).
- Board, LCD off (limit): `05-board-bench.py various/bench-v0-lcdoff.jsonl lcdoff sml:gcc sml:bookc sml:interp
  --pre "lcd off"`: gcc 202.9 (-5.2 µs), bookc 327.8 (-9.8), interp 628.5 (-2.3).

### What worked
- V0 table (board / model µs per frame; instructions per frame board / model):
  SML gcc 208.1 / 205.0 (-1.5 %; 49740 / 49490), book 416.0 / 400.3 (-3.8 %), bookc 337.6 / 314.0 (-7.0 %),
  interp 630.8 / 626.9 (-0.6 %); Metroid II gcc 259.8 / 251.2 (-3.3 %), interp 850.3 / 846.2 (-0.5 %);
  SML2 gcc 320.6 / 320.5 (0.0 %), interp 1075.0 / 1069.8 (-0.5 %). The order differs for one pair: SML bookc vs
  SML2 gcc (board 337.6 > 320.6, model 314.0 < 320.5).
- Model breakdown, SML (µs per frame): gcc 205.0 = gcc regions 101.0 + devices 61.7 + dispatcher 25.2 + interpreter
  14.4 + driver 1.9 + renderer 0.7. bookc 314.0 = bookc regions 152.5 + glue 80.1 (of which the 32 HRAM copies per
  frame 57.9) + devices 59.0 + interpreter 11.1 + dispatcher 4.9 + other 3.4 + driver 2.2 + renderer 0.7.
  The model's gap, 109.0 µs: regions +51.5 (structure), glue and dispatch +59.8 (bookc glue 80.1 + dispatcher 4.9
  against gcc's dispatcher 25.2), everything else -2.3. The HRAM copies alone: 57.9 µs, of which about 45 µs is the
  byte-by-byte copy that an aligned HRAM avoids.
- **Prediction for hram4 (before any board run):** SML gcc 205.2 (no change), book 357.7 (-42.6 µs from 400.3),
  bookc 268.2 (-45.8 µs from 314.0), interp 626.9 (no change). Applied to the board's V0: book about 373, bookc
  about 292 µs per frame.

### What didn't work
- `10-gb-offsets.sh` first version printed `"hram":}` and shifted fields: `ppu.lcd_on` is not a field (lcd_on is in
  gb_t itself, `offsetof(gb_t, lcd_on)` in app_main.c). Fixed.

### What I learned
- The book's glue costs more than the difference in generated code: 59.8 against 51.5 µs in the model.

### What was tricky to build
- A prediction for a build the board has not run needs the gb_t offsets without `cal info`: gdb on the ELF.

### What warrants a second pair of eyes
- The model's bookc error (-7 %) is the largest of V0, and LCD-off on the board removes 9.8 µs from bookc but only
  5.2 from gcc: contention between the LCD's PSRAM traffic and the book code's L2 misses, which the model lacks.

### What should be done in the future
- Measure hram4 on the board (next step) and compare with the numbers above.

### Code review instructions
- `scripts/09-compare.py`, `costmodel/gbrun.js` groups; `various/model-v0-*.json`, `various/model-hram4pred-*.json`.

### Technical details
- Instruction residual board - model: 230-710 per frame across runs (ISRs on core 1 and offer_frame's notify; the
  LCD task runs on core 0).

## Step 10: Confirmed on the chip — aligning HRAM takes 46.5 µs off bookc (model: 45.8)

The `hram4` build (GB_HRAM_ALIGN=4, nothing else changed) ran on the board with the same script as V0. The model's
prediction from Step 9 (committed in 25de25a before flashing) holds: the two book engines lose almost exactly what
the model said, gcc and the interpreter do not move.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** part (7): confirm the most important attribution on the chip.
**Inferred user intent:** a model-guided change that is real, measured, and the model's error on it known.
**Commit (code):** with the next step

### What I did
- `python3 -I tools/gbrv.py flash build/cm/elf/hram4.bin` ("Hash of data verified"), then
  `05-board-bench.py various/bench-hram4.jsonl hram4 sml:gcc sml:book sml:bookc sml:interp`, then
  `tools/gbrv.py compare sml 3000 77:500 60`: "sml 77:500: 30 hashes compared, 0 differ".

### What worked
| SML, µs/frame | V0 board | hram4 board | board change | model change (predicted) |
|---|---|---|---|---|
| gcc | 208.1 | 208.2 | +0.1 | +0.2 |
| book | 416.0 | 371.1 | -44.9 | -42.6 |
| bookc | 337.6 | 291.1 | -46.5 | -45.8 |
| interp | 630.8 | 630.8 | 0.0 | 0.0 |
- Instructions per frame, bookc: 77,715 -> 60,979 on the board (-16,736); model 77,386 -> 60,680 (-16,706).
- The bookc - gcc gap on the board: 129.5 -> 82.9 µs. 36 % of the gap was the byte-by-byte HRAM copy.

### What didn't work
- N/A

### What I learned
- A one-line layout change (an `aligned(4)` on one array) removed 14 % of bookc's frame time; the model found it
  from an instruction-count mismatch, not from the book's own code.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- GB_HRAM_ALIGN changes gb_t's layout (offsets after hram move by 3); all three games' hashes stayed equal (SML
  compared; Metroid II and SML2 not compared on hram4).

### What should be done in the future
- Make the alignment the default (a GBRV-002/004 decision, not this ticket's: it changes gb.h for everyone).

### Code review instructions
- `various/bench-hram4.jsonl`, `various/model-hram4pred-*.json`.

### Technical details
- N/A

## Step 11: V2 (L2 128 KB) — right direction, too small; flash-XIP build calibrated

The L2 128 KB build was predicted (commit 4e31733) and then measured. Every run that depends on the L2 got slower on
the board, as the model said, but by much more than the model said: the model is 8-22 % too fast at 128 KB. The
interpreter, which fits in the L1, is unchanged on both sides. Then the flash-XIP build (code and rodata in flash):
the flash cost classes were fitted alone on that build's kernels before its game runs were predicted.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** validation V1/V2 (flash vs PSRAM, L2 128 vs 256) without refitting; misses reported.
**Inferred user intent:** know where the model can be trusted and where not.
**Commit (code):** 4e31733 (L2 prediction); flash prediction in the next commit

### What I did
- `07-fw-variant.sh l2-128 "CONFIG_CACHE_L2_CACHE_128KB=y;CONFIG_CACHE_L2_CACHE_256KB=n" ""` (partition table
  identical); prediction `GBRUN_OPTS="--off build/cm/off-l2-128.json --l2 131072" 06-model-bench.sh l2-128pred ...`;
  flash; `cal info` says `"l2_size":131072`; `05-board-bench.py various/bench-l2-128.jsonl l2-128 ...`; the same
  with `--pre "lcd off"` (`various/bench-l2-128-lcdoff.jsonl`).
- `scripts/11-l2-policy.sh`: the model with L2 replacement random / plru / fifo (exploration after the miss).
- `07-fw-variant.sh flashxip "CONFIG_SPIRAM_XIP_FROM_PSRAM=n;CONFIG_SPIRAM_FETCH_INSTRUCTIONS=n;CONFIG_SPIRAM_RODATA=n"`
  (text at 0x40000020, rodata 0x404b1000); flashed; `02-board-cal.py various/cal-flashxip.jsonl --flash` (cal info
  per game, code and dstride rodata sweeps, chase psram, pipe); `fit.js --only i.flash,d.flash` ->
  `costmodel/params/p4-v1-flash.json`.

### What worked
| L2 128 KB, µs/frame | board | model (predicted) | error | V0 board |
|---|---|---|---|---|
| SML gcc | 261.4 | 225.7 | -13.6 % | 208.1 |
| SML book | 835.8 | 770.0 | -7.9 % | 416.0 |
| SML bookc | 611.3 | 476.2 | -22.1 % | 337.6 |
| SML interp | 631.5 | 626.9 | -0.7 % | 630.8 |
| Metroid II gcc | 406.1 | 321.9 | -20.7 % | 259.8 |
| SML2 gcc | 467.3 | 389.4 | -16.7 % | 320.6 |
- Over V0 + hram4 + L2 128 (18 runs, 153 pairs, 6 ties): 144 of 147 pairs in the same order; 44 pairs with a ratio
  error above 15 %, all involving an L2 128 KB run. V0 + hram4 alone: 63 of 64 in order, none above 15 % (worst 8.5 %).
- Flash: an L2 miss to flash costs 1,397 cycles (code) / 1,390 (rodata) — DIO at 80 MHz: 64 bytes take 256 flash
  clocks. Against 164 / 154 for PSRAM.

### What didn't work
- LCD off on the L2 128 KB build: SML gcc 261.4 -> 243.5, bookc 611.3 -> 592.2, Metroid II 406.1 -> 384.8: core 0's
  LCD traffic is 18-21 µs of it, not the gap (model with LCD off would be about 223 / 473 / 320).
- L2 replacement random: SML bookc at 128 KB 413.7 (LRU 476.2, board 611.3), so the policy moves the model away from
  the board; LRU stays.
- Flash kernels: `code` at 256 KB board 178,261 cycles per pass, model 129,558 (-27 %); `dstride rodata` 128-256 KB
  -15..-19 %: at the L2's capacity the board misses more than an LRU cache holding only our lines would, the same
  signature as the L2 128 KB miss.

### What I learned
- The model's L2 holds only what core 1 runs. The real L2 also serves core 0 (FreeRTOS, console, keyboard, the LCD
  task's code and its PSRAM reads); the model overestimates the L2 hit rate when the working set is near the L2 size.
  At 256 KB the games' working sets fit with room to spare, so V0 is unaffected.

### What was tricky to build
- Calibrating one class (flash) without disturbing the others: `fit.js --only`.

### What warrants a second pair of eyes
- Whether the L2's effective capacity for core 1 can be measured directly (a code sweep on the L2 128 KB build).

### What should be done in the future
- Model core 0's L2 footprint (an occupancy parameter calibrated by a code sweep while the LCD runs).

### Code review instructions
- `various/bench-l2-128*.jsonl`, `various/model-l2-128pred-*.json`, `scripts/11-l2-policy.sh`.

### Technical details
- p4-v1 was not changed after these results; `p4-v1-flash.json` adds only the two flash classes.

## Step 12: Flash-XIP measured, the L2 question narrowed, board restored, results in the design doc

The flash-XIP runs were measured after their prediction was committed (0af8943). Same pattern as L2 128 KB: the
interpreter exact, everything that misses the L2 too fast in the model, and one ranking flipped that matters: on
flash the book engine is slower than the interpreter, which the model does not see. Two further explorations narrow
the cause without settling it; p4-v1 stays the validated version. The board is back on the current firmware.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** finish validation, report misses honestly, restore the board, write §13 and re-upload.
**Inferred user intent:** a usable model with its limits stated.
**Commit (code):** this step's commit

### What I did
- `05-board-bench.py various/bench-flashxip.jsonl flashxip sml:gcc sml:book sml:bookc sml:interp metroid2:gcc
  sml2:gcc`; `09-compare.py` over V0, hram4, L2 128 KB and flash -> `various/validation-table.txt`.
- Flashed `l2-128` again for kernels only: `game sml; cal info; cal sweep code -; cal sweep chase psram; lcd off;
  cal sweep code -; lcd on` -> `various/cal-l2-128.jsonl`.
- Model exploration: L2 4-way (`build/cm/p4-v1-l2w4.json`) for SML bookc at 256 and 128 KB.
- Restore: `sha256sum build/fw/gbrv-p4.bin build/cm/elf/v0-cal3.bin` (same: 724ac7c2...), `tools/gbrv.py flash
  build/fw/gbrv-p4.bin` ("Hash of data verified"), `game sml`, `renderer pie`, `engine gcc`, `mode compiled`,
  `lcd on`; `stats`: `"game":"sml","mode":"compiled","renderer":"pie","fps":59.69,...,"kbd":1`.
- Design doc §13 written (results, changes against the design, parameters, validation, the glue answer, limits).

### What worked
- Flash-XIP (board / model µs): SML gcc 228.9 / 211.8 (-7.5 %), book 746.5 / 603.7 (-19.1 %), bookc 496.1 / 354.1
  (-28.6 %), interp 631.9 / 628.6 (-0.5 %), Metroid II gcc 322.9 / 265.5 (-17.8 %), SML2 gcc 372.2 / 337.3 (-9.4 %).
- All 24 runs: 276 pairs, 11 ties, 253 of 265 in order; 92 pairs with ratio error > 15 %, every one involving an
  L2 128 KB or flash run; V0 + hram4 alone: 0.
- Code sweep on the L2 128 KB build: 16-128 KB footprint 28.1-29.7 cycles per line (L2 hits), 192 KB and up 180
  (misses); identical with the LCD off. Core 1 gets the whole 128 KB for a sequential loop.

### What didn't work
- The model's flash/L2 128 KB miss is not explained by: the replacement policy (Step 11), core 0's LCD traffic alone
  (Step 11), a smaller effective capacity (the sweep above). L2 4-way: V0 bookc 343.6 (board 337.6, LRU 8-way
  314.0), L2 128 KB bookc 490.0 (board 611.3): closer at 256 KB, still far at 128 KB. Not adopted (found after the
  validation; it needs its own kernel).
- Order flipped inside the flash build: book 746.5 vs interp 631.9 on the board, 603.7 vs 628.6 in the model.

### What I learned
- The model is good where L2 misses are few and cheap (PSRAM at 256 KB: the shipping configuration), and should not
  be trusted for decisions that move many lines between L2 and flash or a smaller L2 until the L2 is understood.

### What was tricky to build
- Keeping prediction before measurement for every variant: each prediction is committed before its flash.

### What warrants a second pair of eyes
- §13.4's split uses the model's attribution; the hram4 confirmation checks its largest item, not the whole split.

### What should be done in the future
- A set-conflict kernel for the L2 (associativity, indexing), core 0's L2 traffic while the LCD runs; then p4-v2.
- Caps 1/8/32/128 and the device fast-path variants (V4-V7) were not run: recompiled games per variant.

### Code review instructions
- `various/validation-table.txt`, design doc §13.

### Technical details
- The 7 LCD-off runs: `various/bench-v0-lcdoff.jsonl`, `various/bench-l2-128-lcdoff.jsonl`.

## Step 13: Results uploaded

The design doc with §13 was uploaded under a new name; the first version ("GBRV-003 Design - P4 cycle cost model")
stays on the device with any annotations.

### Evidence and commits
- `remarquee upload bundle .../design-doc/01-design-...md --name "GBRV-003 Results - P4 cycle cost model"
  --remote-dir /ai/2026/12/04/GBRV-003 --toc-depth 2 --non-interactive`: "OK: uploaded GBRV-003 Results - P4 cycle
  cost model.pdf -> /ai/2026/12/04/GBRV-003".
- Commits: c656346, 25de25a, 4e31733, 0af8943, f99f8f4, and this one.

### Noteworthy decisions or failures
- Task `scuj` (V1-V7) left open: V4-V7 not run; recorded as tasks.

### Remaining requirements and next action
- Final report to the launching agent.
