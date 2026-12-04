---
Title: 'Intern guide: Stage 3, our compiler on the P4 under QuickJS'
Ticket: GBRV-004
Status: active
Topics:
    - gbrv
    - recompiler
    - riscv
    - esp32-p4
    - host-ir
    - compiler
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://firmware/components/quickjs/iram.lf
      Note: opt-in placement of QuickJS hot functions in IRAM (no gain measured)
    - Path: repo://firmware/main/app_main.c
      Note: engines gcc|ours|oursc; Stage 3 adds engine p4 and the p4 console commands
    - Path: repo://firmware/main/p4jit.c
      Note: 'Stage 3 firmware side: code cache alias, QuickJS runtime, P4 object, RAM program, p4c task, p4 commands'
    - Path: repo://firmware/sdkconfig.defaults
      Note: XIP from PSRAM, pre-configured memory protection, IDRAM split (the PMP setup of section 6)
    - Path: repo://hir/ours/module.js
      Note: our region structure as Host IR (Stage 0), unchanged; the device builds region k exactly as the AOT engine
    - Path: repo://hir/p4/bundle.js
      Note: packs the compiler into one script for QuickJS
    - Path: repo://hir/p4/compile.js
      Note: device side; one region from its record to allocated RV32 machine functions (no Node APIs)
    - Path: repo://hir/p4/device.js
      Note: the compiler driver on the chip (init, compileOne, background policy)
    - Path: repo://hir/p4/encode.js
      Note: device side; the assembler and linker the P4 does not have (byte-identical to GNU as + ld, norvc)
    - Path: repo://hir/p4/records.js
      Note: host side; the whole-ROM analysis shipped to the device as region records (no ROM bytes)
    - Path: repo://hir/rv32/index.js
      Note: the book's allocator driver (Stage 1), unchanged
    - Path: repo://runtime/gb_run.c
      Note: the dispatcher; the device engine is one more gb_program, built in RAM
ExternalSources: []
Summary: 'Stage 3 of GBRV-004 Track B: our own region compiler running on the ESP32-P4 under QuickJS. How QuickJS gets into our firmware, which part of the compiler runs on the device (per region, from host-made records), memory budgets, executable memory under ESP-IDF 5.4.2''s PMP (an MMU alias of PSRAM), cache maintenance, linking generated code against the runtime, installing regions into the dispatcher, when to compile, how to verify (same frames as the AOT engines), what to measure and the risks.'
LastUpdated: 2026-12-04T13:00:00-05:00
WhatFor: Building and reviewing Stage 3 (tasks B3.x); understanding how code generated at run time gets executed on the P4.
WhenToUse: Read after design doc 01 (sections 2, 3, 7); keep open while working on hir/p4/ or firmware/main/p4*.c.
---

# Intern guide: Stage 3, our compiler on the P4 under QuickJS

## 1. What Stage 3 is

Until now every RV32 instruction the PicoCalc executes for a Game Boy game was produced on the host: gcc compiles the C
regions (`gcc` engine), or our own compiler, written in JavaScript, compiles the same regions through the book's RV32
backend and GNU `as` assembles the result (`ours` engine, design doc 01 §7.2). Stage 3 moves our compiler **onto the
chip**. The firmware carries the QuickJS JavaScript engine and our compiler as a JavaScript bundle; at run time it
compiles Game Boy regions to RV32 machine code, places that code in memory the CPU may execute, and lets the dispatcher
run it.

The user asked for this "for the sake of it". It is a research result, not a speed-up: the AOT engines already exist,
and the code the device produces is the same code `ours` runs (§10 shows how this is checked). The questions Stage 3
answers are:

1. Can the P4 execute code it generated itself, with the memory protection ESP-IDF sets up (§6)?
2. How fast is QuickJS on the P4, and how long does our compiler take per region there (§9, §11)?
3. Does a game run with device-compiled regions give *exactly* the frames the AOT engines give (§10)?
4. What does it cost while playing: memory, frame time while compiling, code size (§5, §11)?

What Stage 3 is **not**: it does not change the compiler (`hir/ours/`, the book's backend), the runtime's semantics, or
the AOT engines. It reuses all of them. The only new compiler piece is a machine-code encoder (`hir/p4/encode.js`),
because the device has no assembler.

### 1.1 Where this fits

```
                     Track B (design doc 01 §7)
 Stage 0  our regions as Host IR → toC → gcc            engine oursc   190.2 µs/frame (SML, CPU only)
 Stage 1  the same Host IR → the book's RV32 backend    engine ours    195.2 µs/frame
 Stage 2  backend work (another agent, in parallel)
 Stage 3  Stage 1's compiler, running on the P4         engine p4      this guide
```

Prerequisites: design doc 01 §2 (the pipeline: profiles, discovery, blocks, regions, the dispatcher), §3 (Host IR and
the book's backend), §7.1-7.2 (Stages 0 and 1) and §7.4 (the feasibility survey this guide builds on; diary log/03).

## 2. The whole system in one picture

```
 HOST, once per game (node)                          P4, at run time (firmware gbrv-p4)
 ─────────────────────────                          ─────────────────────────────────────────────────────────
 ROM + training profiles                             flash (XIP from PSRAM): ROM, regions.json, p4c.js
   │ recomp/discover.js, blocks(), regions.groupsOf()       │
   ▼                                                        ▼
 hir/p4/records.js ─ regions.json ──────────────▶   JS task (core 0, low priority), QuickJS, heap in PSRAM
   per region: [[bank, pc, n], ...]                   for k in order (hottest first, or as missed):
   (no ROM bytes)                                       hir/p4/compile.js   blocksOf → regionsModule → O2
 hir/p4/bundle.js ─ p4c.js ─────────────────────▶                           → cleanup → allocate
   our compiler as one plain script                     hir/p4/encode.js    machine code at address A
                                                        P4.place(A, bytes)  ─▶ code cache (RWX alias, §6)
                                                        P4.install(k, fn, blocks) ─▶ pending queue
                                                                                         │
                                                     emu task (core 1), between frames  ▼
                                                        drain: insert the region's blocks into the RAM
                                                        bank tables of program "p4"; clear the lookup cache
                                                        gb_run.c: b = lookup(bank, pc); g->pc = b->fn(g, b->entry)
                                                        (a block not compiled yet: the interpreter)
```

Three properties make this work without touching the runtime:

- **The dispatcher already takes any `gb_program`.** A program is a table per ROM bank of `gb_block_ent {pc, maxcyc,
  entry, fn}` sorted by pc (`runtime/gb.h:55-73`). The device engine builds one in RAM and adds a region's blocks when
  its code is ready. A block not in the table is interpreted (`gb_run.c` `lookup` returns NULL).
- **Interpreted and compiled execution are exact.** Every engine gives the same state after every frame (the gate of
  design doc 01 §6: compiled equal to interpreted over 8,000 frames). So any mix of interpreted and compiled regions,
  changing at any frame boundary, must give the reference frame hashes. That makes background compilation testable
  with the same hash lists as everything else.
- **A region is self-contained.** Region code reaches the machine only through `g` (a0) and two runtime functions
  (`gb_read_slow`, `gb_write_slow`); it calls nothing else and has no data except its own jump tables. Linking it is
  two addresses (§7).

## 3. QuickJS in our firmware

### 3.1 The engine

We use the QuickJS that ds-js-os runs on this very chip: version 2026-06-04 with ds-js-os's three small patches
(interrupt counter 1000, counter getters, an ESP timezone fix; `PATCHES` beside the sources). It is vendored as an
ESP-IDF component, `firmware/components/quickjs/` (sources in `src/`, copied from ds-js-os
`firmware/third_party/quickjs/`, MIT licence in `src/LICENSE`). No `quickjs-libc`: the firmware provides the few host
functions the compiler needs (§3.4).

Build flags, from ds-js-os's experience (`firmware/port/esp32p4/main/CMakeLists.txt:68-74` there):

| Flag | Why |
|---|---|
| `-fno-strict-aliasing` | GCC 14 for RISC-V at -O2 miscompiles QuickJS's 32-bit NaN-boxed values without it (a JS string pointer read back as garbage) |
| `-fwrapv` | upstream's own Makefile sets it |
| `-w -Wno-error=incompatible-pointer-types` | upstream mixes `int` and `int32_t` (`long` on RISC-V newlib) |
| `-include p4_compat.h` | declares `malloc_usable_size`, which newlib has but does not declare |
| `CONFIG_VERSION="2026-06-04"` | the version string |

Size: about 0.72 MB of RV32 code at -O2 before section garbage collection (diary log/03 Step 5). Our 8 MB app
partition holds it easily if the firmware links only what Stage 3 needs (§5.3).

### 3.2 The runtime and its heap

One JS runtime lives for the whole session (not one per compile, as ds-js-os does): loading our compiler costs seconds
on the chip (§11), so it is loaded once. Its allocator is our own (`JS_NewRuntime2` with `JSMallocFunctions`,
`quickjs.h:360-379`):

```c
static void *qjs_malloc(JSMallocState *s, size_t n)  { return heap_caps_aligned_alloc(8, n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); }
static void  qjs_free(JSMallocState *s, void *p)     { heap_caps_free(p); }
static void *qjs_realloc(JSMallocState *s, void *p, size_t n) { /* aligned alloc + copy + free, keep when it fits */ }
static size_t qjs_usable(const void *p)              { return heap_caps_get_allocated_size((void *)p); }
```

- **8-byte alignment.** QuickJS puts block headers and arenas on `JS_MALLOC_ALIGN` (8) boundaries; ESP-IDF's heap only
  promises 4 (ds-js-os `port_p4.c` found a PSRAM `malloc(24)` at `...a94`).
- **PSRAM, not internal RAM.** Internal RAM (about 160 KB free) is for the emulator's hot state (`gb_t G` is there).
- **Accounting.** The allocator keeps live and peak bytes, so each compile reports its heap peak, and
  `JS_SetMemoryLimit` stops a runaway compile with an exception instead of starving the emulator (§5.1).
- **Collection.** QuickJS collects cycles when the heap has grown 1.5x since the last collection. The driver calls
  `JS_RunGC` (exposed as `gc()`) between regions, so each region starts from the live set alone.

### 3.3 The task

The compiler runs in its own FreeRTOS task, `p4c`, pinned to **core 0** at **priority 2** — below the console (3), the
LCD (4) and the keyboard (5), so it only takes what they leave. Core 1 belongs to the emulator, which never yields while
running unpaced (`run`). The task's stack holds the C frames of the JS interpreter: QuickJS recurses in C for every JS
call, and the compile path is deep. The feasibility survey ran hottest and largest regions with a 56 KB JS stack limit
(`JS_SetMaxStackSize`), as ds-js-os uses; the task gets 80 KB (64 KB plus room for the host functions). If internal
RAM is too short, the stack goes to PSRAM (`xTaskCreatePinnedToCoreWithCaps(..., MALLOC_CAP_SPIRAM)`), as ds-js-os's
painter task does.

*Corrected after the board (§15):* the task is created on the first `js`/`p4` command, not at boot. Taken at boot,
its stack left the LCD task without its DMA buffers once internal RAM got tighter (a boot loop). Its stack is internal
only if 32 KB of internal heap remain after it. The compiler also calls `vTaskDelay(1)` every 500 ms from QuickJS's
interrupt handler, so core 0's idle task runs (otherwise the task watchdog complains every 5 s).

### 3.4 JavaScript to C: the `P4` object

The firmware defines one global object, `P4`, with C functions (`JS_NewCFunction`). Everything crosses as numbers,
strings, `ArrayBuffer`s and typed arrays:

| Function | Returns / does |
|---|---|
| `P4.print(s)` | one line on the console (UART) |
| `P4.now()` | microseconds since boot / 1000, a double (`esp_timer_get_time`) |
| `P4.rom()` | an `ArrayBuffer` over the running game's ROM (no copy; the compiler only reads it) |
| `P4.records()` | the region records of the game, a JSON string (embedded in flash beside the ROM) |
| `P4.layout()` | `{a: 0, b: 1, ..., hram: ..., rmap: ..., region_blocks: ..., ptr: 4, resync_all: 1}`: `offsetof(gb_t, …)` as **this** firmware's compiler laid `gb_t` out (§7.3) |
| `P4.syms()` | `{gb_read_slow: addr, gb_write_slow: addr}` |
| `P4.alloc(n)` | an address in the code cache for `n` bytes, 64-byte aligned, or -1 when full |
| `P4.place(addr, u8)` | copies the bytes there and makes them executable (§6.4) |
| `P4.install(k, fn, blocks)` | queues region `k` (code at `fn`; `blocks` = flat `[bank, pc, maxcyc, entry, ...]`) for the emulator |
| `P4.heap()` | `{live, peak, limit}` of the JS heap; `P4.heapReset()` sets peak := live |
| `gc()` | `JS_RunGC` |

The console commands (`p4 ...`, §9) reach the JS task through a FreeRTOS queue; the task calls a JS function
(`P4C.job(line)`) for each and prints `#P4 {...}` JSON lines that host scripts parse.

### 3.5 The bundle: our compiler as one plain script

QuickJS here evaluates plain scripts (no `require`, no ES module loader, no file system). The host turns the compiler's
CommonJS modules into one script, `build/p4/p4c.js`, with `hir/p4/bundle.js`:

```
node hir/p4/bundle.js            load hir/p4/device.js in node; every module node actually loaded (require.cache) goes
                                 into the bundle, keyed by its path relative to the repository ("/hir/ours/module.js")
p4c.js = (function () {
  const M = { "/hir/p4/device.js": function (exports, require, module, __filename, __dirname) { ...source... }, ... };
  function require(id) { ... resolve id against __dirname (relative, or absolute such as
                         path.join(BOOK, 'lib/hir/ir.js')), '.js' and '/index.js'; builtins: path (join, dirname,
                         resolve, basename) ... }
  ... shims: structuredClone (passes.js optimize), performance.now (passes.js timers), console ...
  globalThis.P4C = require("/hir/p4/device.js");
})();
```

Because module paths are virtual and relative to the repository, `path.join(__dirname, '..', '..', 'imports', ...)` in
`hir/ours/module.js` resolves inside the bundle exactly as on the host. The bundle is embedded in the firmware with
`EMBED_TXTFILES` (a NUL-terminated string in rodata, read with `JS_Eval(..., JS_EVAL_TYPE_GLOBAL)`).

What goes in (node's `require.cache` for the per-region path, 22 modules, 674 KB of source): our `hir/p4/*`,
`hir/ours/{module,sem,bits}.js`, `hir/{asm.js,rv32/index.js,rv32/select.js}`, `recomp/{sm83,discover,regions}.js`, the
book's `lib/hir/{ir,text,passes,ssa,flow}.js`, `lib/hir/rv32/{isa,regalloc,cleanup,freq,select}.js`,
`lib/sem/{core,specialize}.js`, `lib/sm83/spec.js`, and `vendor/irwb/irwb.js` (374 KB, of which the path uses only
`stdlib.{dominators, dominatorTree, dominates, depthFirst, naturalLoops, solve, setLattice, liveness}`; trimming it is
a size and load-time optimisation, §12).

Node APIs on the path and their replacements (diary log/03 Step 3 found them; the per-region path needs fewer):

| Node API | Where | In the bundle |
|---|---|---|
| `require`, `module`, `__dirname` | everywhere | the bundle's loader |
| `path` | `hir/ours/module.js`, `hir/ours/build.js` | a 30-line `path` (join, dirname, resolve, basename) |
| `structuredClone` | `lib/hir/passes.js:1878` (`optimize` copies its input) | a deep copy that keeps shared references (from scripts/11) |
| `performance.now` | `lib/hir/passes.js:1883` (per-pass timer) | `P4.now` |
| `fs`, `child_process` | `hir/ours/gbt.js` (the layout), `hir/ours/build.js` | not loaded: the layout comes from `P4.layout()` |
| `Buffer` | `lib/hir/ir.js:340` (globals with data), `passes.js:686` | not reached by our modules (no globals); a stub that throws |

## 4. Which part of the compiler runs on the device

### 4.1 Per region, not per game

The whole-ROM half of the pipeline — discovery, blocks, grouping — needs the training profiles and, under QuickJS, about
137 MB of heap for SML (diary log/03 Step 4). The P4 has 32 MB of PSRAM. So the work is split where the data is small:

```
 host, once per game (hir/p4/records.js)                 device, per region (hir/p4/compile.js + encode.js)
 profiles → discover(rom, profile) → blocks(maxLen 48)     rec[k] = [[bank, pc, n], ...]
          → groupsOf(blocks, profile, cap 32)                 blocksOf: decode n instructions at (bank, pc) from the ROM
          → regions.json: for each group, its blocks          regionsModule(rom, [group], k, byKey(group), L, tag)
            as [bank, pc, instruction count]                  O2, cleanup (thread, fold, bits, sink), cfg/gvn/dce
                                                              allocateModule (selection, allocation, block order)
                                                              encodeModule at the address the code cache gives
```

A record is 19 KB of JSON for all of SML (265 regions, 1,602 blocks) and holds no ROM bytes: the device decodes the
instructions from its own ROM with the same decoder (`recomp/sm83.js decode`) and the same rules as
`recomp/discover.js` (bank 0 below 0x4000; `maxcyc` is the sum of the instructions'). Region `k` of the records is region
`k` of `hir/ours/build.js` (same discovery, block cut, group cap and order), so device code for region `k` can be
compared with the AOT `ours` engine's `gbrv_sml_ours_r<k>`.

One subtlety: `regionFunction` uses `R.successorsOf(b, byKey)` only to find successors **inside** the group
(`if (!idx.has(k)) continue`), and `resolve()` only asks `byKey.has(key)`. A `byKey` holding the group's own blocks
therefore gives exactly the jumps a whole-program `byKey` gives. (Checked: device-path code for every SML region is
identical under node and QuickJS, and identical to GNU `as` output of the same allocation, §10.)

### 4.2 The per-region pipeline

`hir/p4/compile.js compileRegion(rom, rec, k, { L, tag, verify, clock })` is `hir/ours/build.js --backend book` for one
region, with no Node API:

```
group  = blocksOf(rom, rec)                                    decode from the ROM
m      = regionsModule(rom, [group], k, byKey, {...L, split12: true}, tag)   hir/ours/module.js, unchanged
o      = P.optimize(m, P.O2).m                                 the book's 27 passes
r      = cleanup(o, {thread, fold, bits, sink})                hir/ours/bits.js
o      = P.optimize(r.m, ['cfg', 'gvn', 'dce']).m
mfs    = allocateModule(o, { layout: layout(o) })              hir/rv32/index.js: the book's selection (our fork),
                                                               allocator, clean-up, block order
```

`hir/p4/encode.js encodeModule(o, mfs, { base, syms })` then turns `mfs` into bytes (§7).

### 4.3 What it costs (host measurements, before the board)

All 265 SML regions compiled one at a time by this path (ticket `scripts/50-p4-region-compile.js`; host: 8 cores, other
agents' jobs running; QuickJS with a GC every 1 MB of growth):

| | node | host QuickJS |
|---|---:|---:|
| all 265 regions | 13.5 s | 61.6 s |
| per region: median / 90th percentile / max | 18 / 169 / 446 ms | 91 / 818 / 1,807 ms |
| phases (sum): build / O2 / cleanup / allocation / encoding | 0.5 / 7.0 / 2.6 / 3.3 / 0.1 s | 1.8 / 29.8 / 13.9 / 15.6 / 0.5 s |
| JS heap peak per region: min / median / max | | 6.3 / 7.3 / 25.1 MB (6 MB of it the loaded compiler) |
| machine code, all regions (no RVC) | 771,340 bytes | identical bytes |

The survey's host-to-P4 factor for compiler work under QuickJS is 40-48 (ds-js-os's Agenda compile, diary log/03
Step 5). Applied: about **4 s for a median region, 30-40 s for a hot 32-block region, 80 s for the largest, and 40-50
minutes for the whole game** on the P4. The heap peak of the largest regions (25 MB) is at the edge of what PSRAM has
free (§5.1). Both numbers are the first things the board must confirm (§11).

## 5. Memory budgets

### 5.1 PSRAM (32 MB)

```
 0x48000000 ┌──────────────────────────────────┐
            │ firmware text (XIP from PSRAM)    │ PMP 7: RX       ~2-3 MB (our engines + QuickJS)
            ├──────────────────────────────────┤ PMP 8: RW       up to the next 64 KB page
            │ rodata (ROM, tables, p4c.js, ...) │ PMP 9: R        ~1-2 MB
            ├──────────────────────────────────┤
            │ PSRAM heap (malloc)               │ PMP 10: RW      the rest of the 32 MB
            │   ROM copy, frame buffers          │                 < 0.2 MB
            │   code-cache backing block         │                 1 MB (one 64 KB-aligned block)
            │   JS heap (limit)                  │                 20 MB
 0x4A000000 ├──────────────────────────────────┤ no PMP entry    (32 MB mapped)
            │ code-cache alias of the backing    │ M-mode RWX      §6.3
            │ block (esp_mmu_map, shared paddr)  │
 0x4C000000 └──────────────────────────────────┘ end of the PSRAM window
```

| Consumer | Budget | Basis |
|---|---|---|
| JS heap | limit 20 MB (`JS_SetMemoryLimit`); GC between regions (*as built:* free PSRAM minus 3 MB, at most 24 MB: 24,033 KB on the board; peaks measured on the chip 5.9-15.9 MB) | host peaks 6.3-25 MB per region; ~6 MB is the loaded compiler. A region over the limit fails with an exception, stays interpreted, and is reported |
| code cache | 1 MB | SML's 265 regions: 771 KB without RVC (the AOT `ours` engine: 486 KB with RVC) |
| ROM copy, frame buffers, miss bits | < 0.2 MB | `app_main.c load_game`, `tb` |

The largest regions may not fit under 20 MB. That is a measurement, not a failure: the engine runs them interpreted and
reports which ones; §12 lists the fixes (bit-set liveness in the allocator, dropping `verify`, a trimmed bundle).

### 5.2 Internal RAM

About 160 KB free after boot today. Stage 3 adds the `p4c` task's stack (64-80 KB; PSRAM if it does not fit) and the
install queue (a few hundred bytes). The RAM program's tables are PSRAM (16 bytes x 1,602 blocks for SML).

### 5.3 Flash (8 MB app partition)

The Stage 3 firmware links only SML's engines that Stage 3 compares against (`gcc` and `ours`), QuickJS (~0.7 MB), the
bundle (~0.7 MB of source, less trimmed) and the records (19 KB). The partition table stays as it is (AGENTS.md); only
the app is flashed.

## 6. Executable memory on the P4

### 6.1 How ESP-IDF 5.4.2 protects memory in our configuration

Our firmware runs its code from PSRAM (`CONFIG_SPIRAM_XIP_FROM_PSRAM=y`; GBRV-002 found it much faster than flash) and
has `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION=y` and `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y` (`build/fw/sdkconfig`).
With these, `components/esp_hw_support/port/esp32p4/cpu_region_protect.c:174-225` programs the RISC-V **PMP** (physical
memory protection) like this:

| PMP entry | Range (our last image) | Permission |
|---|---|---|
| 3-4 | internal SRAM up to `_iram_text_end` | RX |
| 5 | rest of internal SRAM (DRAM, heap) | RW |
| 6-7 | `0x48000000 .. _instruction_reserved_end` (0x48349800) | RX: our code |
| 8 | to the next 64 KB page | RW |
| 9 | `.. _rodata_reserved_end` (0x48493b00) | R |
| 10 | `.. rodata end + PSRAM heap size` | RW: the PSRAM heap |

Every entry is set with `PMP_L` (`cpu_region_protect.c:136`: `R = PMP_L | PMP_R`, ...), so it binds machine mode too —
and all our code runs in machine mode. Consequences:

- A buffer from `malloc` (PSRAM heap, entry 10, or internal heap, entry 5) is **writable but not executable**. ds-js-os
  jumps into a PSRAM heap block, but only because it does not run from PSRAM (no entries 6-10 there; diary log/03 Step
  2). Here that jump would end in an *instruction access fault*.
- Our own text (entry 7) is executable but not writable.

### 6.2 The options

| # | Where generated code lives | How | Cost |
|---|---|---|---|
| 1 | PSRAM heap | `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION=n` (entries 6-10 not set this way; only flash is covered) | all of PSRAM becomes executable, data included: W^X lost everywhere |
| 2 | internal RAM | `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=n` and `heap_caps_malloc(MALLOC_CAP_EXEC)` | internal RAM becomes RWX; only ~160 KB, shared with the emulator's state |
| 3 | **an MMU alias of PSRAM above PMP entry 10** | allocate a 64 KB-aligned block from the PSRAM heap, map the same physical pages a second time with `esp_mmu_map(paddr, size, MMU_TARGET_PSRAM0, MMU_MEM_CAP_READ \| WRITE \| 8BIT \| 32BIT, ESP_MMU_MMAP_FLAG_PADDR_SHARED, &alias)`, write and execute through the alias (*corrected:* EXEC together with WRITE or 8BIT is refused, "invalid caps"; the caps only choose a virtual range, the PMP decides about execution) | no configuration change; W^X kept for everything else |

Option 3 rests on two facts: (a) the RISC-V privileged specification says an M-mode access that matches **no** PMP
entry succeeds; (b) the P4's PSRAM window is `0x48000000-0x4C000000` (64 MB, `soc.h:153-159`) but only 32 MB are
mapped at boot, and entry 10 ends with the heap, so a second mapping lands in a range no PMP entry covers. The PMA
(physical memory attributes) allow it: PMA entry 13 makes `[SOC_IROM_LOW, SOC_PERIPHERAL_LOW)` RWX
(`cpu_region_protect.c:78`). Option 3 is what Stage 3 uses; options 1 and 2 are the fallbacks if the board disagrees.

### 6.3 The code cache

`firmware/main/p4jit.c` owns it:

```c
// init: once, at boot
void *back = heap_caps_aligned_alloc(0x10000, CACHE_BYTES, MALLOC_CAP_SPIRAM);   // 64 KB = one MMU page
esp_mmu_vaddr_to_paddr(back, &paddr, &target);                                  // target: MMU_TARGET_PSRAM0
esp_cache_msync(back, CACHE_BYTES, ESP_CACHE_MSYNC_FLAG_DIR_C2M | ESP_CACHE_MSYNC_FLAG_INVALIDATE);
                                         // no dirty line of the heap address may be written back over code later
esp_mmu_map(paddr, CACHE_BYTES, MMU_TARGET_PSRAM0, caps, ESP_MMU_MMAP_FLAG_PADDR_SHARED, &alias);
// the backing block is never touched again through its heap address; the alias is used for writing and executing
```

Allocation is a bump pointer with 64-byte alignment (the cache line, §6.4). Regions are never freed in Stage 3: a game's
whole code fits (771 KB for SML), and freeing code that a dispatcher table may still point to needs the swap discipline
of §8 anyway.

### 6.4 Cache maintenance

The P4 has, per core, an L1 instruction cache, an L1 data cache (write-back) and a shared L2 cache (256 KB, 64-byte
lines in our configuration) in front of PSRAM. The caches are indexed by **virtual** address. Code written by core 0
through the D-cache and then fetched by core 1 through its I-cache must therefore be:

1. **written back** from the D-cache (and L2) to PSRAM:
   `esp_cache_msync(addr, n, ESP_CACHE_MSYNC_FLAG_DIR_C2M | ESP_CACHE_MSYNC_FLAG_TYPE_DATA)`;
2. **invalidated** in every instruction cache that may hold an old copy of those lines — this matters even for fresh
   addresses, because the I-cache prefetches the line after the one it executes, so core 1 may hold the (empty) line
   right after the previous region before the next region is written there:
   `esp_cache_msync(addr, n, ESP_CACHE_MSYNC_FLAG_DIR_M2C | ESP_CACHE_MSYNC_FLAG_TYPE_INST)`. For a PSRAM address
   ESP-IDF resolves this to level 2, cache id `CACHE_LL_ID_ALL` (`hal/esp32p4/include/hal/cache_ll.h:1002-1019`) and
   invalidates both cores' L1 I-caches (`CACHE_MAP_L1_ICACHE_MASK`), the L1 D-cache and the L2 (`:536-557`);
3. followed by `fence.i` on the writing core (the executing core's first fetch of a new region follows the install
   handshake of §8, which orders it).

`M2C` requires the address and size to be multiples of the cache line (64 B), hence the 64-byte allocation granule.
`esp_cache_msync` takes a mutex and is safe while the other core runs.

### 6.5 The first board test (step a)

Before QuickJS, a hand-written RV32 function: the console command `xmem` writes
`addi a0, a0, 1; ret` (`0x00150513, 0x00008067`) and a function that calls back into a firmware function through an
absolute address (`lui/addi` + `jalr`) into the code cache, syncs, and calls them; it prints the alias address, the
PMP-relevant symbols and the results. `xmem heap` does the same with a plain PSRAM heap block and is expected to end in an
instruction access fault (the PMP check of §6.1), recorded once and not repeated.

## 7. Encoding, relocating and linking

### 7.1 Why not the `.S` route

Stage 1 prints GNU assembler text (`hir/ours/asm.js`) and lets `as` and `ld` choose encodings, relax branches and
resolve symbols. The P4 has no assembler. `hir/p4/encode.js` is a small assembler and linker for exactly the machine
code our backend produces, built on the book's instruction encoder (`lib/hir/rv32/isa.js encode`) and modelled on the
book's emitter (`lib/hir/rv32/emit.js`, which uses Node's `Buffer`; ours uses `DataView`).

### 7.2 What it does

```
items:  for each region function: its blocks, each block's machine instructions with a size in words
          li → 1 (addi) or 2 (lui + addi) or 1 (lui, low part 0)       la → 2         mv, jr, callr → 1
          call → 2 (auipc ra + jalr ra)          j → 0 when its target is the next block, else 1 (jal x0)
          bcc → 1, or 2 when out of reach (the opposite branch over a jal)
place:  addresses from base; jump tables after the code; repeat while some branch grew (relaxation)
encode: each instruction with all operands resolved; jump-table words = absolute block addresses
```

It encodes exactly what `as -march=rv32imafc_zicsr_zifencei` and `ld --no-relax` make of `hir/ours/asm.js`'s text with
`.option norvc` and `.option norelax`. `scripts/52-encode-vs-gas.js` checks that **byte for byte**, region by region: it
links the `.S` at the same base with `gb_read_slow` and `gb_write_slow` defined at the same addresses.

No RVC: compressed instructions would make the code about 35% smaller (486 KB with RVC against 771 KB without, for all
of SML) but need a second encoding table and change sizes during relaxation. They are a later optimisation (§12); the
first question is whether device code runs at all.

### 7.3 Linking against our runtime

Generated code depends on the firmware in three ways, each resolved on the device:

| Dependency | Resolved by |
|---|---|
| calls of `gb_read_slow`, `gb_write_slow` | `P4.syms()` gives their addresses; a call is `auipc ra, %hi(target - pc)` + `jalr ra, %lo(...)(ra)`, computed at the final address (our runtime is about 32 MB away from the code cache, far beyond a `jal`'s 1 MB) |
| field offsets of `gb_t` (registers, `cyc`, `horizon`, `resync`, page tables, HRAM, WRAM, ...) | `P4.layout()`: `offsetof` values compiled into this firmware (`firmware/main/p4jit.c`, the same field list as `hir/ours/gbt.js FIELDS`). The AOT engines check the layout at build time (`layout_check.c`); the device engine cannot be out of date |
| the calling convention | ilp32 as Stage 1: `uint16_t fn(gb_t *g, unsigned entry)`, a0/a1 in, a0 out; callee-saved registers saved by the book's allocator; `gp`/`tp` untouched |

Since the address is known before encoding, there is no relocation step: `P4.alloc(layoutSize)` first, then
`encodeModule(..., { base })`, then `P4.place`.

## 8. Installing regions: the device engine `p4`

`firmware/main/p4jit.c` keeps a `gb_program` in RAM, `p4_prog`, with one `gb_bank_blocks` per bank whose `ents` array
has room for every block the records name in that bank. It starts empty: everything is interpreted.

```
JS task (core 0)                                      emu task (core 1)
P4.place(A, bytes)        // code + cache sync
P4.install(k, A, blocks)  // push {k, A, blocks} on the pending queue (spinlock)
                                                      between two frames (main loop, and run's frame loop):
                                                        p4_drain(): for each pending region
                                                          for each [bank, pc, maxcyc, entry]: insert, keep sorted
                                                        if anything was inserted: clear G.lcache
```

- **Why between frames.** The dispatcher caches lookups (`G.lcache`, including misses) and holds `b` across the call.
  Changing the tables only in the emulator's own task, outside `gb_run_frame`, needs no lock on the hot path. A region
  becomes reachable only through the table, so it cannot run before its install.
- **Ordering.** `place` finishes the cache maintenance before `install` publishes the region; the queue's spinlock is a
  memory barrier between the cores.
- **Engine selection.** `engine p4` makes `p4_prog` the program (`app_main.c engine_program`), exactly as `engine ours`
  selects `gbrv_program_sml_ours`. `engine gcc|ours` keep working: the regions stay in the cache.

## 9. When compilation happens

| Policy | How | Good for |
|---|---|---|
| ahead of play | `p4 compile all` (or `p4 compile 0-39`), then `run` | measurements: compile time, then a clean bench of the finished engine |
| in the background, hottest first | the `p4c` task works through the records in order while the game plays; records are in heat order (each group starts at the hottest block left, `regions.groupsOf`) | playing: the game starts at once (interpreted) and speeds up as regions arrive |
| on a miss | the dispatcher's `on_miss(g, bank, pc)` hook (`gb_run.c lookup`) marks the region that holds (bank, pc); `P4.next()` serves marked regions first | adapting to what the player actually does |

The engine does the second and third together: `P4.next()` returns the most-missed region not compiled yet, else the next
in heat order. Ahead-of-play is the same loop run to the end before `run` starts.

At 4 s per median region and 40-50 minutes for all of SML (§4.3 estimate), the background policy is the only one that
makes a playable experience; compiling everything ahead of play is a measurement run.

## 10. Verification

Each step has a check that does not depend on trusting the step itself:

| What | Check | Tool |
|---|---|---|
| the per-region path is the AOT path | region k's code under node and under host QuickJS: same bytes (CRC) at the same address | `scripts/50-p4-region-compile.js` |
| the encoder is an assembler | byte-identical to GNU `as` + `ld --no-relax` of `hir/ours/asm.js`'s text (norvc), all regions | `scripts/52-encode-vs-gas.js` |
| the device computes what the host computes | the device prints address, size and CRC-32 of each region's bytes and the symbol addresses it used; the host re-encodes at those addresses and compares | `scripts/5x` (step c) |
| device code behaves | the 8,000-frame hash list with `engine p4`, frame hash and cycle count of every frame, against the host's reference list `build/hir/ref/sml-compiled.txt` | GBRV-002 `scripts/24-board-hash-list.py` |
| installing mid-run is safe | the same hash list while regions are being installed during the run | the same, with the background compile running |

The reference list is the same one the `gcc`, `oursc` and `ours` engines were checked against (design doc 01 §13.2).

## 11. What to measure

| Measurement | How | Expectation |
|---|---|---|
| executable memory | `xmem`: alias address, the call's result | the alias call returns; the heap call faults |
| QuickJS speed on the P4 | a fixed JS micro-benchmark and one region compile, on host QuickJS and on the chip | factor 40-48 against the host (diary log/03) |
| loading the compiler | `JS_Eval` of `p4c.js` at boot: time, heap after | host qjs 0.2-0.3 s for 0.9 MB, x40: 8-15 s |
| compile time per region | `#P4` lines: build / O2 / cleanup / alloc / encode ms, heap peak | §4.3 x 40-48 |
| code size | bytes per region, total | 771 KB for SML (no RVC) |
| frames | hash list | identical |
| speed of the finished engine | `run 3000` bench, CPU only (`renderer none`), against `gcc` and `ours` on the same firmware | near `ours` (195 µs); a little slower without RVC (more I-cache and L2 pressure) |
| compiling while playing | µs per frame on core 1 while the `p4c` task compiles on core 0 | some slowdown: shared L2 and PSRAM bandwidth |

## 12. Risks and what to do about them

| Risk | Sign | Answer |
|---|---|---|
| the alias is not executable (a PMP or PMA entry covers it after all) | `xmem` faults | option 1 in a Stage 3 sdkconfig overlay (protection off for PSRAM) or option 2 for hot regions only |
| stale instructions on core 1 | random illegal-instruction faults or wrong hashes after installs | invalidate per region (§6.4); never reuse code-cache memory |
| the JS heap does not hold the largest regions | `out of memory` from a compile | leave those regions interpreted (the engine still runs); then: no `verify` on the device, bit-set liveness in a fork of the book's allocator (`hir/rv32/`; the book stays upstream), a stripped bundle (`JS_SetStripInfo`) |
| too slow to be useful | minutes per hot region | the background policy; then the cost cuts above; then a cheaper pass list for cold regions |
| the bundle's load time | tens of seconds at boot | load on first use; keep bytecode (`JS_WriteObject`) in PSRAM for a second runtime; trim irwb to the eight functions used |
| interference with the emulator | frame time rises while compiling | priority 2 on core 0 already; pause the compiler during `run` benches; measure |
| the 8 MB partition | link fails | link only SML's `gcc` and `ours` engines beside QuickJS (the Stage 3 firmware is a variant build) |
| the keyboard wedges (I2C) | no key input | release the board lease and report; the user power-cycles |

## 13. Implementation plan

| Step | What | Pass criterion |
|---|---|---|
| host 1 | `hir/p4/records.js`, `compile.js`, `encode.js`; scripts 50 and 52 | same CRCs under node and QuickJS; byte-identical to GNU `as` for all SML regions |
| (a) BOARD | `xmem`: a hand-written function in the code cache, called; the heap block faults | the call returns the right value; the call into the firmware works |
| (b) BOARD | QuickJS component, the `p4c` task, a JS file from flash; micro-benchmark | runs; speed recorded against host QuickJS |
| host 2 | `hir/p4/bundle.js`, `hir/p4/device.js` | the bundle compiles a region under host QuickJS with a fake `P4` object, same CRC as script 50 |
| (c) BOARD | `p4 compile K`: one SML region compiled on the chip, placed, installed; `engine p4` | the device's CRC equals the host's at the device's address; 8,000-frame hash list identical with that one region compiled and the rest interpreted |
| (d) BOARD | all regions (ahead of play and in the background); bench | hash list identical; compile time per region and total; µs per frame against `gcc` and `ours` |

## 14. API and file reference

| File | Role |
|---|---|
| `hir/p4/records.js` | host: `recordsOf(rom, profile, cap)`; CLI writes `build/games/GAME/p4/regions.json` |
| `hir/p4/compile.js` | device: `blocksOf(rom, rec)`, `compileRegion(rom, rec, k, {L, tag, verify, clock})` |
| `hir/p4/encode.js` | device: `encodeModule(m, mfs, {base, syms})`, `layoutSize(m, mfs)` |
| `hir/p4/device.js` | device: the driver behind `P4C.job(line)`: compile, place, install, report |
| `hir/p4/bundle.js` | host: writes `build/p4/p4c.js` |
| `firmware/components/quickjs/` | QuickJS 2026-06-04 (ds-js-os's copy and patches) as an ESP-IDF component |
| `firmware/main/p4jit.c` | the code cache, the `P4` object, the `p4c` task, the RAM program and its install queue, `xmem` |
| `firmware/main/app_main.c` | `engine p4`, `p4 ...` and `xmem` commands, `p4_drain()` between frames |
| `tools/fw-build.sh` / ticket scripts 5x | the Stage 3 firmware variant build |
| ticket `scripts/50-p4-region-compile.js` | per-region compile on the host (node or QuickJS): times, heap, CRCs |
| ticket `scripts/52-encode-vs-gas.js` | the encoder against GNU `as` + `ld` |

Console commands added on the board:

```
xmem [heap]                 executable-memory test (step a); "heap" tries a plain PSRAM heap block (faults)
js FILE|bench               run an embedded JS file / the micro-benchmark in the p4c task (step b)
p4 load                     evaluate the compiler bundle (once)
p4 compile K|A-B|all|bg     compile regions (bg: in the background, hottest first or as missed)
p4 status                   regions compiled, bytes used, heap
engine p4                   run with the device's regions (the rest interpreted)
```

## 15. Results (added after implementation)

Built and measured as planned in §13. The details, with every command and log, are in diary `log/04-diary-p4-compiler.md`;
the board logs are in `build/p4/` (build outputs, not committed). Commits on branch `worktree-agent-a82d0f832c2bb2eb4`.

### 15.1 Summary

| Step | Result |
|---|---|
| host: per-region path | all 265 SML regions compile from records to identical bytes under node and host QuickJS; the encoder equals GNU `as` + `ld` byte for byte on all 265 |
| (a) executable memory | **works with memory protection on**: an `esp_mmu_map` alias of PSRAM at `0x4a000000` (above PMP entry 10) is writable and executable; hand-written code runs, calls into the firmware, and can be rewritten |
| (b) QuickJS on the chip | **works**: 0.72 MB engine + 0.7 MB bundle in a 3.6 MB image (57% of the partition free); the bundle evaluates in 2.4 s; JS runs 34-48x slower than on this host |
| (c) one region compiled on the chip | **works**: region 0 in 53 s, the same bytes node produces at that address, 8,000 frames identical with it |
| (d) an on-device engine | **works for the hot set**: 20 regions (79% of the training heat) compiled on the chip in 12.3 minutes run 72% of the emulated cycles, 8,000 frames identical; with the rest from `ours` the engine runs 2.8% slower than `ours` (no RVC yet); compiling in the background while playing installs regions between frames, frames still identical. The whole game would take about 65 minutes on the chip: not done (board sessions are 30 minutes) |

### 15.2 Executable memory (step a)

- `p4jit: code cache ESP_OK: 2097152 bytes at 0x4a000000 (heap block 0x48390000, paddr 0x00390000)`. The mapping dump
  shows the PSRAM region's free head at `0x4a000000`: the boot maps exactly 32 MB, and the alias lands right after it,
  where no PMP entry applies, as §6.1 predicted.
- `xmem`: `addi a0,a0,1; ret` returns 42 for 41; a function that loads `xmem_cb`'s address with `lui/addi` and calls it
  returns 16 for 5; the first function rewritten in place returns 43 (both cores' instruction caches were invalidated);
  16 KB placed in 218 µs, 8 bytes in 15 µs.
- `heap_caps_malloc(64, MALLOC_CAP_EXEC)` returns NULL with the IDRAM split (option 2 of §6.2 would need the split off).
- §6.3's map call needed one correction: `esp_mmu_map` refuses EXEC together with WRITE or 8BIT ("invalid caps"); the
  alias is mapped as data and executes anyway.

### 15.3 QuickJS on the chip (step b)

| Measure | Chip | Host QuickJS (quiet) | Ratio |
|---|---:|---:|---:|
| micro-benchmark `calls` (fib 25) | 305 ms | 7.3 ms | 42x |
| `typed` (64 KB checksum x2) | 777 ms | 17-25 ms | 31-46x |
| `objects` (100,000 objects, Map) | 1,755 ms | 51-53 ms | 34x |
| `strings` (JSON of 2,000 records) | 285 ms | 5.8-6.0 ms | 48x |
| evaluating the 716 KB bundle | 2,362-2,596 ms | 56-79 ms | 33-42x |
| compiling region 0 | 52.6-53.4 s | 0.80-1.11 s | 48-66x |

The JS runtime starts in 4.4 ms with a 24 MB heap limit (27 MB of PSRAM free); the loaded compiler holds 5.5 MB.
Collections are not the cost (2 collections, 0.5 s of region 0's 52.6 s; slack 0, 2 MB and 8 MB give the same
time). Where the code and the stack live does not matter either: region 0 took 52.6-53.2 s with the interpreter in PSRAM
(XIP) and the task stack internal (session 1), 52.8 s with the stack in PSRAM (session 3), and 53.4 s with QuickJS's
36 hottest functions in internal RAM (`-D GBRV_QJS_IRAM=1`, 59 KB) and the stack in PSRAM (session 2). The time goes
to data: the compiler's objects, maps and sets in PSRAM. On the chip `fold` and `gvn` are 76% of O2.

### 15.4 One region on the chip (step c)

`{"k":0,"blocks":32,"insns":94,"ms":{"build":608.9,"o2":25784.1,"post":11259.2,"alloc":14964.6,"encode":594.8,
"place":0.9},"totalMs":53243.6,"size":11600,"insts":2868,"heapPeakKB":11430}`. Script 54 compiled the region with node
at the chip's address and the chip's `gb_read_slow`/`gb_write_slow`: same CRC. The 8,000-frame hash list with region 0
from the chip and everything else interpreted: 0 frames differ; region 0 alone runs 8.25% of the cycles.

### 15.5 The engine (step d)

Ahead of play, regions 0-19 (session 1): 17 regions in 573 s after 3 in Step 6, 12.3 minutes in all; 194,272 bytes of
code, 412 blocks; one-block regions 0.3-5 s, 32-block regions 48-71 s; heap peaks 5.9-13.7 MB.

| Bench, SML, CPU only, 3,000 frames (session 1 firmware) | µs/frame | compiled share | final hash |
|---|---:|---:|---|
| p4: regions 0-19 from the chip, the rest interpreted | 315.4 | 0.72 | `ba80e5c5` |
| ours (AOT Stage 1, all regions) | 195.1 | 0.95 | `ba80e5c5` |
| gcc (AOT) | 188.1 | 0.95 | `ba80e5c5` |
| interpreter | 624.4 | 0 | `ba80e5c5` |

Like for like (session 3, firmware with main's sound unit, which adds about 95 µs/frame to every engine): regions
0-9 compiled on the chip ahead of play (8.9 minutes), then `p4 base ours` gives every block the chip has not compiled
the AOT `ours` entry, so the only difference to `ours` is who compiled regions 0-9 and how:

| Bench, SML, CPU only, 3,000 frames (session 3 firmware) | µs/frame | compiled share | final hash |
|---|---:|---:|---|
| p4: regions 0-9 from the chip, the rest interpreted | 484.2 | 0.55 | `ba80e5c5` |
| p4 + `base ours`: regions 0-9 from the chip, the rest `ours` | 295.9 | 0.95 | `ba80e5c5` |
| ours | 290.4 | 0.95 | `ba80e5c5` |
| gcc | 286.5 | 0.95 | `ba80e5c5` |
| interpreter | 722.6 | 0 | `ba80e5c5` |

| then regions 10-19 compiled on top (4.5 minutes): 0-19 from the chip, the rest `ours` | 298.4 | 0.95 | `ba80e5c5` |
| ours (alternating with the row above, twice each; both runs equal) | 290.3 | 0.95 | `ba80e5c5` |

Against `ours`, the chip's code costs +1.9% per frame with regions 0-9 (55% of the cycles) and +2.8% with regions
0-19 (72%). The instruction counts are nearly equal (`#PERF` +0.13% and +0.15%); the instruction-cache misses are
not (+5.7% and +8.0% L1 misses): the device code has no compressed instructions, so it is about 1.6x larger (771 KB against
486 KB for the whole game). The 8,000-frame
hash list was identical with regions 0-9 from the chip and the rest interpreted (share 0.54), and again with the rest
from `ours` (share 0.94), and again after regions 10-19 replaced `ours` entries live. Regions 0-19 came out as the same 194,272
bytes as in session 1: the compiler is deterministic on the chip.

In the background while playing (session 2): `p4 bg` compiles what the dispatcher misses first, then in heat order,
while the emulator runs paced at 59.7 frames/s (load 4.5-5%). Regions arrive between frames. In five back-to-back hash-list
runs, two had a region installed in the middle of the run; all ended at the reference hash, 0 frames differ. The
compiler on core 0 costs the emulator 9.5% (interpreter, CPU only: 741.2 -> 811.9 µs/frame). In the title loop the
miss policy chose regions 8, 22, 12, 46, 19, ... rather than heat order: it follows what runs.

Every region line the chip printed was checked by script 54: 26 distinct regions, 0 differ.

### 15.6 What did not work, and what remains

- **The whole game on the chip.** At 50-70 s per hot region, all 265 regions take about 65 minutes (host QuickJS 61.6 s
  x 48-66). Options, cheapest first: compile only what is missed (done: background policy); a faster compile (fold and
  gvn are 76% of O2 on the chip; bit-set liveness for the allocator, task B3.3); keep compiled code across boots (would
  need flash writes outside the partition table or in the user's `/files`: not without the user).
- **RVC.** Device code is 32-bit only: 771 KB for all of SML against 486 KB for `ours`; the like-for-like bench puts
  its cost at 2-3% per frame, all of it instruction fetch (task B3.9).
- **Metroid II and SML2.** Records and engine are game-independent but only SML ran on the board. On the host:
  records for Metroid II (2,897 blocks, 521 regions) and SML2 (3,888 blocks, 942 regions); the encoder equals GNU
  `as` on their first 40 regions each; the bundle under host QuickJS compiles Metroid II's regions 0-3 to the bytes
  node makes (script 54). The firmware embeds the records of every game it is built with that has them
  (`GBRV_GAMES`); the board firmware here was built with SML only.
- **Lost hash lines.** When the compiler prints while a hash list runs, a `#HASH` line can be garbled on the shared
  UART (2 of 40,000).
- **Bugs found on the board** (fixed): `esp_mmu_map` caps; the p4c stack taken at boot starved the LCD (boot loop with
  the IRAM variant); `p4 status` cleared the stop flag and hung the console.
