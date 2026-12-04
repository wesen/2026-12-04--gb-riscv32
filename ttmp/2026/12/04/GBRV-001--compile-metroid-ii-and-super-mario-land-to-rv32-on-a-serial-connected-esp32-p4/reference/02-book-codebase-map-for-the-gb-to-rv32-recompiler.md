---
Title: Book codebase map for the GB to RV32 recompiler
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: reference
Intent: long-term
Owners: []
RelatedFiles:
    - Path: imports/one-machine-many-targets/book/lib/sm83/spec.js
      Note: SM83 templates in sem; decode()
    - Path: imports/one-machine-many-targets/book/lib/sm83/step.js
      Note: HALT/EI/interrupt dispatch step
    - Path: imports/one-machine-many-targets/book/lib/sem/core.js
      Note: sem language, evaluator, JS compiler, timing
    - Path: imports/one-machine-many-targets/book/lib/sem/specialize.js
      Note: block specializer (residual programs)
    - Path: imports/one-machine-many-targets/book/lib/gb/machine.js
      Note: DMG model, scheduler, timer, BG-only PPU, block cache
    - Path: imports/one-machine-many-targets/book/lib/gb/full.js
      Note: FullMachine (sprites, window, joypad, DMA, MBC1/3/5)
    - Path: imports/one-machine-many-targets/book/lib/static/discover.js
      Note: static code discovery
    - Path: imports/one-machine-many-targets/book/tools/host/static.js
      Note: static recompiler to C
    - Path: imports/one-machine-many-targets/book/tools/host/tiers.js
      Note: C runtime, templates, build/run on RV32 interpreter
    - Path: imports/one-machine-many-targets/book/lib/ppu/span.c
      Note: C span renderers incl. model-SIMD ppu_span_vec
    - Path: imports/one-machine-many-targets/book/tools/host/rv32-interp.js
      Note: RV32IMF interpreter; custom-0 model SIMD (options.vector)
    - Path: ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/01-book-fullmachine-smoke.js
      Note: experiment 01 (boot smoke test)
    - Path: ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/02-book-discover-stats.js
      Note: experiment 02 (discovery statistics)
    - Path: ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/03-book-span-renderers.js
      Note: experiment 03 (span.c vs JS PPU on real games)
    - Path: ttmp/2026/12/04/GBRV-001--compile-metroid-ii-and-super-mario-land-to-rv32-on-a-serial-connected-esp32-p4/scripts/04-book-discover-seeded.js
      Note: experiment 04 (discovery seeded with dynamic JP HL targets)
ExternalSources: []
Summary: "What the imported book workspace provides for statically recompiling Metroid II, Super Mario Land and Super Mario Land 2 to RV32 on the ESP32-P4: module APIs with data shapes, machine-model fidelity versus DMG hardware, the static recompiler's C, the span renderers and their model SIMD ops, and four experiments on the real ROMs (all three boot on the book's FullMachine; static discovery finds only 9-92% of executed code)."
LastUpdated: 2026-12-04T01:06:27.251211238-05:00
WhatFor: "Deciding what to reuse from imports/one-machine-many-targets/book and what to build for the GB to RV32 recompiler."
WhenToUse: "Before designing or implementing any part of the recompiler, the runtime, the PPU port or the oracle."
---

# Book codebase map for the GB to RV32 recompiler

All paths below are relative to `imports/one-machine-many-targets/book/` unless they start with `ttmp/` or
`roms/`. Line numbers refer to the files as imported in commit `6552b83`. "Real games" means the three ROMs in
`roms/`: Metroid II (MBC1+RAM+battery, cart type 0x03, 16 banks, 8 KB RAM), Super Mario Land (MBC1, type 0x01,
4 banks, no RAM) and Super Mario Land 2 (MBC1+RAM+battery, type 0x03, 32 banks, 8 KB RAM). All three are DMG-only
(header 0x143 = 0x00, 0x146 = 0x00).

## 1. Verdict in one page

**Reusable as is**

- The CPU specification (`lib/sm83/spec.js`, `lib/sm83/step.js`) in the `sem` language (`lib/sem/core.js`): all
  511 SM83 templates with M-cycle timing, the HALT bug, EI delay, interrupt dispatch. It is the single source from
  which every engine, the specializer, discovery and the C emitter are generated. It ran all three real games
  through boot, title and first gameplay with no exception and no illegal opcode (experiment 01).
- The block specializer (`lib/sem/specialize.js`): constant folding of ROM bytes, flags kept in an environment and
  written once at block exit, sync-point detection by bus effect class, per-bank promises. This is the core of a
  recompiler and needs no change.
- The FullMachine (`lib/gb/full.js` over `lib/gb/machine.js`) as the **oracle** (differential reference) for the
  recompiled code: it boots all three games, the `step` and `blocks` engines produce identical frames at every 60th frame checked, and it runs
  at 800-1400 frames/s in Node (experiment 01).
- The C span renderers (`lib/ppu/span.c`): pixel-exact against the FullPPU on all three real games for 600
  frames, all five variants (experiment 03). `ppu_span_words` (plain RV32IM) costs ~11 RV32 instructions per pixel
  on these games; the model-SIMD `ppu_span_vec` ~8.

**Reusable with changes**

- `tools/host/static.js` + `tools/host/tiers.js`: the generated-C shape (blocks as C functions or labels, a
  dispatcher keyed by `bank:pc`, a template-interpreter fallback, a horizon check per block) is the right
  skeleton, but the runtime around it is a CPU-only test harness (flat 32 KB RAM, no devices, `sync_at` only
  counts, 32-bit `T`), the dispatch tables are dense (`nbanks * 0x8000` entries), and the `goto` linkage puts
  every block into one C function, which took riscv32-esp-elf-gcc 14.2 184 s and 788 MB to compile for SML alone.
- `lib/hir/hosted.js` / `lib/hir/host.js`: the right split (compiled CPU, devices in the host, `dev_rd/dev_wr`
  callbacks, `T`/`horizon`/`ints` shared), but every non-WRAM/HRAM access is a host call, including cartridge
  SRAM, where SML2 keeps its stack.

**Missing for real games**

1. **Code discovery does not find the games' code by itself.** Recursive descent finds 8-17% and the value
   analysis 16-42% of the instructions the games actually execute in 600 frames (42% for SML2 after 7.9 minutes
   of analysis); `allBanks` recursive descent reaches 50-91% by over-approximating. Two things block it: `JP HL`
   computed jumps (1-3 distinct sites run per game) and calls into 0x4000-0x7FFF with an unknown bank. Seeding
   discovery with the 5-12 dynamic `JP HL` targets observed on the oracle and using `allBanks` covers **100%** of
   the executed code in all three games (experiment 04), at the price of 7k-114k "found" instructions (much of it
   data decoded under the wrong bank). A real recompiler needs jump-table recognition or oracle-trace entries,
   bank inference per call site, and a runtime fallback.
2. **Sound.** No APU at all: reads of 0xFF10-0xFF3F return 0xFF (`lib/gb/full.js:128`). Metroid II reads NR51
   (0xFF25) 26 times in 600 frames, presumably read-modify-write. A real APU (registers with read masks, four
   channels, frame sequencer) has to be written.
3. **A device runtime in C.** The JS FullMachine's PPU/timer/joypad/MBC/scheduler exist only in JavaScript;
   `span.c` covers only pixel drawing. The scheduler (lazy catch-up, horizon, STAT/VBlank/timer events), the
   timer, the MBC1 with RAM, OAM DMA and the joypad must be ported to C for the P4.
4. **Code in RAM.** Each game executes code at 6 distinct HRAM addresses, ~49k steps per 600 frames (~82 per
   frame, consistent with the standard OAM-DMA wait routine; experiment 02). Static code can never cover it;
   it needs an interpreter fallback (the templates engine already exists) or a recognizer for the DMA routine.
5. Smaller fidelity gaps (section 4): STOP never wakes, serial never completes, PPU mode-3 length fixed, no
   VRAM/OAM access blocking, LY=153 quirk absent, DIV starts at 0.

## 2. How the pieces fit

```
lib/sem/core.js          the sem language: expressions, statements, evaluator, JS compiler, timing analysis
   |
lib/sm83/spec.js         511 SM83 templates + bus map (effect classes)      lib/sm83/step.js  HALT / EI / IRQ step
   |                                   |                                                  |
   +--> lib/sem/fold.js (operand binding)                                                 |
   +--> lib/sem/specialize.js  specializeBlock(machine, code, pc) -> residual block ----+  |
   +--> lib/static/discover.js discover(rom, opts) -> found/leaders/states            |  |
   |                                                                                    v  v
lib/gb/machine.js  Machine (CPU step or blocks, PPU BG-only, timer, lazy scheduler) <- engine: 'step' | 'blocks'
lib/gb/full.js     FullMachine (sprites, window, joypad, OAM DMA, MBC1/3/5 + RAM)  == the oracle
   |
lib/host/c.js      sem -> C expressions/statements
tools/host/tiers.js  C runtime (CPU only), templates as C, engines, clang->RV32 build, run on rv32-interp
tools/host/static.js discover -> blocksOf -> tableProgram/gotoProgram C -> build/run -> compare with Machine
lib/hir/*            the same engines through the book's own Host IR and RV32 backend (lib/hir/rv32/*)
lib/hir/hosted.js + lib/hir/host.js   compiled CPU + FullMachine devices in the host (dev_rd/dev_wr)
lib/ppu/span.c + tools/ppu/spans.js   C span renderers checked pixel for pixel against FullPPU
tools/host/rv32-interp.js            RV32IMF interpreter with a custom-0 model SIMD unit (options.vector)
```

## 3. Module map

### 3.1 `lib/sem/core.js` — the semantics language

**What it does.** Defines a tiny typed IR in which instruction semantics are written, plus an evaluator, a
compiler to JavaScript, and analyses. Nothing in it knows the SM83 (`lib/sem/core.js:16`).

- Expressions (`core.js:11-14`): `const(w,v) | loc(name) | tmp(name) | imm(i) | op(kind,args)`; ops `add sub and
  or xor not` (w->w), `eq ult` (->1), `ite`, `slice(x,lo,n)`, `concat(hi,lo)`, `zext`, `sext`; widths <= 32.
- Statements: `let set ifetch load store tick if`. Every `ifetch/load/store` and each `tick` unit is one M-cycle
  at its position: time is statement position (`core.js:6-9`).
- Bus effect classes (`core.js:28-35`): `static private shared device remap none`. These drive the specializer's
  sync points and the C emitter's direct RAM accesses.

**Exported API** (`core.js:302`):

| Function | Signature | Returns |
|---|---|---|
| `defineMachine` | `({name, locations: {loc: width}, bus: [{lo,hi,name,read,write}]})` | frozen machine with `regionAt(a)` (`core.js:37-50`) |
| `builder` | `(machine)` | `{c, loc, tmp, imm, add, ..., let, t, set, ifetch, load, store, tick, if, reset}` (`core.js:53-97`) |
| `template` | `({id, mnemonic, length, fetch, body})` | frozen template (`core.js:101-103`) |
| `evalExpr` | `(e, env{st,tmp,imm})` | number (`core.js:106-130`) |
| `execStmts` | `(stmts, env{st,tmp,imm,pc0,cyc}, io{read(a,cyc,kind), write(a,v,cyc)})` | mutates env (`core.js:134-147`) |
| `compileStmts` | `(stmts)` | `{src, fn(st, io, pc0, imm, cyc) -> cyc}` (`core.js:152-197`) |
| `readSet` / `writeSet` | `(tpl)` | `{locs, imms, maxLoads}` / `[loc]` (`core.js:202-224`) |
| `timing` | `(tpl)` | `[{choice, events:[{id,kind,cycle,n}], cycles}]` per path (`core.js:228-247`) |
| `effectOf` | `(machine, addr, 'read'\|'write')` | `{region, cls}` (`core.js:250-253`) |
| `show`, `showStmts`, `showTemplate` | printing | strings |

**Example** (`showTemplate(decode(0x3C))`, run in the scratchpad):

```
op:3C  INC A  (1 byte)
  decode: ifetch 0
  let v = A
  let r = (v + 1)
  A := r
  FZ := (r == 0)
  FN := 0
  FH := (v[3:0] == 0xF)
readSet {"locs":["A"],"imms":[],"maxLoads":0}   writeSet ["A","FH","FN","FZ"]
timing(JR NZ,e8) -> [{choice:"T", cycles:3}, {choice:"F", cycles:2}]
```

**Use in the recompiler.** Keep as the single source of truth; generate both the C fallback interpreter and the
block code from it, as the book does. Nothing to change.

### 3.2 `lib/sm83/spec.js` — the SM83 templates

**What it does.** Declares the DMG+MBC1 machine (locations A..L, SP, PC, flags as four 1-bit locations FZ FN FH
FC, IME, EIP (EI pending), MODE (0 run, 1 halt, 2 stop, 3 locked), HBUG, IE, IF) and its bus map with effect
classes (`spec.js:11-33`): ROM `static` read / `remap` write; VRAM and OAM `shared`; SRAM, WRAM, echo, HRAM
`private`; IO and IE `device`; 0xFEA0-0xFEFF `none`. Builds 255 base + 256 CB templates (`spec.js:255-257`).

- `decode(b0, b1) -> template` (`spec.js:260`); exports `{machine, templates, decode, R8, ALU, ROT, COND, hex2}`
  (`spec.js:262`). Template ids are `op:XX` / `cb:XX`.
- HALT: halts, or with IME=0 and an interrupt pending arms the HALT bug (`spec.js:137-143`).
- STOP is 2 bytes and sets MODE=2 (`spec.js:154`); illegal opcodes set MODE=3 (`spec.js:132-133`).
- EI sets EIP only (`spec.js:217`); DI clears IME and EIP (`spec.js:216`); RETI sets IME immediately
  (`spec.js:204`).

**Use.** Unchanged. Note SRAM is classed `private` (no sync point), which is right for SML2's SRAM stack but
means a store with RAM disabled is not seen as special by the specializer; the runtime must gate it.

### 3.3 `lib/sm83/step.js` — one CPU step

Three bodiless templates (`step.js:25-50`): `cpu:halted` (wake when `IE & IF & 0x1F`), `cpu:boundary` (`IME |=
EIP; EIP = 0`), `irq:dispatch` (IME=0, 2 idle cycles, push PC high, re-read IE/IF, push low, clear the lowest
pending IF bit, 1 cycle, jump to 0x40/48/50/58/60; 5 M-cycles; the IE-overwritten-by-push quirk modelled).

- `step(st, io, evaluator=false) -> M-cycles` (`step.js:57-76`). Order: halted? -> `MODE>=2` idles 1 cycle
  forever (`step.js:66`, "nothing in this book wakes a stopped CPU") -> dispatch if `IME && pending` -> boundary
  -> fetch (HALT bug re-reads the byte, `step.js:69-72`) -> decode -> run compiled template.
- `st` shape: `{A,B,C,D,E,H,L,SP,PC,FZ,FN,FH,FC,IME,EIP,MODE,HBUG,IE,IF}` (numbers). `io`: `{read(a, cyc,
  kind), write(a, v, cyc)}` where `cyc` is the M-cycle within the step.
- Example: from the post-boot state at PC=0x100 with `LD A,5`: `step()` returns 2, A=5, PC=0x102.

**Use.** The C fallback interpreter's `step1` (tiers.js:91-100) is the generated twin but **drops halted/dispatch**
(it only does `IME |= EIP`); the full logic must be in the C runtime (as `lib/hir/host.js` does in JS).

### 3.4 `lib/sem/fold.js` — operand binding

`bindOperands(tpl, bytes) -> template` replaces `imm(i)` with bytes and folds constant subtrees through the
evaluator (`fold.js:29-31`); `foldExpr(e, bytes)` (`fold.js:11-18`). Example: `bindOperands(LD A,n8,
[0x3E,0x05])` body = `ifetch 1; A := 5`. Superseded by the specializer for the recompiler.

### 3.5 `lib/sem/specialize.js` — the block specializer

**What it does.** Online partial evaluation of consecutive templates from `pc` while code is in static memory
(`specialize.js:4-21`). Known: PC, instruction bytes, constant-address ROM reads and everything computed from
them. Locations live in an environment and are written once at block exit (`specialize.js:129-133`).

- `specializeBlock(machine, code{bank, read(a)}, pc0, opts{maxInstrs=32, eager, known, stopAt}) -> block|null`
  (`specialize.js:29-202`).
- Block ends (`specialize.js:19-21`, `160-195`): PC unknown, branch on an unknown value, store to a non-private
  constant address (`store to device|shared|remap|none`), write of IME/EIP/MODE/HBUG/IE/IF, code leaves static
  memory, `stopAt` leader, 32 instructions. A store to an unknown address becomes a run-time class check
  `if sync(addr) {exit} else {continue}` (`specialize.js:136-153`, `186-193`).
- A block that read any byte from 0x4000-0x7FFF carries `promise = {bank}` (`specialize.js:37-38`).
- Result shape: `{pc, promise, instrs:[{pc, tpl, bytes, frame, cycles, check}], end, tpl (residual template, id
  'block:<bank>:<PC>'), cycles:{min,max}}` (`specialize.js:183`, `199-201`).
- `deadCode(stmts)` removes unread residual temporaries (`specialize.js:227-240`); `showResidual(ss)` prints
  (`specialize.js:215-224`).

**Example** (hand-made ROM: `LD A,0; INC A; LDH [0x80],A; LD [0x2000],A; CALL 0x4000`):

```
{"pc":256,"promise":null,"end":"store to remap","cycles":{"min":10,"max":10},
 "instrs":[{"pc":"100","tpl":"LD A, n8","bytes":[62,0],"cycles":0}, {"pc":"102","tpl":"INC A",...,"cycles":2},
           {"pc":"103","tpl":"LDH [n8], A",...,"cycles":3}, {"pc":"105","tpl":"LD [n16], A",...,"cycles":6}]}
  tick 5
  store 0xFF80, 1
  tick 3
  store 0x2000, 1
  A := 1
  PC := 0x108
  FZ := 0
  FN := 0
  FH := 0
```

**Use.** Core of the recompiler; reuse unchanged. On the real games the FullMachine's `blocks` engine
specialized 667 (Metroid II), 825 (SML) and 735 (SML2) blocks in 600 frames and ran 86%, 76% and 88% of its steps as whole blocks
with identical frames (experiment 01).

### 3.6 `lib/gb/machine.js` — the Chapter 2 DMG

**What it does.** CPU (step or blocks), a background-only PPU, the timer, a lazy scheduler. Time in T-cycles
(`machine.js:5-6`). Options (`machine.js:11-22`): `access 'cycle'|'instruction'`, `render 'dot'|'frame'`,
`sched 'lookahead'|'step'`, `engine 'step'|'blocks'`, `trace`, `compile(block,key)`.

- `new Machine(rom, opts)`; `m.step() -> M-cycles`; `m.runUntil(T)`; `m.runFrames(n)`; `m.frame` (Uint8Array
  160x144 of shades 0-3); `m.st`, `m.t`, `m.bank`, `m.stats`, `m.blocks` (`machine.js:191-296`).
- Scheduler: devices are advanced lazily; a bus access whose region class is `shared|device|remap` is a sync
  point that catches devices up to that access's M-cycle (`machine.js:208-224`, `227-238`); after a step, if
  `t > horizon` the devices catch up and `horizon = min(ppu.nextEvent(IE), timer.nextEvent(IE))`
  (`machine.js:241`, `268-274`). HALT with lookahead jumps straight to the horizon (`machine.js:251-258`).
- Blocks engine: `block(pc)` caches per `0:pc` if the block is in bank 0 and read nothing banked, else per
  `bank:pc` (`machine.js:277-293`); a block runs whole only if `t + 4*cycles.max <= horizon`
  (`machine.js:260-264`).
- Exports `{Machine, PPU, Timer, BOOT, FRAME, DOTS_PER_LINE, LINES, MODE3, MODE0, W, H, SYNC, regionClass}`.

**Use.** The scheduling design (sync points by effect class, horizon from the next possible interrupt, HALT
skipping) is exactly what the C runtime on the P4 should implement. Experiment 01: the CPU is awake only 16-34%
of M-cycles on these games; HALT skipping is the largest single speed lever.

### 3.7 `lib/gb/full.js` — the FullMachine (the oracle)

Adds what games need (`full.js:1-11`): `FullPPU` with sprites (10 per line, x then OAM order, 8x16, flips,
OBJ-behind-BG, OBP0/1) and the window with its own line counter (`full.js:17-88`); joypad with P1 select bits and
the joypad interrupt (`full.js:106-119`); OAM DMA (instant, `full.js:152`); MBC1/MBC3/MBC5 by header type with
RAM size from 0x149 (`full.js:92-104`, `120-154`). Sound reads 0xFF (`full.js:128`).

- `new FullMachine(rom, {engine})`; `m.press(key, down)` with keys `right left up down a b select start`
  (`full.js:15`); everything else as `Machine`. Exports `{FullMachine, FullPPU, KEYS, MBC}`.
- Caveat: `runFrames(n)` never returns while the LCD is off (frames are counted at VBlank). Experiment 01 bounds
  each frame by 2 x 70224 T.

**Use.** Keep as the oracle for differential testing of the recompiled code (`compare()` in static.js and
`tools/hir/hosted.js` already do this kind of frame/state comparison). Port its devices to C for the P4.

### 3.8 `lib/static/discover.js` — static code discovery

**What it does** (`discover.js:4-16`). Finds code without running it. Control flow of an instruction is found by
executing its template on random states (`controlOf`, `discover.js:46-83`), not by its mnemonic.

| Function | Signature | Returns |
|---|---|---|
| `controlOf` | `(tpl, pc, bytes)` | `{fall, targets:[pc], call, ret, computed, halt, lock?}` |
| `linearSweep` | `(rom)` | `{found: Set('bank:pc')}` |
| `discover` | `(rom, {values=true, allBanks=false, entries=[[bank,pc]], k=16})` | `{found: Map(key -> {tpl,len,bytes}), leaders: Set(key), unresolved: Map(key -> {kind, at, pc}), states: Map(key -> valueSetState)\|null, rounds, banksWritten: Set, vectors}` |
| `executed` | `(rom, run(m))` | `Set(key)` run by the base `Machine` |
| `discipline` | `(rom, run(m))` | `{calls, interrupts, rets, broken, preserved, changed}` |
| also | `decodeAt, readROM, keyOf, transfer, promote, enables, depsOf, accesses, classOf, byteMap, TOP, CAP, K` | |

- Keys are `bank:pc` with bank 0 for 0x0000-0x3FFF (`discover.js:27`). `values:true` tracks a 5-bit `BANK`
  pseudo-register; a write to 0x2000-0x3FFF sets `BANK = (v & 0x1F) || 1` (`discover.js:161-164`); value sets
  hold <= 16 values (`K`), <= 4096 input combinations (`CAP`, `discover.js:24`).
- Unresolved kinds: `computed jump` (JP HL with unknown HL), `bank unknown` (call into 0x4000-0x7FFF with unknown
  bank), `bank unknown after a call`, `leaves ROM` (target >= 0x8000).
- Example (hand-made ROM above, plus `LD HL,0x4010; JP HL` at 1:0x4000):
  `controlOf(CALL)` = `{"fall":true,"targets":[16384],"call":true,...}`, `controlOf(JP HL)` = `{"fall":false,
  "targets":[],"computed":true,...}`; `discover(values:true)` found `0:256 0:258 0:259 0:261 0:264 0:267 1:16384
  1:16387 1:16400`, no unresolved, `BANK` at the CALL = `[1]`; `discover(values:false)` stopped at
  `0:264>16384 {"kind":"bank unknown"}`.

**On the real games** see sections 7.2 and 7.4: it runs fast except the value analysis (41 s for Metroid II,
473 s for SML2), never crashes, and alone finds too little code.

### 3.9 `lib/host/c.js` — sem to C

`exprC(e) -> string`, `stmtsC(ss, {fetch:'read'|'cycle', direct: machine|null}) -> string`, `tempsOf(ss) ->
Set`, `hexu(v)` (`c.js:13-78`). Locations are `st->NAME`; values `uint32_t` masked to width; bus accesses are
`rd(addr, cyc++)` / `wr(addr, v, cyc++)`; with `direct`, constant addresses in `private` regions become
`RAM[a & 0x7fff]` (`c.js:61-67`). Example (the block above):

```c
  cyc += 5;
  RAM[0x7f80u] = 0x1u; cyc++;
  cyc += 3;
  wr(0x2000u, 0x1u, cyc++);
  st->A = 0x1u;
  st->PC = 0x108u;
  st->FZ = 0x0u; st->FN = 0x0u; st->FH = 0x0u;
```

**Use.** Reuse; change the `direct` mapping (the `& 0x7fff` flat RAM is wrong for echo RAM and SRAM, see 5.4).

### 3.10 `tools/host/tiers.js` — what `static.js` uses

- `runtime(rom) -> C` (`tiers.js:48-72`): `typedef struct { uint8_t A,B,C,D,E,H,L,FZ,FN,FH,FC,IME,EIP,MODE,HBUG,
  IE,IF; uint16_t SP, PC; } St;` (offsets in `lib/hir/runtime.js:15-36`: bytes 0-16, SP at 18, PC at 20),
  `const uint8_t ROM[n]` (the ROM as a C array), `uint8_t RAM[0x8000]`, `uint32_t bank=1, T=0,
  horizon=0xffffffff, syncs`, `sync_at(cyc)` (counts only), `rd/wr` (ROM, MBC1 low-5-bit bank write, everything
  else `RAM[a & 0x7fff]`), `boot()` (registers only).
- `templatesC(fetch) -> C`: one `static uint32_t op_XX(St*, uint32_t pc0, uint8_t *imm, uint32_t cyc)` per
  template, tables `OPS[256]`, `CBS[256]`, `LEN[256]` (`tiers.js:76-89`).
- `stepT`: `static uint32_t step1(void)` — fetch, decode, run; only `IME |= EIP` (`tiers.js:91-100`).
- `probe` = `if ((st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) break;` (`tiers.js:101`).
- `engineBlocks(rom, blocks, nbanks, dce, wmap)` (`tiers.js:144-194`): the table linkage.
- `build(src, dir, name, asm, cflags) -> {text, data, syms, funcs, textBytes}` (`tiers.js:316-339`): `clang
  --target=riscv32-unknown-elf -march=rv32im -mabi=ilp32 -O2 -ffreestanding -nostdlib -fno-builtin -mno-relax
  -msmall-data-limit=0`, `ld.lld` with a linker script (text at 0, data at 0x100000), `llvm-objcopy`, `llvm-nm`.
  **On this machine `ld.lld` is not on PATH**; esp-clang's `~/.espressif/tools/esp-clang/*/esp-clang/bin/ld.lld`
  works when appended to PATH.
- `run(b) -> {steps, mcycles, u32, byte, split, prof, bytes, counts}` on `rv32-interp.js` (`tiers.js:340-351`).

### 3.11 `tools/host/static.js` — the static recompiler

Pipeline: `D.discover(rom, {values:true, entries})` -> `blocksOf` -> C program -> `TI.build` -> `TI.run` ->
`compare` with the JS `Machine` (`static.js:241-257`). Details in section 5. API (`static.js:309`):

| Function | Signature | Notes |
|---|---|---|
| `blocksOf` | `(rom, disc, {known=false, basic=false, stops=null}) -> Map('bank:pc' -> block)` | one specialized block per leader per bank; bank-0 blocks with a promise duplicated for every bank in the state's `BANK` set (`static.js:48-82`) |
| `tableProgram` | `(rom, blocks) -> C` | Chapter 3 linkage: each block a function, `BLK0[0x4000]` + `BLKX[nbanks*0x8000]` tables (`static.js:95-100`) |
| `gotoProgram` | `(rom, blocks, {returns, wmap}) -> C` | all blocks as labels in one `run()`; computed-goto tables `LBL0/LBLX`; direct `goto` to known successors; optional shadow return stack (`static.js:104-196`) |
| `recompile` | `(name, rom, runFn, dir, entries, {known, linkages})` | builds, runs, compares; second pass adds fallback PCs as entries (hybrid) (`static.js:241-257`, `280-286`) |
| `compare`, `fallbackKeys`, `checksOf`, `unknownOf`, `knownAt`, `exitsOf`, `MAKE` | helpers | |

`node tools/host/static.js` writes `checks/out/static.json` **inside imports/** — do not run its main; call
`recompile` from a script instead (as done for section 5).

### 3.12 `lib/ppu/span.c` and 3.13 `tools/ppu/spans.js`

Covered in section 6 (struct, API, model SIMD). `tools/ppu/spans.js` exports `play(rom, fn, {frames=600,
script}) -> {frames, where, spans, pixels, steps, perPixel, pixelsPerSpan, textBytes}` and `build()`
(`spans.js:29-147`): it builds `span.c` for RV32IM with clang, aliases the FullMachine's `vram`/`oam` onto the
renderer's `struct ppu` in interpreter memory, hooks `ppu.lineStart` (calls `ppu_frame_start` at line 0) and
`ppu.draw(y,p0,p1)` (copies LCDC..WX into the struct, calls the C renderer with `vector:true`, then compares every
pixel with the JS draw and throws `"<fn>: pixel x,y of frame f differs"`). `node tools/ppu/spans.js game.gb` runs
one cartridge for 700 frames.

### 3.14 `lib/hir/runtime.js`, 3.15 `lib/hir/hosted.js`, 3.16 `lib/hir/host.js`, 3.17 `lib/hir/rv32/index.js`

- `runtime.js`: `runtimeText(rom) -> Host-IR text` (`runtime.js:40-199`) — the same CPU-only runtime as tiers.js
  in the book's Host IR: globals `ROM rom u8[n]` (base64), `RAM ram u8[32768]`, `st state u8[24]`, `bank`, `T`,
  `horizon`, `syncs`, `IMM`; funcs `sync_at`, `is_device`, `rd`, `wr`, `boot`. `OFF` = struct offsets, `WIDTH(name)`.
- `hosted.js`: `hosted(rom) -> HIR module` (`hosted.js:213-233`) = the templates engine (`lib/hir/engines.js:184`)
  with devices moved to the host: host functions `dev_rd(a, t) -> v`, `dev_wr(a, v, t)` (`hosted.js:33-59`);
  `is_device(a)` is true for every address >= 0x8000 except WRAM 0xC000-0xDFFF and HRAM 0xFF80-0xFFFE
  (`hosted.js:81-99`) — so VRAM, OAM, IO, **SRAM** and echo go to the host; `IE`/`IF` live in a separate global
  `ints` (`hosted.js:236-261`); `run()` is a slice that stops at MODE!=0, HBUG, a pending interrupt or `T` past
  `horizon` (`hosted.js:187-211`). `T` is in M-cycles, 32-bit.
- `host.js`: `host(rom, img, {counts}) -> {m, step(), runFrames(n), press(k,d), frame, mcycles, steps, slices,
  hostSteps, halted}` (`host.js:53-174`): runs the compiled image on the RV32 interpreter in slices; the
  FullMachine keeps the devices; WRAM/HRAM are views into the image's `RAM` (`host.js:64-65`); between slices
  the FullMachine's own `step()` does interrupt dispatch, HALT (skipped to the horizon) and the HALT bug
  (`host.js:132-146`); state handed over by `toImage/fromImage` (`host.js:71-86`). **This is the architecture to
  port to C on the P4** (compiled blocks in place of the templates engine).
- `rv32/index.js`: `compile(m, {verify, ra, cleanup, fuse, order, profile, ipra}) -> {text, data, syms, funcs,
  textBytes, relocations, imports, stats:{spills, frames}, mfs}` (`rv32/index.js:25-72`): the book's own
  instruction selection, register allocation (with interprocedural clobber sets) and emission to an RV32IM image
  for its interpreter. Useful as a reference for register pinning ideas; for the P4 the natural path is to emit
  C (or Host IR -> C) and let riscv32-esp-elf-gcc compile it, since the image format is the interpreter's, not ELF.

## 4. Machine-model fidelity versus DMG hardware

Risk = how likely the gap breaks or visibly changes one of the three games. Evidence for "observed" comes from
experiment 01 (600 frames each, START at 200 and 400).

| Subsystem | What the book does | What real games need | Risk |
|---|---|---|---|
| Boot state | `BOOT` A=01 F=B0 B=00 C=13 D=00 E=D8 H=01 L=4D SP=FFFE PC=0100, IME=0, IE=00, IF=E1 (`machine.js:188-189`); LCDC=91, BGP=FC, STAT=0, SCX/SCY/LY/LYC=0 (`machine.js:39`); OBP0/1=FF, WX/WY=0 (`full.js:20`); TAC=F8, TIMA/TMA=0, DIV counter 0 (`machine.js:146`); P1 select 0x30 (`full.js:102`). | Matches Pan Docs DMG CPU registers. Hardware DIV is 0xAB at 0x100 (games seed RNG from DIV; only determinism changes). Sound regs are set by the boot ROM (NR52=F1, NR51=F3, NR50=77). | Low |
| Interrupts | IE/IF locations; dispatch 5 M-cycles, lowest bit first, IE-overwrite quirk (`step.js:39-50`); EI one-instruction delay via EIP and `cpu:boundary` (`step.js:30-33`, `67-68`); RETI immediate; HALT with IME=0 wakes without dispatch; HALT bug (`spec.js:137-143`, `step.js:69-72`); IF reads `0xE0 \| IF` (`machine.js:310`). | All of this. | Low (all games ran; IE=01 or 07 observed) |
| STOP | MODE=2 forever, 1 cycle per step (`step.js:66`). | Wakes on joypad. Not executed by any of the three games in 600 frames (no STOP/lock observed). | Low |
| Timer | DIV = (T-base)>>8; TIMA at TAC rate aligned to DIV, overflow reloads TMA and requests IRQ 2 immediately (no 1-M-cycle delay, no write glitches) (`machine.js:141-178`). | Games use DIV for RNG (Metroid II read DIV 192x, SML2 140x) and the timer IRQ rarely; SML writes TAC once (IE=07 includes timer). | Low |
| PPU timing | Fixed 456 dots x 154 lines; mode 2 at dot 0, mode 3 at dot 80, mode 0 at dot 252 always (`machine.js:29`, `33-35`); STAT IRQ on rising edge of (LYC=LY & b6) or mode0&b3 or mode2&b5 or mode1&b4 (`machine.js:74-79`); LY reads 0 when off; STAT reads `0x80 \| bits` (`machine.js:116`). | Mode 3 really lasts 172-289 dots (sprites, SCX, window); line 153 reports LY=0 early; mode-2 STAT also fires at line 144. SML polls STAT 4,884x, enables the STAT interrupt (IE=0x07), sets LYC once and writes SCX ~2x per frame (a HUD split); Metroid II/SML2 poll LY ~11x/frame. | Medium (raster timing can shift by tens of dots; worked in 600 frames) |
| PPU picture | BG, window (WX<=166, `y >= WY` per line, own line counter), sprites (first 10 in OAM order on the line, sorted by x then index, 8x16, flips, OBJ-to-BG priority, OBP0/1), pixel x drawn at dot 80+x with registers at that dot (`full.js:24-74`, `machine.js:80-93`). LCDC.0=0 draws `BGP` color 0 rather than white. | Window trigger is latched when LY==WY (a later WY change does not stop it on hardware); WX<7 quirks; OAM scan in mode 2 (here at the line's first draw). | Low-medium |
| VRAM/OAM blocking | Never blocked (no access restriction in modes 2/3, none during DMA). | Correct games do not depend on it. | Low |
| OAM DMA | Instant 160-byte copy at the write (`full.js:152`). | 160 M-cycles during which only HRAM is accessible; games spin in an HRAM routine (observed: 6 HRAM PCs, ~49k steps / 600 frames per game). | Low for picture; matters for code in RAM (section 7) |
| Joypad | P1 bits 4/5 select, low nibble active-low, `0xC0 \| p1 \| low` (`full.js:114-119`); joypad IRQ on a selected press (`full.js:106-113`). | Same. All games read P1 ~8-10x/frame. | Low |
| MBC1 | ROM bank low 5 bits with 0->1 (`full.js:136`), upper 2 bits at 0x4000-0x5FFF shared with RAM bank (`full.js:137`), mode at 0x6000 (`full.js:138`), bank = `(n % banks) \|\| 1` (`full.js:122`), RAM enable `(v & 0x0F) == 0x0A` (`full.js:134`), RAM bank only in mode 1 (`full.js:124`), RAM size from header. Base `Machine` keeps only the low 5 bits (`machine.js:319-320`). | 0x20/0x40/0x60 -> 0x21/41/61 holds because the low bits are checked first. Mode-1 remapping of 0x0000-0x3FFF is not modelled (only matters >= 1 MB ROMs). Observed: all three games write only 0x0000-0x3FFF; no RAM-bank, upper-bit or mode writes; SML writes 0x03/0x07 to 0x0000-0x1FFF (RAM stays disabled). `% banks \|\| 1` differs from hardware masking for bank numbers >= ROM size (not observed). | Low |
| Cartridge RAM | 8 KB from the header, gated by enable. | Metroid II: save data; SML2 keeps its **stack** in SRAM (SP=0xA8FD; 243k SRAM writes / 600 frames). Battery save needs persistence on the P4. | Low in JS; **high in the C runtime**, which ignores enable/banking and treats SRAM as flat RAM or (hosted) as a host call |
| Sound | Reads of 0xFF10-0xFF3F return 0xFF; writes ignored (`full.js:128`). | All three write the APU heavily (367-1581 writes / 600 frames); Metroid II reads NR51 (0xFF25) 26x; NR52 status and wave RAM read back on hardware. | **High for the product** (no audio), low for game logic so far |
| Serial | SB stored; writing SC=0x81 appends SB to `m.serial`; SC reads 0xFF; never completes, no IRQ 3 (`machine.js:313`, `332-333`). | Metroid II and SML2 write SC=0x00 once and never read it; SML never touches serial. | Low |
| Unmapped IO | 0xFF7F etc. read 0xFF, writes ignored. | Each game writes 0xFF7F once (harmless). | Low |
| Time base | `t` is a JS double in T-cycles. | The C runtimes use `uint32_t T` in M-cycles (tiers.js:54, hosted `T`), which wraps after 2^32 M-cycles = 4096 s (68 min). | Medium for the P4 runtime (use 64-bit or rebase) |

## 5. How `tools/host/static.js` emits C

### 5.1 Shape of the program

`gotoProgram` (the faster linkage) emits one translation unit (`static.js:104-196`):

1. `TI.runtime(rom)` with `rd`/`wr` forced `always_inline`, `TI.templatesC('read')` (511 template functions +
   `OPS/CBS/LEN` tables), `TI.stepT` (`step1()`).
2. `RS[64]` shadow return stack, `uint32_t run(void)` containing: `static void *const LBL0[0x4000]` (labels of
   bank-0 blocks that read nothing banked) and `static void *const LBLX[nbanks * 0x8000]` (labels by `bank<<15 |
   pc`), `boot()`, the dispatch loop, the fallback, and every block as labels.
3. `instrument()` adds a bank-write log `TR[]`, a fallback log `FB[]`, and counters (`static.js:86-92`).

Excerpt generated here from the book's own `sieve` bench program (not a commercial ROM), 2-bank ROM:

```c
uint32_t run(void) {
  St *const sp = &st;
  static void *const LBL0[0x4000] = {0,0,0, ... /* &&E_0_<pc> where a block starts */};
  static void *const LBLX[65536] = {0,0,0, ... /* nbanks * 0x8000 entries */};
  boot();
dispatch:
  while (st.MODE == 0) {
    if ((st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) break;
    {
      const uint32_t pc = st.PC;
      void *const l = pc < 0x4000u && LBL0[pc] ? LBL0[pc] : pc < 0x8000u ? LBLX[(bank << 15) | pc] : 0;
      if (l) goto *l;
    }
fallback:
    fallbacks++; if (nfb < 4096u) FB[nfb++] = (st.PC >= 0x4000u && st.PC < 0x8000u ? bank << 16 : 0u) | st.PC; T += step1();
  }
  return T;
L_0_418:   /* entered by a direct jump from another block: probe here */
  if (st.MODE || (st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) goto dispatch;
E_0_418:   /* entered from the dispatcher */
  if (st.EIP || st.HBUG || T + 11u > horizon) goto fallback;
  {
    uint32_t cyc = 0;
    uint32_t t_r0 = 0, t_r1 = 0, t_r2 = 0;
    cyc += 1;
    t_r0 = sp->C;
    cyc += 3;
    RAM[0x4800u] = t_r0; cyc++;          /* constant private address: direct */
    ...
    if (((~sp->IME & 0x1u) & t_r2)) { sp->A = t_r1; sp->PC = 0x1abu; sp->HBUG = 0x1u; }
    else                            { sp->A = t_r1; sp->PC = 0x1abu; sp->MODE = 0x1u; }
    T += cyc;
    goto dispatch;      /* or: if (sp->PC == 0x..u && bank == N) goto L_N_..; for known successors */
  }
```

Reproduced here: `recompile('sieve', ...)` with linkages table and goto gave `same: true`, 10.45 and 7.85 RV32
instructions per M-cycle, identical to the book's `checks/out/static.json`.

### 5.2 Runtime / fallback interface

- State: global `St st` (registers, flags, IME/EIP/MODE/HBUG, IE/IF), `bank`, `T` (M-cycles), `horizon`.
- Bus: `rd(a, cyc)`, `wr(a, v, cyc)`; `sync_at(cyc)` is where a real runtime catches devices up to `T + cyc`.
- Fallback: `step1()` interprets one instruction via the generated templates (`tiers.js:91-100`). It is taken
  when no block exists for `(bank, pc)`, when `st.EIP || st.HBUG`, when a block's `T + cycles.max > horizon`,
  or for any PC >= 0x8000 (code in RAM).
- The loop **returns** to its caller at an enabled pending interrupt, MODE != 0 (HALT/STOP) or `T >= horizon`;
  the caller is expected to do device catch-up, HALT skipping and interrupt dispatch (as `lib/hir/host.js` does).

### 5.3 Cycles and sync points

- Each block's residual program counts M-cycles in `cyc` (ticks and accesses in program order) and adds them to
  `T` at the end. `blk.cycles.max` (from `S.timing`) is the static worst case used by the horizon test.
- Inside a block a device access passes `cyc` so the runtime can catch devices up to the exact M-cycle. Stores to
  device/shared/remap addresses end the block; stores to unknown addresses get a run-time `sync(...)` check that
  exits the block if the address was a sync region.

### 5.4 Bank keying

- Block key `bank:pc`, bank 0 for 0x0000-0x3FFF. A bank-0 block that read from 0x4000-0x7FFF (e.g. falls through
  or calls into banked code, or reads a banked constant) is specialized once per bank in the analysis's `BANK`
  set, or for every bank if unknown (`static.js:65-72`), and is looked up through `LBLX` with the current bank.
- A direct jump to a banked successor is guarded by `bank == b` (`static.js:150`), because a block may end at the
  very bank-switch store.
- With `known`, blocks are specialized with registers the analysis proved constant and guarded at dispatcher
  entry (`static.js:152-171`).

### 5.5 Measured on SML (C kept in the scratchpad: it embeds the ROM, never commit it)

`discover(values:false, allBanks:true)` + `blocksOf` + both linkages: 2,005 instructions found, 666 blocks
(ends: branch 341, PC unknown 147, store to device 82, store to remap 27, store to shared 14, writes IME/MODE 13
each, code not in static memory 13, length 14), 671 class checks; C text 2.0 MB (goto) / 2.4 MB (table).
Compiled with `riscv32-esp-elf-gcc 14.2 -march=rv32imafc_zicsr_zifencei -mabi=ilp32f -O2`:

| Linkage | Compile time | Peak RSS | .text | .rodata |
|---|---|---|---|---|
| goto (one function) | 183.8 s | 788 MB | 726,300 B | 658,156 B (ROM 64 KB + LBL0 64 KB + LBLX 512 KB) |
| table (function per block) | 19.8 s | 348 MB | 383,316 B | 1,247,488 B (BLK0/BLKX of 8-byte entries) |

### 5.6 What must change to compile real games with gcc for the P4

1. **Split the program**: one C function (or file) per block, or per bank with local `goto`s; never one function
   for the whole game (SML, 666 blocks: 184 s and 788 MB as one function, 20 s and 348 MB as one function per block).
2. **Sparse dispatch**: replace dense `LBLX[nbanks*0x8000]` (4 MB of pointers for SML2's 32 banks) with a table
   only over leaders, e.g. a per-bank sorted array or a hash `(bank<<16|pc) -> fn`, or a 16-bit index table over
   ROM offsets (`bank*0x4000 + (pc & 0x3fff)`, 1 MB for SML2) in flash.
3. **ROM in flash, not a C array**: map the ROM image partition (or link it as a binary blob) instead of
   `const uint8_t ROM[] = {...}` in generated C (also keeps ROM bytes out of generated sources).
4. **A real memory map in `rd/wr`**: WRAM, echo (mirror of 0xC000-0xDDFF; the flat `RAM[a & 0x7fff]` puts echo
   at a separate 0x6000-0x7DFF), SRAM through a RAM-enable/bank pointer (SML2's stack), VRAM/OAM/IO to the
   devices with `sync_at` doing real catch-up, MBC1 full register set.
5. **Interrupts, HALT and STOP in the C runtime** around `run()`: the CPU-only runtime has no dispatch;
   `step1()` only does `IME |= EIP`.
6. **64-bit or rebased time** (`T`, `horizon` are `uint32_t` M-cycles).
7. **Toolchain**: `-ffreestanding -nostdlib -fno-builtin -mno-relax -msmall-data-limit=0` and the linker script
   are for the interpreter; on ESP-IDF build the generated C as a component with the IDF toolchain; labels-as-values
   (`&&label`, `goto *`) is a GNU extension that gcc supports.
8. **Coverage**: discovery + an interpreter fallback is mandatory (sections 7.2 and 7.4); the book's hybrid second pass
   (fallback PCs become entries, `static.js:280-286`) is the right idea, fed by long oracle runs.

## 6. `lib/ppu/span.c` in detail

### 6.1 Data structure and API

```c
struct sprite { int16_t x, y; uint8_t tile, attr; };                     /* span.c:27-30 */
struct ppu {                                                              /* span.c:32-45 */
  uint8_t vram[0x2000];
  uint8_t oam[0xa0];
  uint8_t lcdc, scy, scx, bgp, obp0, obp1, wy, wx;
  uint8_t wline, wused;   int16_t wlineOf;     /* window line counter, as FullPPU */
  int16_t lineOf;  uint8_t nspr;  struct sprite spr[10];   /* sprites chosen for line lineOf */
  uint8_t fb[160 * 144] __attribute__((aligned(16)));      /* shades 0..3 */
};
void ppu_frame_start(struct ppu *p);                      /* call at line 0: resets the window counter */
void ppu_span_ref   (struct ppu *p, int y, int p0, int p1);  /* JS loop, line for line (span.c:88-133) */
void ppu_span       (struct ppu *p, int y, int p0, int p1);  /* tile rows via SPREAD table (span.c:158-237) */
void ppu_span_packed(struct ppu *p, int y, int p0, int p1);  /* 4 px via SHADE4[256] words (span.c:300-363) */
void ppu_span_words (struct ppu *p, int y, int p0, int p1);  /* word stores, fine-scroll shifts (span.c:409-463) */
void ppu_span_vec   (struct ppu *p, int y, int p0, int p1);  /* 16 px per vector op, model SIMD (span.c:570-629) */
const uint32_t PPU_OFFSETS[13];  /* offsetof vram, oam, lcdc, scy, scx, bgp, obp0, obp1, wy, wx, fb, lineOf; sizeof (span.c:633-640) */
```

Contract: draw pixels `[p0, p1)` of line `y` with the registers as they are now; the caller sets `lineOf = -1`
initially and calls `ppu_frame_start` at line 0. Sprites are chosen at the line's first span (`choose_sprites`,
`span.c:64-82`). `ppu_span_packed` and `ppu_span_words` keep a static `SHADE4` table rebuilt when BGP changes
(`span.c:247-261`) — not reentrant across two PPUs; `ppu_span_vec` uses only the constant tables `EXPM` and `HEAD`
(`span.c:502-513`) plus `SPREAD` for sprites. On the P4, the struct's `fb` (shades) is converted to RGB565
for the LCD; `vram`/`oam` can be the emulated memories themselves (as spans.js aliases them).

### 6.2 The model SIMD unit (`tools/host/rv32-interp.js:251-282`, `455-458`)

Eight 128-bit registers `q0..q7` (16 byte lanes) and a byte-shift register `sar`. Every op is an R-type
**custom-0** instruction: opcode `0x0b`, funct3 `0`, funct7 = operation; `rd/rs1/rs2` name q registers except
where an operand is an address or value in `x[rs1]` (`a = x[rs1]`, `rv32-interp.js:299`). C macros
(`span.c:474-493`):

```c
#define QOP(f7, d, a, b)   __asm__ volatile(".insn r 0x0b, 0, " #f7 ", x" #d ", x" #a ", x" #b ::: "memory")
#define QADDR(f7, d, ptr)  __asm__ volatile(".insn r 0x0b, 0, " #f7 ", x" #d ", %0, x0" :: "r"(ptr) : "memory")
#define QSTORE(q, ptr)     __asm__ volatile(".insn r 0x0b, 0, 3, x0, %0, x" #q :: "r"(ptr) : "memory")
```

| funct7 | Macro | Encoding fields | Exact semantics in the interpreter |
|---|---|---|---|
| 0 | `VLDL(q,p)` | rd=q, rs1=p, rs2=x0 | bytes `mem[a..a+7]` -> lanes 0-7 of `q[rd]`; lanes 8-15 unchanged; bounds-checked, **no alignment check** |
| 1 | `VLDH(q,p)` | rd=q, rs1=p, rs2=x0 | bytes `mem[a..a+7]` -> lanes 8-15 of `q[rd]`; lanes 0-7 unchanged |
| 2 | `VLD(q,p)` | rd=q, rs1=p | `q[rd] = mem[a..a+15]`; faults "unaligned vld" unless `a % 16 == 0` |
| 3 | `VST(q,p)` | rd=x0, rs1=p, rs2=q | `mem[a..a+15] = q[rs2]`; faults "unaligned vst" unless `a % 16 == 0` |
| 4 | `VOR(d,a,b)` | rd,rs1,rs2 = q | lane-wise `q[rd] = q[rs1] \| q[rs2]` |
| 5 | `VAND(d,a,b)` | | lane-wise AND |
| 6 | `VXOR(d,a,b)` | | lane-wise XOR |
| 7 | `VCMPEQ(d,a,b)` | | lane-wise `q[rd] = (q[rs1] == q[rs2]) ? 0xFF : 0x00` (used only as `VCMPEQ(5,5,5)` = all ones) |
| 8 | `VSPLAT(q,v)` | rd=q, rs1=v | every lane of `q[rd]` = `x[rs1] & 0xFF` |
| 9 | `VSAR(v)` | rd=x0, rs1=v | `sar = x[rs1] & 15` |
| 10 | `VSRC(d,a,b)` | rd,rs1,rs2 = q | `t = q[rs1] ++ q[rs2]` (32 bytes, `q[rs1]` first); `q[rd] = t[sar .. sar+15]` |
| other | | | fault "unsupported vector operation" |

Register use in `ppu_span_vec`/`row_vec` (`span.c:530-629`): q0 = splat(S0), q1 = splat(S0^S1), q2 =
splat(S0^S2), q3 = splat(S0^S1^S2^S3) where Sc is BGP's shade of colour c; per 16 pixels:
`q5 = EXPM[lo(tileA)] | EXPM[lo(tileB)]<<64` (bit-plane 0 masks), `q6` likewise for plane 1, then
`shade = q0 ^ (q5 & q1) ^ (q6 & q2) ^ (q5 & q6 & q3)`; `q4` keeps the previous vector so `VSRC(7,4,5)` applies
the fine scroll; `store_masked` (`span.c:517-528`) merges partial vectors at the span ends using `HEAD[h]` and
`HEAD[t]` masks. Sprites are drawn scalar in all variants. The q registers must survive the call from
`ppu_span_vec` into `row_vec` (they are not ABI-managed).

### 6.3 Porting to ESP32-P4 PIE (not yet validated on hardware)

These mnemonics assemble with `riscv32-esp-elf-as -march=rv32imafc_zicsr_zifencei_xesppie` (esp-14.2.0_20241119,
checked here); their exact semantics (lane order, SAR direction, alignment rules) must be confirmed against the
ESP32-P4 TRM before use: `esp.vld.l.64.ip` / `esp.vld.h.64.ip` (VLDL/VLDH), `esp.vld.128.ip` / `esp.vst.128.ip`
(VLD/VST; PIE 128-bit accesses are expected to ignore the low 4 address bits), `esp.orq`, `esp.andq`, `esp.xorq`,
`esp.notq`, `esp.zero.q`, `esp.vcmp.eq.u8` (VCMPEQ), `esp.vldbc.8.ip` (broadcast a byte **from memory**; there is
no splat-from-GPR in the model's form, so store the four palette constants to memory first), `esp.movx.w.sar.bytes`
(VSAR) and `esp.src.q` (VSRC). ESP-IDF's FreeRTOS port saves PIE state on context switches
(`components/freertos/FreeRTOS-Kernel/portable/riscv/portasm.S` uses `esp.vst.128.ip` etc.).

## 7. Experiments on the real ROMs

### 7.1 Experiment 01 — FullMachine boot smoke test

`node ttmp/2026/12/04/GBRV-001--*/scripts/01-book-fullmachine-smoke.js roms/*.gb` (600 frames, START held at
frames 200-204 and 400-404; results in `various/01-book-fullmachine-smoke-results.json`; PNGs of frames
120/300/600 in the gitignored `various/book-smoke/`). Node v24.18.0. The book was not modified.

| Game | Engine | Frames/s | ms/frame mean (p95) | Distinct frames | LCD-off frames | Awake | Exceptions / STOP / lock |
|---|---|---|---|---|---|---|---|
| Metroid II | step | 880 | 1.09 (1.72) | 13 | 8 | 33.2% | none |
| Metroid II | blocks | 940 | 1.02 | 13 | 8 | 33.2% | none |
| SML | step | 1410 | 0.67 (1.23) | 12 | 12 | 16.3% | none |
| SML | blocks | 1233 | 0.77 | 12 | 12 | 16.3% | none |
| SML2 | step | 817 | 1.18 (2.32) | 190 | 17 | 33.6% | none |
| SML2 | blocks | 930 | 1.03 | 190 | 17 | 33.6% | none |

- **All three boot and play.** Frame 120: title screens (SML "SUPER MARIOLAND / TOP- 0 / START / (c)1989 Nintendo";
  Metroid II title with "START 1"; SML2 title sign). Frame 300: SML world 1-1 with HUD (TIME 398); Metroid II
  landing site with Samus, the ship and the bottom HUD (E-99, missiles 030, metroids 39); SML2 file-select room
  (A/B/C pipes). Frame 600: SML paused ("PAUSE" window, TIME 396 — the timer counted down and stopped); Metroid II
  in game; SML2 overworld map with the HUD.
- `step` and `blocks` gave identical frame hashes at every 60th frame for all three games. `blocks` ran 76% (SML),
  86% (Metroid II) and 88% (SML2) of its steps as whole specialized blocks but is only 0.87-1.14x faster: time goes to HALT
  skipping and device catch-up.
- No unimplemented opcode, no STOP, no lock. Unmodelled IO touched: one write to 0xFF7F per game. Banks mapped:
  Metroid II 1-8 and 15; SML 2, 3; SML2 1, 4-7, 12, 13, 15, 24, 27.

### 7.2 Experiment 02 — static discovery on the real ROMs

`node ttmp/2026/12/04/GBRV-001--*/scripts/02-book-discover-stats.js roms/*.gb` (each analysis in a child process
with a 900 s limit; results in `various/02-book-discover-stats-results.json`). "Coverage" = share of the distinct
ROM instruction addresses (`bank:pc`) the FullMachine executed in the same 600-frame script that the analysis
found.

| Game | Executed (distinct) | Mode | Time | Found | Leaders | Unresolved (by kind) | JP HL found | Coverage |
|---|---|---|---|---|---|---|---|---|
| SML | 2,295 | sweep | 52 ms | 49,871 | - | - | 25 | 99.9% |
| | | rd | 31 ms | 240 | 62 | bank unknown 3, leaves ROM 1, computed jump 1 | 1 | 8.3% |
| | | rd-all | 195 ms | 2,005 | 493 | leaves ROM 5, computed jump 5 | 5 | 49.9% |
| | | values | 5.3 s | 439 | 92 | leaves ROM 1, computed jump 1 | 1 | 15.8% |
| Metroid II | 2,986 | sweep | 135 ms | 193,515 | - | - | 67 | 99.97% |
| | | rd | 99 ms | 1,960 | 319 | bank unknown 15, leaves ROM 1, computed jump 1 | 1 | 16.5% |
| | | rd-all | 1.7 s | 102,813 | 8,377 | leaves ROM 52, computed jump 13 | 13 | 69.0% |
| | | values | 40.8 s | 3,621 | 706 | bank unknown after a call 33, leaves ROM 1, computed jump 1 | 1 | 38.9% |
| SML2 | 3,409 | sweep | 344 ms | 403,956 | - | - | 512 | 99.9% |
| | | rd | 99 ms | 1,553 | 279 | bank unknown 11, leaves ROM 2, computed jump 2 | 2 | 8.7% |
| | | rd-all | 5.4 s | 90,648 | 18,290 | leaves ROM 176, computed jump 35 | 35 | 91.5% |
| | | values | 473 s | 34,792 | 6,176 | bank unknown after a call 447, bank unknown 230, leaves ROM 172, computed jump 14 | 19 | 42.0% |

Per bank, the executed-but-missed instructions concentrate where the games' main loops live (SML: bank 0 and 3;
Metroid II: banks 0, 1, 4; SML2: banks 4, 12, 15). In the scripted run each game executes one to three distinct
`JP HL` sites (SML 1, Metroid II 3, SML2 2) and runs 6 distinct HRAM PCs (the OAM DMA routine, ~49k steps).

Reading: the linear sweep covers almost everything but decodes data as code (up to 404k "instructions" for SML2);
recursive descent stops at the first computed jump or unknown bank; the value analysis resolves banks but not the
jump tables and is the slowest; `allBanks` over-approximates by following every banked call into every bank.
None of the modes crashed. Two artefacts of the value analysis: its `BANK` domain is 5 bits and is not reduced to
the ROM size, so Metroid II (16 banks) gets 208 instruction keys under bank 31, an alias of bank 15 that the
runtime never uses as a key (`FullMachine.setBank` maps 31 to 15, `full.js:122`); and on SML2 it took 7.9 minutes
while still missing 58% of the executed code.

### 7.3 Experiment 03 — span renderers on the real games

`PATH=$PATH:<dir with ld.lld> node ttmp/2026/12/04/GBRV-001--*/scripts/03-book-span-renderers.js roms/*.gb`
(600 frames, same START script; uses the book's `tools/ppu/spans.js play()`; results in
`various/03-book-span-renderers-results.json`). Every span drawn by the JS FullPPU was also drawn by the C
renderer on the RV32 interpreter and compared pixel for pixel. RV32 instructions retired per pixel:

| Game | pixels/span | `ppu_span_ref` | `ppu_span` | `ppu_span_packed` | `ppu_span_words` | `ppu_span_vec` | pixel-exact |
|---|---|---|---|---|---|---|---|
| Metroid II | 148.7 | 55.18 | 24.78 | 13.12 | 11.36 | 8.56 | yes, all 5 |
| Super Mario Land 2 | 141.3 | 53.95 | 24.71 | 12.61 | 11.14 | 8.06 | yes, all 5 |
| Super Mario Land | 151.4 | 51.57 | 24.11 | 12.02 | 10.28 | 7.46 | yes, all 5 |

All five renderers matched the JS PPU on every pixel of every span for 600 frames of each game (13.8 M pixels
per game, 91-98k spans). The real games cost more per pixel than the book's own games (snake 7.35 / breakout
10.34 for `ppu_span_words`, 4.54 / 7.53 for `ppu_span_vec`, `checks/out/ppu.json`) because of sprites and the
window. At 160 x 144 x 60 = 1.38 M pixels/s, `ppu_span_words` needs ~15 M RV32 instructions per second and
`ppu_span_vec` ~11 M (interpreter counts, not P4 cycles). Spans average 141-151 pixels: lines are mostly drawn
whole because catch-ups happen rarely within a line.

### 7.4 Experiment 04 — discovery seeded with dynamic `JP HL` targets

`node ttmp/2026/12/04/GBRV-001--*/scripts/04-book-discover-seeded.js roms/*.gb` (results in
`various/04-book-discover-seeded-results.json`): the same 600-frame oracle run records where each executed
`JP HL` went (`bank:pc`), and discovery is rerun with those as `entries`.

| Game | Executed | JP HL targets | rd | rd + targets | rd-all | rd-all + targets (found) |
|---|---|---|---|---|---|---|
| Metroid II | 2,986 | 10 | 16.5% | 40.7% | 69.0% | **100%** (113,742) |
| SML | 2,295 | 5 | 8.3% | 63.3% | 49.9% | **100%** (7,278) |
| SML2 | 3,409 | 12 | 8.7% | 15.4% | 91.5% | **100%** (96,582) |

So the misses are explained by computed jumps plus unknown banks at banked calls: with both handled (targets
seeded, every bank followed) nothing executed is missed. The price is over-approximation: `allBanks` follows each
banked call into all banks, so 7k-114k instructions are "found" for 2.3k-3.4k executed. A recompiler should get
the bank per call site (value analysis, or the common `LD A,n; LD [0x2000],A; CALL` pattern, or oracle traces)
rather than enumerate all banks, and must expect more `JP HL` targets than 600 frames show (jump tables have
entries a short run never takes).

## 8. Gaps ranked by how likely they break these games on the P4

1. **Code coverage of static discovery** (certain): 8-42% coverage in the precise modes (`rd` and `values`);
   `JP HL` targets and banked-call banks unresolved in every game. Seeding the observed `JP HL` targets plus
   `allBanks` reaches 100% of executed code (experiment 04). Needs jump-table recognition, oracle-trace-guided
   entries (long scripted FullMachine sessions, executed `bank:pc` fed back as `entries`), per-call-site bank
   inference, and a fast interpreter fallback on the device for whatever remains.
2. **C device runtime does not exist** (certain): PPU scheduling, STAT/LYC/VBlank events, timer, joypad, MBC1+RAM,
   OAM DMA, interrupt dispatch and HALT skipping exist only in JS. SML's HUD depends on the LYC interrupt and STAT
   polling; all games poll LY.
3. **Memory map of the C runtime** (certain for SML2): flat `RAM[a & 0x7fff]` ignores SRAM enable/banking and
   mirrors echo RAM wrongly; hosted mode makes every SRAM access a host call, and SML2's stack is in SRAM.
4. **Code in HRAM** (certain): the OAM DMA routine runs from HRAM in all three games; needs the interpreter
   fallback (cheap: ~80 steps per frame) or recognition of the standard routine.
5. **No APU** (certain for the product, not for boot): Metroid II reads NR51; NR52 and wave RAM must read back.
6. **Compile scale** (certain with the book's linkages): one-function goto linkage does not scale (184 s and
   788 MB for SML); dense dispatch tables are MBs for 32 banks.
7. **Timing approximations** (possible): fixed mode-3 length, LY=153 quirk, window WY latch, mode-2 STAT at line
   144, instant DMA; none broke the first 600 frames.
8. **32-bit time** (after ~68 min of play) in the C runtimes.
9. STOP never wakes; serial never completes; DIV starts at 0 (none exercised by these games so far).

## 9. Reproduce

```sh
# from the repository root
node ttmp/2026/12/04/GBRV-001--*/scripts/01-book-fullmachine-smoke.js roms/*.gb
node ttmp/2026/12/04/GBRV-001--*/scripts/02-book-discover-stats.js roms/*.gb     # ~9 min (SML2 value analysis)
node ttmp/2026/12/04/GBRV-001--*/scripts/04-book-discover-seeded.js roms/*.gb
mkdir -p /tmp/ldbin && ln -sf ~/.espressif/tools/esp-clang/*/esp-clang/bin/ld.lld /tmp/ldbin/ld.lld
PATH=$PATH:/tmp/ldbin node ttmp/2026/12/04/GBRV-001--*/scripts/03-book-span-renderers.js roms/*.gb
```
