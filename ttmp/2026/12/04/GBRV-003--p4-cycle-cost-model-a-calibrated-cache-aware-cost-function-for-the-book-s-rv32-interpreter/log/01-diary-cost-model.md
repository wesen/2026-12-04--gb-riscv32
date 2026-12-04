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
