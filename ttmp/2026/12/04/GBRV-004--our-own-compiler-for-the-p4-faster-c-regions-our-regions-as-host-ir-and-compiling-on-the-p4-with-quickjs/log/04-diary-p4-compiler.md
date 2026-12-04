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
RelatedFiles: []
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
