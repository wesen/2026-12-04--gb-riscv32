---
Title: 'Direct RV32 emission: the book''s Host IR backend and what the P4 needs'
Ticket: GBRV-002
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: firmware/partitions.csv
      Note: '8 MB factory partition: the size budget for generated images'
    - Path: imports/one-machine-many-targets/book/lib/hir/c.js
      Note: 'toC(m): the same O2 module as C for gcc (like-for-like A/B, host-side glue check)'
    - Path: imports/one-machine-many-targets/book/lib/hir/devices.js
      Note: machine() whole machine in Host IR; machineHost(); ppu_draw/ppu_vblank imports (design i)
    - Path: imports/one-machine-many-targets/book/lib/hir/engines.js
      Note: regions() and regionFunction(); RGN0/RGNX tables sized nbanks*0x8000
    - Path: imports/one-machine-many-targets/book/lib/hir/game.js
      Note: train, gameBlocks, groupsOf
    - Path: imports/one-machine-many-targets/book/lib/hir/host.js
      Note: 'the JS host for hosted() images: state hand-over per slice, after(), horizon conversion'
    - Path: imports/one-machine-many-targets/book/lib/hir/hosted.js
      Note: 'hosted(): CPU-only module, dev_rd/dev_wr host functions, fast bus, LOCAL (design ii)'
    - Path: imports/one-machine-many-targets/book/lib/hir/ir.js
      Note: layout(m, base) puts data at 0x100000; regions of globals
    - Path: imports/one-machine-many-targets/book/lib/hir/rv32/emit.js
      Note: image format, relaxation rules, data with refs and jump tables, host-call relocations
    - Path: imports/one-machine-many-targets/book/lib/hir/rv32/index.js
      Note: 'compile(m): select, allocate, clean up, emit; callees first for IPRA'
    - Path: imports/one-machine-many-targets/book/lib/hir/rv32/isa.js
      Note: 'register roles: CALLER/CALLEE/SCRATCH/CLOBBERED; gp and tp never allocated'
    - Path: imports/one-machine-many-targets/book/lib/hir/rv32/regalloc.js
      Note: frame layout (16-byte rounding), ret epilogue, allocation order t0-t3 first
    - Path: imports/one-machine-many-targets/book/lib/hir/rv32/select.js
      Note: 'gaddr folded into li constants (known, address): the reason a symbolic printer needs a selection change'
    - Path: imports/one-machine-many-targets/book/tools/hir/machine.js
      Note: the book's measure()/playMachine(), which build/hirsurvey/run.js follows
    - Path: runtime/gb.h
      Note: our gb_t layout (wram/hram adjacency, T-cycle time) that the glue must alias
    - Path: runtime/gb_run.c
      Note: our dispatcher; the design (ii) slice loop replaces its block path
    - Path: runtime/ppu_span.h
      Note: struct ppu (vram then oam) the ppu_draw glue feeds
ExternalSources: []
Summary: How the book's Host IR pipeline turns a game into an RV32 image, measured on our three ROMs (it runs them unchanged, frame-identical to the book's full machine), what an ESP32-P4 output stage needs (assembler text with symbolic relocations; prototype included), two integration designs compared, and an ordered plan with effort and risks.
LastUpdated: 2026-12-04T03:30:00-05:00
WhatFor: 'Planning phase two of GBRV-002: emitting RV32 directly through the book''s backend and comparing it with gcc on the chip.'
WhenToUse: Before writing the P4 output stage, the glue between the book's image and our runtime, or the on-chip comparison.
---

# Direct RV32 emission: the book's Host IR backend and what the P4 needs

Phase two of GBRV-002 replaces "our recompiler emits C, gcc compiles it" with "the book's own pipeline emits RV32".
This document is the groundwork. It answers five questions: how the book's pipeline makes RV32 (§1), whether it
handles our games (§2, measured), what a P4 output stage needs (§3), which of two integration designs to build
(§4), and in what order, at what cost (§5). §6 lists the risks and §7 the commands that reproduce every number.

Numbers are **measured** (run on this host, commands in §7) unless marked **derived** (computed or reasoned from
measurements and sources). Line numbers refer to the files as of commit `ec709db`. The main agent's uncommitted
GBRV-002 region work has since moved some lines in `runtime/gb.h`: `wram`/`hram` are now at 98-99, and
`gb_read8`/`gb_write8` at 182-190, now `always_inline`. Paths under `book/` are relative to
`imports/one-machine-many-targets/book/`.

## Answers at a glance

- **The pipeline (§1).** `machine()` or `hosted()` builds a Host IR module on top of the `regions` engine;
  `optimize(m, O2)` runs the passes; `compile(m)` selects, allocates, cleans up and calls `emit()`, which returns
  one flat image: text at 0, data at 0x100000, a list of host imports and the offsets of the calls to them.
- **Our games (§2, measured).** The book's pipeline runs Super Mario Land, Metroid II and Super Mario Land 2
  **unchanged**. Every one of 300 frames per game was identical to the book's `FullMachine` (picture, T, registers).
  Images: text 1.43 / 1.62 / 3.13 MB, data 0.78 / 2.56 / 4.91 MB. Each build took 42-127 s and 1.2-2.0 GB RSS.
  The whole machine retires 0.10-0.18 M RV32 instructions per frame, not counting drawing.
- **The P4 output stage (§3).** Print the allocated machine functions as **GNU assembler text with symbolic
  relocations** and let the ESP-IDF build assemble and link them. This works because every address the text depends
  on is a `li` of a data address, an `la`/`lahi` of a function or table, or a table word. Compiling at two data
  bases confirmed it: 8,219 `li` differ, and nothing else does. A prototype printer is **byte-exact**: its `.S`,
  linked by `riscv32-esp-elf-ld` at a different data address than the one it was compiled for, reproduces the
  book's image (1,434,192 B of text, 781,792 B of data for SML). With RVC the text is 0.80 of that size. The code
  already follows ilp32: gp and tp are never touched, frames are 16-byte aligned, s0-s11 are saved, and the
  interpreter's calling-convention checks pass. `toC()` prints the same O2 module as C that gcc compiles for x86
  and RV32, which gives a like-for-like A/B on the same IR.
- **Design (§4).** Build design (ii) first: only the CPU's regions in Host IR (`hosted()`), calling our C runtime's
  devices through `dev_rd`/`dev_wr`. Our interpreter matches the book's specification down to access timing, so the
  result can be checked frame for frame against our existing hashes. Design (i), the book's devices too, cannot
  match our hashes: the two device models differ (a constant 36 T-cycle VBlank phase after LCD-on, no serial).
- **Order (§5).** Steps 1-6 take about 6.5-9 working days (derived). Do the selection fork, the printer and the C
  glue on the host first, checking the glue through `toC()`+x86. Then link one game into the firmware and run an
  on-chip A/B against the same O2 module compiled by gcc. Then shrink the region tables to fit the 8 MB app
  partition. Add design (i), 3-5 more days, only if the devices turn out to be the bottleneck.

## 1. The pipeline end to end

### 1.1 Data flow

```
 ROM ──► train(rom, keys, frames)                     book/lib/hir/game.js:32-76     (FullMachine, JS)
           │ entries, heat, flow
           ▼
         gameBlocks(rom, trained, {basic:true})       game.js:78-81 → static/discover + tools/host/static.js blocksOf
           │ Map key "bank:pc" → block (SM83 template body)
           ▼
         groupsOf(blocks, trained, 32)                game.js:83-112 (hottest first, then successors/flow)
           │ [[key, ...], ...]
           ▼
  ┌──── machine(rom,{engine:'regions',blocks,groups})  devices.js:1538-1606  (CPU + PPU timing + timer + DMA + MBC)
  │ or  hosted(rom,{engine:'regions',blocks,groups})   hosted.js:251-286     (CPU only; devices via dev_rd/dev_wr)
  │        └── regions(rom, blks, groups, opts)        engines.js:496-561    (run loop + RGN0/RGNX tables)
  │              └── regionFunction(...)               engines.js:565-680    (one rgn_N per group)
  ▼
 Host IR module { globals, funcs }   (globals: ROM, RAM, st, T, horizon, bank, RGN0, RGNX, OPS, CBS, ppu, ...)
           │
           ▼
         optimize(m, O2)                              passes.js:1851-1863 (gvn, fold, dse, ssa, cfg, dce, ...)
           │ gaddr stays symbolic here
           ▼
         compile(m)                                   rv32/index.js:25-72
           ├─ IR.layout(m)  data at 0x100000          ir.js:461-472
           ├─ per function, callees first:
           │    select → dead → allocate → reuse → thread → layout → thread
           │    select.js:70-158  cleanup.js  regalloc.js
           └─ emit(m, mfs)                            emit.js:22-229
                ▼
 image { text (from 0), data (from 0x100000), syms, funcs, labels, layout,
         imports [{name, params}], relocations [{offset, index}], mfs, stats }
           │
           ▼
         book: rv32-interp.js run(), host calls intercepted at relocation offsets   (tools/host/rv32-interp.js:301-308)
         P4 (proposed): mfs ──► assembler text ──► riscv32-esp-elf-as ──► linked into the firmware   (§3)
```

### 1.2 What each step does (evidence)

| Step | Function | Where | What matters for the P4 |
|---|---|---|---|
| training | `train(rom, script, frames)` | `book/lib/hir/game.js:32-76` | Runs `FullMachine` in JS; records entries (arrivals not by fall-through), heat, flow |
| discovery | `gameBlocks(rom, trained, {basic})` | `game.js:78-81` | Recursive descent seeded with the training run's entries; `basic` = no overlap |
| grouping | `groupsOf(blocks, trained, cap)` | `game.js:83-112` | Hottest unassigned block starts a group; takes successors and flow targets until `cap` |
| engine | `regions(rom, blks, groups, opts)` | `engines.js:496-561` | `run` loop looks PC up in `RGN0` (bank 0, 0x4000 u32) or `RGNX` (`nbanks*0x8000` u32), calls `rgn_N` |
| a group | `regionFunction(...)` | `engines.js:565-680` | Switch on PC (and bank); per block: stop checks, "may run whole" (`T + max <= horizon`), body, `add_T`, direct jumps |
| whole machine | `machine(rom, opts)` | `devices.js:1538-1606` | Adds PPU timing, timer, ints, joypad, DMA, cart (one MBC, constant bank count), `run` loop; host keeps `ppu_draw`, `ppu_vblank` (`devices.js:1493-1522`) |
| CPU only | `hosted(rom, opts)` | `hosted.js:251-286` | Adds `dev_rd(a,t)`/`dev_wr(a,v,t)` host functions (`hosted.js:46-69`), fast bus for ROM/WRAM/HRAM (`hosted.js:129-214`) |
| passes | `optimize(m, O2)` | `passes.js:1851-1863` | `gaddr` stays symbolic (`passes.js:322-333, 636-653`); layout is the backend's business |
| backend | `compile(m)` | `rv32/index.js:25-72` | Callees first (`:46-63`) for interprocedural register allocation |
| selection | `select(f, {layout})` | `rv32/select.js:70-158` | **Folds global addresses into numbers** (`:84-95`, `:168-170`, `:307-322`); switches to jump tables (`:410-462`) |
| allocation | `allocate(mf)` | `rv32/regalloc.js` | Frame = ra + used s-regs + slots, rounded to 16 (`:525-535`); `ret` → epilogue + `jalr zero, ra` (`:609-619`) |
| emission | `emit(m, mfs)` | `rv32/emit.js:22-229` | Branch/call relaxation (`:67-103`); data = globals, `refs`, jump tables (`:192-213`) |

### 1.3 The image format

`emit()` returns (`emit.js:218-228`):

- `text`: RV32IM words from address 0, functions in module order. No compressed instructions, no floating point.
- `data`: the globals from `IR.DATA` = 0x100000 (`ir.js:461`), each aligned to max(element size, 4), in
  declaration order, then every jump table (`emit.js:29-37`). The data **contains the ROM** (`runtime.js:41`,
  `global ROM rom u8[N] = base64:...`), the guest's 32 KB `RAM` (VRAM at +0, WRAM at +0x4000, OAM at +0x7E00,
  HRAM at +0x7F80; `hosted.js:109-124`), `st` (registers; offsets in `runtime.js:15-36`), and the region tables.
- `syms`, `funcs`, `labels`, `layout`: symbol and block addresses.
- `imports`: the functions marked `host` (`emit.js:24-27`); for `machine()` these are `ppu_draw(y, p0, p1)` and
  `ppu_vblank()`, for `hosted()` `dev_rd(a, t)` and `dev_wr(a, v, t)`. A host function **is also compiled** into
  the text: its body is a stand-in that tells the passes what the call may read and write (`hosted.js:46-69`,
  `devices.js:1496-1520`).
- `relocations`: `{offset, index}` for each `jal ra` to a host function (`emit.js:138-151`). The book's interpreter
  calls the JavaScript handler when it reaches that offset (`rv32-interp.js:301-308`) and never executes the stand-in.

What is absolute in that image, i.e. what must be relocated if the image moves:

| Site | How the backend makes it | Count, SML `machine()` (measured) |
|---|---|---|
| `li rd, K` with K a data address | `gaddr` → `li` (`select.js:168-170`); `gaddr + K` folded by `known()` (`:84-95`) | 8,219 (6,044 of them a 4 KB upper half whose low 12 bits sit in a load/store offset, `:307-322`) |
| `la rd, fn` | `faddr` (`select.js:171-173`), emitted `lui`+`addi` (`emit.js:119-130`) | 0 |
| `lahi` + `lw ..., sym` | jump-table base (`select.js:457-461`) | 90 tables, 20,755 entries |
| data words holding a text address | `g.refs` (OPS, CBS, RGN0, RGNX; `emit.js:207-208`) and jump tables (`emit.js:210-213`) | all non-zero entries of RGN0/RGNX/OPS/CBS + 20,755 |
| `jal`/`auipc+jalr`, branches | PC-relative | none to fix |

None of the data-address `li` sites carries a symbol after selection, so `emit()` cannot produce a relocation list
for them. The fix (§3.1) is in selection, not in the passes.

**The layout only works in the interpreter for big games (measured).** With text at 0 and data at 0x100000, text
larger than 1 MB overlaps the data. All three of our games are larger. `riscv32-esp-elf-ld` refuses that layout:
`section .data LMA [00100000,001beddf] overlaps section .text LMA [00000000,0015e257]`. The book's interpreter
fetches code from a separate buffer (`rv32-interp.js:294-296`), so the overlap never showed there. A P4 build has to
place text and data itself.

## 2. The book's pipeline on our games (measured)

`build/hirsurvey/run.js` does what `book/tools/hir/machine.js` `playMachine()` does (`machine.js:110-150`), bounded
to 300 frames. It trains, discovers, groups at 32, builds `machine()` (or `hosted()`) with `engine:'regions'`, runs
O2 and the backend, and then runs the image in the book's interpreter with `machineHost()`/`host()`. Every frame is
checked against `FullMachine` at the same M-cycle (picture md5, frame count, CPU registers, IE/IF), as the book's
`same()` does (`machine.js:53-64`). The training run and the measured run use different keys. **Nothing in the book
was changed.**

| | Super Mario Land | Metroid II | Super Mario Land 2 |
|---|---|---|---|
| ROM, banks, cart | 64 KB, 4, MBC1 | 256 KB, 16, MBC1+RAM | 512 KB, 32, MBC1+RAM |
| training frames / entries found | 400 / 606 | 600 / 411 | 600 / 718 |
| basic blocks / SM83 instructions | 2,154 / 8,828 | 3,023 / 11,747 | 5,177 / 22,724 |
| groups of ≤32 | 538 | 882 | 1,699 |
| Host IR insts before → after O2 | 451,424 → 262,743 | 520,515 → 288,138 | 1,000,697 → 564,952 |
| largest region function after O2 | 7,520 | 4,960 | 8,528 |
| time: build / O2 / backend | 1.0 / 24.7 / 11.6 s | 1.5 / 58.6 / 24.7 s | 3.2 / 90.7 / 23.3 s |
| wall time, peak RSS | 41.7 s, 1.19 GB | 94 s, 1.20 GB | 127 s, 2.01 GB |
| **text** | **1,434,192 B** | **1,616,796 B** | **3,131,344 B** |
| **data** | **781,792 B** | **2,563,856 B** | **4,914,352 B** |
| of which RGNX / ROM / RGN0 / RAM | 512 K / 64 K / 64 K / 32 K | 2 M / 256 K / 64 K / 32 K | 4 M / 512 K / 64 K / 32 K |
| spilled values / largest frame | 4,577 / 1,088 B | 6,535 / 848 B | 14,042 / 1,120 B |
| `li` of a data address / jump tables (entries) | 8,219 / 90 (20,755) | 11,266 / 119 (23,903) | 16,478 / 169 (21,704) |
| far calls (`auipc`+`jalr`) / gp, tp touched | 1,062 / 0, 0 | 1,364 / 0, 0 | 7,136 / 0, 0 |
| frames identical to `FullMachine` | **300 / 300** | **300 / 300** | **300 / 300** |
| RV32 insts per frame, mean (last 100) | 148,987 (175,331) | 120,279 (101,508) | 132,358 (127,122) |
| per frame: blocks / run+fallback / devices | 81,583 / 13,344 / 54,060 | 75,365 / 10,280 / 34,634 | 66,719 / 9,942 / 55,697 |
| far-bus calls per frame: `rd_far` / `wr_far` | 31.1 / 133.6 | 21.5 / 92.4 | 148.5 / 320.3 |
| CPU awake | 29.6 % | 35.1 % | 26.6 % |

SML's `machine()` build ran alone. The other runs (SML `hosted()`, Metroid II, SML2) ran at the same time and shared
the CPU, so their times are inflated: SML's `hosted()` O2 took 57.1 s that way.

Notes on the table:

- "RV32 instructions per frame" are instructions the book's interpreter retired. Drawing is not counted:
  `ppu_draw` is a host import. These counts are not P4 cycles. The maximum per frame (5.56 M for SML) is a frame
  with the LCD off: `run` returns only when the PPU finishes a frame.
- SML's hottest functions per frame were `catch_up` 28,679, `run` 13,167, `ppu_line_start` 9,733, and the regions
  `rgn_6`, `rgn_2`, `rgn_0` and `rgn_1` at 8-9 K each. The devices cost the book's games 15-16 K a frame
  (`chapters/13-machine.md:75-80`). On ours they cost 35-56 K: SML writes the far bus 134 times a frame, the book's
  games 9-10 times.
- SML via `hosted()`, with the CPU compiled and the devices in JavaScript, also matched on 300 / 300 frames. Its
  image was text 1,533,096 B and data 771,360 B. The CPU alone retired 100,401 RV32 instructions a frame, 17.82 per
  awake M-cycle.
- The text by part for SML (measured from the image's symbols): regions 1,314,612 B, `run` (with the template
  fallback inlined) 48,328 B, templates `op_`/`cb_` 64,784 B, devices and bus 6,468 B.

**The same IR through gcc (measured, `build/hirsurvey/toc-check.js`).** `toC()` (`book/lib/hir/c.js:23-66`) prints
SML's O2 `hosted()` module, the one the book's backend turned into 1,533,096 B of text, as 20,590,191 B of C in
0.55 s. The host functions `dev_rd`/`dev_wr` come out as static stand-ins, which have to become `extern` for a real
link. gcc -O2 compiles that C:

| Compiler | Time | Code | Other |
|---|---|---|---|
| `riscv32-esp-elf-gcc` 14.2 (`-march=rv32imafc_zicsr_zifencei -mabi=ilp32f`) | 115.6 s | `.text` 1,137,444 B (RVC) | `.rodata` 682,048 B (ROM, RGN0, RGNX, jump tables) |
| host gcc 13 for x86 | 90.0 s | `.text` 1,248,418 B | |

The book's backend compiled the same module in 11.6-27 s. Its text at the measured RVC ratio would be about
1.23 MB (derived). So the two backends make code of similar size, and the book's compiles 4-10 times faster. This
pair is the like-for-like A/B of §5 step 5.

**Context (measured elsewhere, not comparable one to one).** Our current gcc build has fewer blocks, found by
profiling (SML 1,599 blocks / 6,833 instructions, `build/recompile-sml.log`). Its generated code is 391,502 B
(SML), 580,049 B (Metroid II) and 930,513 B (SML2), counted with `riscv32-esp-elf-size` over the objects in
`build/fw` from the 02:17 build, RVC included. On the board our runtime spends 419.6 / 588.1 / 1,183.2 µs per frame
on CPU and devices without drawing (GBRV-001 guide, board bench table). At 360 MHz that is about 151 K / 212 K /
426 K cycles a frame (derived). The book's image retires 100-175 K instructions a frame for the same work (it
compiles 26-37 % more SM83 code). So direct emission is not obviously faster: the result depends on IPC and cache
misses for a 1.4-3.1 MB text. That is why the comparison has to be made on the chip.

## 3. What a P4 output stage needs

### 3.1 (a) Output format

| Option | What it takes | For | Against |
|---|---|---|---|
| **GNU assembler text (.S)**, assembled and linked by the ESP-IDF build | A printer over `img.mfs` (~250 lines) plus a selection change so that data addresses carry a symbol | The linker resolves everything: data symbols, our C functions (`call ppu_draw`), section placement (flash XIP `.text`, `.iram1`, DRAM, PSRAM), and RVC compression for free. Symbols show up in panics and objdump. One ROM copy. | The assembler reads 8.7 MB of text for SML (456,466 lines, measured), about twice that for SML2 (derived). Every game change means a firmware build. |
| ELF relocatable object written by JS | An ELF writer and the R_RISCV_* relocations (HI20, LO12_I/S, CALL, JAL, BRANCH, 32) | No assembler step | More code and more risk than the .S, and no gain: binutils is already in the toolchain |
| Position-dependent blob, loaded at run time | Compile for a fixed address, or ship a relocation list and relocate at load time. Load into PSRAM (executable with our sdkconfig, GBRV-001 platform reference §5.2-5.3). Calls to C go through a table of veneers. | Swap games without reflashing; can live in the 7.8 MB `files` FAT partition instead of the 8 MB app partition | The firmware cannot give fixed addresses cheaply (heap addresses are unknown), so a relocation list and a loader are needed anyway. C calls go indirect. Code runs from PSRAM rather than flash, so the comparison with gcc is no longer like for like. |

**Recommendation: the .S.** It keeps the gcc comparison like for like (both in flash XIP `.text`, both linked by
the same linker), and the backend's sharing of upper halves stays valid when every data section is 4 KB aligned
(below). Keep the blob loader in reserve as the answer to the partition-size problem (§6).

**Prototype (measured, `build/hirsurvey/asm-proto.js`).** The prototype prints SML's allocated machine functions as
assembler and builds them:

- Data addresses are printed as `lui rd, %hi(gbx_data+off)` and `addi rd, rd, %lo(gbx_data+off)`, and a
  load/store's low half as `%lo(...)(base)`.
- Tables become `.word gbx_fN` and `.word .Lf…` in the data.
- The ROM global is an `.incbin` of the cartridge file, so no ROM bytes are printed.

The first check was relocatability. Compiling the same O2 module with the data at 0x100000 and at 0x7f000000 gave
machine functions of the same shape: 8,219 `li` differ by exactly the base difference, with **0 shape differences
and 0 other differences**.

The second check was the printer itself, and it is **byte-exact**. The prototype prints the image compiled with
its data at 0x7f000000, a deliberately "wrong" base. Assembled with `riscv32-esp-elf-as -march=rv32im` and linked
by `riscv32-esp-elf-ld` with the data at 0x100000, it reproduces the book's own image compiled at 0x100000 byte for
byte: text 1,434,192 B and data 781,792 B. The linker did all the relocation:

- the `.S` is 8.7 MB, 456,466 lines, and assembles in 0.65-1.1 s;
- the object holds 8,309 R_RISCV_HI20, 2,265 LO12_I, 1,062 CALL_PLT, 2,961 JAL and 23,420 R_RISCV_32 relocations.

The table words in the data that hold text addresses (region, handler and jump tables) are R_RISCV_32
relocations, filled in by the linker as well.

One detail was needed to get there. gas expands a conditional branch whose offset is exactly +4,092 or -4,096
bytes, which the book keeps short (`emit.js:87`). SML has two such branches. gas does the same with `.insn b`. The
exact-mode printer therefore writes those two as the book's own (PC-relative) word. A production build lets gas
relax them, at a cost of 8 bytes.

**Why 4 KB alignment matters.** `address()` lets accesses in one block share a `li` of the upper part when
`full - lo` is the same (`select.js:315-321`). If each data section starts on a 4 KB boundary, `%hi(sym+off)` and
`%lo(sym+off)` split exactly as the backend split them at compile time. Then a shared upper half is valid wherever
the linker puts the section.

**What the selection change is (derived).** `known()` should return `{sym, add}` for an address, or a plain
number for a constant. `gaddr` and folded `gaddr+K` should emit `li rd, sym+add` with the symbol kept. `address()`
should key its shared base on `(sym, page)`. Folding two known operands with anything but `add` or `sub` of a
constant must be refused for addresses. The compile at two bases suggests that case never occurs, since no other
instruction differed. The book's own emitter keeps working if `emit()` resolves `sym+add` through `layout`, as it
does today.

### 3.2 (b) Globals and the memory the firmware owns

The book puts every global in one data image. On the P4 they belong in three places, chosen by Host IR region
(`ir.js:39-41`):

| Globals (Host IR region) | Size (SML / SML2) | Where on the P4 | Why |
|---|---|---|---|
| `RAM`, `st`, `T`, `horizon`, `bank`, `ints`, `ppu`, `tim`, `dev`, `SRAM`, `halted`, `HOST` (`ram`, `state`, `io`) | ~42 KB | internal DRAM (`.dram0.bss`), one 4 KB-aligned block | Hot, read and written on every block |
| `ROM` (`rom`) | 64 K / 512 K | **alias the firmware's embedded ROM** (`_binary_rom_<g>_gb_start`, `firmware/main/CMakeLists.txt:38-41`): `.set gbx_g_ROM, _binary_rom_sml_gb_start` | Already in flash; no second copy. Needs a per-global symbol, not `gbx_data+off`. |
| `RGN0`, `RGNX`, `OPS`, `CBS`, `LEN`, jump tables (`table`, `rom`) | 0.6 M / 4.3 M | flash `.rodata` (XIP via cache) | Read-only; RGNX is mostly zeros |

Two adaptations are needed whichever design is chosen:

- **Region tables must shrink.** RGNX indexes `bank << 15 | pc` (`engines.js:519-525`), so half of each bank's
  entries can never be used (pc < 0x4000 goes to RGN0). As it stands, the three images (text + data) sum to about
  14.4 MB against the 8 MB `factory` partition (`firmware/partitions.csv:4`). SML2's image alone is 8.0 MB. The
  current firmware with all three games is 3.2 MB.
  - Indexing by `(bank << 14) | (pc - 0x4000)` halves RGNX (derived: 2 MB for SML2).
  - A u16 group index into one function table halves it again.
  - A sorted per-bank key list searched like `gb_run.c:18-26` makes it a few KB.
  - RVC takes a fifth off the text: assembled with the C extension and linked with relaxation, SML's text is
    1,147,116 B, 0.80 of the book's 1,434,192 B (measured). The allocator prefers t0-t3 (`isa.js:46`,
    `regalloc.js:371`), which are outside RVC's 3-bit register fields (x8-x15 = s0, s1, a0-a5). An allocation order
    that prefers x8-x15 might save more (derived, untested).
- **Memory layout must coincide with our C structs** wherever both sides touch the same bytes (§4). The book's
  `RAM` keeps VRAM at +0, WRAM at +0x4000, OAM at +0x7E00 and HRAM at +0x7F80. Ours: `gb_t.wram[0x2000]` is
  directly followed by `hram[0x80]` (`runtime/gb.h:94-95`), and `struct ppu` has `vram[0x2000]` followed by
  `oam[0xa0]` (`runtime/ppu_span.h:15-17`). Either move the book's offsets (a constant change in `RAM_AT`,
  `BUS_FAST`, `LOCAL` and the devices' text) or pad our structs, then define `gbx_g_RAM` as an address inside `G`.

### 3.3 (c) Calling convention and registers

The book's code follows ilp32 already:

- **gp and tp are never used.** The allocator excludes them (`isa.js:41-49`; `chapters/11-backend.md:66`). Decoding
  every word of the three images found 0 reads and 0 writes of gp and of tp (measured). ESP-IDF's use of gp for
  linker relaxation and FreeRTOS's use of tp stay intact. With `.option relax`, the ESP-IDF linker may turn a
  generated `lui`+`addi`/`lw` pair into one gp-relative access when the target lies within ±2 KB of
  `__global_pointer$`. That is safe, because gp is the firmware's and the generated code never writes it.
- **Callee-saved registers.** s0-s11 are saved in the prologue when used (`regalloc.js:525-535`). The allocator
  hands out t0-t3, a0-a7 and s0-s11, and keeps t4-t6 as its own scratch registers. Calls to host functions clobber
  every ilp32 caller-saved register (`isa.js:49`, `rv32/index.js:59-61`). That matches what a gcc-compiled C
  function may do.
- **Stack.** Frames are rounded to 16 bytes (`regalloc.js:534-535`). The largest frame is 1,088 B (SML) or 1,120 B
  (SML2), measured. The call depth is shallow (`run` → `rgn_N` → bus/device helpers → host), so a few KB of stack
  is enough. The emulation task `emu` is created with a 16 KB stack (`firmware/main/app_main.c:521`), which is
  enough (derived).
- **ilp32f.** The book's code uses no floating-point registers or arguments, so ilp32 and ilp32f calls are the same
  at this boundary. The assembled object needs the ELF flag `EF_RISCV_FLOAT_ABI_SINGLE` to link with ESP-IDF
  objects: assemble with `-mabi=ilp32f -march=rv32imafc_zicsr_zifencei`. Measured on a test file: that gives
  `Flags: 0x3, RVC, single-float ABI`, while `-mabi=ilp32` gives `0x0`. With that `-march`, gas compresses
  instructions unless the file says `.option norvc`.
- **Interprocedural allocation** (`rv32/index.js:41-63`) assumes each internal callee writes only the registers it
  was compiled to write. That is fine as long as nothing but the book's functions calls the book's functions.
  `gbx_run` is the only entry from C. ISRs save the whole context and are unaffected.
- **Interpreter checks (measured).** The book's interpreter can check the calling convention at every call and
  return: sp 16-byte aligned (also at each host-import call), the return address, and sp, gp, tp and s0-s11
  preserved (`rv32-interp.js:10-14, 301-305`). `machineHost()` turns these checks off. With them forced on, SML's
  `machine()` image played 60 frames, all identical to `FullMachine`, with no violation.

### 3.4 (d) Host imports, calling our C

In the .S, a call to a host function is printed as a plain `call <c_symbol>` with arguments in a0-a2. The
stand-in body is not emitted (or emitted under another name). The C side, for `machine()`:

```c
/* gbx_glue.c — what the image's host imports become on the P4 (design (i)) */
extern uint8_t gbx_g_ppu[32];                 /* the image's PPU registers, devices.js FIELDS.ppu */
void ppu_draw(uint32_t y, uint32_t p0, uint32_t p1) {
  struct ppu *p = &G.ppu;                     /* vram/oam must alias the image's RAM, §3.2 */
  p->lcdc = gbx_g_ppu[0]; p->scy = gbx_g_ppu[2]; p->scx = gbx_g_ppu[3]; p->bgp = gbx_g_ppu[6];
  p->obp0 = gbx_g_ppu[7]; p->obp1 = gbx_g_ppu[8]; p->wy = gbx_g_ppu[9]; p->wx = gbx_g_ppu[10];
  p->wline = gbx_g_ppu[13]; p->wused = gbx_g_ppu[14]; p->wlineOf = (int16_t)rd32(gbx_g_ppu + 28);
  G.span(p, (int)y, (int)p0, (int)p1);        /* ppu_span_words / ppu_span_pie, runtime/ppu_span.c */
  gbx_g_ppu[13] = p->wline; gbx_g_ppu[14] = p->wused; wr32(gbx_g_ppu + 28, (uint32_t)(int32_t)p->wlineOf);
}
void ppu_vblank(void) { G.frame_done = 1; }   /* the firmware's LCD hand-off reads G.ppu.fb */
```

This mirrors `machineHost()`'s handlers (`devices.js:1671-1689`). For `hosted()` (design (ii)) the imports are the
bus:

```c
/* design (ii): the image's slice calls our devices at the access's M-cycle t (relative to the slice's base) */
/* gb_read8/gb_write8 (runtime/gb.h:174-186), not the _slow functions: the book also routes VRAM, cartridge RAM and
 * writes to the MBC registers here (hosted.js:89-107, is_device), and our runtime may map some of those as pages */
uint32_t dev_rd(uint32_t a, uint32_t t) { uint8_t v = gb_read8(&G, (uint16_t)a, base + 4 * t); after(); return v; }
void dev_wr(uint32_t a, uint32_t v, uint32_t t) { gb_write8(&G, (uint16_t)a, (uint8_t)v, base + 4 * t); after(); }
static void after(void) {                     /* what host.js's after() hands back (host.js:92-97) */
  gbx_g_ints[0] = G.hram[0x7f]; gbx_g_ints[1] = G.if_;
  gbx_g_horizon = G.frame_done ? 0 : to_mcycles(G.horizon - base);  /* recomputed after a write */
  gbx_g_bank = G.rom_bank;
}
```

### 3.5 (e) Jump tables and absolute addresses

In the .S they become ordinary relocations: `lui` and `lw` with `%hi/%lo(table+off)` for each switch, `.word label`
for each entry (R_RISCV_32), and `.word gbx_fN` for the handler and region tables. With the blob option they would
need a load-time relocation list: one R_RISCV_32 per non-zero table word, and HI20/LO12 pairs per data-address `li`
(8,219 for SML).

### 3.6 Pseudocode of the proposed output stage

```text
emitAsm(m, {game, sections}):                       # m: the O2 module
  lay   = layoutBySection(m)                        # per section (state→DRAM, table/rom→.rodata, ROM→alias),
                                                    # each section 4 KB aligned, offsets as IR.layout does
  mfs   = compile(m, {select: {symbolic: true}})    # selection keeps {sym, add} on li/address bases
  out   = [".option norelax" (or relax), ".option rvc" if wanted]
  for f, mf in mfs:
    if f.host: continue                             # the C side provides it
    out += ".section .text.gbx.<game>,\"ax\"", label(f)
    for block b in mf.blocks:
      out += localLabel(f, b)
      for mi in b.insts:
        case li with sym:  "lui rd, %hi(sym+add)"; if lo(add) != 0: "addi rd, rd, %lo(sym+add)"
        case li:           "li rd, imm"
        case load/store with base sym: "op rd, %lo(sym+add)(rs1)"
        case lahi:         "lui rd, %hi(table)"; case lw with table: "lw rd, %lo(table+imm)(rs1)"
        case call f:       "call " + (f.host ? cName(f) : label(f))
        case callr/jr:     "jalr ra|zero, 0(rs1)"
        case j L:          omit if L is the next block, else "j L"
        case bcc:          "<cc> rs1, rs2, L"       # gas relaxes out-of-range branches itself
        default:           the RV32IM mnemonic
  for global g in m.globals:
    if g is ROM:           ".set gbx_g_ROM, _binary_rom_<game>_gb_start"
    else:                  section(g); ".balign 4096" at section start; label(g);
                           bytes, with ".word label(fn)" at each g.refs index
  for each jump table:     ".section .rodata.gbx"; label; ".word localLabel(f, L)" per entry
  write <game>.S; add to firmware/main CMake SRCS; firmware calls gbx_run() from its loop
```

## 4. Two integration designs

| | (i) Whole machine in Host IR (`machine()`), only drawing in C | (ii) CPU regions in Host IR (`hosted()`), our C devices |
|---|---|---|
| Replaces | `gb_run.c` dispatcher, blocks, interpreter, and `gb_core.c`/`gb_ppu.c` device timing | `gb_run.c`'s block dispatch and our generated C blocks; keeps `gb_core.c`, `gb_ppu.c`, the interpreter |
| C glue | `ppu_draw` and `ppu_vblank` (§3.4); keys written into `dev.keys` + joypad IF + horizon (`devices.js:1700-1714`); BOOT state into `st` (`devices.js:1630-1636`); cartridge RAM saves from `SRAM` | `dev_rd`/`dev_wr` (§3.4); a slice loop like `host.js:134-169`: copy registers in and out, T base, dispatch interrupts/halt/halt bug in C (`gb_service_interrupt`), catch up after a slice |
| Memory aliasing | the image's `RAM` VRAM/OAM must be `G.ppu.vram`/`oam` (renderers read them) | the image's WRAM/HRAM must be `G.wram`/`G.hram`; ROM aliases `G.rom`; `bank` mirrors `G.rom_bank` (MBC1 mode-1 bank 0 is never used by our ≤512 KB games) |
| What must be built | output stage; glue; RAM layout change; firmware loop; region-table shrink | output stage; glue; RAM layout change; slice loop; table shrink |
| Behaviour vs today | **Different device model.** The book has no serial transfer (`devices.js:850-970` handles SB only; ours `gb_core.c:98-119`), reads sound registers as 0xFF (`full.js:128`), and has a 36 T-cycle VBlank phase difference after LCD-on (measured, §4.1) | **Same device model**; the CPU comes from the same specification (§4.1) |
| Verification | against the book's `FullMachine` (JS) on the host: per-frame md5/FNV + T, generated with the same keys and replayed on the chip; plus the interpreter run on the host (done here, 300/300 frames) | against **our existing per-frame FNV + cycle lists** (`build/games/<g>/hashes.txt`, `gbrv.py` `#HASH` lines), unchanged; plus a slice-level lockstep against `gb_interp_step` (state compare when a slice returns) |
| Expected gain | Devices compiled with the CPU; but on our games devices cost 35-56 K instructions a frame in the book's form (§2), so fast paths (STAT, lines, DMA) matter more than on the book's games | Measures the backend alone, on the CPU's part; devices stay as fast (or slow) as today |
| Risk | High: two machines diverge; a frame-identical check against our runtime is impossible until the models are aligned; our features (serial, saves, LCD-off frames, status bar stats) need re-plumbing | Medium: per-access time conversion (M vs T, base per slice, wrap); `after()` must hand back exactly the horizon our dispatcher would compute; HALT/STOP are left to C |

### 4.1 Evidence for the verification rows (measured)

- **CPU semantics agree.** GBRV-001's oracle test replays the book's specification against our interpreter: "500
  opcodes, 1462272 vectors (93978 data accesses), 0 mismatching vectors", including the T offset of every bus
  access (= 4 x the spec's M-cycle index); HALT and STOP were excluded (GBRV-001 `log/04-diary-cpu-oracle-test.md:71-79,
  163-164`). Design (ii) therefore makes the same accesses at the same times as our interpreter.
- **Device models differ.** I ran `build/hirsurvey/model-diff.js` for SML with no keys for 1,200 frames, comparing
  our host binary in interpreter mode with `FullMachine`, using FNV-1a of the shades:
  - The first frame matches (t = 65,668, same hash).
  - After the game switches the LCD back on, the VBlank times keep a constant offset: ours 1,070,040, 1,140,264, ...
    against the book's 1,070,076, 1,140,300, .... That is 36 T-cycles.
  - Matched by time, no further frame lines up.
  - 387 of the book's 414 distinct pictures also occur in ours.
  - Our `gb_run_frame` also returns a frame every 70,224 cycles while the LCD is off (`gb_run.c:48-59`); the book's
    `runFrames` waits for a real VBlank.
- **The book's pipeline is self-consistent on our games.** Both `machine()` and `hosted()` matched `FullMachine`
  for 300 / 300 frames (§2).

### 4.2 Glue loop for design (ii), pseudocode

```c
int gbx_run_frame(gb_t *g) {                       /* replaces gb_run_frame's block path */
  uint32_t limit = g->cyc + GB_CYCLES_PER_FRAME;
  for (;;) {
    /* events, halt, EI delay, interrupt dispatch: exactly gb_run.c:55-83 (C, unchanged) */
    ...
    g->horizon = BEFORE(limit, g->next_event) ? limit : g->next_event;
    if (pc_has_region(g)) {                        /* else gb_interp_run, as today */
      base = g->cyc;                               /* M-cycle times in the image are relative: no wrap */
      to_image(g);                                 /* st: A..HBUG, SP, PC; ints; T = 0;
                                                      horizon = (g->horizon - base) / 4 (+1, host.js:66-69) */
      gbx_run();                                   /* runs regions until T >= horizon, an enabled IRQ, HALT */
      from_image(g);                               /* registers back; g->cyc = base + 4 * T */
      if (!BEFORE(g->cyc, g->next_event)) gb_service_events(g);
      continue;
    }
    gb_interp_run(g, g->horizon);
  }
}
```

The SML `hosted()` run took 809 slices in 300 frames, i.e. 2.7 slices a frame (measured), so copying about 24 bytes
of state per slice costs nothing.

## 5. Effort and order

Estimates are in working days for one agent who knows this repository (derived, not measured).

| # | Step | Effort | Exit check |
|---|---|---|---|
| 1 | Fork the backend's selection into `recomp/hir/` (do not edit the book): `{sym, add}` on data addresses; per-section layout with 4 KB alignment; region-table shrink option | 1-1.5 d | Compile at two layouts; the machine functions differ only in symbolic fields |
| 2 | The .S printer (start from `build/hirsurvey/asm-proto.js`), RVC on; host-function calls to C symbols | 1 d | The .S linked at the book's layout reproduces the book's image byte for byte (non-RVC); the RVC build runs (step 4) |
| 3 | Design (ii) glue in C (slice loop §4.2, `dev_rd`/`dev_wr`, RAM aliasing), checked **on the host** first: `toC()` of the same O2 `hosted()` module compiled for x86 and linked with our runtime and the glue. `toC()` already prints SML's O2 `hosted()` module (20.6 MB of C) and gcc -O2 compiles it for x86 in 90 s (measured) | 1.5-2 d | Host: per-frame hashes for 8,000 frames equal `build/games/sml/hashes.txt` |
| 4 | Firmware: link the .S (one game), `gbx_run_frame` behind a console switch (`engine gcc|hir`), the existing `bench` | 1-1.5 d | Same hashes for both engines; `bench` µs per frame, renderer `none` and `words` |
| 5 | The like-for-like backend comparison: `toC(m)` (`book/lib/hir/c.js:23-66`) of the **same O2 module**, compiled by gcc into the firmware, host functions as extern C | 1 d | Three numbers per game on the chip: our recompiler + gcc, Host IR + gcc, Host IR + the book's backend |
| 6 | Metroid II and SML2: table shrink, partition budget (one game per build or the PSRAM blob loader) | 1-2 d | All three games' hashes on the board |
| 7 | Only if the devices dominate: design (i) behind the same switch, its oracle being `FullMachine` hashes generated on the host | 3-5 d | Board hashes equal the host's `FullMachine` lists |

Recommended order: 1 → 2 → 4 (SML, design (ii)) → 5 → 6, and 7 only on evidence. Steps 1-2 can start now on the
host, independently of the main agent's region work in `recomp/` and `runtime/gb_run.c`.

Why step 3 goes through C. The RV32 image cannot run against our C devices on the host: our runtime is compiled for
x86 there, and the book's interpreter runs only RV32 with JavaScript handlers. `toC()` prints the very module the
backend compiles, so the x86 build of it exercises the glue (state hand-over, M-cycle/T-cycle conversion, horizon,
RAM aliasing) before anything is flashed. On the board, the book's backend then replaces only the code generator
underneath the same glue. The same C file, cross-compiled, is step 5's gcc baseline.

## 6. Risks

1. **Partition budget.** The images as the book sizes them total ~14.4 MB against an 8 MB app partition. SML2's
   alone is 8.0 MB. Shrinking the tables and RVC are needed before more than one game fits. The fallback is loading
   from `/files` into PSRAM.
2. **Speed is not guaranteed.** The book's image retires 100-175 K instructions a frame where our gcc build takes
   about 151-426 K cycles on the chip. The GBRV-001 platform reference (§5.4) gives a CPI of 1.28-1.72 for C running
   from flash. At that CPI, SML's 175 K instructions would be 224-301 K cycles, i.e. 0.62-0.84 ms a frame, against
   today's 0.42 ms (derived, rough: different device code on each side). Cache behaviour adds to that: the text is
   1.4-3.1 MB, the L2 cache is 128 KB shared by flash and PSRAM, and a flash line miss costs about 3.5-4 µs (derived
   in the same reference). Only the on-chip A/B decides.
3. **Device-model divergence** (design (i)): 36-cycle LCD-on phase, no serial, sound reads 0xFF. Frame hashes
   cannot be compared with today's runtime.
4. **Host build cost.** O2 takes 25-91 s and the backend 12-25 s; peak RSS is up to 2 GB per game; the `.S` is
   8.7 MB for SML. That is acceptable for CI-like builds, slow for iteration. Cache the O2 module per (ROM, profile).
5. **Time representation.** The book compares M-cycles unsigned (`regionFunction`'s `late`, `engines.js:640-646`)
   and is not wrap-safe after 2^32 M-cycles (68 minutes). Rebase T at each slice (§4.2).
6. **Coverage differences.** The book's discovery plus training compiles 26-37 % more SM83 code than our profile
   (SML: 8,828 vs 6,833 instructions). Code that runs from RAM still goes through the fallback in both systems.
7. **Far-bus traffic in design (ii).** Every access the book's bus does not handle inline becomes a C call:
   VRAM, cartridge RAM, OAM, the registers and IE. SML2 keeps its stack in cartridge RAM and makes 320 `wr_far` and
   149 `rd_far` calls a frame (§2). If that shows up on the chip, add cartridge RAM to the inline bus when it is
   enabled. That is a change in the forked `BUS_FAST`.
8. **Upstream drift.** The book is upstream reference code (AGENTS.md). Fork `select.js`/`emit.js` changes into
   our tree rather than editing `imports/`.

## 7. Reproducing the numbers

All scratch files live in `build/hirsurvey/` (ignored). Run from the repository root.

```bash
# §2 — the pipeline on each game (machine(): devices in Host IR)
node build/hirsurvey/run.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --train 400 --frames 300 \
  --mode machine --out build/hirsurvey/sml-machine.json --keep build/hirsurvey/sml-img
node build/hirsurvey/run.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --train 400 --frames 300 \
  --mode hosted --out build/hirsurvey/sml-hosted.json
node --max-old-space-size=16000 build/hirsurvey/run.js --rom "roms/Metroid II - Return of Samus (World).gb" \
  --train 600 --frames 300 --mode machine \
  --train-keys "280:start:5,380:start:5,450:start:5,500:right:60,520:a:10" --keys "300:start:5,400:start:5" \
  --out build/hirsurvey/metroid2-machine.json
node --max-old-space-size=24000 build/hirsurvey/run.js \
  --rom "roms/Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb" --train 600 --frames 300 --mode machine \
  --train-keys "180:start:5,280:a:5,380:start:5,450:right:100,480:a:8" --keys "200:start:5,300:a:5,400:start:5" \
  --out build/hirsurvey/sml2-machine.json
# §3 — the assembler prototype (relocatability, byte-exact printer, RVC size, ABI checks)
node build/hirsurvey/asm-proto.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --frames 60
# §2 — the same O2 hosted() module through toC() and gcc (x86 and riscv32-esp-elf)
node build/hirsurvey/toc-check.js --rom "roms/Super Mario Land (World) (Rev 1).gb" --mode hosted
# §4.1 — our runtime (interpreter) vs the book's FullMachine
cp build/host/gbrv-host-sml build/hirsurvey/gbrv-host-sml.snapshot
node build/hirsurvey/model-diff.js --rom "roms/Super Mario Land (World) (Rev 1).gb" \
  --bin build/hirsurvey/gbrv-host-sml.snapshot --frames 1200
```

The scripts are scratch tools; copy them into `tests/` or the ticket's `scripts/` before relying on them.
`build/hirsurvey/sml-img/data.bin` and the `.o`/`.elf` files contain the ROM and must stay in `build/`.
