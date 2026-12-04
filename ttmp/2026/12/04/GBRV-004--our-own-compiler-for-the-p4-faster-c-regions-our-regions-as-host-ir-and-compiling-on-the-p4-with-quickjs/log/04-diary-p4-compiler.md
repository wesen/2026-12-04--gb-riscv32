---
Title: 'Diary: p4-compiler'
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
RelatedFiles:
    - Path: repo://firmware/main/p4jit.c
      Note: Stage 3 firmware side
    - Path: repo://hir/p4/device.js
      Note: compiler driver on the chip
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T12:26:11.66437835-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: p4-compiler

This diary belongs to the subagent that builds GBRV-004 Track B **Stage 3**: our own compiler running on the ESP32-P4
under QuickJS, compiling Game Boy regions to RV32 at run time and executing them. It works in the git worktree
`.claude/worktrees/agent-a82d0f832c2bb2eb4` (branch `worktree-agent-a82d0f832c2bb2eb4`). The main agent's diary is
`log/01-diary.md`; the Stage 2 agent works in parallel and writes design doc 02. My design doc is
`design-doc/03-...`; my scripts are GBRV-004 `scripts/50-69`. Steps are in chronological order.

## Step 1: Assignment received; worktree set up; diary created

The main agent delegated Stage 3 to me: a design doc (numbered 03) for interns, then four verified implementation
steps: (a) a hand-written RV32 function placed in executable memory at run time and called; (b) QuickJS in our
firmware running a JS file from flash, with its speed measured; (c) one SML region compiled on the P4 by our pipeline
under QuickJS, placed and compared with the AOT version; (d) an on-device engine that compiles SML's regions on the P4
and runs the game with them, with identical frame hashes, compile time and µs per frame.

### Prompt Context
**User prompt (verbatim):** "Do the other stages, use subagents when appropriate. diary, docmgr, design doc, as
usual." Earlier, as quoted by the main agent: "for compiing on the P4, it has quickjs on the p4, it's worth a try
(ultimately)" and "I do want a P4 compiler just for the sake of it anyway."
**Assistant interpretation:** Build Stage 3 of GBRV-004 §7.4 end to end on the board, step by step, each step verified,
with a design doc first and a results section at the end; record infeasibility with evidence instead of forcing it.
**Inferred user intent:** A compiler that runs on the P4 itself, for its own sake: see how far QuickJS on the chip can
go in compiling and running Game Boy code, with the same correctness bar as the AOT engines.
**Commit (code):** N/A

### What I did
- Read `AGENTS.md` (diary rule, repository rules, hardware rules, "Sharing the board between agents": take
  `tools/board-lock.sh acquire stage3` before any serial or flash use, sessions of at most about 30 minutes, flash my
  own firmware at the start of each session).
- The worktree branch was at `baf44c6` (GBRV-001 era); fast-forwarded it to `main` (`220b0dc`) with
  `git merge --ff-only main` (clean tree, no commits of mine).
- `ln -s /home/manuel/code/wesen/2026-12-04--gb-riscv32/roms roms`; copied `build/games/{sml,sml2,metroid2}/prof` and
  `build/hir/ref` from the main tree into this worktree's `build/`.
- Read GBRV-004 design doc §7 (Track B, especially §7.4 Stage 3) and §13 (results), diary log/03
  (quickjs-feasibility), `hir/ours/{build,module,asm}.js`, `hir/rv32/index.js`, `recomp/{discover,regions}.js`,
  `runtime/gb.h`, `runtime/gb_run.c`, `firmware/main/{app_main.c,CMakeLists.txt}`, `firmware/sdkconfig.defaults`,
  `tools/{fw-build.sh,board-lock.sh,gbrv.py}`, GBRV-002 `scripts/24-board-hash-list.py`, GBRV-004
  `scripts/28-ours-firmware-prep.sh`.
- `docmgr doc add --ticket GBRV-004 --doc-type log --title "Diary: p4-compiler"` created this file as `04`.

### Why
The diary rule, and the facts the design doc needs.

### What worked
- First facts for the design:
  - Our firmware's text is at `0x48000020..0x48349800` (`_instruction_reserved_*`), rodata to `0x48493b00`
    (`riscv32-esp-elf-nm build/fw/gbrv-p4.elf` of the main tree's last build): with `CONFIG_SPIRAM_XIP_FROM_PSRAM` the
    code lives in the PSRAM window. ESP-IDF 5.4.2 `cpu_region_protect.c:198-217` locks PMP entries 6-10 over
    `[0x48000000, rodata end + PSRAM heap size)` (RX for text, R for rodata, RW for the heap); every entry carries
    `PMP_L` (`cpu_region_protect.c:136`), so they bind machine mode too. An M-mode access that matches no PMP entry is
    allowed (RISC-V privileged spec), and PMA entry 13 (`:78`) makes `[SOC_IROM_LOW, SOC_PERIPHERAL_LOW)` RWX. So an
    MMU alias of PSRAM pages placed above entry 10 should be writable *and* executable: the test of step (a).
  - A block is fully described by (bank, pc, instruction count): `recomp/discover.js` `blocks()` re-decodes from the
    ROM with `recomp/sm83.js`. `R.successorsOf(b, byKey)` only needs the region's own blocks in `byKey` for what
    `regionFunction` uses (it skips successors outside the group). So per-region records are tiny and hold no ROM bytes.
  - The per-region path loads 22 modules, 674 KB of source, of which `vendor/irwb/irwb.js` is 374 KB; the path only
    uses `stdlib.{dominators,dominatorTree,dominates,depthFirst,naturalLoops,solve,setLattice,liveness}` from it.
  - The book's backend has a machine-code encoder (`lib/hir/rv32/emit.js` with `isa.js` `encode`): 32-bit
    instructions, branch relaxation, jump tables. Stage 1 stops before it (`hir/rv32/index.js` allocateModule) and
    prints `.S` instead (`hir/ours/asm.js`).
  - SML through our Stage 1 pipeline under node (main tree `build/games/sml/ours-fw/stats.json`): 1,602 blocks, 265
    regions, O2 9,060 ms, allocation and printing 2,823 ms, 180,579 machine instructions.
  - The main tree's last firmware image is 4,870,160 bytes of the 8 MB app partition.

### What didn't work
- A combined shell command (`M=...; for g in ...; do mkdir ...; cp -r $M/...; done`) was refused by the worktree guard:
  "this command names git in a form too complex to verify that it stays inside the worktree". Split into plain
  `mkdir -p` and `cp -r` commands with absolute paths.

### What I learned
The executable-memory question has a likely answer that keeps W^X for the rest of PSRAM (an alias above PMP entry 10);
it must be confirmed on the board before anything else.

### What was tricky to build
N/A

### What warrants a second pair of eyes
The claim that no PMP entry covers the PSRAM window above entry 10 rests on reading `cpu_region_protect.c`; step (a)
tests it.

### What should be done in the future
N/A

### Code review instructions
N/A

### Technical details
- ESP-IDF APIs for step (a): `esp_mmu_map(paddr, size, MMU_TARGET_PSRAM0, caps, ESP_MMU_MMAP_FLAG_PADDR_SHARED, &ptr)`,
  `esp_mmu_vaddr_to_paddr`, `esp_cache_msync(addr, size, ESP_CACHE_MSYNC_FLAG_DIR_C2M | ...TYPE_DATA)` and
  `ESP_CACHE_MSYNC_FLAG_INVALIDATE | ESP_CACHE_MSYNC_FLAG_TYPE_INST` (`esp_mm/include/esp_cache.h:25-47`).

## Step 2: The per-region path on the host: records, compile, encode; QuickJS and GNU as agree

Before writing the design I built the device's half of the compiler on the host, to put numbers in the design rather
than estimates: `hir/p4/records.js` (the whole-ROM analysis shipped as data), `hir/p4/compile.js` (one region from its
record to allocated machine functions, no Node API) and `hir/p4/encode.js` (an assembler and linker for exactly what
our backend emits). All 265 SML regions compile under node and under the host QuickJS to the same bytes, and the
encoder's bytes equal GNU `as` + `ld` of `hir/ours/asm.js`'s text for every region.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Host groundwork for steps (c) and (d), and measured per-region costs for the design doc.
**Inferred user intent:** A design built on measurements of our own pipeline, not of the Phase B one the survey used.
**Commit (code):** see Step 3

### What I did
- Vendored QuickJS 2026-06-04 (ds-js-os `firmware/third_party/quickjs/*`, with its `PATCHES` and `LICENSE`) into
  `firmware/components/quickjs/src/`; built the host runner from it:
  `cc -O2 -w -fwrapv -fno-strict-aliasing -DCONFIG_VERSION='"2026-06-04"' -c $Q/{quickjs,libregexp,libunicode,cutils,dtoa}.c`,
  then `cc -O2 ... -o build/qjs/qjs-run scripts/10-qjs-runner.c build/qjs/obj/*.o -lm -lpthread`.
- `hir/p4/records.js`: discover, blocks (max 48), `groupsOf` cap 32 as `hir/ours/build.js`; writes
  `build/games/sml/p4/regions.json` (19,198 bytes; 265 regions, 1,602 blocks; 108 one-block regions; instructions per
  region min 1, median 10, max 181). Each block is `[bank, pc, n]`: no ROM bytes.
- `hir/p4/compile.js`: `blocksOf` re-decodes with `recomp/sm83.js decode` as `discover()` does (`d.bank`, `d.key`, bank
  0 below 0x4000, `maxcyc` the sum); `compileRegion` = regionsModule (one group, `byKey` of the group alone, `split12`)
  -> `P.optimize(O2)` -> `cleanup(thread,fold,bits,sink)` -> `P.optimize(['cfg','gvn','dce'])` -> `allocateModule`.
  The layout `L` is the caller's (from `hir/ours/gbt.js` on the host, from the firmware on the P4).
- `hir/p4/encode.js`: items with sizes (li 1/2, la 2, call 2 = auipc+jalr, j 0/1, bcc 1/2), placement with branch
  relaxation, jump tables after the code, encoding with the book's `isa.js encode` through a `DataView`.
- `scripts/50-p4-region-compile.js` (node or `qjs-run 11-node-shim.js --`): per region phase times, heap peak, size,
  CRC-32 of the code at a running address. `scripts/52-encode-vs-gas.js`: prints the same allocation with
  `toAsmOurs(..., {rvc: false})`, assembles (`riscv32-esp-elf-as -march=rv32imafc_zicsr_zifencei`), links
  (`ld --no-relax` with a script placing `.text` then `.rodata` at the base and defining `gb_read_slow`/`gb_write_slow`),
  `objcopy -O binary`, and compares.
- Runs: `node scripts/50-... all` and `QJS_STACK=57344 QJS_GC_SLACK=1048576 qjs-run 11-node-shim.js -- 50-... all`
  (outputs `build/qjs/50-sml-all-{node,qjs}.txt`); `node scripts/52-... all` (`build/p4/52-sml-all.txt`).

### Why
The survey's numbers were for Phase B's path (the book's region structure, whole-module builds). Stage 3 compiles our
Stage 1 path, one region at a time, from records.

### What worked
- `52`: "265 regions, 0 differ" — the encoder is byte-identical to GNU as + ld (norvc, norelax) for all of SML.
- node vs host QuickJS: same size, address and CRC for every region (region 260's line was garbled in the combined
  log by the runner's final stderr line; rerun alone: `"crc":"759fa65f"` under both).
- Costs, all 265 regions, one at a time:

  | | node | host QuickJS |
  |---|---:|---:|
  | total | 13,502 ms | 61,590 ms |
  | per region median / p90 / max | 17.8 / 169.1 / 446.4 ms | 91.2 / 818.4 / 1,807.2 ms |
  | build / O2 / post / alloc / encode (sum) | 496 / 6,955 / 2,601 / 3,329 / 121 ms | 1,810 / 29,808 / 13,850 / 15,619 / 488 ms |
  | heap peak per region (GC every 1 MB) | | min 6,344 / median 7,298 / max 25,121 KB |
  | code, all regions | 771,340 bytes (no RVC) | same |

  Slowest under QuickJS: r123 (181 SM83 instructions) 1,807 ms and 25.1 MB, r39 1,596 ms, r22 1,465 ms. Cumulative in
  record (heat) order: first 10 regions 7.8 s, 20: 12.7 s, 40: 25.5 s, 80: 37.1 s.

### What didn't work
- `node $S/50-...` with `S=ttmp/2026/12/04/GBRV-004*/scripts`: zsh does not expand a glob in an assignment:
  `Error: Cannot find module '.../ttmp/2026/12/04/GBRV-004*/scripts/50-p4-region-compile.js'`. Fixed with
  `S=$(echo ttmp/2026/12/04/GBRV-004*)/scripts`.
- `52` first failed in ld: `riscv32-esp-elf-ld: .../build/p4/gas/link.ld:1: syntax error` (`ENTRY(0)` is not valid);
  removed it.
- Heredocs in compound commands are refused by the worktree guard ("too complex to verify that it stays inside the
  worktree"); I write files with the Write tool and append them in a separate command.

### What I learned
- Host QuickJS is 4.6x slower than node on this path. With the survey's 40-48x host-to-P4 factor: about 4 s for a median
  region, 30-40 s for a hot 32-block region, 80 s for the largest, 40-50 minutes for all of SML on the chip.
- O2 is half the time; allocation and the Stage 1 clean-ups a quarter each. Encoding is under 1%.
- The heap peak of the largest regions (25 MB) is near what PSRAM can give.

### What was tricky to build
- Matching GNU as exactly: `%lo(table+imm)` for loads from a jump table (not `imm + %lo(table)`), `li` without the
  `addi` when the low part is 0, the branch over a `jal` for out-of-range conditional branches, jumps to the next
  block omitted, tables 4-aligned right after the code.

### What warrants a second pair of eyes
- `blocksOf` relies on the claim that a `byKey` of the group alone gives `regionFunction` the same successors as the
  whole program's `byKey` (`recomp/regions.js resolve` only tests membership, and `regionFunction` skips successors
  outside the group). Device-path code has not been compared with the AOT `ours` engine's code for the same region
  (that one is built 24 regions per file); behaviour is compared on the board instead (hash lists).

### What should be done in the future
- Metroid II and SML2 records (SML2 has 32 banks: fine for the RAM program).

### Code review instructions
From the worktree root: `node hir/p4/records.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --name sml`, then
`node -e "require('fs').writeFileSync('build/games/sml/p4/layout.json', JSON.stringify(require('./hir/ours/gbt.js').layoutFor('rv32')))"`,
then `node $S/52-encode-vs-gas.js "roms/Super Mario Land (World) (Rev 1).gb" build/games/sml/p4/regions.json build/games/sml/p4/layout.json all`
(expect "265 regions, 0 differ").

### Technical details
`L` for RV32 with the default definitions: `{"a":0,...,"sp":12,"pc":14,"ime":16,...,"cyc":20,"horizon":28,"resync":32,
"if_":43336,"hram":43080,"wram":34885,"rom_bank":2104,"rmap":36,"wmap":1060,"region_blocks":107720,"ptr":4,"resync_all":1}`.

## Step 3: The design doc (03), uploaded

Wrote `design-doc/03-intern-guide-stage-3-our-compiler-on-the-p4-under-quickjs.md` and uploaded it to reMarkable.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** "Design doc first": an intern guide for Stage 3, numbered 03, uploaded to
/ai/2026/12/04/GBRV-004.
**Inferred user intent:** A document a newcomer can build and review Stage 3 from.
**Commit (code):** see the commit after this step ("GBRV-004 Stage 3: per-region compile path for the P4 ...")

### What I did
- `docmgr doc add --ticket GBRV-004 --doc-type design-doc --title "Intern guide: Stage 3, our compiler on the P4 under QuickJS"`
  created `design-doc/02-...`; renamed it to `03-...` (the Stage 2 agent writes 02).
- Content: QuickJS as a component (flags, allocator, task, the `P4` object, the bundle), the host/device split, memory
  budgets, the PMP analysis and the MMU-alias code cache, cache maintenance (write-back, ranged I-cache invalidation of
  both cores), the encoder and linking (`P4.layout()` from the firmware's own `offsetof`), the RAM program and install
  queue drained between frames, compile policies, verification, measurements, risks, plan.
- Checked the ESP-IDF facts it cites: `esp_cache_msync` (`esp_mm/esp_cache.c:85-145`: M2C invalidates via
  `cache_hal_invalidate_addr`, C2M refuses `TYPE_INST`), `cache_ll_vaddr_to_cache_level_id` (`hal/esp32p4/include/hal/
  cache_ll.h:1002-1019`: PSRAM addresses are level 2, id `CACHE_LL_ID_ALL`), `cache_ll_invalidate_addr` (`:536-557`:
  L1 I-caches of both cores by mask, L1 D, L2).
- `remarquee upload bundle .../03-...md --name "GBRV-004 Stage 3 P4 compiler under QuickJS design" --remote-dir
  "/ai/2026/12/04/GBRV-004" --toc-depth 2 --non-interactive` -> `OK: uploaded GBRV-004 Stage 3 P4 compiler under
  QuickJS design.pdf -> /ai/2026/12/04/GBRV-004`.

### Why
The assignment asks for the design first.

### What worked
Upload succeeded on the first try.

### What didn't work
N/A

### What I learned
`esp_cache_msync` cannot write back with `TYPE_INST` (C2M + INST is rejected), so code placement is two calls: C2M data
write-back, then M2C instruction invalidation (which, for PSRAM, invalidates everything at that address).

### What was tricky to build
N/A

### What warrants a second pair of eyes
§6.2 option 3 (the alias above PMP entry 10) is the design's central bet; step (a) tests it first.

### What should be done in the future
Results section (§15) after the board steps; upload under a new name.

### Code review instructions
Read §6 and §8 against `cpu_region_protect.c` and `runtime/gb_run.c`.

### Technical details
N/A

## Step 4: The Stage 3 firmware: QuickJS component, p4jit.c, the bundle, engine p4

The firmware half, built on the host before the first board session: QuickJS as an ESP-IDF component, a C module
(`firmware/main/p4jit.c`) with the code cache, the `xmem` test, the RAM program of a new engine `p4` and its install
queue, the QuickJS runtime and the `P4` object, and a `p4c` task on core 0; on the JS side the device driver
(`hir/p4/device.js`), the bundler (`hir/p4/bundle.js`, with `hir/p4/shims.js` as prelude) and a micro-benchmark
(`hir/p4/bench.js`). The bundle runs under the bare host QuickJS with a stand-in `P4` and gives the same bytes as node.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Steps (a)-(d) need one firmware with QuickJS, executable memory and an engine that runs
device-compiled regions.
**Inferred user intent:** As step 1.
**Commit (code):** see the commit after Step 6 ("GBRV-004 Stage 3: QuickJS in the firmware ...")

### What I did
- `firmware/components/quickjs/CMakeLists.txt`: the five QuickJS sources with `-w -Wno-error=incompatible-pointer-types
  -fwrapv -fno-strict-aliasing -include p4_compat.h`, `CONFIG_VERSION`; an empty component unless `-D GBRV_P4JIT=1`,
  so the normal firmware does not change size.
- `firmware/main/CMakeLists.txt`: with `GBRV_P4JIT`, adds `p4jit.c` and a generated `p4_embed.c`, and embeds
  (`EMBED_TXTFILES`) `build/p4/p4c.js`, `hir/p4/bench.js` and `build/games/GAME/p4/regions.json` per game.
- `firmware/main/p4jit.c` (design doc 03 §3, §6, §8): code cache = `heap_caps_aligned_alloc(0x10000, 2 MB, SPIRAM)`,
  `esp_mmu_vaddr_to_paddr`, `esp_cache_msync(C2M|INVALIDATE)` of the heap address, `esp_mmu_map(..., PADDR_SHARED)`;
  `cc_place` = memcpy, `esp_cache_msync(C2M|TYPE_DATA)`, `esp_cache_msync(M2C|TYPE_INST)`, `fence.i`. RAM program:
  per-bank sorted `gb_block_ent` arrays, a 512-entry pending ring under a spinlock, `p4_drain(g)` inserts and clears
  `g->lcache`. QuickJS: `JS_NewRuntime2` with an allocator over `heap_caps_aligned_alloc(8, n, SPIRAM|8BIT)` that keeps
  `malloc_size` as QuickJS's own does plus live/peak counters, memory limit = free PSRAM - 3 MB (max 24 MB), 56 KB JS
  stack limit, an interrupt handler that runs `JS_RunGC` after 2 MB of growth. `p4c` task: 80 KB stack, internal RAM,
  core 0, priority 2; console jobs through a queue, the emu task waits for each (except `p4 bg`).
- `firmware/main/app_main.c`: `engine p4` (index 5, `p4_program(cur_crc)`), `xmem`/`js`/`p4` commands, `p4_drain` before
  every frame (main loop and `run`), `p4_on_miss` from `on_miss`, `p4_set_game` in `load_game`, `p4_start` at boot.
- `hir/p4/device.js`: `init` (records, ROM CRC check, `P4.program` with per-bank capacities and a sorted
  `[bank, pc, region]` map for misses), `compileOne(k)` (compile with `verify: false`, `layoutSize`, `P4.alloc`,
  `encodeModule` at that address, `P4.place`, `P4.install` with `[bank, pc, maxcyc, entry]` per block), `run` (a list,
  or in the background: `P4.wanted()` first, then record order), `job(line)`; one `#P4 {json}` line per event.
- `hir/p4/bundle.js`: loads the entry in node, takes `require.cache` in load order, wraps each module, adds a CommonJS
  `require` over virtual repository paths and a 10-line `path`; 27 modules, 706,955 bytes of source, 715 KB bundle.
- `scripts/53-bundle-host.js` (the bundle under bare `qjs-run` with a stand-in `P4`), `54-check-p4-lines.js`
  (re-encode every `#P4` region line with node at the logged address and compare CRCs), `55-bench-host.js`,
  `56-p4-firmware-build.sh` (records, bundle, SML's gen and ours-fw, `idf.py ... -D GBRV_GAMES=sml -D GBRV_HIR_GAMES=
  -D GBRV_OURS_GAMES=sml -D GBRV_P4JIT=1` into `build/fw-p4`), `57-board-cmds.py` (console commands with a log).

### Why
One firmware for all four steps; the normal firmware unchanged unless `GBRV_P4JIT` is set.

### What worked
- `53` + `54` on the host: "# bundle evaluated in 56.0 ms, heap live 6598 KB", regions 0-5 compiled, "6 regions checked
  against node at the device's addresses ...: 0 differ".
- The firmware built on the first try: `gbrv-p4.bin binary size 0x36eed0 bytes ... 0x491130 bytes (57%) free`
  (3,600,080 bytes). Partition table sha256 `72721dc3...571d30`, identical to the main tree's `build/fw`.

### What didn't work
- The generated `p4_embed.c` first had `const char *const p4_bundle_js = p4_p4c_js;` (not a constant expression in C)
  and `\\n` written literally; rewrote the CMake to name the variables directly (caught by reading the CMake, before
  the build).
- The worktree guard refused `source ~/esp/esp-idf-5.4.2/export.sh` in a command ("runs a string through source, which
  can't be verified"); `esptool` is on the PATH (`~/.local/bin/esptool`) and `python3 -I tools/gbrv.py flash` works
  without it; builds go through script 56, which sources export.sh itself.

### What I learned
`hir/p4/bench.js` first ran a 256 KB typed-array kernel 4 times: 585 ms on the host, far too long for the chip, and its
checksum cancelled to 0; shortened to 64 KB x 2 with a multiplicative hash.

### What was tricky to build
- Keeping the dispatcher untouched: the RAM program only ever grows between frames on the emu task, so `gb_run.c` needs
  no lock; the lookup cache (which also caches misses) is cleared after each drain.
- The emu task waits for synchronous jobs; installs from such a job sit in the ring until the job ends (512 slots >
  265 regions, so it cannot fill).

### What warrants a second pair of eyes
`p4_on_miss` and `P4.wanted()` touch the per-region miss counters from both cores without a lock (hint only).

### What should be done in the future
N/A

### Code review instructions
`firmware/main/p4jit.c` top to bottom; `hir/p4/device.js compileOne`; build with
`ttmp/.../scripts/56-p4-firmware-build.sh`.

### Technical details
Console: `xmem [heap|iram]`, `js bench | js eval CODE | js gc | js gcslack N`, `p4 load | p4 compile K|A-B|all |
p4 bg [SEL] | p4 status | p4 stop | p4 cache`, `engine p4`.

## Step 5: Board session 1: executable memory (a), QuickJS on the chip (b), one region compiled on the chip (c)

Lease `tools/board-lock.sh acquire stage3` at 12:56:43. All three steps pass on the chip. (a) Generated code runs from
an MMU alias of PSRAM at 0x4a000000 with the memory protection on. (b) QuickJS runs the benchmark and the 715 KB
compiler bundle (2.4 s to evaluate). (c) Region 0 of SML compiles on the chip in 53 s to the same bytes node produces
at that address, and 8,000 frames with it are identical to the reference.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Steps (a), (b), (c) on the board.
**Inferred user intent:** As step 1.
**Commit (code):** see the commit after Step 6

### What I did
- `python3 -I tools/gbrv.py flash build/fw-p4/gbrv-p4.bin` (app only at 0x10000, no --force): "Wrote 3600080 bytes
  (1457205 compressed) at 0x00010000 in 31.5 seconds", "Hash of data verified."
- `python3 -I tools/gbrv.py reset 8` for the boot log; `scripts/57-board-cmds.py build/p4/board-a.log xmem "xmem iram"`;
  `... board-b.log "js eval ..." "js bench" x3`; `... board-c.log "p4 compile 0" "p4 cache"`; then
  `node scripts/54-check-p4-lines.js build/p4/board-c.log ...` and GBRV-002
  `scripts/24-board-hash-list.py sml p4 compiled build/hir/ref/sml-compiled.txt 8000`.

### Why
The design's central bet (§6: an alias above PMP entry 10 is RWX in machine mode) had to be tested first.

### What worked
- Boot: "p4jit: code cache ESP_OK: 2097152 bytes at 0x4a000000 (heap block 0x48390000, paddr 0x00390000)";
  "p4c task started (stack 81920 bytes, internal); internal heap free 138127". `esp_mmu_map_dump_mapped_blocks`: the
  PSRAM region's free head is 0xa000000 (the 32 MB already mapped end there), our block `0x4a000000-0x4a200000 ->
  paddr 0x390000-0x590000`. Text ends at 0x48221800, rodata at 0x48365680 in this image.
- (a) `#XMEM {"alias":"0x4a000000","paddr":"0x00390000","f1":42,"f2":16,"rewrite":43,"ret":7,"ok":1}`: f1(41) = 42;
  f2 calls `xmem_cb` in the firmware (0x4809a0b4) through `lui/addi/jalr` and returns 16; f1 rewritten after it ran
  returns 43 (the instruction caches were invalidated); placing 16 KB takes 218 us, 8 bytes 15 us.
  `xmem iram`: `heap_caps_malloc(64, MALLOC_CAP_EXEC) = 0x0` (no executable internal heap with the IDRAM split).
- (b) `#P4 {"ev":"runtime","us":4436,"heapKB":142,"limitKB":24033,"psram_freeKB":26993,"stack_left":79620}`.
  `js bench` (3 runs, the last two): calls 304.7/305.5 ms, typed 781.1/776.2, objects 1754.5/1762.6, strings
  286/284.6 (results identical to the host's: 75025, 1756364801, 9999900000, 135793). Host QuickJS, same script, three
  runs at load average ~25: calls 147/63/170, typed 378/83/134, objects 922/528/364, strings 38/50/30 ms: too noisy
  for a ratio (to be redone on a quiet host).
- (c) Bundle: `{"ev":"eval","name":"p4c.js","ok":1,"bytes":715844,"ms":2361.8,"heapKB":5517}` (host: 56 ms, 42x).
  Init (records, ROM CRC in JS, block map): 1,320.7 ms. Region 0:
  `{"k":0,"blocks":32,"insns":94,"ms":{"build":608.9,"o2":25784.1,"post":11259.2,"alloc":14964.6,"encode":594.8,
  "place":0.9},"totalMs":53243.6,"addr":"4a004080","size":11600,"insts":2868,"crc":"9bad91ac","heapPeakKB":11430}`.
  `54`: "1 regions checked against node at the device's addresses (gb_read_slow 48094fda, gb_write_slow 48095248):
  0 differ". Hash list: "sml engine=p4 mode=compiled: 8000 frames compared ..., 0 differ (22 s)", with
  `"blocks_run":10314,"compiled_share":0.0825` (region 0 alone runs 8.25% of the cycles).

### What didn't work
- First boot: `E (2051) mmap: esp_mmu_map(449): invalid caps` / "p4jit: code cache ESP_ERR_INVALID_ARG". ESP-IDF's
  `s_mem_caps_check` (`esp_mm/esp_mmu_map.c:263-273`) refuses EXEC together with WRITE or 8BIT. The caps only choose
  a virtual range (one PSRAM range on the P4 serves both buses); whether the alias executes is up to the PMP. Mapped
  it as READ|WRITE|8BIT|32BIT; rebuilt and reflashed (same session).
- `js eval print('hello from QuickJS on the P4, ' + (6*7))` failed with "SyntaxError: unexpected end of string": the
  console splits a line into at most 8 tokens and `p4_command` joins them again, so the code was cut. Not needed.
- The task watchdog printed "Task watchdog got triggered ... IDLE0 (CPU 0) ... CPU 0: p4c" every 5 s during the compile
  (warnings only; the compiler at priority 2 never lets core 0's idle task run). Fixed in Step 6.
- The keyboard controller does not answer: "W (2676) kbd: keyboard controller not answering; recovery 1" and on, from
  the first boot of this session on. The console (UART) works; nothing here needs the keyboard. To report to the user
  (a power cycle may be needed).

### What I learned
- The design's §6 holds on the chip: an alias placed above PMP entry 10 is writable and executable in machine mode,
  and W^X stays in force for the rest of PSRAM.
- The ranged cache operations of `esp_cache_msync` are enough across cores (written on core 1 in `xmem`, written on
  core 0 and run on core 1 in `p4 compile`).
- A region compile on the chip takes about 63x host QuickJS's time (53.2 s against 0.83 s for region 0, host under
  load), above the survey's 40-48x.

### What was tricky to build
N/A

### What warrants a second pair of eyes
The `us_per_frame` of hash-list runs (2,661.7) is UART-bound (a line per frame) and is not a speed measurement.

### What should be done in the future
`xmem heap` (the expected fault) was not run, to keep the session short; the PMP reading is supported by the
mapping dump and the successful alias, not by a fault.

### Code review instructions
`build/p4/board-{a,b,c}.log`, `build/p4/board-c-hash.txt` (build outputs, not committed).

### Technical details
`#P4 {"ev":"init",...,"syms":{"gb_read_slow":"48094fda","gb_write_slow":"48095248"},"L":{...}}`: the chip's layout
equals `hir/ours/gbt.js layoutFor('rv32')` field for field (54 found no difference).

## Step 6: Is the garbage collector the slow part? No

The compile took 63x host QuickJS while the micro-benchmark suggested a smaller factor, so I instrumented the forced
collections and varied the slack. The collector is not the cause: 2 collections, 0.5 s of region 0's 52.6 s.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Find out whether the compile's time on the chip can be cut cheaply before step (d).
**Inferred user intent:** As step 1.
**Commit (code):** see the commit after this step

### What I did
- `p4jit.c`: GC count and time in `on_interrupt`, `js gcslack N` (0 = QuickJS's own rule), and a `vTaskDelay(1)` every
  500 ms from the interrupt handler so core 0's idle task runs (the task watchdog). `device.js`: `gcs` and `gcMs` per
  region. Rebuilt (`56 --no-prep`), flashed, then `57 ... board-gc.log "p4 compile 0" "js gcslack 8388608" "p4 compile 1"
  "js gcslack 0" "p4 compile 5"`.
- `scripts/58-region-heat.js`: per-region share of the training heat (H lines) and the host QuickJS time of each
  prefix.

### Why
If GC dominated, a larger slack would be a cheap 2x.

### What worked
- Slack 2 MB, region 0: 52,578 ms, `"gcs":2,"gcMs":522.8`, heap peak 11,431 KB. Slack 8 MB, region 1: 62,424 ms, 0
  collections, peak 13,344 KB. QuickJS's own rule, region 5: 56,601 ms, peak 15,882 KB. Host QuickJS for the same
  regions: 842 / 1,032 / 917 ms: the ratio is 60-62x whatever the GC does.
- No watchdog warnings any more.
- `58`: share of heat for the first 1/5/10/20/30/40/60/80/100 regions: 9.6 / 32.7 / 61.9 / 79.4 / 87.2 / 92.5 / 98.3 /
  99.6 / 99.9%; 67 regions have no training heat. Host QuickJS time for the first 20/40/60: 12.7 / 25.5 / 33.9 s, so
  about 13 / 27 / 36 minutes on the chip; all 265 regions about 65 minutes.

### What didn't work
A Python heredoc that edits two files was refused by the worktree guard ("too complex to verify"); edited with the Edit
tool instead.

### What I learned
The chip is about 60x slower than host QuickJS for this workload; it is the computation, not the collector. The whole
game cannot be compiled within one 30-minute board session; the hot regions can.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
Where the 60x goes (instruction-cache misses in QuickJS's interpreter running from PSRAM, data misses on a 10 MB heap
behind a 256 KB L2) could be measured with core 0's performance counters (GBRV-003's `cal_perf` reads core 1's).

### Code review instructions
`build/p4/board-gc.log`.

### Technical details
N/A

## Step 7: Board session 1 (continued): the hot set compiled on the chip, then played (d, first part)

With the GC ruled out, I compiled SML's hottest 20 regions on the chip ahead of play (79% of the training heat), ran the
8,000-frame hash list with engine p4 (identical), and benched it against the AOT engines on the same firmware. Lease
released at 13:18:44 (session 12:56-13:18). The main agent then reported that a reset during keyboard polling wedges
the keyboard; my `tools/gbrv.py reset` at the start of this session is the likely cause of the "keyboard controller not
answering" warnings of Step 5 (the user has power-cycled since; `gbrv.py reset` now sends `hold` first).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Step (d): compile SML's regions on the chip, run the game with them, hash list, compile
time, µs per frame.
**Inferred user intent:** As step 1.
**Commit (code):** N/A (same firmware as Step 6)

### What I did
- `57 ... board-d1.log "js gcslack 2097152" "p4 compile 0-19" "p4 cache"` (regions 0, 1, 5 were compiled in Step 6 in
  the same boot, so 17 new ones).
- GBRV-002 `scripts/24-board-hash-list.py sml p4 compiled build/hir/ref/sml-compiled.txt 8000`.
- `57 ... board-d1-bench.log "renderer none" "engine p4" "mode compiled" "run 3000 100:start:5 77:500 0" "engine ours"
  "run ..." "engine gcc" "run ..." "mode interp" "run ..." "mode compiled" "renderer pie"`.
- Host, meanwhile: `valgrind --tool=callgrind` of the host QuickJS running the bundle and compiling region 0 (script
  53): 11.29 G instructions in all (bundle evaluation, init, region 0); `JS_CallInternal` 37.3% self,
  `JS_GetPropertyInternal` 4.3%, `__js_malloc` 3.5%, `js_call_c_function` 2.5% (+1.8%), `__js_free` 2.3%,
  `js_strict_eq2` 2.2%, `JS_DefineProperty` 2.0%, `js_array_iterator_next` 1.7%, `map_find_record` 1.7%.

### Why
The whole game does not fit a 30-minute session at this speed (Step 6); the hot set does, and it already runs most of
the game's cycles.

### What worked
- Compile on the chip, 17 regions in 573 s (`{"ev":"done","compiled":17,"ms":573149,"total":20,...,"bytes":194272,
  "compileMs":738981}` with the 3 of Step 6). Per region, ms: k2 19,544; k3 55,075; k4 8,390; k6 57,104; k7 48,256;
  k8 57,557; k9 53,066; k10 68,639; k11 2,794; k12 70,628; k13 1,164; k14 1,232; k15 293; k16 59,024; k17 5,086;
  k18 1,509; k19 58,019. Heap peaks 5.9-13.7 MB. `{"ev":"cache",...,"used":194740,"installed":20,"blocks":412}`.
- Hash list: "sml engine=p4 mode=compiled: 8000 frames compared ..., 0 differ (21 s)", with
  `"blocks_run":190888,"compiled_share":0.7143` — 71% of the emulated cycles ran in code compiled on the chip.
- Bench, CPU only (renderer none), 3,000 frames, same firmware, all ending at hash `ba80e5c5`:

  | engine | µs/frame | compiled share | instructions (core 1 counters) | L1 I misses |
  |---|---:|---:|---:|---:|
  | p4 (20 regions compiled on the chip, the rest interpreted) | 315.4 | 0.7185 | 231.7 M | 50.3 M |
  | ours (Stage 1, AOT, all 265 regions) | 195.1 | 0.9543 | 142.1 M | 44.5 M |
  | gcc (AOT) | 188.1 | 0.9543 | 138.1 M | 42.5 M |
  | interpreter | 624.4 | 0 | 515.9 M | 22.4 M |

### What didn't work
N/A in this step (see Step 5 for the keyboard).

### What I learned
- Device code runs: 20 regions halve the interpreter's time (624 -> 315 µs). The remaining gap to `ours` is the 28% of
  cycles still interpreted (regions 20-264), not the code: the same 20 regions run 71.8% of the cycles here.
- 10 regions of the 17 took 48-71 s each (32-block regions); one-block regions take 0.3-5 s.

### What was tricky to build
N/A

### What warrants a second pair of eyes
The bench compares engines with different compiled shares; a like-for-like comparison of device code against `ours`
needs the same regions compiled in both (next session: more regions, or a p4 program whose other regions are `ours`).

### What should be done in the future
- Merge main (GBRV-005 sound changed `gb_t`; the `ours` module must be regenerated, the p4 engine takes the layout from
  the firmware).
- Try QuickJS's interpreter loop (`JS_CallInternal`, 35.5 KB, 37% of the instructions) and its hot helpers in internal
  RAM, to cut instruction fetches from PSRAM.
- A background compile while playing (hash list during installs), and the frame time while compiling.

### Code review instructions
`build/p4/board-d1.log`, `build/p4/board-d1-hash.txt`, `build/p4/board-d1-bench.log`.

### Technical details
`#PERF` (core 1, GBRV-003's counters) of the p4 bench run: `"cyc":340651078,"ins":231705836,"l1i_m":50299536,
"l2i_m":307867,"l2d_m":419964`; of ours: `"cyc":210722424,"ins":142057993,"l2i_m":1771292,"l2d_m":1255650`.

## Step 8: Between sessions: main merged, QuickJS's hot code in internal RAM, a like-for-like bench mode

Host work while the main agent used the board. I merged main (GBRV-005 sound), rebuilt the Stage 3 firmware with
`ours` regenerated for the new `gb_t`, and built a variant with QuickJS's 36 hottest functions in internal RAM. I
checked whether skipping `optimize()`'s deep copy is worth it (no: 1.7%), and added a bench mode that compares device
code with `ours` on equal terms.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Make step (d) fit the board's 30-minute sessions: a faster compile, and a fair speed
comparison.
**Inferred user intent:** As step 1.
**Commit (code):** see the commit after Step 9

### What I did
- The main agent's message: "sound (GBRV-005) is merged into main (751be06, then a2acf0e and 9bf7d0f). `g->apu[0x30]`
  is gone and `gb_apu snd` is now the last field of gb_t, so any `ours` module you generated must be regenerated after
  `git merge main`. Frame hashes did not change. tools/gbrv.py reset now sends `hold` first: a reset during keyboard
  polling wedged the keyboard earlier, and the user has power-cycled."
- `git merge --no-edit main`: conflicts in `firmware/main/CMakeLists.txt` (GBRV_REQUIRES: theirs added
  `esp_driver_i2s`, mine `quickjs`; kept both) and `firmware/main/app_main.c` (includes: kept `p4jit.h` and
  `sound.h`). Merge commit `9fcf18e`. The RV32 layout moved one field: `region_blocks` 107720 -> 107672
  (`build/games/sml/p4/layout.json` regenerated); the device engine reads the layout from the firmware, so only the
  AOT `ours` module needed regenerating (`56` without `--no-prep`).
- QuickJS in IRAM: `scripts/59-qjs-hot-functions.js` maps the callgrind profile of the host QuickJS (bundle + region 0)
  to RV32 symbol sizes: `JS_CallInternal` 35,540 B (37.3% of the instructions), then `JS_GetPropertyInternal` 986 B,
  `__js_malloc` 272 B, `js_call_c_function` 980 B, ...; the top 40 make 56,802 B and 84.7%.
  `firmware/components/quickjs/iram.lf` places the 36 without GCC suffixes (`noflash`) when `-D GBRV_QJS_IRAM=1`;
  `56` builds that variant into `build/fw-p4-iram` when `GBRV_QJS_IRAM=1`. In its ELF `JS_CallInternal` is at
  0x4ff14748 (internal SRAM) and `.iram0.text` grows from 85,622 to 144,740 bytes.
- Clone experiment: a bundle with `globalThis.structuredClone = (x) => x` prepended (optimize() then works in place on
  a module nobody reuses): callgrind, bundle + region 0: 11,292,470,441 instructions with the copy, 11,103,072,833
  without (-1.7%), same bytes (`"crc":"2cc3c0b6"`). Not worth a semantic shortcut; dropped.
- `p4 base ours` (`p4jit.c`): every block the chip has not compiled yet gets the AOT `ours` engine's table entry (same
  discovery and grouping, so the same regions and entries); later installs replace them region by region. With it,
  engine p4 runs device code for the compiled regions and `ours` for the rest: a like-for-like comparison with `ours`.
  `p4 cache` now reports device blocks and AOT blocks separately.
- `hir/p4/device.js`: each region line says why it was compiled (`src`: list, heat, or miss) and carries the per-pass
  O2 times (`passMs`, from the book's `optimize`). Host check (53 + 54, regions 2-4): "0 differ"; region 2's passes on
  the host QuickJS: fold 91, gvn 65, ssa 15, dce 10 ms of 214.

### Why
At about 55 s per hot region the whole game takes over an hour on the chip; the board is shared in 30-minute
sessions.

### What worked
Both variants build; partition table unchanged (`72721dc3...571d30`).

### What didn't work
- Two compound commands (a Python heredoc editing three files; a shell pipeline over `nm` output) were refused by the
  worktree guard; I used the Edit tool and a numbered script (59) instead.

### What I learned
- The host's instruction counts (callgrind) put O2 at about 80% of region 0's instructions, but on the chip O2 is 48%
  of the time: the cleanup and allocation phases (sets and maps over the whole function) are memory-bound there.

### What was tricky to build
N/A

### What warrants a second pair of eyes
`iram.lf` takes internal RAM from the heap (59 KB); the p4c task's 80 KB stack must still fit (checked at boot, Step 9).

### What should be done in the future
N/A

### Code review instructions
`firmware/components/quickjs/iram.lf`, `p4jit.c` (`p4 base ours`), `scripts/59-qjs-hot-functions.js`.

### Technical details
N/A

## Step 9: Board session 2: QuickJS in IRAM (no gain), compiling while playing, installs during a run

Lease 13:40:40-14:06:33. The IRAM variant first boot-looped (internal RAM), then compiled region 0 no faster. The
background compiler then ran while the game played. Regions were installed between frames of running hash-list runs,
and every run matched the reference. The compiler costs the emulator 9.5% of its frame time. A bug of mine in the
stop handling hung the console at the end; I fixed it and reflashed, and the keyboard survived.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Step (d): "ahead of play or on demand"; the on-demand half, and the IRAM experiment.
**Inferred user intent:** As step 1.
**Commit (code):** see the commit after this step

### What I did
- `python3 -I tools/gbrv.py flash build/fw-p4-iram/gbrv-p4.bin`; `57 ... board-s2.log stats "p4 compile 0"`.
- After the boot-loop fix (below): `57 ... board-s2b.log "p4 compile 0"`.
- `57 ... board-s2c.log "renderer none" "engine gcc" "mode interp" "run 3000 100:start:5 77:500 0" "p4 bg" "sleep:3"
  "run 3000 100:start:5 77:500 0" "renderer pie"`, then GBRV-002 `24-board-hash-list.py sml p4 compiled ... 8000`.
- Five times: `57 "p4 cache"`, `24 ... 8000`, `57 "p4 cache"` (an installed count that rises across a run means regions
  were inserted between that run's frames).
- `57 ... board-s2e.log "engine p4" "mode compiled" "sleep:480" "p4 cache"` (the game plays, paced, while the compiler
  works), `24 ... 8000` again, then `57 ... board-s2f.log "p4 stop" "p4 status" ...`.

### Why
The compile of the whole game does not fit a session; compiling in the background while playing is the policy the
design recommends for actual play, and it tests installation mid-run.

### What worked
- IRAM variant, after the fix: `{"ev":"task","ok":1,"stack":81920,"where":"psram","internal_free":96803}`; region 0:
  `"ms":{"build":618.3,"o2":26111.3,"post":10944.3,"alloc":15097,"encode":600.6,"place":0.9},"totalMs":53403.2`
  (session 1: 52,578-53,244 ms). Per pass on the chip: `"fold":13181,"gvn":6546,"ssa":1738,"dce":1015,"cfg":924,
  "cases":588,"dse":533,"promote":351,"licm":259,"splitbr":130,"devirt":75,"inline":55` ms: fold and gvn are 76% of O2.
- Interference (CPU only, interpreter, 3,000 frames): idle 741.2 µs/frame, with the compiler running on core 0 811.9
  (+9.5%). (Session 1 measured 624.4 idle: this firmware has main's sound unit, on by default.)
- Installs during runs: run 1 "installed":1 before and after, 8,000 frames, 0 differ, share 0.0825; run 2 1 -> 2,
  "7999 frames compared ... 0 differ", share 0.1571; run 3 2 -> 2, 0 differ, 0.1670; run 4 2 -> 3, 7,999 compared,
  0 differ, 0.1673; run 5 3 -> 3, 0 differ, 0.1766. Every run ends at the reference's hash `e62ce667`.
- Playing while compiling (8 minutes, engine p4, no keys: the title/demo loop): status lines
  `"fps":59.75,"emu_us":751,...,"load":0.045,"compiled_share":0.1898` and `"fps":59.71,"emu_us":845,...,"load":0.050`.
  Regions compiled in this session in order (k:src:ms): 0:list:53,403; 8:miss:61,929; 22:miss:69,415; 12:miss:73,868;
  46:miss:55,916; 19:miss:60,391; 45:miss:10,871; 34:miss:23,124; 18:miss:1,569; 3:miss:57,688; 37:miss:31,214;
  24:miss:61,299: after the first, every region came from the dispatcher's misses. `{"ev":"cache",...,"used":176640,
  "installed":14,"blocks":345,...}`.
- The hash list after that: "8000 frames compared ..., 0 differ (21 s)" with `"compiled_share":0.4755`.

### What didn't work
- First boot of the IRAM variant: a boot loop, `assert failed: lcd_init lcd.c:100 (bounce[i])` (backtrace
  `lcd_init lcd.c:100` <- `lcd_task app_main.c:313`), 18 boots in 20 s. IRAM grew by 59 KB, main's sound unit takes
  internal RAM, and the p4c task's 80 KB stack was taken at boot before the LCD task's DMA buffers. My first
  `p4 compile 0` "timed out" because of this (`TIMEOUT: no "#OK p4" within 240.0 s`). Fix: the task is created on
  first use, its stack internal only if 32 KB of internal heap remain, else PSRAM.
- Two lost `#HASH` lines ("7999 frames compared"): the p4c task's `#P4` line and the emulator's `#HASH` line went to the
  UART at the same time. The other 7,999 frames and the final hash match.
- The console hung at the end: `p4 status` right after `p4 stop` cleared the stop flag (`p4_command` reset it for every
  `p4` job), so the background job went on, and the emu task waited for the status job queued behind it
  (`TIMEOUT: no "#OK p4" within 120.0 s`, then `p4 cache` timed out too). Fixed: only `compile` and `bg` clear the flag,
  and only `p4 compile` makes the emulator wait. Recovered by flashing the fixed build (`hold` could not be served, so
  the reset hit the keyboard polling; the keyboard survived: `"frames":360,"kbd":1`).
- The like-for-like bench (`p4 base ours`) did not run in this session.

### What I learned
- QuickJS's hot code in internal RAM does not speed the compile up (with the stack moved to PSRAM by the lack of
  internal RAM; the two effects are not separated). Instruction fetch is not what makes the chip slow here.
- The miss policy follows what is running, not the training: in the title loop it picked the regions the demo uses.

### What was tricky to build
Command flow: synchronous jobs block the emulator, so anything queued behind a long background job blocks it too.

### What warrants a second pair of eyes
The miss counter counts distinct missed blocks per lookup-cache lifetime, not cycles; the region it picks is the most
frequently missed, not necessarily the one with the most interpreted cycles.

### What should be done in the future
Like-for-like bench (`p4 base ours`) with the hot regions compiled.

### Code review instructions
`build/p4/board-s2*.log`.

### Technical details
N/A

## Step 10: Board session 3: like-for-like with `ours`, the hot set on top of AOT code

Lease 14:18:59-14:34:39. I flashed the non-IRAM firmware with both fixes from Step 9 and compiled regions 0-9 on the
chip ahead of play. I then compared engine p4 with `ours` on equal terms: `p4 base ours` gives `ours`' entries to
every block the chip has not compiled. The chip's code costs 1.9% in the regions it covers. Regions 10-19 were then
compiled on top of the `ours` entries, which replaces those entries live. Every hash list was identical.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Step (d): "show identical frame hashes ... measure compile time and µs per frame".
**Inferred user intent:** As step 1.
**Commit (code):** see the commit after this step (docs only; the firmware is `4179f54`)

### What I did
- `python3 -I tools/gbrv.py flash build/fw-p4/gbrv-p4.bin`; `57 ... board-s3.log --timeout 900 "p4 compile 0-9"
  "p4 cache"`.
- GBRV-002 `24-board-hash-list.py sml p4 compiled build/hir/ref/sml-compiled.txt 8000`.
- `57 ... board-s3b.log "renderer none" "engine p4" "mode compiled" "run 3000 100:start:5 77:500 0" "p4 base ours"
  "run 3000 ..." "p4 cache" "engine ours" "run 3000 ..." "engine gcc" "run 3000 ..." "mode interp" "run 3000 ..."
  "mode compiled" "renderer pie"`.
- `24 ... 8000` again (now device code + `ours`), then `57 ... board-s3c.log "p4 compile 10-19" "p4 cache"`, then
  `24 ... 8000` and `57 ... board-s3d.log "renderer none" "engine p4" "mode compiled" "run 3000 ..." "engine ours"
  "run 3000 ..." "engine p4" "run 3000 ..." "engine ours" "run 3000 ..." "renderer pie" "stats"`, and
  `tools/board-lock.sh release stage3`.

### Why
Session 1's bench compared device code plus the interpreter against `ours`, which says little about the code itself.

### What worked
- `{"ev":"task","ok":1,"stack":81920,"where":"psram","internal_free":153991}`: the largest free internal block was
  below 112 KB, so the stack went to PSRAM on this firmware too. Region 0: 52,788.7 ms, as in session 1 with an
  internal stack (52.6-53.2 s): neither the stack's place nor QuickJS's code in IRAM (Step 9: 53.4 s) changes the time.
- Regions 0-9 (k:blocks:ms:bytes:heap peak): 0:32:52,789:11,600:11,443 KB; 1:32:63,436:15,060:13,083 KB;
  2:14:19,588:5,124:8,049 KB; 3:32:54,979:18,440:12,379 KB; 4:6:8,448:2,488:7,350 KB; 5:32:57,592:14,124:12,735 KB;
  6:32:57,168:14,116:12,809 KB; 7:32:48,246:11,248:11,619 KB; 8:32:57,196:11,676:13,013 KB; 9:32:52,738:13,724:12,652 KB.
  `{"ev":"done","compiled":10,"ms":475908,...,"bytes":117600,...}`: 7.9 minutes after a 2,577.7 ms bundle evaluation.
- Hash list, regions 0-9 from the chip, the rest interpreted: "8000 frames compared ..., 0 differ (21 s)",
  `"compiled_share":0.5432`.
- Bench, CPU only, 3,000 frames, all ending at `ba80e5c5`:
  p4 484.2 µs (share 0.5521); `{"ev":"base","engine":"ours","blocks":1326}`; p4 + base ours 295.9 (0.9543);
  ours 290.4 (0.9543); gcc 286.5 (0.9543); interpreter 722.6. `#PERF` p4 + base ours: `"cyc":319608948,
  "ins":223750534,...,"l1i_m":55247384`; ours: `"cyc":313582516,"ins":223458675,...,"l1i_m":52282682`.
- Hash list, regions 0-9 from the chip, the rest `ours`: "8000 frames compared ..., 0 differ (21 s)",
  `"compiled_share":0.9413`.
- Regions 10-19 on top of the `ours` entries (k:blocks:ms:bytes:heap peak): 10:32:68,307:24,544:13,553 KB;
  11:1:2,769:1,088:6,608 KB; 12:32:70,623:17,896:13,722 KB; 13:1:1,156:512:6,079 KB; 14:1:1,226:612:6,084 KB;
  15:1:292:60:5,930 KB; 16:32:58,759:15,476:12,843 KB; 17:3:5,053:1,652:6,976 KB; 18:1:1,508:636:6,188 KB;
  19:32:57,744:14,196:12,953 KB. `{"ev":"done","compiled":10,"ms":270350,"total":20,"failed":[],"bytes":194272,
  "compileMs":739615}`: the same 194,272 bytes and 412 blocks as session 1's regions 0-19.
- Hash list, regions 0-19 from the chip, the rest `ours`: "8000 frames compared ..., 0 differ (21 s)".
- Bench, alternating, CPU only, 3,000 frames, all `ba80e5c5`: p4 298.4, ours 290.3, p4 298.4, ours 290.3 µs/frame
  (+2.8%). `#PERF` p4: `"cyc":322241258,"ins":223793749,...,"l1i_m":56458478`; ours: `"cyc":313565950,
  "ins":223458173,...,"l1i_m":52298230`: +0.15% instructions, +8.0% L1 instruction-cache misses.
- After the bench: `"frames":2985,"kbd":1` (keyboard alive).

### What didn't work
N/A

### What I learned
- Against `ours`, the device code costs +1.9% cycles for +0.13% instructions with regions 0-9 from the chip, and
  +2.8% for +0.15% with 0-19: the difference is instruction fetch (+5.7% and +8.0% L1 instruction-cache misses), as
  expected from code without compressed instructions (771 KB against 486 KB for the whole game). The compiler on the
  chip makes the same code as on the host; what it lacks is RVC.
- All engines are about 95 µs/frame slower than in session 1: main's sound unit is on in this firmware. Compare only
  within a session.

### What was tricky to build
N/A

### What warrants a second pair of eyes
N/A

### What should be done in the future
RVC in the encoder (task B3.9) should close most of the 1.9%.

### Code review instructions
`build/p4/board-s3*.log`.

### Technical details
N/A

## Step 11: Checks across sessions, the other games on the host, results in the guide

Host-only work between and after the board sessions. I checked every region line the chip printed against node at the
chip's addresses. I ran the per-region path for Metroid II and SML2 on the host, then wrote §15 (results) into
guide 03, corrected three statements the board disproved (§3.3, §5, §6), and uploaded the guide under a new name.

### Evidence and commits
- `node scripts/54-check-p4-lines.js build/p4/session1-boot3.log ...`: "20 regions checked against node at the device's
  addresses (gb_read_slow 48094fda, gb_write_slow 48095248): 0 differ"; session 2's log: "12 regions checked ...
  (gb_read_slow 48095ada, gb_write_slow 48095d62): 0 differ" (26 distinct regions in all; session 3's 20 are the
  session-1 bytes: `"bytes":194272`).
- `node hir/p4/records.js --rom <Metroid II> --name metroid2`: "2897 blocks, 521 regions"; SML2: "3888 blocks, 942
  regions". `52-encode-vs-gas.js` on regions 0-39 of each: "40 regions, 0 differ" twice. The bundle under host QuickJS,
  Metroid II regions 0-3 (851.7, 430.1, 858.6, 812.7 ms), then 54: "4 regions checked ...: 0 differ".
- Lease waits: my wait loop first matched "acquired" inside the lock tool's refusal text and reported a lease I did not
  have; nothing touched the board on that false signal (the next command was a status check). Fixed by matching
  `^acquired by stage3`.
- Tasks B3.2, B3.4-B3.7 checked with their numbers; B3.8 (the whole game on the chip) and B3.9 (RVC, more games) added.
  Changelog entry added.
- `remarquee upload bundle .../03-intern-guide-stage-3-our-compiler-on-the-p4-under-quickjs.md --name "GBRV-004 Stage 3
  P4 compiler under QuickJS with results" --remote-dir /ai/2026/12/04/GBRV-004`: "OK: uploaded GBRV-004 Stage 3 P4
  compiler under QuickJS with results.pdf -> /ai/2026/12/04/GBRV-004".

### Noteworthy decisions or failures
- B3.1 (QuickJS guard for all three games) and B3.3 (bit-set liveness, trimmed bundle) stay open: the chip's time
  profile (fold and gvn 76% of O2; data-bound, not code-bound) says the compile speed-up must come from the passes'
  data structures, not from QuickJS's placement.

### Remaining requirements and next action
Hand back to the main agent: branch `worktree-agent-a82d0f832c2bb2eb4`, not merged into main.
