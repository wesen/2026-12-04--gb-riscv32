---
Title: 'Design: a calibrated P4 cycle model for RV32 code (intern guide)'
Ticket: GBRV-003
Status: active
Topics:
    - esp32-p4
    - riscv
    - performance-model
    - gameboy
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: imports/one-machine-many-targets/book/tools/host/rv32-interp.js
      Note: the book's RV32 interpreter; the executor of the model is a fork of it
    - Path: firmware/main/app_main.c
      Note: run_script and load_game, the board benchmark the model reproduces
    - Path: hir/gbx.c
      Note: the C glue of the book engines, whose cost is one of the open questions
    - Path: runtime/gb_run.c
      Note: the dispatcher, part of every modelled run
ExternalSources:
    - https://documentation.espressif.com/esp32-p4_technical_reference_manual_en.pdf
Summary: "Why the book's instruction count misjudged speed on the ESP32-P4, and the design of a deterministic cycle model that runs the firmware's own object code through a calibrated pipeline, branch-prediction and cache model of the P4's HP core: structure, API, calibration plan, validation plan and limits. For a new intern."
LastUpdated: 2026-12-04T06:30:00-05:00
WhatFor: "Understanding, building and extending the P4 cycle model; reading its results."
WhenToUse: "Before changing costmodel/, the cal console command, or using modelled cycles to judge a code-generation change."
---

# Design: a calibrated P4 cycle model for RV32 code (intern guide)

## 1. What this document is

This is the design of a **cost function for the ESP32-P4**: a program that takes RV32 machine code and a workload and
answers "how many CPU cycles will this take on the chip?" without the chip. It is written for a new intern who knows C
and a little RISC-V but has not worked on this project. It explains:

1. why the cost unit we have (the book's count of retired RV32 instructions) pointed the wrong way on the chip;
2. what the P4's HP core and memory system are, as documented and as we will measure them;
3. the model: its parts, its API, its parameter file, how its results are broken down;
4. how the model is calibrated, using small benchmark loops on the chip and nothing else;
5. how it is validated, against board measurements of whole games that it is never fitted to;
6. what it cannot capture.

Sections 1-12 are the design, written before the implementation. Results (calibrated values, the validation table,
the answer to the glue-versus-structure question) are added at the end, in §13, when they exist, and the design is
corrected there where the chip disagreed with it.

Read first: the GBRV-001 intern guide (the system: Game Boy games recompiled to RV32 for a PicoCalc's ESP32-P4) and the
GBRV-002 intern guide (regions, device fast paths, the book's own backend). This document uses their vocabulary:
block, region, cap, dispatcher, engine, slice, renderer `none`.

## 2. The problem: a count that pointed the wrong way

### 2.1 The book's unit

The imported book, *One Machine, Many Targets* (`imports/one-machine-many-targets/book/`), measures speed as a count.
Its preface says so in one sentence (`chapters/00-preface.md` §P.5):

> Speed in this book is a count, not a time. The **cost unit** is the host instruction retired on RV32IM [...] The
> count comes from the RV32 interpreter of ds-js-os [...] `tools/host/rv32-interp.js`.

That interpreter (515 lines) executes RV32IM and RV32F, counts how often each 32-bit word of the program ran, and checks
the calling convention at every call and return. A count has real virtues: it is exact, it is the same on every run
and every PC, and it can be attributed to every instruction. Chapter 11 uses it to show that the book's own RV32
backend retires 0.91-1.27 times clang's instructions on the same IR (0.80-1.16 with a profile), i.e. near parity.

### 2.2 What the chip said

GBRV-002 put three generations of compiled code on the chip and measured CPU time per Game Boy frame (renderer
`none`, 3,000 frames of scripted input; GBRV-002 diary Steps 3, 7, 8). Four results disagree with what a count
predicts:

| Observation on the chip | What a count says | Source |
|---|---|---|
| The book's backend: 414.6 µs per frame; gcc compiling the **same** optimized Host IR (`toC`): 335.0 µs, 19% less | near parity (0.80-1.27x) | GBRV-002 diary Step 8 |
| Our own C regions through gcc: 207.2 µs. The book's program structure costs 128 µs more than ours, its backend 80 µs | not measured: the book compares its backend with clang on its own structure | Step 8 |
| Executing the code from flash (DIO, 80 MHz) instead of PSRAM (200 MHz): 3-5x slower (Metroid II, cap 32: 1,849.5 → 501.9 µs) | identical: same instructions | Step 3 |
| From flash, regions of 32 blocks were **slower** than regions of 1 (SML 621.5 vs 494.5 µs); from PSRAM with a 256 KB L2 they were faster (275.4 vs 352.7) | larger regions always retire fewer instructions (host: 295,786 vs 317,838 x86 instructions per frame) | Step 3 |

### 2.3 Four blind spots

1. **The memory system is not priced.** A count charges a load from the L1 cache the same as a load that misses to
   PSRAM, and a fetch of an instruction already in the L1 I-cache the same as one fetched from flash 64 bytes at a
   time over two wires. On the P4 the recompiled games are 1-3.6 MB of code executed in place through a 16 KB L1
   I-cache and a 128-256 KB L2.
2. **The workloads fit in the caches.** The book's games (`snake`, `breakout`) are small; its measurements never see
   a cache miss even on hardware. Our commercial games do.
3. **Device work and boundaries are not counted.** Chapter 13: "Their instructions are not counted, so a cost per
   M-cycle there is the CPU's alone". On the chip, the glue between the book's image and our C devices
   (`hir/gbx.c`), the copies at each slice and the empty slices are paid in full.
4. **The baseline shares the structure.** clang compiling the book's IR inherits the book's program structure (guest
   registers in an array, a call per device access); comparing two backends on the same structure cannot see that
   the structure is the larger cost.

### 2.4 What we want instead

A **modelled cycle count**: still exact, repeatable and computed on a PC, but in cycles of the P4's HP core at
360 MHz, including pipeline stalls, branch mispredictions and cache misses priced by the memory behind each address.
It must be:

- **calibrated** on the chip, with small benchmark loops whose behaviour is known instruction by instruction;
- **validated without refitting** against whole-game measurements on the board;
- **attributable**: cycles per function, per region and per cause (retire, hazards, branches, I-misses, D-misses by
  level and memory);
- **portable into the book** as a second unit next to the count: one self-contained module with a small API and a
  parameter file that says where each value came from.

## 3. The system being modelled

### 3.1 What runs during a benchmark

The board benchmark is the console command `run FRAMES KEYS SEED:START 0` of the firmware
(`firmware/main/app_main.c`, `run_script`), driven by `tools/gbrv.py bench`. Simplified:

```
load_game(cur_game)                     gb_init(&G, rom_copy, n, prog); set renderer; apply_mode(engine)
gb_script_init(&sc, keys, seed, start)
t0 = esp_timer_get_time()
for f = 1..frames:
    gb_set_keys(&G, gb_script_keys(&sc, f))
    gb_run_frame(&G)                    the dispatcher: devices, interpreter, compiled code (one of the engines)
    if f % 32 == 0: offer_frame()       copy the 23,040-byte frame to the LCD task's buffer, notify it
us = esp_timer_get_time() - t0          "us_per_frame" = us / frames
```

Inside `gb_run_frame` the **engine** decides what runs the guest code:

| Engine (`engine`, `mode`) | Compiled code | Where it comes from |
|---|---|---|
| `gcc`, `compiled` | our C regions (`build/games/GAME/gen/rgn*.c`) | `recomp/` + riscv32-esp-elf-gcc -O2 |
| `book`, `compiled` | the book's Host IR regions as an RV32 image (`build/games/sml/hir/sml.S`) | `hir/build.js --asm` |
| `bookc`, `compiled` | the same Host IR module printed as C (`sml.c32.c`) | `hir/build.js --c32` + gcc -O2 |
| any, `interp` | none: the SM83 interpreter (`runtime/gb_interp.c`) | generated from `recomp/sm83.js` |

The book engines are reached through a hook: `gb_run.c` calls `g->slice(g)` (= `gbx_slice` in `hir/gbx.c`), which
copies the guest registers and 127 bytes of HRAM into the image's state, calls the image's `run()`, and copies them
back; every device access of the image calls `gbx_dev_rd`/`gbx_dev_wr`, which call our `gb_read8`/`gb_write8` and
then `after()` (which hands IE, IF and the ROM bank back to the image and contains a `%`).

### 3.2 Where things live on the chip

The firmware is linked by ESP-IDF 5.4.2. With the current configuration (`firmware/sdkconfig.defaults`:
`CONFIG_SPIRAM_XIP_FROM_PSRAM=y`, `CONFIG_CACHE_L2_CACHE_256KB=y`), from `readelf -lS build/fw/gbrv-p4.elf`:

| What | Section | Address | Backing memory |
|---|---|---|---|
| all our code: runtime, regions, book images | `.flash.text` | 0x48000020 - 0x48425D80 (4.36 MB) | PSRAM (copied there at boot) |
| constants, ROMs embedded in the image, region tables, the book's data tables | `.flash.rodata` | 0x48431000 - | PSRAM |
| `G` (the `gb_t`, ~200 KB with framebuffer and lookup cache), the book image's state | `.dram1.bss` | 0x4FF40000 - | HP SRAM |
| ISRs, FreeRTOS | `.iram0.text` | 0x4FF00000 - | HP SRAM |
| `rom_copy` (the game ROM), the LCD triple buffer | heap (`MALLOC_CAP_SPIRAM`) | 0x48xxxxxx | PSRAM |
| the emulation task's stack | heap (internal) | 0x4FFxxxxx | HP SRAM |
| `memcpy`, `memset`, `memmove`, `memcmp` | ESP32-P4 ROM | 0x4FC00268 - 0x4FC00274 | HP ROM |

Without `SPIRAM_XIP_FROM_PSRAM` the same sections are linked at 0x40000020, the flash window, and every instruction
fetch that misses both caches goes to flash (`esp_system/ld/esp32p4/memory.ld.in`).

### 3.3 The HP core and its memory system, as documented

From the ESP32-P4 Technical Reference Manual v1.0 (TRM) and the IDF 5.4.2 sources (diary Step 2 has the exact
places):

```
               core 1 (emulation task)                         core 0 (LCD, keyboard, console)
   ┌──────────────────────────────────────────┐        ┌──────────────────────┐
   │ F → D → E → M → W   in order, scalar      │        │ same core            │
   │ BHT (13-bit global history, 2-bit ctrs)   │        │                      │
   │ BTB 16 entries, RAS 4 entries             │        │                      │
   └──────┬───────────────────────────┬────────┘        └───┬──────────────┬───┘
          │ fetch                     │ load/store           │              │
   ┌──────▼──────────┐        ┌───────▼──────────────────────▼──┐   ┌───────▼────────┐
   │ L1 I-cache (c1) │        │ L1 D-cache: 64 KB, 2-way, 64 B,  │   │ L1 I-cache (c0) │
   │ 16 KB, 4-way,   │        │ shared by both cores, write-back,│   └───────┬────────┘
   │ 64 B lines      │        │ write-allocate (PMA attributes)  │           │
   └──────┬──────────┘        └───────┬──────────────────────────┘           │
          │  internal addresses go straight to their memory; external ones go through L2
          ├────────────────────────────┼────────────────────────────────────┤
   ┌──────▼────────────────────────────▼────────────────────────────────────▼──┐
   │ HP SRAM "L2MEM" (768 KB minus L2) and HP ROM: half the CPU clock          │
   │ L2 cache: 128/256/512 KB (part of L2MEM), 8-way, 64 B lines, flash+PSRAM  │
   └──────┬─────────────────────────────────────────────┬──────────────────────┘
          │ MSPI                                        │ MSPI
   ┌──────▼──────────────────────┐            ┌─────────▼──────────────────────┐
   │ PSRAM 32 MB, hex (x16),     │            │ flash 32 MB, DIO (x2), 80 MHz  │
   │ 200 MHz DDR                 │            │                                │
   └─────────────────────────────┘            └────────────────────────────────┘
   HP SPM (TCM) 8 KB at 0x30100000: not cached, two cycles per access.
```

Facts with their sources:

| Fact | Source |
|---|---|
| 5-stage in-order scalar pipeline, F D E M W | TRM §2.1, §4.6 |
| a taken branch that redirects fetch discards F and D: two cycles | TRM §4.6.3 |
| interlock distance D = max(S_A − S_B + 1, 0) between producer and consumer stages; forwarding exists | TRM §4.6.1 |
| BHT 512 x 16 bit, 13 bits of global history, 2-bit saturating counters | TRM §2.12.1.3 |
| BTB 16 entries "indexed by the last 16 bits of the PC", for conditional branches, JAL, J, C.J; correct prediction costs 0 cycles | TRM §2.12.1.2-3 |
| RAS 4 entries; push on JAL/JALR with rd = x1, pop on JALR with rs1 = x1 | TRM §2.12.2 |
| branch prediction, BTB and RAS are enabled at boot (`mhcr` 0x7C1) | IDF `cpu_start.c`, `rv_utils.h` |
| L1 I 16 KB 4-way 64 B per core; L1 D 64 KB 2-way 64 B; L2 8-way, 64 B lines at 128/256 KB | ROM `cache.h`, TRM §9.3.3.2, `Kconfig.cache` |
| L1 caches internal memory too; L2 caches only flash and PSRAM | IDF `SOC_CACHE_INTERNAL_MEM_VIA_L1CACHE`, `CACHE_LL_LEVEL_INT_MEM = 1`, `CACHE_LL_LEVEL_EXT_MEM = 2` |
| HP SRAM and ROM run at half the CPU clock | TRM §9.3.2 |
| 0x40000000-0x50000000: cacheable, write-back, write-allocate, read-allocate | IDF `cpu_region_protect.c` PMA entry 13, TRM PMA attribute bits |
| caches can prefetch ("auto-preload") and deliver the critical word first | TRM §9.3.3.2-3; enable state read from the chip (§6.2) |
| cycle counter = `mcycle` (0xB00); `minstret` (0xB02); `mhpmcounter8` = conditional-branch mispredictions, `9` = conditional branches, `13` = stores. No Espressif PCER/PCMR/PCCR CSRs on this core | TRM CSR table, Registers 2.34-2.36; IDF `rv_utils_get_cycle_count` |
| per-bus cache access counters: hit, miss, conflict, next-level read/write for L1 I (per core), L1 D (per core's bus), L2 I and D | IDF `soc/esp32p4/register/soc/cache_reg.h` |

What the documents do **not** give, and the chip must: every latency (load-use, multiply, divide, cache hit and miss
at each level and memory), the penalties of each branch case, the BHT index function, the BTB organisation and
replacement, the caches' replacement policies, and whether prefetch is on.

## 4. Design overview

### 4.1 The decision: model the firmware's own ELF

The brief proposed building each engine variant as a bare-metal RV32 image from the same sources and flags as the
firmware, with a minimal `main`. The firmware ELF (`build/fw/gbrv-p4.elf`) already is that image, and more:

- it contains **every engine** for SML (gcc regions, the book's `.S` image, the book's IR through gcc, the
  interpreter), selectable by writing two variables;
- it is compiled with **exactly** the firmware's compiler, flags (including `-fno-jump-tables`, which turns every
  `switch` of the region code into compare chains) and link order;
- every symbol is at **the address the chip runs it at**, so cache sets and conflicts are the chip's.

So the model loads the firmware ELF itself and plays the role of `main`: it calls the firmware's functions
(`gb_init`, `apply_mode`, `gb_script_keys`, `gb_set_keys`, `gb_run_frame`, ...) through the symbol table and
replicates `run_script`'s loop in JavaScript (the loop's own instructions, about 20 per frame, are not modelled; §11).
A variant (another region cap, flash execution, another L2 size, the runtime before the device fast paths) is another
firmware build, measured on the board and modelled from its own ELF. The "minimal main" of the brief is the model's
driver.

The frame hash after every frame comes from calling the firmware's `gb_frame_hash` in the model; it must equal the
host's and the board's hash lists (GBRV-002 `scripts/24-board-hash-list.py`), which proves the model executes the
same program.

### 4.2 Parts

```
 firmware ELF ──► elf.js: PT_LOAD segments at their addresses, symbol table
                     │
 ROM bytes, ──► gbrun.js: the driver (load_game, run_script's loop, hashes)        params/p4.json
 addresses           │  calls firmware functions by symbol                         (calibrated values,
 from `cal info`     ▼                                                              with provenance)
            ┌────────────────────────────────────────────────────────────────┐          │
            │ rv32p4.js: the executor (fork of the book's rv32-interp.js)    │◄─────────┘
            │   RV32IMFC + Zicsr, decode cache, stubs for ROM functions      │
            │   per instruction: timing.issue(insn) ─────────────┐           │
            └────────────────────────────────────────────────────┼───────────┘
                     │ fetch, load, store addresses              │
            ┌────────▼─────────────────────┐      ┌──────────────▼────────────┐
            │ memsys.js: address map,      │      │ timing in rv32p4.js:      │
            │ L1 I, L1 D, L2 (cache.js),   │      │ hazards, branch penalties │
            │ backing memories, latencies  │      │ bpred.js: BHT, BTB, RAS   │
            └────────┬─────────────────────┘      └──────────────┬────────────┘
                     └──────────────► account: cycles by cause, by function ◄──┘
                                          │
                                     report: µs/frame, breakdown, per-function table, counters
```

| File | Role |
|---|---|
| `costmodel/rv32p4.js` | executor: decode (with RVC expansion), execute, call the timing hooks, attribute cycles to PCs |
| `costmodel/rvc.js` | expansion of 16-bit RVC instructions to their 32-bit equivalents |
| `costmodel/bpred.js` | BHT, BTB and RAS |
| `costmodel/cache.js` | a set-associative cache with a configurable policy |
| `costmodel/memsys.js` | address map, the cache hierarchy, backing memories, miss latencies |
| `costmodel/elf.js` | ELF32 loader and symbol lookup |
| `costmodel/stubs.js` | the ROM's `memcpy`/`memset`/`memmove`/`memcmp` and the few IDF functions the driver meets, as host functions with modelled cost |
| `costmodel/index.js` | the public API (`Machine`) |
| `costmodel/gbrun.js` | the benchmark driver (the board's `run_script`) and its command line |
| `costmodel/calrun.js` | runs the calibration kernels of the firmware in the model, as the board runs them |
| `costmodel/params/p4.json` | the parameters, each with value, unit and provenance |

### 4.3 Why JavaScript, and why a fork

The book's tools are JavaScript, the interpreter is JavaScript, and the stated goal is a second unit the book could
carry. Forking `rv32-interp.js` keeps its structure (the opcode switch, the RV32F arithmetic on bit patterns) and adds
what the chip needs. Speed is adequate: the gcc engine retires roughly 50 K instructions per Game Boy frame, so a
3,000-frame run is about 150 M instructions; at 20-40 M modelled instructions per second that is under ten seconds.

## 5. The model in detail

### 5.1 Executor and RVC fidelity (`rv32p4.js`, `rvc.js`)

The firmware is compiled with compressed instructions on, and code size is what the caches see, so the model must run
the same bytes. The executor:

- fetches a 16-bit parcel at the PC; if its low two bits are not `11` it is an RVC instruction, which `rvc.js`
  expands to the equivalent 32-bit instruction (the RISC-V C extension table: `c.addi`, `c.lw`, `c.swsp`, `c.j`,
  `c.jal` (RV32 only), `c.beqz`, `c.jr`, `c.jalr`, `c.mv`, `c.add`, `c.lui`, `c.li`, `c.srli`, ..., and the F
  forms `c.flw`, `c.fsw`, `c.flwsp`, `c.fswsp`), with length 2;
- otherwise fetches the second parcel and decodes a 32-bit instruction;
- keeps a **decode cache** per 64 KB page, indexed by halfword, so each PC is decoded once;
- executes RV32IM, RV32F (the book's bit-exact implementation, unchanged), Zicsr reads of the counters, and `fence`;
- treats an instruction it does not know (PIE, atomics, `ecall`) as a fault naming the PC and the function, so
  nothing unmodelled runs silently.

The decoded record carries what timing needs: the kind (ALU, load, store, mul, div, branch, jal, jalr, csr, fp), the
registers read and written, and the length. Note what RVC changes for the caches: the same code in 32-bit form would
be roughly 25-35% larger, so modelling 32-bit encodings would overstate every I-cache footprint. Modelling the real
bytes removes the question.

### 5.2 Calling the firmware (`index.js`, `gbrun.js`)

`Machine.call(fn, args)` sets `a0..a7`, puts a sentinel in `ra`, sets `sp` to the emulation task's stack (its real
address, reported by the board, §6.2), and runs until the sentinel is reached; it returns `a0`. Each call continues
the same caches, predictor state and counters, so a sequence of calls is one continuous run, as on the chip.

**Stubs.** Calls to addresses outside the loaded image are host functions:

| Address | Function | Modelled as |
|---|---|---|
| 0x4FC0026C, 0x4FC00270, 0x4FC00268, 0x4FC00274 (ROM) | `memcpy`, `memmove`, `memset`, `memcmp` | the copy done on model memory; every word read and written goes through the D-cache model; cost = call overhead + per-word cost (calibrated, §6.3) + the misses |

and the driver never calls into FreeRTOS or the timer. The ROM's own code is not available as bytes, so its
instruction fetches are not modelled; its data accesses are.

### 5.3 Timing: one instruction at a time

The core is in order and scalar, so the model charges each instruction its issue cycle plus the stalls it causes or
suffers. Stalls are additive; nothing overlaps in an in-order core with blocking caches, except where calibration
shows otherwise.

```
cycles(insn) = 1                                         issue
             + fetchStall      if the instruction starts a new 64 B line: L1 I lookup (§5.5)
             + hazardStall     the operands are not ready (§5.4)
             + execExtra       mul/div occupancy beyond one cycle
             + memStall        loads and stores: L1 D lookup (§5.5)
             + controlPenalty  branches and jumps (§5.6)
```

Each term is accumulated into its own counter, so the report can say how many cycles were hazards, how many were
I-misses to PSRAM, and so on (§5.8).

### 5.4 Hazards

The model keeps, for each of the 32 registers, the cycle at which its value becomes available. An instruction issues
at `max(now, ready[rs1], ready[rs2])`; the difference is a hazard stall, counted by the kind of the producer:

| Producer | Value ready after issue | Parameter |
|---|---|---|
| ALU, `lui`, `auipc`, `jal`/`jalr` link | 1 cycle (forwarded) | — |
| load (`lw`, `lh`, `lhu`, `lb`, `lbu`, `flw`) | `1 + loadUse` | `cpu.loadUse` (expected 1 or 2) |
| `mul`, `mulh*` | `1 + mulLat` | `cpu.mulLat` |
| `div`, `divu`, `rem`, `remu` | `1 + divLat` (and the unit is busy) | `cpu.divLat` (may depend on operands, §6.3) |
| floating point | per class | `cpu.fpLat` (rare in this workload) |

### 5.5 Memory system (`memsys.js`, `cache.js`)

**Address map.** Every fetch, load and store address is classified by range:

| Range | Memory | Path |
|---|---|---|
| 0x30100000-0x30101FFF | HP SPM | uncached, `lat.spm` per access |
| 0x40000000-0x43FFFFFF | flash | L1 → L2 → flash |
| 0x48000000-0x4BFFFFFF | PSRAM | L1 → L2 → PSRAM |
| 0x4FC00000-0x4FC1FFFF | HP ROM | L1 → ROM |
| 0x4FF00000-0x4FFBFFFF | HP SRAM | L1 → SRAM |

**Caches.** `cache.js` is one class: `size`, `ways`, `line`, policy (`lru` first; `plru`, `fifo` and `random` with a
fixed seed are options for calibration to choose among), and, for the D side, write-back and write-allocate flags.
An access returns `hit` or `miss` and, on a miss, whether a dirty line was evicted.

**Hierarchy and latencies.** On an L1 miss the stall depends on where the line comes from:

```
L1 I or L1 D miss:
    internal (SRAM, ROM):        stall += lat.l1MissInternal
    external (flash, PSRAM):     L2 lookup
        L2 hit:                  stall += lat.l2Hit
        L2 miss:                 stall += lat.l2Hit + lat.memLine[PSRAM | flash]; fill L2
    dirty L1 D victim:           stall += lat.writeback[target]   (calibration decides if a write buffer hides it)
store miss (write-allocate):     as a load miss, unless calibration shows stores do not stall
```

The I-cache is looked up only when the fetch crosses into a new 64-byte line; a taken branch to the same line does not
look it up again. Prefetch is modelled only if the chip reports it enabled (§6.2); then a miss also fills the next
line. The L2 is shared by instructions and data and the model keeps one L2 for both, as the chip does.

### 5.6 Control flow (`bpred.js`)

The BHT, BTB and RAS are modelled with the documented sizes; their unknowns are parameters:

```
conditional branch:
    pred = BHT[index(history, pc)] >= 2                 index function: calibrated choice (§6.3)
    btbHit = BTB.lookup(pc) == target
    predictedTaken = pred && btbHit                      without a BTB entry fetch cannot be redirected early
    if predictedTaken != taken:  penalty += pen.mispredict
    update BHT counter, history; on taken: BTB.insert(pc, target)
jal (j, call, c.j, c.jal):
    if !BTB.hit(pc): penalty += pen.jalNoBtb; BTB.insert(pc, target)
    if rd == x1: RAS.push(pc + len)
jalr:
    if rs1 == x1 and rd != x1 (a return): if RAS.pop() == target: penalty += pen.retHit else pen.jalr
    else: penalty += pen.jalr; if rd == x1: RAS.push(pc + len)
```

The model also counts conditional branches and mispredictions, which the chip counts too (`mhpmcounter9` and `8`), so
the predictor can be checked against the chip on the whole games without fitting anything to them.

### 5.7 Fetch alignment

A 32-bit instruction can start at any halfword. Whether a 32-bit instruction that straddles a 4-byte (or 64-byte)
boundary costs an extra fetch cycle, and whether a branch target that is not 4-byte aligned does, is not documented.
The model has two parameters, `cpu.fetchStraddle` and `cpu.targetMisaligned`, expected to be 0; calibration (§6.3)
decides.

### 5.8 Accounting and attribution

Every cycle the model charges goes into one of these categories:

| Category | Meaning |
|---|---|
| `retire` | one per instruction |
| `hazard.load`, `hazard.mul`, `hazard.div` | operand interlocks, by producer |
| `branch.mispredict`, `branch.noBtb`, `branch.jalr`, `branch.ret` | control penalties |
| `ifetch.L2`, `ifetch.psram`, `ifetch.flash`, `ifetch.sram` | I-miss stalls, by where the line came from |
| `dmem.L2`, `dmem.psram`, `dmem.flash`, `dmem.sram`, `dmem.writeback` | D-miss stalls |
| `stub.memcpy`, ... | host functions |

and is also added to the instruction's PC. At the end, per-PC cycles are summed per function (from the ELF symbol
table) and per group of functions:

| Group | Functions |
|---|---|
| dispatcher | `gb_run_frame`, `lookup`, `find` (inlined into it) |
| devices | `gb_core.c`, `gb_ppu.c` functions (`gb_read_slow`, `gb_write_slow`, `gb_catch_up`, `gb_ppu_*`, ...) |
| interpreter | `gb_interp_run`, `gb_interp_one`, ... |
| gcc regions | `gbrv_GAME_r*` |
| book image | the image's functions (`.S`) or `c32` functions |
| glue | `gbx_slice`, `gbx_dev_rd`, `gbx_dev_wr`, `after`, and the `memcpy` stub calls made from `gbx_slice` |

That table answers the brief's open question directly (§9).

### 5.9 API

```js
const { Machine, loadParams } = require('./costmodel');

const m = new Machine(loadParams('costmodel/params/p4.json'), { config: { l2Size: 262144 } });
m.loadElf('build/fw/gbrv-p4.elf');            // segments at their addresses, symbols
m.write32(addr, v); m.read32(addr); m.writeBytes(addr, bytes);
const r = m.call('gb_run_frame', [G]);        // runs to return; returns a0
m.sym('G');                                    // address of a symbol
m.counters();   // { cycles, instret, condBranches, mispredicts, stores, l1i:{hit,miss}, l1d:{...}, l2:{...}, cat:{...} }
m.profile();    // [{ name, cycles, instret, cat:{...} }] sorted by cycles
m.reset({ keepCaches: false });
```

`costmodel/gbrun.js` on the command line:

```
node costmodel/gbrun.js --elf build/fw/gbrv-p4.elf --game sml --engine gcc|book|bookc|interp \
     --frames 3000 [--params costmodel/params/p4.json] [--l2 131072] [--hashes REF.txt] [--profile 30] [--json OUT]
```

It prints µs per frame (modelled cycles / 360 MHz / frames), the category breakdown, the hardware-comparable counters
and the top functions.

**A second unit for the book.** The book's interpreter is called as `run(program, entry, args, memory, options)` on
an image with text at 0 and data at 0x100000. The same executor can take such a program with a placement map
(`{ text: 0x48000000, data: 0x4FF40000 }`) and return `cycles` next to `steps`. The model's core does not depend on
anything Game Boy specific; `gbrun.js` is the only Game Boy part.

### 5.10 The parameter file

`costmodel/params/p4.json` holds every number the model uses that is not documented geometry. Each entry records its
provenance, so a reader can rerun the measurement:

```json
{
  "clockMHz": { "value": 360, "source": "sdkconfig CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_360" },
  "cpu.loadUse": { "value": 1, "unit": "cycles", "source": "cal kernel lw_chain: 2.00 cycles/load - 1 (board run 2026-12-04, scripts/NN)" },
  "lat.l2Hit": { "value": 0, "unit": "cycles", "source": "cal kernel chase_psram at 128 KB: ... " },
  "...": "..."
}
```

If a parameter is changed after a validation result has been seen, the old file is kept (`p4-v1.json`, `p4-v2.json`)
and §13 says which result prompted the change.

## 6. Calibration on the chip

### 6.1 Principle

Calibration uses only **micro-benchmarks**: loops whose instructions are written in assembler so that the count and
kind of every instruction is known. Each parameter is derived from one or two kernels by a stated formula; the model
then runs the very same kernels (they are in the firmware ELF) to check that it reproduces every kernel, not just the
ones a parameter came from. No game measurement is used.

### 6.2 The `cal` console command (`firmware/main/calibrate.c`, `calibrate_k.S`)

The benchmarks live in the firmware so the board keeps running one firmware. `cal` runs on the emulation task
(core 1), between frames, like every console command.

| Command | What it does |
|---|---|
| `cal info` | addresses the model needs (`&G`, `rom_copy`, `miss_bits`, `tb`, a stack address of the emulation task), the CPU clock, `mhcr`, the cache autoload (prefetch) enable bits, L2 size and line size |
| `cal list` | the kernels and their sizes |
| `cal run NAME [ITERS] [ARG]` | runs one kernel: reads the counters, runs it, reads them again; prints a `#CAL` JSON line |
| `cal all` | every kernel with its default arguments |
| `cal perf on|off` | also report counters for the `run` command (for validation of components, §7.3) |

Counters read around each kernel: `mcycle`, `minstret`, `mhpmcounter8` (mispredictions), `mhpmcounter9`
(conditional branches), `mhpmcounter13` (stores), and the cache access counters of core 1's buses (L1 I bus 1, L1 D
bus 1, L2 I bus 1, L2 D bus 1: hit, miss). Interrupts stay enabled (the FreeRTOS tick is part of the chip as used); each
kernel is run several times and the minimum is reported along with the median, so a tick that lands in one run is
visible and does not bias the parameter.

### 6.3 Kernels and the parameters they give

Pipeline kernels run from code and data that stay in the L1 caches (each kernel loop is unrolled 16 or 32 times so
the loop branch is a small, known part):

| Kernel | Body (repeated) | Gives |
|---|---|---|
| `alu_dep`, `alu_ind` | `add a1,a1,a2` chain; independent adds | base CPI (expected 1.0) |
| `lw_chain` | `lw a1,0(a1)` on a word that points to itself | `cpu.loadUse` = cycles/load − 1 |
| `lw_ind` | `lw t0,0(a2)` independent | load issue cost |
| `lw_use2` | `lw a1,0(a1); add t1,t1,t2` | whether distance 2 stalls |
| `lbu_chain`, `lhu_chain` | the byte and halfword forms | whether narrow loads differ |
| `sw_burst`, `sw_lw` | stores back to back; store then load of the same word | store cost, store-to-load |
| `mul_chain`, `mul_ind` | dependent / independent `mul` | `cpu.mulLat` |
| `div_chain` (small and large operands), `rem_chain`, `divu`, `remu` | dependent divides | `cpu.divLat` and whether it depends on the operands |
| `br_nt` | branches never taken | cost of a correctly predicted not-taken branch |
| `br_t8`, `br_t16`, `br_t32`, `br_t64` | N distinct always-taken forward branches per loop | taken with BTB hit vs miss: BTB size, `pen.noBtb` |
| `br_alt`, `br_pat4`, `br_rand` | one branch with pattern TN, TTTN, pseudo-random (LFSR) | predictor learning; `pen.mispredict` = Δcycles / Δmispredictions (from `mhpmcounter8`) |
| `j_chain8..64` | N distinct `j` per loop | `pen.jalNoBtb` |
| `call_ret`, `call_depth2..6` | call a leaf, nested N deep | `pen.retHit`, RAS depth and `pen.jalr` on overflow |
| `jalr_ind` | `jalr` through a register to 1 / 4 rotating targets | indirect jump penalty |
| `rvc_mix`, `w32_misaligned`, `tgt_misaligned` | the same work in RVC and 32-bit encodings; 32-bit instructions at 2 mod 4; branch targets at 2 mod 4 | `cpu.fetchStraddle`, `cpu.targetMisaligned` |

Memory kernels sweep a footprint:

| Kernel | Body | Gives |
|---|---|---|
| `chase_sram S` | dependent loads, one per 64 B line, over S bytes of internal heap, in a scrambled order | L1 D hit; `lat.l1MissInternal` (S > 64 KB) |
| `chase_psram S` | the same over PSRAM heap, S from 16 KB to 4 MB | `lat.l2Hit` (64 KB < S < L2), `lat.memLine.psram` (S > L2), L1 D and L2 replacement behaviour near capacity |
| `chase_rodata S` | the same over a read-only table in `.flash.rodata` (PSRAM or flash depending on the build) | `lat.memLine.flash` in the flash build |
| `store_sweep S` | one store per line over S bytes | write-allocate, write-back cost |
| `code_sweep F` | executes F bytes of straight-line code (a `.rept` block in `.flash.text`, entered F bytes before its `ret`) | I-side: `lat.l2Hit` for code, `lat.memLine` per memory, prefetch |
| `memcpy N` / `memset N` | the ROM functions on SRAM and PSRAM buffers, N = 16 … 8192 | stub cost: call overhead, cycles per word |
| `tick` | a fixed 10 M-cycle ALU loop | interrupt overhead (cycles measured − cycles expected), for §10 |

Each memory kernel walks its footprint once to warm up and then several times measured; per access cost = (cycles −
the loop's own instructions at pipeline cost) / accesses. The scrambled order is a fixed permutation of the lines
(computed on the board from a seed, the same in the model), so next-line prefetch cannot hide misses.

### 6.4 From kernels to parameters

`ttmp/.../scripts/` will hold the scripts, numbered: one to run `cal all` on the board and save the JSON lines; one
to derive the parameters by the formulas of §6.3 and write `costmodel/params/p4.json`; one to run the same kernels
in the model (`costmodel/calrun.js`) and print board vs model per kernel. The calibration is accepted when the model
reproduces every pipeline kernel within 5% and every memory kernel within 15% at every footprint. Kernels it cannot
reproduce are reported, not hidden.

## 7. Validation without refitting

### 7.1 The rule

The parameters are frozen before any game is modelled. The model then predicts the board measurements below. If a
parameter is changed after a validation result is seen, both parameter files are kept and both results reported, and
§13 says why.

### 7.2 The validation set

All runs: `run 3000 KEYS 77:500 0`, renderer `none`, the keys of `tools/gbrv.py` `START`, i.e. exactly what
`tools/gbrv.py bench` does. Every configuration is a firmware build that is both measured on the board and modelled
from its own ELF. The numbers recorded in GBRV-002 were measured on older code (before the device fast paths, before
the book engines); they are quoted for comparison, but each configuration is **re-measured** with the code that is
modelled, because like must be compared with like.

| # | Configuration | Engines and games | Question |
|---|---|---|---|
| V0 | current: PSRAM XIP, L2 256 KB, cap 32 | SML: gcc, book, bookc, interp; Metroid II, SML2: gcc, interp | today's engines (recorded: 207.2 / 414.6 / 335.0 / 611.3 µs) |
| V1 | flash XIP, L2 128 KB, cap 32 | all games: gcc, interp | flash vs PSRAM |
| V2 | flash XIP, L2 128 KB, cap 1 | all games: gcc | the cap ranking flips on flash |
| V3 | PSRAM XIP, L2 128 KB, cap 32 | all games: gcc, interp | L2 128 vs 256 KB |
| V4-V6 | PSRAM XIP, L2 256 KB, caps 1, 8, 128 | all games: gcc | region caps 1/8/32/128 |
| V7 | V0 with the runtime before the device fast paths (commit 7384567^) | all games: gcc, interp | before / after the fast paths |
| V8 | V0 with one glue change (§9.2) | SML: book, bookc | the on-chip confirmation |

Variants are built into their own directories (`build/cm/fw-NAME`) from `sdkconfig` overlays, so the current build
and its `sdkconfig` are untouched; the region caps are recompiled into their own directories as well. The board ends
on the current configuration.

### 7.3 Criteria

1. **Same program.** Frame hashes after every frame equal the host's (for at least the first 300 frames of every
   modelled run, and all 3,000 for V0).
2. **Ranking.** For every pair of measurements in the validation set (any two rows, any engines), the model orders
   them as the board does. Pairs whose board times differ by less than 2% are reported as ties and not counted as
   misses or hits.
3. **Ratios.** For every pair, predicted ratio / measured ratio within 1 ± 0.15.
4. **Absolute** µs per frame are reported too (they include everything the model leaves out, §10), but the criteria
   are about ranking and ratios.
5. **Components** (no criterion, reported): `minstret` vs modelled instructions (should agree to within the
   interrupts' share), conditional branches and stores (should agree), mispredictions and cache misses (how close).

Every miss is reported with its numbers.

## 8. The workload the model runs (`gbrun.js`)

```
loadElf(ELF); write ROM bytes at rom_copy (address from `cal info`)
cur_game = index of GAME; engine_book = {gcc: 0, book: 1, bookc: 2}
G = sym('G'); prog = gbrv_games[i].prog
call gb_init(G, rom_copy, n, prog)                    as load_game does
G.use_blocks = (prog != 0); G.on_miss = sym('on_miss'); G.span = sym('span_none')
call apply_mode(mode == 'interp' ? 0 : 1)            the firmware's own function (book engines: gbx_use, G.slice)
call gb_script_init(sc, keys, seed, start)           sc = sym('sc.2'), keys copied into a scratch buffer
counters.mark()
for f in 1..frames:
    k = call gb_script_keys(sc, f); call gb_set_keys(G, k); call gb_run_frame(G)
    if f % 32 == 0: model offer_frame: memcpy stub of 23,040 bytes from G.ppu.fb to tb[back]
    if hashes: h = call gb_frame_hash(G); compare
report counters since mark
```

The field offsets of `gb_t` (for `use_blocks`, `on_miss`, `span`) are read from the ELF's debug information once,
by a small script, and stored next to the driver, so they cannot drift from the firmware.

## 9. The open question: glue or structure?

### 9.1 Method

The 128 µs between `bookc` (335.0) and `gcc` (207.2) consists of everything that differs between the two runs:

- **glue**: `gbx_slice` (register and HRAM copies, `memcpy` of 127 bytes each way), `gbx_dev_rd`/`gbx_dev_wr`,
  `after()` (the `%` is a `remu`, a multi-cycle divide), and the slices that run nothing (the dispatcher's work around
  them plus the image's entry code);
- **structure**: the image's own instructions and their cache behaviour, against our regions' instructions;
- **side effects**: different amounts of interpreter fallback, different device call counts.

The model attributes cycles per function and per group (§5.8) for both runs; the difference per group is the
answer, in cycles and µs, with the cause categories (retire, hazards, branches, misses) inside each group.

### 9.2 Confirmation on the chip

The largest glue item the model finds will be removed or reduced in a variant of `hir/gbx.c` that keeps the frame
hashes identical (for example `after()` without the division, or a C-side check that skips slices which cannot run).
Before the board is measured, the model predicts the variant's time; then the board measures it (V8). The prediction
is recorded in the diary before the measurement.

## 10. Limits

What the model leaves out, and how each will be sized where possible:

| Left out | Why it matters | How it will be sized |
|---|---|---|
| core 0's traffic: the LCD task copies frames and its SPI DMA reads internal buffers; both cores share the L1 D-cache and the L2 | evictions and bandwidth the model does not see | `run` with `lcd off` vs `lcd on` on the board |
| interrupts on core 1 (FreeRTOS tick at 1 kHz) | cycles and cache pollution | the `tick` kernel; `minstret` vs modelled instructions |
| `run_script`'s own loop, `offer_frame`'s critical section and task notification | ~20 instructions per frame, one notification per 32 frames | estimated, < 0.1 µs per frame |
| ROM function instruction fetch | `memcpy`'s code lives in ROM; its I-cache footprint | assumed resident; the stub's cost is calibrated |
| PSRAM refresh, MSPI arbitration, MMU | variability of miss latency | calibrated as an average; spread reported |
| exact replacement policy, BHT index function | details of miss and mispredict counts | chosen by kernels; compared on the games through the hardware counters |
| anything PIE (the `pie` renderer) | not executed with renderer `none` | out of scope; the executor faults on PIE |

## 11. Implementation plan

| Step | Deliverable | Check |
|---|---|---|
| 1 | `costmodel/` executor with RVC, ELF loader, stubs, no timing | SML on the firmware ELF: frame hashes equal the host's for 300+ frames, all four engines |
| 2 | timing: hazards, branch predictor, caches, accounting, profile | runs; counters plausible |
| 3 | firmware `cal` command and kernels; `perf` counters on `run`; build, flash | `cal all` prints every kernel; game unchanged (hashes) |
| 4 | calibration: board run, parameter derivation, model vs board per kernel | §6.4 acceptance |
| 5 | V0 measured (with `perf`) and modelled | criteria of §7.3 on V0 |
| 6 | variants V1-V7: build, flash, measure, model | full validation table |
| 7 | attribution of the 128 µs; V8 prediction then measurement | §9 |
| 8 | limits measured; this document updated (§13) and re-uploaded | |

Risks: the simulator too slow for the interpreter engine (mitigation: fewer frames for that engine, same frames on the
board); a variant that does not fit in the 8 MB partition (flash XIP with all images: use fewer games for that
variant); a counter that does not count what its name says (then it is reported and not used).

## 12. Reference

### 12.1 Files

| Path | What |
|---|---|
| `costmodel/` | the model (§4.2) |
| `firmware/main/calibrate.c`, `firmware/main/calibrate_k.S` | the `cal` command and its kernels |
| `ttmp/.../GBRV-003-.../scripts/` | every script of this ticket, numbered |
| `ttmp/.../GBRV-003-.../log/01-diary-cost-model.md` | the diary |
| `imports/one-machine-many-targets/book/tools/host/rv32-interp.js` | the book's interpreter (upstream, not edited) |
| `build/fw/gbrv-p4.elf` | the modelled program (current configuration) |

### 12.2 Glossary

| Term | Meaning |
|---|---|
| count | the book's cost: RV32 instructions retired |
| modelled cycles | this model's cost: HP-core cycles at 360 MHz |
| kernel | a micro-benchmark loop in assembler, used for calibration |
| footprint | the bytes of code or data a kernel or program touches repeatedly |
| backing memory | the memory behind a cache: HP SRAM, ROM, PSRAM, flash |
| BHT / BTB / RAS | branch history table / branch target buffer / return address stack |
| XIP | execute in place: code fetched through the caches from flash or PSRAM |
| glue | `hir/gbx.c`: the C side of the book engines |

## 13. Results

The model exists (`costmodel/`), runs the firmware ELF itself, and was calibrated on 283 kernels and validated on 31
game runs measured on the chip (24 in the validation table, 7 more with the LCD off). This section gives the numbers; the diary (`log/01-diary-cost-model.md`, Steps 4-12)
has every command and every failure. The short version:

- **Where it is right.** With the L2 at its normal 256 KB, every game run is within 7.9 % of the chip (mean 2.1 %
  on V0), 63 of 64 pairs keep their order, and no ratio is off by more than 8.5 %. The model's instruction counts
  agree with `minstret` to within 0.7 %, and the guest clock (and, with a drawing renderer, the frame hash) equals the
  host's after every one of 3,000 frames in every run.
- **The 128 µs question.** In the model the gap between bookc and gcc (SML) is 47 % the book's generated code and
  53 % glue, and the largest glue item is one the book's code never shows: the two 127-byte HRAM copies per slice
  run byte by byte because `gb_t.hram` sits at an odd offset. Predicted: aligning it saves 45.8 µs per frame in
  bookc. Measured on the chip: 46.5 µs (book: predicted 42.6, measured 44.9; gcc and interp unchanged on both sides).
- **Where it is wrong.** With the L2 shrunk to 128 KB the model is 8-22 % too fast, and with code in flash 7-29 %
  too fast; it keeps rankings mostly (253 of 265 pairs overall) but not ratios (92 of 276 pairs off by more than
  15 %, all of them involving those builds). Whatever the L2 does on the chip beyond an 8-way LRU cache holding core
  1's lines, it costs little when the L2 misses go to PSRAM at 256 KB and a lot when they go to flash or when the
  L2 is half as large (§13.5).

### 13.1 What changed against the design

| Design (§5) | Implementation | Why |
|---|---|---|
| latency parameters (`lat.l2Hit`, `cpu.*`) added along a timeline | every cycle charged to an **event class** (`retire`, `hz.load`, `br.nobtb`, `br.mis`, `ret.miss`, `jalr`, `i.l2`, `i.psram`, `i.flash`, `d.l2`, `d.psram`, `d.xl2`, `s.psram`, `stub`, ...) with a cost per event | the costs become linear in the event counts, so they can be fitted (NNLS) and every residual reported |
| the divide's latency a parameter | `divUse` 0 (ALU consumer), `divToMd` 1 (mul/div consumer) | `div_x` and `divu_chain` kernels: a divide result is ready for the next ALU instruction for every operand pair tried |
| taken-branch cost by BTB hit/miss | by BTB hit/miss **and** distance to the previous taken transfer (`br.hit0/1/2`); RAS-predicted returns do not count as a previous transfer | `br_g1..5`, `j_g1..3`, `depth1..8` |
| memcpy stub: a size table | size table for equally aligned pointers, a second table when `(dst ^ src) & 3` ≠ 0 (byte copy), and the ROM routines' instructions reported for `minstret` comparisons | the HRAM copies (§13.4) |
| loads from PSRAM one class | image PSRAM (text/rodata, XIP) separate from heap PSRAM (`d.xl2`, `d.xpsram`) | `dstride rodata` vs `dstride psram`; weakly determined (§13.2) |
| `PCER/PCMR/PCCR` counters | absent on the P4; `mcycle`, `minstret`, `mhpmcounter8` (mispredictions), `9` (conditional branches), `13` (stores), and the cache's access counters (`HIT_CNT` counts accesses, `MISS_CNT` counts stall cycles; the L2's are shared by both cores) | `cal info`, kernels with known counts |

### 13.2 Calibrated parameters (`costmodel/params/p4-v1.json`)

Fitted by non-negative least squares over 196 kernels (rms 2.0 %, worst 13.2 %), data `various/cal-v0-cal3.jsonl`,
firmware rev. 3 (`build/cm/elf/v0-cal3.elf`). Cycles per event at 360 MHz:

| Class | Cost | Main kernels |
|---|---|---|
| base | 1 per instruction | `alu_ind`, `c_add`, `c_mix` (RVC costs nothing extra) |
| load-use (distance 1), mul-use, div->mul/div | 1, 1, 1 (not fitted: read directly) | `lw_chain`, `mul_dep`, `divu_chain` |
| store-then-load same word | 2 | `st_ld_same` (`st_ld_diff`: 0) |
| taken, BTB hit, previous taken 1 / 2 / ≥3 instructions earlier | 0.53 / 0.93 / 0.005 | `br_t4..14`, `br_g1..5`, `loop` |
| taken, BTB miss | 2.00 | `br_t24..64`, `j_16..64` |
| conditional mispredicted | 3.66 | `br_rand`, `br_pat16` |
| return predicted / mispredicted (RAS 4) | 0.55 / 4.14 | `depth1..8` |
| indirect jump (not a return) | 3.45 | `jalr1`, `jr_tab` |
| L1 I miss, L2 hit / PSRAM / flash | 12.2 / 164.2 / 1,397 | `code` sweeps (flash: `p4-v1-flash.json`) |
| L1 D load miss, L2 hit / PSRAM / SRAM / flash | 8.2 / 154.4 / 9.0 / 1,390 | `chase`, `dstride` sweeps |
| same, image in PSRAM (XIP), L2 hit / miss | 9.0 / 154.8 | `dstride rodata` |
| L1 D store miss, L2 hit / PSRAM | 5.8 / 163.5 | `sstride` |
| ROM memcpy, 127 bytes, aligned / not | 136.8 / 650.3 (+ cache accesses) | `memcpy` with offsets |
| ROM `__ctzsi2` | 15.3 | `ctz` |
| measurement overhead | 214.6 per kernel run | intercept |

Kernels the model does not represent, excluded from the fit and reported: `br_nt` (the chip mispredicts twice per
iteration, every BHT index function tried gives once: -5.8 %), `br_t16` (17 taken branches in a 16-entry BTB: the
chip keeps some, LRU none: +33 %), back-to-back taken branches `br_t4..14`, `j_4`, `j_8` (-5..-9 %); after the fit
`call8` +13 %, `call_leaf3` -7 %.

Geometry (not fitted): L1 I 16 KB 4-way, L1 D 64 KB 2-way, L2 256 KB 8-way, 64-byte lines, LRU; BHT 4096 2-bit
counters indexed by 12 bits of global history; BTB 16 entries; RAS 4.

### 13.3 Validation

All runs: 3,000 frames, keys from `tools/gbrv.py` START, monkey 77:500, renderer none, firmware and model on the
same ELF; model parameters fixed before the runs (p4-v1; p4-v1-flash for the flash build). µs per frame:

| Run | Board | Model | Error | Board instr/frame | Model instr/frame |
|---|---|---|---|---|---|
| V0 SML gcc | 208.1 | 205.0 | -1.5 % | 49,740 | 49,490 |
| V0 SML book | 416.0 | 400.3 | -3.8 % | 92,937 | 92,559 |
| V0 SML bookc | 337.6 | 314.0 | -7.0 % | 77,715 | 77,386 |
| V0 SML interp | 630.8 | 626.9 | -0.6 % | 166,032 | 165,515 |
| V0 Metroid II gcc | 259.8 | 251.2 | -3.3 % | 60,192 | 59,996 |
| V0 Metroid II interp | 850.3 | 846.2 | -0.5 % | 223,457 | 222,889 |
| V0 SML2 gcc | 320.6 | 320.5 | 0.0 % | 82,206 | 81,974 |
| V0 SML2 interp | 1075.0 | 1069.8 | -0.5 % | 282,219 | 281,512 |
| hram4 SML gcc | 208.2 | 205.2 | -1.4 % | 49,728 | 49,478 |
| hram4 SML book | 371.1 | 357.7 | -3.6 % | 76,203 | 75,853 |
| hram4 SML bookc | 291.1 | 268.2 | -7.9 % | 60,979 | 60,680 |
| hram4 SML interp | 630.8 | 626.9 | -0.6 % | 166,032 | 165,515 |
| L2 128 KB SML gcc | 261.4 | 225.7 | **-13.6 %** | 49,774 | 49,490 |
| L2 128 KB SML book | 835.8 | 770.0 | -7.9 % | 93,201 | 92,559 |
| L2 128 KB SML bookc | 611.3 | 476.2 | **-22.1 %** | 77,887 | 77,386 |
| L2 128 KB SML interp | 631.5 | 626.9 | -0.7 % | 166,032 | 165,515 |
| L2 128 KB Metroid II gcc | 406.1 | 321.9 | **-20.7 %** | 60,284 | 59,996 |
| L2 128 KB SML2 gcc | 467.3 | 389.4 | **-16.7 %** | 82,298 | 81,974 |
| flash-XIP SML gcc | 228.9 | 211.8 | -7.5 % | 49,754 | 49,490 |
| flash-XIP SML book | 746.5 | 603.7 | **-19.1 %** | 93,145 | 92,559 |
| flash-XIP SML bookc | 496.1 | 354.1 | **-28.6 %** | 77,814 | 77,386 |
| flash-XIP SML interp | 631.9 | 628.6 | -0.5 % | 166,032 | 165,515 |
| flash-XIP Metroid II gcc | 322.9 | 265.5 | **-17.8 %** | 60,232 | 59,996 |
| flash-XIP SML2 gcc | 372.2 | 337.3 | -9.4 % | 82,239 | 81,974 |

Pairs (criterion §7.3; ties < 2 % apart on the board not counted):

| Set | Runs | Pairs (ties) | Same order | Ratio error > 15 % | Worst ratio error |
|---|---|---|---|---|---|
| V0 | 8 | 28 (0) | 27 of 28 | 0 | 7.0 % |
| V0 + hram4 | 12 | 66 (2) | 63 of 64 | 0 | 8.5 % |
| + L2 128 KB | 18 | 153 (6) | 144 of 147 | 44 | 28.3 % |
| + flash-XIP (all) | 24 | 276 (11) | 253 of 265 | 92 | 40.1 % |

Misses in order (board / model, µs): V0 SML bookc vs V0 SML2 gcc (337.6 / 320.6 against 314.0 / 320.5); within the
flash build, SML book vs SML interp (746.5 / 631.9 against 603.7 / 628.6) — on flash the book engine is slower than
the interpreter, and the model does not see it; the other ten each pair an L2 128 KB or flash run with another
run. Every pair above 15 % involves an L2 128 KB or a flash run.

Components (V0, per frame, board / model): conditional branches SML gcc 8,526 / 8,272, interp 35,769 / 35,482;
stores 5,783 / 5,245 and 19,575 / 19,003; mispredictions 1,056 / 878 and 4,057 / 3,331 — the model's predictor
mispredicts 17-20 % less than the chip's (its `br_nt` miss, at about 3.7 cycles each: under 1 % of a frame). The
book engines' branch and store counts on the board include the ROM memcpy's byte loops, which the model's stub
reports as instructions only.

Not done: caps 1/8/32/128 and before/after the device fast paths (§7.2 V4-V7): they need recompiled games or old
runtime sources per variant; the runs above already show where the model holds and where it does not.

### 13.4 Glue or structure: the answer

Model breakdown, SML, V0 firmware, µs per frame (`various/model-v0-sml-*.json`):

| Group | gcc | bookc | book |
|---|---|---|---|
| compiled code (gcc regions / bookc regions / book image) | 101.0 | 152.5 | 233.6 |
| glue (`slice`, `after`, `gbx_dev_rd/wr`, HRAM copies) | — | 80.1 (copies 57.9) | 80.8 (copies 57.8) |
| dispatcher (`gb_run_frame`, lookups) | 25.2 | 4.9 | 5.1 |
| devices | 61.7 | 59.0 | 59.5 |
| interpreter (blocks the engine cannot run) | 14.4 | 11.1 | 12.0 |
| driver, renderer none, other | 2.6 | 6.3 | 9.3 |
| **total (board)** | **205.0 (208.1)** | **314.0 (337.6)** | **400.3 (416.0)** |

The model's bookc - gcc gap is 109.0 µs (board 129.5): **structure 51.5 µs** (the regions: more instructions,
29,617 per frame against 21,326, and more L2 instruction fetches), **glue 59.8 µs** (glue + dispatch: 85.0 against
gcc's 25.2), other -2.3. Of the glue, 57.9 µs are the two 127-byte HRAM copies per slice (32 per frame: 20.2 slices per
frame, 8.5 of them empty, which copy in only), and 45 µs of that is the byte-by-byte copy: `offsetof(gb_t, hram)`
is 0xa845 and the ROM's memcpy copies words only when both pointers are equally aligned.

Confirmation on the chip (build `hram4`, `GB_HRAM_ALIGN=4`, prediction committed in 25de25a before the flash):

| SML | V0 board | hram4 board | Board change | Model change |
|---|---|---|---|---|
| gcc | 208.1 | 208.2 | +0.1 | +0.2 |
| book | 416.0 | 371.1 | -44.9 | -42.6 |
| bookc | 337.6 | 291.1 | -46.5 | -45.8 |
| interp | 630.8 | 630.8 | 0.0 | 0.0 |

So: of the 128 µs, 46.5 were one misaligned array. With HRAM aligned the gap on the board is 83 µs; in the model
(63.0 µs) 51.5 µs of it is the book's code and 14.1 µs the remaining glue (glue + dispatch 39.3 against gcc's
dispatcher 25.2: register copies, `after()`, the device wrappers, the aligned copies), other -2.6.

### 13.5 Limits as measured

| Left out | Measured | Size |
|---|---|---|
| core 0 (LCD task, its PSRAM reads, DMA) | `lcd off` on the board vs model's picture copy alone | SML gcc 3.1 µs, bookc 6.5 µs per frame at L2 256 KB; 18-21 µs at L2 128 KB |
| the L2 beyond an 8-way LRU cache of core 1's lines | L2 128 KB and flash runs; flash `code`/`dstride rodata` at 128-256 KB (-15..-27 %) | model 8-29 % too fast when L2 misses are many or expensive. Not core 0's LCD traffic alone (LCD off: 18-21 µs of it). Not the replacement policy (random/PLRU/FIFO move the model further away). A code sweep on the L2 128 KB build hits up to 128 KB, so core 1 gets the whole capacity for a sequential loop. A 4-way L2 in the model gives V0 bookc 343.6 (board 337.6) but L2 128 KB bookc only 490.0 (board 611.3): associativity and conflict behaviour need their own kernel |
| interrupts on core 1, `offer_frame`'s notify | `minstret` - model instructions | 230-710 instructions per frame (0.3-0.7 %) |
| BHT details | mispredictions board vs model | model 17-20 % fewer; < 1 % of the time |
| image data (XIP) vs heap PSRAM | `dstride rodata` vs `psram`; flash rodata L2 hits | 9-11 vs 8.2 cycles per L2 hit; varies between runs |
| PIE renderer | not executed (renderer none) | out of scope |

### 13.6 Next steps

1. Make `hram` aligned by default (a gb.h change for GBRV-002/004; worth 46 µs per frame in bookc, 45 in book).
2. Measure the L2's associativity and conflict behaviour with a set-conflict kernel (strides of L2 size / ways),
   and core 0's L2 traffic while the LCD runs; then a p4-v2 and a rerun of the L2 128 KB and flash validation
   (p4-v1 stays as the validated version).
3. Reduce the remaining glue (14 µs) and the empty slices (8.5 per frame each costs a copy-in).
4. Use the model as the cost function for the book's backend and region cap choices (GBRV-004): it reproduces
   rankings at 256 KB and attributes time per region and per event class.
