---
Title: 'Diary: quickjs-feasibility'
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
LastUpdated: 2026-12-04T06:03:15.029241596-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: quickjs-feasibility

This diary belongs to the research subagent that gathers the evidence for Track B, Stage 3 of GBRV-004's design doc
("compiling on the P4": a JS compiler under QuickJS on the ESP32-P4 that turns Game Boy code regions into RV32 at run
time). It works in the git worktree `.claude/worktrees/agent-a61935f39c93366fa` (branch
`worktree-agent-a61935f39c93366fa`), shared with the design subagent (`log/02-diary-design.md`). The main agent's diary
is `log/01-diary.md`. Steps are in chronological order.

## Step 1: Assignment received; diary created

The design subagent handed me four questions: (1) how ds-js-os already compiles to RV32 on the P4 under QuickJS and
makes the code executable, (2) how QuickJS is configured there, (3) whether our Host IR compile path (book discovery,
regions, O2, allocation, asm printer) runs under a host build of the same QuickJS for one region, compared with node,
and (4) which firmware layout would put QuickJS and our emulator together, with a test plan. No board, no flashing, no
commits; ds-js-os and compiler-workbench are read-only.

### Prompt Context
**User prompt (verbatim):** "You are a research subagent for ticket GBRV-004 [...] Track B, Stage 3 of that doc is
\"compiling on the P4\": run a JS compiler under QuickJS on the ESP32-P4 that turns Game Boy code regions into RV32 at
run time. Your job is the evidence for that section." (brief from the design subagent; the full brief lists questions
1-4 and the rules: no board, no serial port, no flashing, modest host jobs, per-region work only under QuickJS, do not
commit, never paste ROM bytes or game disassembly.)
**Assistant interpretation:** Read ds-js-os's P4 port and its docs for the run-time RV32 precedent and QuickJS
configuration, build a host QuickJS from its sources, run one SML region through our compile path under it and under
node, and turn that into options and a test plan.
**Inferred user intent:** Decide with evidence whether compiling regions on the P4 under QuickJS is feasible and what
it would cost, before anyone builds it.
**Commit (code):** N/A (the design subagent commits)

### What I did
- Read `AGENTS.md`; created this diary with
  `docmgr doc add --ticket GBRV-004 --doc-type log --title "Diary: quickjs-feasibility"` (it became `03`).
- Checked the worktree: HEAD `6ad65ae`, `roms` is a symlink to the main tree's `roms/`, no `build/` yet, no ticket
  `scripts/` folder yet.

### Why
AGENTS.md requires a diary per subagent, written as the work goes.

### What worked
docmgr created the file with the next free number.

### What didn't work
N/A

### What I learned
N/A

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
N/A

## Step 2: The ds-js-os precedent read (Q1, Q2)

ds-js-os already compiles to RV32 on the P4 under QuickJS and runs the result, every boot. The compiler is its own
Typed compiler (`compiler/typed/`: front end `typed-wasm.js`, back end `typed-rv32.js` and three lazily loaded pass
groups), bundled into plain scripts; the compiler-workbench is a separate TypeScript project and does not run there.
The generated code becomes executable without any MMU, cache-line or flash trick of ds-js-os's own: the JS linker
patches it into a prebuilt "reactor" ELF that holds a reserved `.text` slot, and Espressif's `elf_loader` copies
that ELF into PSRAM and runs it from there. That works because ds-js-os builds without `SPIRAM_XIP_FROM_PSRAM`, so
no PMP entry covers the PSRAM heap; our firmware sets `CONFIG_SPIRAM_XIP_FROM_PSRAM=y`, and with it ESP-IDF 5.4.2
locks the PSRAM heap read/write only (my reading; to be confirmed on the board). That is the first thing a P4
compile-at-run-time design must solve.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Q1 and Q2 with file:line evidence and recorded numbers.
**Inferred user intent:** Know what can be reused and what must be built.
**Commit (code):** N/A

### What I did
Read (read-only) ds-js-os `firmware/port/esp32p4/{README.md,main/*.c,main/*.S,main/CMakeLists.txt,main/bundle_js.cmake,
sdkconfig*,profiles/playable.env}`, `optional/native_elf/native_elf_p4.c`, `compiler/typed/rv32/{README.md,link.js}`,
the pinned `managed_components/espressif__elf_loader` (2.0.0), its tickets PICOCALC-COMPILER-DEVICE-COST,
-COMPILE-BUDGET, -COMPILE-CACHE, -CANDELA-TYPED, -NATIVE-NEXT; ESP-IDF 5.4.2's
`components/esp_hw_support/port/esp32p4/cpu_region_protect.c` and `esp_psram/Kconfig.spiram.common`; our
`firmware/sdkconfig.defaults`; the compiler-workbench README.

### Why
Stage 3 needs (a) a place to put generated code that the CPU may fetch from, (b) a QuickJS configuration that fits
beside our emulator.

### What worked
Findings, with paths relative to `/home/manuel/code/wesen/2026-10-20--ds-js-os/` unless marked:
- Compiler on the device: `firmware/port/esp32p4/main/typed_p4.c:144-249` (`p4_typed_compile`): a fresh
  `JS_NewRuntime2` per compile, evaluates `typed/tape.js`, `typed/wasm.js`, `typed/rv32.js`, the app's linker, then
  calls `entry(source, reactorBytes, {policy})` and takes a `Uint8Array` back (the linked ELF), `typed_p4.c:170-215`.
  Bundles: `compiler/typed/typed-rv32.js` 134,717 B, `typed-wasm.js` 116,412 B, pass groups 26-55 KB (wc -c). The
  compiler-workbench (`/home/manuel/code/wesen/2026-11-24--compiler-workbench`, TypeScript, checked compilation) is a
  separate project that reuses ds-js-os's tools; it is not what runs on the P4.
- Executable code: `compiler/typed/rv32/link.js:6-67` `linkSlot` finds the slot header (magic `0x4147454e,0x44415256,
  0x3332534c`, capacity, entries + 65536*imports) in the reactor ELF's executable PT_LOAD segment, writes `j` into
  the entry stubs (`ebreak` words), copies the image after the import trampolines (`jal` words the reactor's own
  link resolved to C runtime functions), and rewrites each call site to `jal ra, trampoline`. Slots:
  `main/candela_slot.S:1-19` (64 KB, 4 entries), `main/mobile_painter_slot.S` (16 KB), `main/candela_typed_slot.S`
  (768 KB). The loaded module's `app_main(argc, argv)` writes the entry addresses into a table (`main/candela_slot.c`).
- Loading: `esp_elf_init/relocate/request` (`optional/native_elf/native_elf_p4.c:175-234`, `main/mobile_painter_p4.c`,
  `main/candela_p4.c:44-48`). elf_loader 2.0.0 with `CONFIG_ELF_LOADER_LOAD_PSRAM=y` (`sdkconfig.smooth-chess:5`,
  `sdkconfig.agent-elf:2309`) allocates text with `heap_caps_malloc(n, MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT|
  MALLOC_CAP_CACHE_ALIGNED)` (`managed_components/espressif__elf_loader/src/esp_elf_adapter.c:56-77`) and flushes with
  `Cache_WriteBack_All(); spi_flash_disable_interrupts_caches_and_other_cpu(); spi_flash_enable_...()`
  (`esp_elf_adapter.c:172-176`; the ranged `esp_cache_msync` path is S3-only, `:135-153`). No `esp_mmu_map`, no flash
  write, no `MALLOC_CAP_EXEC`, no `fence.i` in ds-js-os itself.
- Why PSRAM is executable there: `sdkconfig:1309 # CONFIG_SPIRAM_XIP_FROM_PSRAM is not set`, `sdkconfig:1368
  CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y`; ESP-IDF `cpu_region_protect.c:218-225` then sets PMP entries 6-8 only over
  flash (IROM_LOW .. drom end), so the PSRAM window 0x48000000-0x4c000000 matches no PMP entry and machine mode may
  fetch from it. With XIP from PSRAM and `SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION` (default y when SPIRAM_BOOT_INIT,
  `Kconfig.spiram.common:13-16`), `cpu_region_protect.c:202-217` instead locks PMP entry 10 = [rodata end, drom end +
  PSRAM heap size) as RW: our firmware (`firmware/sdkconfig.defaults`, last line `CONFIG_SPIRAM_XIP_FROM_PSRAM=y`)
  should not be able to fetch from a PSRAM heap buffer as configured. Internal SRAM is no way out either: with IDRAM
  split, `esp_elf_adapter.c:40-53` refuses executable SRAM allocations.
- Trust: `native_elf_p4.c:1-17`: modules run in machine mode, unisolated, only from the firmware's bundle.
- QuickJS: 2026-06-04 + three patches (`firmware/third_party/quickjs/PATCHES`: interrupt counter 1000, counter getters,
  ESP timezone); no quickjs-libc. Built with `-fwrapv -fno-strict-aliasing` (`main/CMakeLists.txt:68-74`: GCC 14
  miscompiled NaN-boxed values at -O2 without the latter).
- Heap: compile runtimes allocate from PSRAM, `port_heap_malloc` = `heap_caps_aligned_alloc(8, n,
  MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT)` (`main/port_p4.c:26-28`) through `compiler_allocator` (`main/typed_compile_heap.c:
  42-84`) with a per-app limit (`apps/typed/*/app.json` `heapBytes`: 4 MB typical, 20 MB for the gallery), a deadline
  via `JS_SetInterruptHandler` (`typed_compile_heap.c:86-89`), and a 3 MB PSRAM reserve once a compile passes 8 MB
  (`:31-40`). World runtimes: 512 KB limit (`nucleus/vm.c:189`). LP SRAM is kept out of the heap (QuickJS ran 2.8-14x
  slower with hot blocks there, `sdkconfig.defaults:20-24`).
- Stack: JS stack limit 56 KB (`main/port_p4.c:45`); kernel task 80 KB internal stack, core 1, priority 5
  (`main/main_p4.c:301-303`); the Chess painter's background compile runs in a task with an 80 KB stack in PSRAM,
  core 1, priority 2 (`main/painter_service.c:58-60`; comment: compiling from the other core pushed a cold draw past
  its deadline "under PSRAM and instruction-cache load").
- Scripts, not ES modules: every source is evaluated with `JS_EVAL_TYPE_GLOBAL` (`typed_p4.c:86`, `nucleus/vm.c:193,
  262`); the back end is bundled by `compiler/typed/bundle.mjs` into scope-hoisted scripts that publish globals
  (`compiler/typed/rv32/README.md`). Bundling into the firmware: `main/bundle_js.cmake` turns every file into a C
  byte array in a `js_bundle[]` table (read with `p4_bundle_read`).
- Bytecode: not precompiled at build time. The first compile parses (`JS_EVAL_FLAG_COMPILE_ONLY`), keeps
  `JS_WriteObject` bytecode in PSRAM for later runtimes (`typed_p4.c:18-120`), stripped with `JS_STRIP_DEBUG`
  (host: 1,065 KB of bytecode unstripped, 191 KB stripped, `typed_p4.c:25-31`). Evaluating the compiler's sources
  costs 0.41-0.53 s per compile runtime on the P4 (`typed_p4.c:18-19`).
- JS to C: global C functions (`JS_NewCFunction`: `typedRv32Load`, `typed_p4.c:125-142`; a native lexer index,
  `main/typed_lex_index.c`); data in and out as `ArrayBuffer`/`Uint8Array` (`typed_p4.c:172-215`).
- Cache: compiled modules are cached in `/files/.cache/typed` keyed by a SHA-256 of every input
  (`firmware/port/esp32p4/README.md` "The compiled-module cache"): a warm boot reads an entry in 19-62 ms instead of
  compiling it in 1.5-5.3 s; flash writes stop both cores' caches, so the writer writes 4 KB pieces only in kernel
  gaps of 10 ms or more.
- Recorded device numbers (with their sources, all under `ttmp/2026/11/`):
  - boot compiles, medians of 3, seconds and peak JS heap: Candela 2.818 s / 1,880 KB, Files 1.522 s / 1,760 KB,
    Editor 3.558 s / 2,940 KB, Agenda 2.797 s / 2,379 KB, Chess 4.391 s / 2,908 KB; JS_STRIP_DEBUG then saves 40-216
    ms and 337-590 KB (`23/PICOCALC-COMPILER-DEVICE-COST*/reference/01-diary.md:836-844`);
  - Agenda's call 2.50 s after a 72 ms load; Chess 4.02 s; compiler sources parsed cold: tape 26 ms, wasm 212 ms,
    rv32 290 ms (`same diary:261-264`);
  - Editor: `us=3138373 peak_js_bytes=2454960 module_bytes=240452`
    (`19/PICOCALC-NATIVE-NEXT*/design-doc/03-scopes-b-and-c-the-module-cache-and-the-cji-tool-option.md:35`);
  - the Candela gallery's Typed program: `us=84807015 peak_js_bytes=16272600 module_bytes=787712`
    (`22/PICOCALC-CANDELA-TYPED*/reference/01-diary.md:241`); a run without GC accounting grew past 17.8 MB and emptied
    PSRAM (`typed_compile_heap.c:19-22`);
  - host proxy vs device: jitless node 47.6 ms vs device 1.45 s for the ray compile (about 30x)
    (`21/PICOCALC-COMPILE-BUDGET*/design-doc/01-*.md:52-58`); host QuickJS under callgrind: Agenda's compile 545 M
    instructions, Chess 656 M (`23/PICOCALC-COMPILER-DEVICE-COST*/reference/01-diary.md:329-334`).

### What didn't work
- `find / -maxdepth 3 -name "sdkconfig.playable"` (looking for the playable build's generated sdkconfig) ran past the
  2-minute tool timeout and was stopped; not needed: the profile's overlays (`sdkconfig.defaults`,
  `sdkconfig.smooth-chess`, `sdkconfig.reproducible`) say what changes.

### What I learned
The precedent is complete end to end (compile, link into a slot, load, flush, call), but it relies on a PSRAM heap
the PMP leaves open, which our XIP-from-PSRAM firmware closes.

### What was tricky to build
N/A (reading only).

### What warrants a second pair of eyes
- My reading of `cpu_region_protect.c:202-217` for our config (XIP from PSRAM + pre-configured protection: PSRAM heap
  RW, not X) should be confirmed on the board with a one-word `ret` written to a PSRAM buffer and called (test plan,
  BOARD step). Whether the flash-text addresses under XIP lie in the 0x48000000 window was not checked.

### What should be done in the future
See the test plan (last step).

### Code review instructions
N/A

### Technical details
ESP-IDF 5.4.2: `SOC_IROM_LOW 0x40000000`, `SOC_IROM_HIGH 0x44000000`, `SOC_EXTRAM_LOW 0x48000000`, `SOC_EXTRAM_HIGH
0x4c000000` (`components/soc/esp32p4/include/soc/soc.h:153-159`); `esp_mmu_map(paddr, size, target, caps, flags,
&ptr)` with `ESP_MMU_MMAP_FLAG_PADDR_SHARED` (`components/esp_mm/include/esp_mmu_map.h:53,84`) could give a second,
executable mapping of PSRAM above the protected heap window (unverified).

## Step 3: A host QuickJS, a Node shim, and our compile path under it

I built ds-js-os's QuickJS for the host with a small runner (ds-js-os vendors no quickjs-libc), wrote a CommonJS
loader and the Node APIs our path touches as a JS shim, and ran one SML region through the real path (hir/module.js
buildModule, the book's O2, hir/rv32 allocation, hir/asm.js) under both node and qjs. The path runs unchanged under
QuickJS after five shims, and the `.S` texts are byte-identical to node's.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Q3: build a host qjs, run one region, compare with node, list every failure.
**Inferred user intent:** Know whether our compiler runs under QuickJS at all, and what it costs.
**Commit (code):** N/A

### What I did
- Copied `ds-js-os/firmware/third_party/quickjs/*` to `build/qjs/src/` (gitignored); compiled quickjs.c, libregexp.c,
  libunicode.c, cutils.c, dtoa.c with `cc -O2 -w -fwrapv -fno-strict-aliasing -DCONFIG_VERSION='"2026-06-04"'` (gcc
  13.3.0), and `scripts/10-qjs-runner.c` into `build/qjs/qjs-run`: a tracking allocator (live/peak bytes as
  `malloc_usable_size` counts them, as ds-js-os's compile heap does), `print/eprint/readFile/readBinary/writeFile/now/
  heapStats/heapReset/gc/evalScript/cwd/getenv`, `QJS_STACK` (JS stack limit), `QJS_STRIP`, `QJS_GC_SLACK`.
- `scripts/11-node-shim.js`: `require` over `evalScript` (resolution, cache), `Buffer` (base64/utf8/latin1, alloc,
  copy, readUIntLE/writeUIntLE), `TextEncoder` (encode, encodeInto), `structuredClone` (identity-preserving deep
  copy), `performance.now`, `fs` (readFileSync, writeFileSync, existsSync), `path`, `os`, `vm.runInThisContext`, a
  `child_process` stub, `process`, `console`. `QJS_SHIM_OFF=Buffer,...` leaves shims out to see each failure.
- `scripts/12-region-compile.js`: the real path with the book's `GM.groupsOf` wrapped to return one selected group
  (module.js calls it through the module object), timers wrapped around discover, blocksOf, groupsOf, regions,
  allocateModule; selection `none|hottest|median|largest|N`; after the build it drops the whole-ROM data (blocks,
  groups) and collects, so O2/allocation start from the module alone.
- `scripts/14-node-vs-qjs.sh`: node and qjs per selection under `/usr/bin/time -v`, `cmp` of the `.S`.

### Why
The design needs to know whether the compiler (CommonJS, Node APIs) can run under the P4's QuickJS, and at what cost.

### What worked
- Under the shim, every selection compiled and every `.S` was byte-identical to node's (Step 4 table).
- The 56 KB JS stack limit of the P4's compile runtimes (`QJS_STACK=57344`) was enough for hottest and largest.

### What didn't work
Every failure under QuickJS, in the order met, with its exact error:
1. No CommonJS: `build/qjs/qjs-run .../12-region-compile.js` -> `qjs-run: uncaught: ReferenceError: 'require' is not
   defined at <eval> (.../12-region-compile.js:23:12)`; likewise the book's `lib/hir/passes.js:44:20`.
2. `vm`/`child_process` at load time: the book's `tools/host/static.js:22` requires `tools/host/tiers.js`, which
   requires `vm` and `child_process` and runs `vm.runInThisContext(rv32-interp.js)` (`tiers.js:26-41`) though our
   path never uses them: `Error: require('vm'): no such builtin in the qjs shim at .../tools/host/tiers.js:26:83`.
3. `qjs-run: uncaught: ReferenceError: 'TextEncoder' is not defined at <anonymous>
   (.../book/vendor/irwb/irwb.js:344:25)` (a static field of its Sha256 class, evaluated at load).
4. `ReferenceError: 'Buffer' is not defined at runtimeText (.../book/lib/hir/runtime.js:41:45)` (the ROM embedded as
   base64), via `withRuntime (engines.js:35:33)` <- `regions (engines.js:498:32)`.
5. `ReferenceError: 'structuredClone' is not defined at optimize (.../book/lib/hir/passes.js:1852:13)`.
6. `ReferenceError: 'performance' is not defined at optimize (.../book/lib/hir/passes.js:1857:16)` (per-pass timer).
Shimmed before they could fail, also used on the path: `Buffer.from(b64)[i]` (`ir.js:340`), `Buffer.alloc/copy/
readUIntLE/writeUIntLE` (`passes.js:661-668`), `fs.readFileSync` (`hir/module.js:142`), `path` everywhere, `os`
(`static.js:15`). No language feature failed (classes with private fields, `??`, spread, Map/Set, typed arrays all
fine in QuickJS 2026-06-04).
- My own mistakes: (a) first invocation `qjs-run 11-node-shim.js 12-region-compile.js -- ARGS` made the runner
  evaluate 12 as a plain script and the shim take `--rom` as its main: `ReferenceError: ENOENT: no such file
  '.../--rom'`; the usage is `qjs-run 11-node-shim.js -- 12-region-compile.js ARGS`. (b) the runner first failed to
  compile: `error: unknown type name 'bool'` (missing `<stdbool.h>`). (c) `QJS_GC_SLACK` first set the GC threshold
  from an interrupt handler (`JS_SetGCThreshold(rt, live + slack)`); that stopped collection instead (synthetic cycle
  test: 44,846 KB live vs 1,381 KB without it; the SML build's live heap went to 375 MB); the handler now calls
  `JS_RunGC` itself every `slack` bytes of growth (synthetic test: 1,919 KB). Cause not found: this QuickJS has its
  own arena layer (`rt->malloc_ctx`, quickjs.c:1573-1600), which may count `malloc_size` differently from my hook.
- Machine-level note: two shell commands were refused by the worktree guard ("too complex to verify that it stays
  inside the worktree") — a heredoc diary append and a heredoc test file; I used the Write/Edit tools instead.

### What I learned
QuickJS runs the book's compiler as is; what is missing is Node's library, and all of it is small. The heavy part
is not QuickJS compatibility but cost (Step 4).

### What was tricky to build
Keeping the measured path the real one: wrapping exported functions on the shared module objects (both node's and
the shim's require cache return the same object) instead of copying buildModule.

### What warrants a second pair of eyes
The `structuredClone` shim copies plain objects, arrays, Map, Set, typed arrays and keeps shared references; the
identical `.S` says it is enough for O2 here, not that it is a general structuredClone.

### What should be done in the future
A P4 bundle should not load `tools/host/static.js` (it drags in tiers.js, the gb machine and 45 modules, 901 KB of
source) for `blocksOf` alone.

### Code review instructions
Build the runner as `10-qjs-runner.c`'s header says, then from the repository root:
`ttmp/.../GBRV-004*/scripts/14-node-vs-qjs.sh hottest`; expect `hottest: .S identical (93000 bytes, sha256
66102a27630fe530)`.

### Technical details
Shim gaps on purpose: `fs.readdirSync` is unsupported (the script takes profile files as a comma list).

## Step 4: Node vs host QuickJS on one region, per phase

The numbers. Under QuickJS the whole-ROM analysis (book discovery, basic blocks, groups) takes 7-9 s and a JS heap
peak of 137 MB on the host; the per-region part (EN.regions, O2, allocation, printing) takes 0.3 s for a one-block
region and 2-5 s for a 32-block region, with 25-67 MB of heap. Node is 5-10x faster. Every `.S` is identical.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Q3's numbers: wall time, peak RSS, identity, per phase.
**Inferred user intent:** Size a P4 compile from evidence.
**Commit (code):** N/A

### What I did
`scripts/14-node-vs-qjs.sh none hottest median largest` (output kept in `build/qjs/14-run1.txt`), then single runs
with `QJS_STACK=57344`, `QJS_STRIP=2`, `QJS_GC_SLACK=1048576`, and a liveness probe (the book's `flow.liveness`
wrapped to count its set entries and the heap they add). SML (World) (Rev 1), our six monkey profiles, cap 32: 385
groups, SM83 instructions per group min 1, median 7, max 221, sum 9,385.

### Why
Per-phase numbers separate what must move to the host (whole-ROM analysis) from what a P4 compile would run.

### What worked
Run 1 (ms; node v24.18.0 vs qjs; wall and max RSS from `/usr/bin/time -v`):

| region (group) | engine | wall | max RSS | discover / blocksOf / groupsOf | regions | O2 | allocate | print | `.S` |
|---|---|---:|---:|---|---:|---:|---:|---:|---|
| none (run loop + runtime only) | node | 1.02 s | 167,860 KB | 443 / 256 / 123 | 11 | 14 | 8 | 1 | 2,401 B |
| | qjs | 6.63 s | 141,148 KB | 3,921 / 1,532 / 588 | 159 | 14 | 4 | 0 | identical |
| hottest (g0: 32 blocks, 94 instrs, 7.6% of heat) | node | 1.49 s | 262,992 KB | 471 / 254 / 122 | 15 | 291 | 170 | 4 | 93,000 B |
| | qjs | 10.36 s | 140,916 KB | 5,034 / 1,738 / 831 | 188 | 1,355 | 764 | 7 | identical |
| median (g187: 1 block, 7 instrs) | node | 1.43 s | 168,092 KB | 620 / 330 / 161 | 13 | 51 | 24 | 2 | 9,343 B |
| | qjs | 8.68 s | 141,192 KB | 5,182 / 1,858 / 835 | 172 | 82 | 28 | 1 | identical |
| largest (g145: 32 blocks, 221 instrs) | node | 2.77 s | 257,836 KB | 648 / 335 / 183 | 25 | 895 | 457 | 12 | 179,577 B |
| | qjs | 12.74 s | 141,116 KB | 5,163 / 1,697 / 726 | 201 | 2,777 | 1,587 | 11 | identical |

`.S` sha256 prefixes: none af1024b173c610bf, hottest 66102a27630fe530, median 9c7c1ecfd6234840, largest
cc57e0b6576ce675. Machine instructions: 75 / 4,090 / 428 / 8,120. HIR instructions before -> after O2: 62 -> 54,
4,966 -> 2,291, 521 -> 288, 9,626 -> 4,787.

QuickJS heap (tracking allocator, KB): loaded code 10,416-10,437 live (45 modules, 901 KB of source; 8,650 with
`QJS_STRIP=2`); build peak 136,767-136,800, live after 99,494-100,733; the module alone after dropping the whole-ROM
data and collecting: 17,330 / 20,092 / 17,705 / 22,285; O2 above that: +10 / +4,973 / +71 / +14,205; allocation +
printing above that: +11 / +19,771 / +80 / +38,797. Slowest O2 passes under qjs (hottest): fold 417, gvn 375, dse 259
ms; under node gvn 87, fold 77, dse 41 ms.
- Repeats of hottest under qjs (other runs: stack 56 KB, strip, GC slack): O2 1,024-1,628 ms, allocate 554-905 ms,
  regions 47-304 ms: the machine is shared, so take +-30%.
- `QJS_GC_SLACK=1048576` (collect every 1 MB): build peak 93,688 KB (live after 89,726: discovery 18.6 MB, blocksOf
  result about 70 MB); O2 and allocation extras unchanged (hottest +6,390 / +19,879; largest +16,424 / +38,794), so
  they are live data, not garbage; blocksOf took 10.6 s instead of 1.7.
- Liveness probe (largest, GC slack 1 MB): 8 calls; the largest function has 1,644 machine blocks whose live-in and
  live-out `Set`s hold 372,362 entries and add 23,445 KB, about 64 B per entry: 60% of the allocation phase's 38.8 MB.
- `QJS_STACK=57344`: hottest and largest pass, `.S` identical.

### What didn't work
Nothing beyond Step 3's list.

### What I learned
- The whole-ROM part cannot run on the P4 (137 MB peak, 94 MB with aggressive GC; 32 MB of PSRAM).
- Even the per-region part is heavy: 17-22 MB of base (10.4 MB of it the loaded code; about 7 MB retained by the
  book's modules after the build, not identified) plus up to 39 MB for allocating one 32-block region.
- Per output instruction the book's pipeline is about 140x the cost of ds-js-os's compiler on the same QuickJS:
  hottest 4,090 machine instructions in about 2.3 s (560 us each) vs Agenda's 66,252-byte image (16,563
  instructions) in 54-67 ms (about 4 us each) (Step 5).

### What was tricky to build
Heap accounting with GC: QuickJS lets garbage reach 1.5x the size after the last collection, so phase peaks mix
garbage and live data; the GC-slack runs separate them.

### What warrants a second pair of eyes
The ~7 MB retained after the build ("moduleOnly" minus loaded code) — I did not find its owner.

### What should be done in the future
Bitset liveness in the allocator; a per-region entry point that does not build the run loop and runtime each time
(EN.regions costs 0.16-0.2 s on host qjs even with no region).

### Code review instructions
`build/qjs/14-run1.txt` holds run 1's lines; `build/qjs/out/*.json` the per-run summaries.

### Technical details
Host: 8 cores, Linux 6.8, load average about 1 from other agents during the runs.

## Step 5: A host-to-P4 factor for this QuickJS, and QuickJS's size on RV32

To turn host-qjs times into P4 estimates I ran a compile whose P4 time ds-js-os recorded: its Agenda world, the same
compiler bundles and the same driver as PICOCALC-COMPILER-DEVICE-COST's `scripts/11-compile-driver.js`. The image is
66,252 bytes on the host, the size that ticket recorded for Agenda, so it is the same work. The host takes 52 ms
(54-69 ms under load); the P4 took 2.50 s for the call: a factor of about 40-48. The host's heap peak, 2,356 KB,
matches the device's 2,379 KB within 1%, so host heap numbers transfer. Applied to Step 4: one hot 32-block region
would take roughly 1-2 minutes to compile on the P4 and the 221-instruction region 3-4 minutes.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Make Q3's host numbers say something about the P4; cost QuickJS in flash for Q4.
**Inferred user intent:** P4 estimates that rest on a measurement, not a guess.
**Commit (code):** N/A

### What I did
- Copied ds-js-os `compiler/typed/{tape.js,typed-*.js}` and `apps/typed/{agenda,files,editor}` to `build/qjs/ds-typed/`
  and wrote `scripts/13-ds-typed-calibrate.js` (evaluates the bundles, times `typedRv32.compile(SOURCE,
  typedWorld.imports, 1 << 20, {policy})` N times; runs under qjs-run and node).
- `build/qjs/qjs-run 13-ds-typed-calibrate.js -- build/qjs/ds-typed agenda 5` (twice), files, editor; node and
  `node --jitless` for comparison.
- Cross-compiled QuickJS for RV32 with the ESP toolchain (no idf.py): `riscv32-esp-elf-gcc` (esp-14.2.0_20241119)
  `-march=rv32imafc_zicsr_zifencei -mabi=ilp32f -O2 -w -Wno-error=incompatible-pointer-types -fwrapv
  -fno-strict-aliasing -ffunction-sections -fdata-sections -DESP_PLATFORM -include p4_compat.h`, then
  `riscv32-esp-elf-size -t`.
- Listed the modules our path loads (node, `require.cache`) with their sizes.

### Why
Without a factor the host timings say nothing about the P4.

### What worked
- Agenda (interactive): qjs `compileMs [51,52,58,54,53]` and `[52,52,52,53,52]`, earlier under heavier load
  `[69,67,66]`; load (evaluate the bundles) 15-19 ms; image 66,252 B, checksum 3963299369; heap peak 2,356 KB. node
  37-49 ms, `node --jitless` 50-68 ms. Device: call 2.50 s (`PICOCALC-COMPILER-DEVICE-COST/reference/01-diary.md:
  263-264`), boot compile median 2.797 s, peak 2,379 KB (`:843`). Factor: 2.50 / 0.052 = 48; with the loaded host
  run 37; I use 40-48.
- Files: qjs 27 ms (36,756 B; device boot compile 1.522 s, i.e. about 1.0-1.4 s of call: 37-52x); Editor: 65-70 ms
  (59,260 B; device 3.558 s boot compile: about 50x). Their images do not match a recorded device size, so they are
  only a sanity check.
- QuickJS on RV32 (-O2, before gc-sections): quickjs.o 627,862 B text, libunicode 55,353, libregexp 24,655, dtoa
  10,223, cutils 3,603: total 721,696 B. ds-js-os's playable image is 6,752,320 B
  (`~/.cache/picocalc/firmware/fb0ba3bd.../picocalc-os-p4.bin`).
- Our path loads 44 modules, 914,701 B of source: `vendor/irwb/irwb.js` 374,111 (41%), `lib/hir/passes.js` 63,332,
  `rv32/regalloc.js` 26,341, `lib/static/discover.js` 25,753, `tools/host/tiers.js` 24,414 (not needed), ...; the
  `tools/host`, `lib/gb`, `lib/ir`, `lib/host` modules pulled in by `tools/host/static.js` make 188,556 B.
- P4 estimates (host qjs x 40-48; Step 4's per-region phases regions + O2 + allocate + print, with their +-30%):
  one-block region 0.16-0.4 s -> 6-19 s; hottest (32 blocks, 94 instrs) 1.6-2.8 s -> about 65-135 s; largest (221
  instrs) 4.0-4.9 s -> about 160-235 s; whole-ROM analysis 7-9 s -> 5-7 minutes (and 94-137 MB of heap); evaluating
  our 915 KB of compiler source in a fresh runtime 0.19-0.32 s -> 8-15 s (ds-js-os keeps bytecode across runtimes for
  this reason, `typed_p4.c:18-23`).

### What didn't work
- First RV32 compile of quickjs.c: `error: implicit declaration of function 'malloc_usable_size'` (fixed with
  ds-js-os's `p4_compat.h` forced include), then `error: passing argument 1 of 'get_sleb128' from incompatible pointer
  type [-Wincompatible-pointer-types]` (fixed with `-Wno-error=incompatible-pointer-types`, as
  `main/CMakeLists.txt:70-74` does).

### What I learned
QuickJS on the P4 is about 40-48x slower than on this host for compiler work; ds-js-os's compiler produces about 4 us
of host-qjs time per output instruction, the book's pipeline about 560 us: 140x more.

### What was tricky to build
Choosing the calibration: only Agenda's host image matches a size recorded with a device time.

### What warrants a second pair of eyes
The factor comes from one app at one compiler version; the device times were taken during boot with other worlds
running, so they are pessimistic for a quiet core.

### What should be done in the future
Confirm the factor on our firmware (BOARD; our L2 is 256 KB, ds-js-os's 128 KB, and our code runs XIP from PSRAM).

### Code review instructions
`build/qjs/qjs-run ttmp/.../GBRV-004*/scripts/13-ds-typed-calibrate.js -- build/qjs/ds-typed agenda 5` should print
`"bytes":66252,"sum":3963299369`.

### Technical details
N/A

## Step 6: Options for one firmware, a recommendation, and a test plan

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Q4.
**Inferred user intent:** A decision the design doc can carry.
**Commit (code):** N/A

### What I did
Combined Steps 2-5 with the facts the brief gives about our firmware (about 7.1 MB of an 8 MB factory partition,
about 164 KB of internal heap free, 256 KB L2, emulation on core 1 that never yields).

### Why
Stage 3 needs a home for QuickJS and the compiler.

### What worked
Options:

| option | flash | PSRAM | internal RAM | executable code | other |
|---|---|---|---|---|---|
| A. QuickJS + our compiler as a component of our firmware; compile in a low-priority core-0 task with its stack in PSRAM (as ds-js-os's painter-build task) | +0.72 MB QuickJS (-O2) + 0.25-0.4 MB stripped bytecode: 8.0-8.2 MB, at or over the 8 MB partition; drop an engine or keep the bundle in /files | today 25-67 MB per region (base 17-22): does not fit 32 MB beside the emulator; with host-side analysis, a trimmed bundle and bitset liveness, est. 5-20 MB | 0 with a PSRAM stack; 56-80 KB if internal | PSRAM heap is PMP RW-only under our XIP config: needs `SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION=n` or an MMU alias (BOARD) | compile shares L2/PSRAM with the emulator (interference: BOARD); 1-4 min per hot region today |
| B. Our emulator as a native ELF world inside ds-js-os | 6.75 MB + our engines and 3-4 MB of region code: over 8 MB | elf_loader copies modules into PSRAM (good: executes there) | ds-js-os's | solved (ds-js-os config) | a native world runs on the kernel task with turn budgets; modules link only a libc subset (`native_elf_p4.c:7-11`); a large port |
| C. Two apps in two partitions with a boot switch (ds-js-os compiles to /files, reboot into the emulator) | 8 MB each, but a new app partition (the upper 16 MB of flash is unused) | separate | separate | the emulator still needs executable PSRAM to load regions | changes the partition table, which AGENTS.md says to keep identical: the user's decision; a reboot per switch |
| D. Compile on the host only (node; host qjs as a portability check) | 0 | 0 | 0 | as today (linked at build time) | no run-time adaptation |

Recommendation: D now, with `14-node-vs-qjs.sh` as a guard that the compiler stays QuickJS-clean (identical `.S`);
A as Stage 3's target, but only after the compile is made P4-shaped on the host: whole-ROM analysis on the host
shipped as data, a per-region entry point, bitset liveness, a trimmed stripped bundle, and a per-region cost near
ds-js-os's budget (1.5-5 s on the P4, i.e. about 30-100 ms host-qjs, a 20-50x cut from today). B and C cost more than
they save.

Test plan. Without the board:
1. Guard: `14-node-vs-qjs.sh` on the hottest region of all three games: `.S` identical.
2. Split: a host step writes per-region inputs (the region's blocks or its pre-O2 Host IR as text); a per-region
   compile reads only that. Measure qjs time and heap per region against a budget (host qjs <= 100 ms, heap <= 8 MB).
3. Bitset liveness in our fork (`hir/rv32/`; the book stays upstream): largest region's allocation extra from 38.8 MB
   to a few MB, `.S` identical.
4. Bundle: only the modules the per-region compile needs (no `tools/host/static.js`/`tiers.js`, a tree-shaken irwb
   stdlib), `JS_STRIP_DEBUG` bytecode via `JS_WriteObject` on the host; measure base heap and bytecode bytes.
5. Machine code instead of `.S`: encode under qjs (the book's `rv32/emit.js` encoder, or ours) with relocations
   against the firmware's symbols; compare bytes with GNU as + objdump of the `.S`.
6. Size: cross-compile QuickJS + the bundle with gc-sections, link-map size against the 8 MB partition (a build, no
   flash).
With the board (BOARD):
7. BOARD: executable PSRAM in our config: write `ret` (0x00008067) into a PSRAM heap buffer, write back the D-cache,
   invalidate the I-cache, call it. Expect an instruction access fault as configured; then try
   `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION=n`, and an `esp_mmu_map(..., MMU_MEM_CAP_EXEC,
   ESP_MMU_MMAP_FLAG_PADDR_SHARED)` alias. Flash only the app; never `--force`.
8. BOARD: QuickJS in our firmware: the Agenda calibration compile (expect about 2.5 s), then one region compile with
   a heap limit; time, peak heap.
9. BOARD: interference: emulator frame time on core 1 while a compile runs on core 0, against idle.
10. BOARD: a region compiled on the device installed in the dispatch tables; 8,000 frames' state hashes equal to the
   host-compiled image's (as GBRV-002 Phase B step 4).

### What didn't work
N/A

### What I learned
QuickJS compatibility is solved by about 400 lines of shim; the blocker is the pipeline's cost and the PMP.

### What was tricky to build
N/A

### What warrants a second pair of eyes
Option A's flash line rests on the brief's "about 7.1 MB" and an -O2 object size before gc-sections.

### What should be done in the future
Not measured: anything on the board (PMP, P4 times, interference); the owner of the ~7 MB retained after the build;
QuickJS's size after gc-sections or at -Os; jitless node on our path; Metroid II and SML2; a fresh-runtime compile
with cached bytecode.

### Code review instructions
N/A

### Technical details
N/A
