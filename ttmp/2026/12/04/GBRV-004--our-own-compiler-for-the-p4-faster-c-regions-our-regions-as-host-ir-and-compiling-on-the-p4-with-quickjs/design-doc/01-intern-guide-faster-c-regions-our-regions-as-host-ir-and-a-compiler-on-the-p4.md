---
Title: 'Intern guide: faster C regions, our regions as Host IR, and a compiler on the P4'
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
    - Path: repo://firmware/main/app_main.c
      Note: engine gcc|book|bookc and apply_mode; Track B adds oursc/ours
    - Path: repo://hir/asm.js
      Note: Phase B RV32 printer; Stage 1 reuses it with a host-function map
    - Path: repo://hir/gbx.c
      Note: Phase B glue (per-slice copies, after()); the structure costs of section 4.1
    - Path: repo://hir/module.js
      Note: Phase B module (the book's structure); Stage 0 replaces its structure with ours
    - Path: repo://host/main.c
      Note: profiler (I/L/H/F lines, on_irq_prof); Stage 0 static ROM buffer
    - Path: repo://imports/one-machine-many-targets/book/lib/hir/rv32/regalloc.js
      Note: the book's allocator (Stage 1/2; Stage 3 needs bit-set liveness)
    - Path: repo://imports/one-machine-many-targets/book/lib/hir/sem.js
      Note: sem to Host IR lowering, forked as hir/ours/sem.js
    - Path: repo://imports/one-machine-many-targets/book/lib/sem/specialize.js
      Note: the specializer that gives Stage 0 its semantics
    - Path: repo://recomp/discover.js
      Note: discovery and blocks; A5 adds a leader after the instruction following EI
    - Path: repo://recomp/emit.js
      Note: emitRegion, L-check, post-write resync checks; A1/A2/A4 change the emitted checks
    - Path: repo://recomp/regions.js
      Note: groupsOf and successorsOf; A4 keeps zero-heat blocks out of hot regions
    - Path: repo://runtime/gb.h
      Note: gb_t, resync/horizon contract, page tables; A1 resync bits, Stage 0 fixed-width prefix and rpage/wpage
    - Path: repo://runtime/gb_core.c
      Note: slow paths and resync sites (mbc_write, io_write, IE); A1/A2 change them
    - Path: repo://runtime/gb_interp.c
      Note: interpreter and OAM DMA wait-loop shortcut; A3 extends it
    - Path: repo://runtime/gb_run.c
      Note: the dispatcher; Track A changes its resync handling, Stage 0 keeps it
    - Path: repo://ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/02-coverage-run.c
      Note: 'instrumented dispatcher copy: interpreted cycles per cause (section 5.1)'
    - Path: repo://ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/04-coverage-cost.sh
      Note: host instructions per cause (callgrind)
    - Path: repo://ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/05-flags-at-interrupts.js
      Note: flags at interrupt handler entries (A7 verdict)
    - Path: repo://ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/06-region-heat-size.sh
      Note: RV32 region sizes against training heat (A4, A6)
    - Path: repo://ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/14-node-vs-qjs.sh
      Note: the compile path under host QuickJS against node (Stage 3 guard)
ExternalSources: []
Summary: 'How the Game Boy to RV32 recompiler works today (profiles, discovery, regions, C emission, the runtime, the firmware''s engines, the book''s Host IR and backend, GBRV-002 Phase B), what the measurements say, and the design of two tracks: faster C regions (Track A) and our own compiler, from our regions as Host IR to compiling on the ESP32-P4 under QuickJS (Track B). For a new intern.'
LastUpdated: 2026-12-04T12:00:00-05:00
WhatFor: Understanding the whole system before changing recomp/, runtime/, hir/ or firmware/; implementing GBRV-004's tasks.
WhenToUse: Read after the GBRV-001 and GBRV-002 intern guides; keep open while working on either track.
---

# Intern guide: faster C regions, our regions as Host IR, and a compiler on the P4

## 1. What this ticket is about

This repository turns three Game Boy games — Super Mario Land (SML), Metroid II and Super Mario Land 2 (SML2) — into
RV32 machine code and runs them on the ESP32-P4 inside a PicoCalc handheld. The games' own code is written for the
Game Boy's CPU, the SM83 (a relative of the Z80). Our pipeline reads each game's ROM, finds its code, cuts it into
**blocks**, groups the blocks into **regions**, writes each region as one C function, and lets `gcc` compile that C to
RV32. A small C **runtime** provides the rest of the Game Boy (memory map, cartridge, timer, video), an **interpreter**
for anything the compiled code does not cover, and a **dispatcher** that decides, instruction boundary by instruction
boundary, which of the two runs next.

GBRV-002 (the previous ticket) added regions and then asked a bigger question: is `gcc` the right compiler? The book
this project follows ("One Machine, Many Targets", imported under `imports/one-machine-many-targets/book/`) has its
own intermediate language, **Host IR**, and its own RV32 backend. GBRV-002 ran the book's whole pipeline on our games
and measured, on the chip, Super Mario Land's CPU work per Game Boy frame (no drawing; GBRV-002 `log/03-diary.md`
Step 8):

| Engine (firmware `engine` command) | What produces the RV32 | µs per frame |
|---|---|---|
| `gcc` | our C regions (`recomp/emit.js`), gcc -O2 | **207.2** |
| `bookc` | the book's Host IR regions, printed as C by the book's `toC`, gcc -O2 | 335.0 |
| `book` | the same Host IR module through the book's own RV32 backend | 414.6 |
| `mode interp` | the interpreter alone | 611.3 |

Two differences explain the gaps. The book's **program structure** (how its regions are organised, how it talks to
our devices) costs 335.0 − 207.2 = 127.8 µs, and the book's **backend** costs another 414.6 − 335.0 = 79.6 µs: the
same module takes 24% longer through the book's backend than through gcc. The user then asked two things:

1. **Make the C path faster** where it is cheap (Track A).
2. **Build our own compiler** — our own region structure in an IR, compiled by our own backend, eventually *on the P4
   itself* under QuickJS — "just for the sake of it" (Track B).

This guide explains every part of the system you need for either track (§2-§4), reports the measurements made for
it (§5), and designs both tracks with pseudocode, file references and acceptance tests (§6-§7). §8 says plainly where
we expect gains and where we do not know; §9 is the task list; §10-§12 are risks, references and a glossary.

**Board numbers come later.** The PicoCalc is in use by ticket GBRV-003 (a calibrated P4 cost model). Everything in
this guide was measured on the host (x86-64), and every step that needs the chip is marked **BOARD**.

### 1.1 How to read this guide

- If you are new: read §2 slowly, with the files open. It is the system as it is on `main` today (commit 6ad65ae).
- For Track A, then read §5.1-§5.4 and §6.
- For Track B, read §3, §4, §5.5 and §7.
- Prerequisites: the GBRV-001 guide (`ttmp/2026/12/04/GBRV-001--*/design-doc/01-*.md`) for the board and the basic
  recompiler, and the GBRV-002 guide (`ttmp/2026/12/04/GBRV-002--*/design-doc/01-*.md`) for regions and device fast
  paths. This guide repeats what you need from both, briefly.

## 2. The system today

### 2.1 The whole pipeline in one picture

```
                         HOST (x86-64)                                                   BOARD (ESP32-P4)
 ROM ──► gbrv-host-profile ──► build/games/GAME/prof/monkey1..6.txt
          (interpreter + GB_PROFILE hook,       I / L / H / F lines: executed, leaders, heat, flow
           6 seeded random-key runs × 20,000 frames)
                                   │
                                   ▼
          node recomp/gbrv-recomp.js --region-cap 32
           ├─ discover.js  parseProfile, mergeProfile, discover (hybrid: profile seeds + static walk), blocks
           ├─ regions.js   successorsOf, groupsOf (the book's §13.2 grouping by heat and flow)
           └─ emit.js      emitRegion / emitProgram: C text from recomp/sm83.js snippets over runtime/gb_cpu.h
                                   │
                                   ▼
          build/games/GAME/gen/{regions.h, rgnNNN.c, bankNN.c, program.c}
                 │                                            │
                 ▼  cc (host tests)                           ▼  riscv32-esp-elf-gcc -O2 (firmware/, ESP-IDF 5.4.2)
          build/host/gbrv-host-GAME                    gbrv-p4.bin: runtime + all three games' regions + ROMs
          (lockstep, equivalence, hash lists)          (+ the book's images for SML: engines book, bookc)
                                                              │  USB serial: tools/gbrv.py bench|compare|cmd
                                                              ▼
                                                       PicoCalc: LCD, keyboard, console
```

Everything under `build/` is derived from the ROMs and is never committed (`AGENTS.md`). The pipeline for one game
on the host is `tools/recompile-game.sh GAME`: profile if needed, recompile, build `build/host/gbrv-host-GAME`, then
run the two checks of §2.8.

### 2.2 Training profiles (`host/main.c`)

The recompiler needs to know where the code is and how it is used. It learns both from a **training run**: the
interpreter plays the game with seeded random key presses (`--monkey SEED:START`) for 20,000 frames, six times, with a
hook (`gb_t.on_insn`, compiled in with `-DGB_PROFILE`) that sees every instruction before it executes. The profile
file has four kinds of lines:

| Line | Meaning | Recorded in `host/main.c` |
|---|---|---|
| `I bank pc` | the instruction at `bank:pc` was executed | `exec_bits` in `on_insn` |
| `L bank pc` | control arrived there other than by falling through (a **leader**) | `lead_bits` |
| `H bank pc n` | the instruction started `n` times (**heat**) | `heat[off]++` |
| `F bank pc bank pc n` | `n` transfers from the first instruction to the second (**flow**) | `flow_add` |

One rule matters later: **an interrupt's return is not a leader.** An interrupt can arrive between any two
instructions; its `RETI` returns there. If those return points were leaders, every hot loop would be cut into
one-instruction blocks. So `on_irq_prof` remembers the interrupted addresses and `on_insn` does not mark a return to
one of them (`host/main.c:114-160`). The consequence, measured in §5.1: when an interrupt returns into the middle of
a block, no compiled block starts there, and the interpreter runs to the end of that block.

### 2.3 Discovery and blocks (`recomp/discover.js`)

A ROM is bytes; which bytes are code cannot be decided from the ROM alone (jump tables, `JP HL`, bank switches). Our
discovery is **hybrid** (the book's §7.6): it seeds a static walk with the fixed vectors (0x00-0x38 `RST`s,
0x40-0x60 interrupts, 0x100 entry) and every instruction and leader the profiles saw, then follows fall-throughs and
constant targets.

```
discover(rom, profile):
    work = vectors ∪ profile.executed ∪ profile.leaders
    while work not empty:
        pc = pop(work); d = decode(pc)                       # recomp/sm83.js decode()
        record d
        if d falls through: push(d.next)                     # after RST: only if the profile executed it
        if d has a constant target t:
            if t < 0x4000: push(0:t)                         # bank 0 is fixed
            elif t < 0x8000 and we are in a switchable bank: push(bank:t)
            else: count unknownBank                          # bank 0 calling into 0x4000-0x7FFF: bank unknown
blocks(found, maxLen = 48):
    cut the instructions into basic blocks: each starts at a leader (or where nothing falls in), ends at a
    transfer (S.ENDS: JP JR CALL RST RET RETI JP HL HALT STOP EI illegal), before the next leader, or at 48 insns
```

A **key** is `bank:pc`, with bank 0 for 0x0000-0x3FFF (`keyOf`). Blocks never overlap: every instruction belongs to
exactly one block. Note that `EI`, `HALT` and `STOP` end a block; §5.1 shows what that costs after `EI`.

### 2.4 Regions (`recomp/regions.js`)

Before GBRV-002, each block was its own C function and every block ended with a return to the dispatcher. A **region**
is a group of blocks compiled into one function, so that a block can `goto` its successor directly while the guest
registers stay in C locals (in RV32 registers). Grouping follows the book's §13.2:

```
groupsOf(blocks, profile, cap = 32):
    order = blocks sorted by heat at their first instruction, hottest first
    for each block k0 in order not yet taken:
        group = []; todo = [k0]
        while todo and len(group) < cap:
            k = todo.shift(); if taken: continue
            take k; group.append(k)
            todo += next(k)      # known successors (weighted by their heat) and the training flow from k,
                                 # most travelled first, not yet taken
```

`successorsOf(block)` lists the constant addresses the block's last instruction may continue at — the fall-through,
a `JP`/`JR`/`CALL`/`RST` target — and only those after which a direct jump is safe (`CHAIN`: not `RET`, `RETI`,
`JP HL`, `HALT`, `STOP`, `EI`). A target in 0x4000-0x7FFF is resolved to the *same* bank, and only from a block in a
switchable bank; from bank 0 the bank is a run-time value, so such a target is never a known successor.

### 2.5 C emission (`recomp/emit.js`, `recomp/sm83.js`, `runtime/gb_cpu.h`)

Every SM83 instruction is written **once**, as a C snippet in `recomp/sm83.js` over the macros of `runtime/gb_cpu.h`
(`TICK(n)` advances the time `cyc`; `RD(a)`/`WR(a,v)` go to the bus; `ADD8`, `DEC8`, `PUSH16`... compute values and
flags). Two engines are generated from that table: the interpreter (`node recomp/gen-interp.js` writes
`runtime/gen/interp_ops.inc`, one `case` per opcode) and the compiled blocks (`emit.js` instantiates the same
snippets with the operands as constants). `make cpu-test` checks the table against the book's own SM83 specification
(`lib/sm83/spec.js`) instruction by instruction, including the T-cycle at which each memory access happens.

A region function looks like this (a shortened real example from SML; `again`, `L`, `E` and `out` are the parts to
know):

```c
uint16_t gbrv_sml_r0(gb_t *g, unsigned entry) {
  uint32_t cyc = g->cyc, nb = 1; uint16_t npc;
  uint8_t A = g->a, B = g->b, ..., FZ = g->fz, ...; uint16_t SP = g->sp;   /* guest registers in locals */
  switch (entry) { case 0: goto E0; case 1: goto E1; ... }                 /* the dispatcher checked block `entry` fits */
  npc = g->pc; goto out;
again:                                     /* a successor not known at compile time (RET, JP HL, a branch out) */
  if (g->resync || g->halted || g->stopped || g->ei_pending || (g->ime && (g->hram[0x7f] & g->if_ & 0x1f))) goto out;
  switch (npc) { case 0x0153: goto L72; ... case 0x4a3c: if (g->rom_bank == 3) goto L40; goto out; default: goto out; }
L0:                                        /* arrival by a direct jump: the dispatcher's checks, reduced to two */
  if (g->resync || BEFORE(g->horizon, cyc + 24)) { npc = 0x3ef9; goto out; }
  nb++;
E0:                                        /* the block's code */
  /* 3ef9  ADD HL, DE */  TICK(8); ADDHL(DE);
  /* 3efa  DEC B */       TICK(4); DEC8(B);
  /* 3efb  JR NZ, $3ef9 */ npc = 0x3efd; TICK(8); if (!FZ) { TICK(4); npc = 0x3ef9; }
  if (npc == 0x3ef9) goto L0;              /* known successors in this group */
  if (npc == 0x3efd) goto L1;
  goto again;
  ...
out:
  g->cyc = cyc; g->a = A; ...; g->sp = SP;  /* every register any block of the group writes */
  g->stats.region_blocks += nb;
  return npc;
}
```

Two more emission rules matter for Track A:

- A **constant** address in WRAM or HRAM becomes a direct array access (`g->wram[...]`, `g->hram[...]`,
  `specialize()` in `emit.js`); any other address goes through `gb_read8`/`gb_write8` (§2.6).
- After an instruction whose write may set `resync` (an IO register, IE, the MBC area below 0x8000, or any address
  held in a register), the block checks `if (g->resync) { npc = <next>; goto out; }` (`needsResyncCheck`).

`emitProgram` writes `regions.h`, `rgnNNN.c` (24 regions per file), `bankNN.c` (each bank's sorted table of
`{pc, maxcyc, entry, fn}`) and `program.c` (the `gb_program` with the ROM's CRC-32).

### 2.6 The runtime (`runtime/`)

#### `gb.h`: the machine state and the contracts

`gb_t` holds the CPU registers (`a`..`l`, the four flags `fz fn fh fc` as 0/1 bytes, `sp`, `pc`, `ime`,
`ei_pending`, `halted`, `stopped`), the time `cyc` in T-cycles (4,194,304 per second, a wrapping `uint32_t`: compare
with `BEFORE(a, b)`, never `<`), the scheduler's `next_event` and `horizon`, the `resync` flag, the page tables
`rmap[256]`/`wmap[256]` (one pointer per 256-byte page; `NULL` means "slow path"), the cartridge, the memories, the
devices' state, the compiled `prog`, a 4,096-entry lookup cache, statistics and hooks (`on_miss`, `on_insn`,
`on_irq`, `slice`, `on_block`).

The bus fast path is two lines, forced inline because regions are large functions (GBRV-002 §6):

```c
GB_ALWAYS_INLINE uint8_t gb_read8(gb_t *g, uint16_t a, uint32_t cyc) {
  const uint8_t *p = g->rmap[a >> 8];
  if (__builtin_expect(p != NULL, 1)) return p[a & 0xff];   /* ROM, VRAM (reads), WRAM, enabled cartridge RAM */
  return gb_read_slow(g, a, cyc);                           /* IO, HRAM, OAM, IE, disabled RAM */
}
```

#### `gb_run.c`: the dispatcher

```
gb_run_frame(g):
    limit = g.cyc + 70224                                   # one frame of T-cycles
    loop:
        if g.cyc >= g.next_event: gb_service_events(g); if frame done: break
        if g.cyc >= limit: break
        if stopped: skip to the next event; continue
        if halted: wake if IE & IF, else skip to the next event; continue
        if ei_pending: interpret ONE instruction; IME = 1; continue        # EI takes effect one instruction late
        if IME and IE & IF: gb_service_interrupt(g); continue              # push PC, jump to the vector
        g.horizon = min(limit, g.next_event)
        if g.slice and g.slice(g): continue                                # another engine (the book's images)
        if use_blocks:
            b = lookup(bank, pc)                                           # lookup cache, then binary search
            if b and g.cyc + b.maxcyc <= g.horizon:
                g.pc = b.fn(g, b.entry); g.resync = 0; continue            # one call may run many blocks
            if b: stats.horizon_refusals++
        gb_interp_run(g, g.horizon); g.resync = 0                          # up to the next transfer
```

The **horizon** is the earliest time a device could need attention (an interrupt could become pending, or a frame
ends). A compiled block may run only if it is certain to finish before it — then nothing can happen "inside" the block
that the block does not see itself. That is why the region's `L` check is enough (GBRV-002 §5.3): if the previous
block finished before the horizon and the next one will too, no event falls due on the way; and the only other ways a
new interrupt can become pending are writes to IF or IE, which set `resync`.

#### `gb_core.c`: devices, slow paths and `resync`

`gb_read_slow`/`gb_write_slow` handle every address the page tables do not map. Writes that change when the next
interrupt can come, or which ROM bank is mapped, set `g->resync = 1`:

| Write | Where | Why it resyncs |
|---|---|---|
| IF (0xFF0F), DIV/TIMA/TMA/TAC (0xFF04-07) | `io_write` → `gb_reschedule` | an interrupt may become pending, `next_event` moves |
| SC (0xFF02) | `io_write` | the serial interrupt is scheduled |
| IE (0xFFFF) | `gb_write_slow` | an interrupt may become pending |
| LCDC, STAT, LYC (0xFF40, 41, 45) | `gb_ppu_write` (`gb_ppu.c:165-168`) | the PPU's next event moves |
| MBC bank registers (0x2000-0x5FFF, 0x6000-0x7FFF) when a bank **changes** | `mbc_write` (`gb_core.c:66-77`) | code in 0x4000-0x7FFF must not run on into the new bank |

After a write that set `resync`, every engine stops at the next instruction boundary and returns to the dispatcher,
which clears the flag. The GBRV-002 device fast paths (commit 7384567) live here too: remap only the ROM half that
changed, OAM DMA as one `memcpy`, the PPU a line at a time, and the OAM DMA **wait loop** in `gb_interp_run`
(`gb_interp.c:172-201`), which runs all passes of `DEC A; JR NZ` that end before the horizon in one step.

#### `gb_interp.c`: the interpreter

`interp(g, horizon, max)` loads the registers into locals, then decodes and executes until an instruction **ends a
block** (a transfer, `HALT`, `EI`), `resync` is set, the horizon is reached, or `max` instructions ran.
`gb_interp_run` is that with no limit (plus the DMA wait-loop shortcut); `gb_interp_one` runs exactly one instruction.

### 2.7 The firmware and its engines (`firmware/`)

`firmware/` is an ESP-IDF 5.4.2 project. `firmware/main/CMakeLists.txt` embeds the three ROMs and compiles every
game's generated `build/games/GAME/gen/*.c` together with the runtime; it also links the book's images for the games
listed in `GBRV_HIR_GAMES` (default `sml`) when they exist: `build/games/GAME/hir/GAME.S` (+ `GAME.prog.rv32.c`) for
`engine book`, and `GAME.c32.c` for `engine bookc`, plus `hir/gbx.c`. The registry `gbrv_games[]` (`gbrv_games.h`)
holds, per game, the ROM, `prog` (our regions), `hir` and `hirc` (the book's images as `gbx_program`s).

The firmware's configuration matters for speed (`firmware/sdkconfig.defaults`): `CONFIG_SPIRAM_XIP_FROM_PSRAM=y` (all
code is copied to the 200 MHz PSRAM at boot and executed from there through the caches), `CONFIG_CACHE_L2_CACHE_256KB=y`,
`CONFIG_COMPILER_OPTIMIZATION_PERF=y` (-O2). The resulting image is about 7.1 MB of the 8 MB application partition
with all engines linked; about 164 KB of internal heap is left (GBRV-002 `log/03` Steps 7-8).

The console (`firmware/main/app_main.c`, over USB serial, driven by `tools/gbrv.py`) has, among others:

| Command | Effect |
|---|---|
| `game sml|metroid2|sml2` | load a game |
| `mode compiled|interp` | compiled code (with the selected engine) or the interpreter alone |
| `engine gcc|book|bookc` | which engine runs compiled code: `gcc` = our regions (`G.slice = NULL`, `G.use_blocks = 1`); `book`/`bookc` = `gbx_use(&G, image)`, `G.slice = gbx_slice`, `G.use_blocks = 0` (`apply_mode`, `app_main.c:197-212`) |
| `renderer none|words|pie|...` | drawing; `none` measures the CPU and devices alone |
| `run FRAMES KEYS SEED:START EVERY` | unpaced scripted run; prints `#HASH` lines and a JSON summary with `us_per_frame` and `compiled_share` |

`python3 -I tools/gbrv.py bench [GAMES] [FRAMES] [RENDERERS]` runs each game for 3,000 frames with the standard start
keys and `--monkey 77:500` and prints µs per frame and `compiled_share` for compiled and interpreted modes.
`compiled_share` is `block_cycles / (block_cycles + interp_cycles)`: a share of **T-cycles**, not of time (§5.1 shows
why the difference matters).

### 2.8 How we know a change is correct

| Check | Command | What it compares |
|---|---|---|
| CPU semantics | `make cpu-test` | `recomp/sm83.js` against the book's specification, per instruction, with access times |
| Lockstep | `gbrv-host-GAME ROM --lockstep` (in `tools/recompile-game.sh`) | every compiled call against the interpreter on a copy of the machine |
| Equivalence | same script | per-frame hashes and cycles, compiled vs interpreted, 8,000 frames |
| Hash lists | GBRV-002 `scripts/19-hash-lists.sh save|check DIR` | per-frame hash and cycle count of all three games, both modes, against lists saved *before* a change — the only check that sees a device change |
| Board vs host | `tools/gbrv.py compare GAME 6000`, GBRV-002 `scripts/24-board-hash-list.py` | every frame's hash on the chip against the host (**BOARD**) |

The reference lists are in the main tree at `build/hir/ref/GAME-{compiled,interp}.txt` (copy them; never write into
the main tree's `build/`). Every change in this ticket must keep them identical unless it deliberately changes timing.

## 3. The book's Host IR and backend

Track B builds on the book's compiler, so you need its parts. All of it is under
`imports/one-machine-many-targets/book/` (upstream reference code: read and reuse it, change it only in a commit that
says why). The chapters are `chapters/09-*.md` (Host IR), `10-passes.md`, `11-backend.md` and `13-machine.md`.

### 3.1 Host IR in one page (`lib/hir/ir.js`, `lib/hir/text.js`)

A **module** is a list of globals and functions. A **function** is a graph of blocks in SSA form; a block takes
parameters where SSA would put phi nodes, and its terminator passes them arguments. Every value is 32 bits. Memory is
bytes at 32-bit addresses, and every load or store names a **region** — `rom`, `ram`, `state`, `table` or `io` — with
the rule that accesses to different regions never touch the same byte, and that `io` accesses are never removed or
moved past another `io` access or a call. Operations (`ir.js` `OPS`): `const gaddr faddr add sub mul divu remu and or
xor shl shru shrs eq ne ltu lts leu les sext8 sext16 select load store call calli lget lset`. `lget`/`lset` are
mutable locals that the `ssa` pass turns into values (like LLVM's mem2reg). A function marked `host` is provided by
the program's host; its body is only a **stand-in** that tells the passes what a call may read and write.

The text form (what our generators write and the passes print) looks like this — this is our own `rd_far` from
`hir/module.js`:

```
func rd_far(%a, %cyc) -> 1 noinline {
b0:
  %d = call is_device(%a)
  br %d, dev, ram !unlikely
dev:
  %gt = gaddr T
  %t0 = load.32 state %gt + 0x0
  %tt = add %t0, %cyc
  %v = call dev_rd(%a, %tt)          ; a host function: our C runtime
  ret %v
ram:
  %j = call ram_at(%a)
  %gr = gaddr RAM
  %q = add %gr, %j
  %z = load.u8 ram %q + 0x0
  ret %z
}
```

API: `TX.parse(text) → module`, `TX.print(module) → text`, `IR.verify(m, {ssa})`, `IR.layout(m, base = 0x100000) →
{at: Map(global → address), end}`, `IR.createModule()`, `IR.FuncBuilder` (the builder `fb` used by `sem.js` and
`engines.js`: `fb.block`, `fb.at`, `fb.load(width, region, base, {off})`, `fb.store`, `fb.call`, `fb.br`, `fb.switch`,
`fb.lget`/`fb.lset`, `fb.ret`).

### 3.2 From SM83 to Host IR: specification, specializer, lowering

```
 lib/sm83/spec.js            lib/sem/specialize.js                 lib/hir/sem.js
 ┌───────────────────┐       ┌─────────────────────────────┐       ┌──────────────────────────────┐
 │ machine: locations│       │ specializeBlock(machine,    │       │ emitStmts(fb, stmts, opts)   │
 │ A..L SP PC FZ..FC │──────►│   code, pc, {maxInstrs})    │──────►│ sem statements → Host IR:    │
 │ IME EIP MODE HBUG │       │ online partial evaluation:  │       │ a location = a field of `st` │
 │ IE IF; bus map    │       │ operands, ROM bytes and     │       │ temporaries, cyc = locals    │
 │ templates[511]    │       │ what follows from them fold │       │ every value masked to width  │
 └───────────────────┘       │ → residual statements       │       └──────────────────────────────┘
                             └─────────────────────────────┘
```

- `lib/sm83/spec.js` declares the machine (`S.defineMachine`: locations and a bus map whose entries have classes such
  as `static` for ROM reads, `private` for WRAM/HRAM, `device` for IO and IE, `remap` for MBC writes) and the 511
  instruction templates, written in the book's small semantic language `sem` (`lib/sem/core.js`).
- `specializeBlock(machine, code, pc, opts)` follows the guest's instructions from `pc` while their bytes are static,
  runs every part of each template whose inputs are known, and emits the rest as a **residual program**. It ends the
  block after an instruction that leaves PC unknown, branches on something unknown, stores to an address not known
  to be private, or writes IME, EIP, MODE, IE or IF. Each instruction's entry keeps the M-cycles taken before it.
- `lib/hir/sem.js` `emitStmts` lowers sem statements into a function through the builder. A **location is a field
  of the `st` global** (`load.8 state st + OFF[name]`); the block's temporaries and its M-cycle counter are locals.

Our `recomp/sm83.js` and this specification agree instruction by instruction, including access times
(`make cpu-test`). That is what lets Track B take instruction semantics from the book and still match our runtime.

### 3.3 The book's engines (`lib/hir/engines.js`, `lib/hir/hosted.js`, `lib/hir/game.js`)

`regions(rom, blks, groups, opts)` builds a whole engine in Host IR: a run loop `run` that reads PC from `st`, finds
the group of the block there through two tables of function addresses (`RGN0`, 0x4000 entries for bank 0; `RGNX`,
`nbanks × 0x8000` entries — 512 KB for SML, 4 MB for SML2), calls it (`calli`), and steps one instruction by its
templates (`step1`) if the group ran nothing. `regionFunction` emits a group with the same shape as ours (§2.5: an
entry switch, `L`/`E` labels, direct jumps, `again`), except that the guest registers are `st` fields, the entry
switch reads PC from `st`, and the checks between blocks call `probe`. `hosted()` (`lib/hir/hosted.js`) is the
variant whose devices are host functions; `game.js` has the training run and `groupsOf`.

### 3.4 The passes (`lib/hir/passes.js`)

`optimize(m, P.O2) → {m, stats, ms}` runs, on a copy: `ssa devirt inline fold gvn dce cfg promote ssa fold gvn dce cfg
fold gvn dce cfg cases fold gvn dce cfg dse splitbr licm gvn dce`. The ones that matter for us:

| Pass | Does |
|---|---|
| `ssa` | locals to values and block parameters |
| `inline` | small functions into callers (limit 80), leaves first |
| `fold` | constant folding with known bits (drops masks that keep every possible bit) |
| `gvn` | value numbering; also forwards a load from an earlier load/store of the same field when nothing in between may write it |
| `promote` | a field of a `state` global reached only at constant offsets becomes a variable, kept in memory only around calls that may touch it (mod/ref summary) |
| `cases` | switch simplifications |
| `dse`, `licm`, `splitbr`, `cfg`, `dce` | dead stores, loop-invariant code motion, branch splitting, CFG cleanup, dead code |

### 3.5 The RV32 backend (`lib/hir/rv32/`)

`compile(m, opts)` (`rv32/index.js`): for each function, callees first (interprocedural register allocation:
a call is known to clobber only what its callee clobbers), `select` (tiling into machine instructions with
pseudo-instructions `li la lahi mv pcopy call callr ret bcc j jr`), `allocate` (`regalloc.js`: linear scan over
intervals **with holes**, coalescing of copies, values live across calls in callee-saved registers or saved around
rare calls, spills chosen by estimated block frequency from `freq.js`, shrink-wrapped frames), `cleanup.js`
(`dead`, `reuse`, `thread`, block `layout`), and `emit` (an image: text at address 0, data at `IR.DATA` = 0x100000,
host functions as imports). The code follows the ilp32 convention: arguments in a0-a7, s0-s11 callee-saved, the stack
16-byte aligned; it never touches `gp` or `tp` and keeps t4-t6 as scratch (`isa.js`, Chapter 11 §11.6).

### 3.6 `toC` and the RV32 interpreter

- `lib/hir/c.js` `toC(m)` prints a module as C for clang: every value a `uint32_t`, every global a C array, every
  address a 32-bit integer made from a pointer. It assumes 32-bit pointers, which holds on the P4 but not on x86-64
  (GBRV-002 `log/02` Step 9: `gcc -m32` is not available on this host).
- `tools/host/rv32-interp.js` is the book's RV32 interpreter: RV32IM and RV32F (no compressed instructions), with
  per-instruction counts and calling-convention checks at every call. Its header says it "runs unchanged in Node ...
  and in bare QuickJS". The book measures speed as **instruction counts** in this interpreter (`chapters/00-preface.md`
  §P.5) — which is why it did not see the costs that the P4's caches add (GBRV-002 `log/03` Step 9; GBRV-003).

## 4. Phase B (GBRV-002): the book's regions inside our runtime

GBRV-002 Phase B ran the book's region engine for our games as a **slice** inside our runtime ("design (ii)"): the
book's CPU code in Host IR, our devices in C. It lives in `hir/` (our code, not the book's):

```
 build/games/GAME/prof/*.txt ─► hir/module.js buildModule(rom, {profiles, cap})
                                  our profiles → the book's discovery (lib/static/discover.js, L lines as entries)
                                  → basic blocks without HALT/STOP/illegal (FOREIGN: our runtime runs those)
                                  → game.js groupsOf with our H heat and F flow → engines.regions(..., {slice: true})
                                  with `step1` replaced by a return to C → host functions dev_rd/dev_wr
                                  → splitInts, prune, IR.verify, P.optimize(m, P.O2)
                               ─► hir/build.js --flat  hir/cflat.js: C over one MEM array (x86 check)
                                              --c32   hir/c32.js:   the book's toC + linkage edits (engine bookc)
                                              --asm   hir/asm.js:   GNU assembler via hir/rv32/{index,select}.js,
                                                                    the book's backend with symbolic data addresses
                                                                    (engine book)
 C side: hir/gbx.c  gbx_slice(g): copy registers into st, IE/IF into ints, T = 0, horizon in M-cycles, the bank,
                     memcpy 127 bytes of HRAM in; run(); copy everything back
                     gbx_dev_rd / gbx_dev_wr: gb_read8 / gb_write8, then after(): IE, IF, bank % rom_banks,
                     horizon = 0 if resync was set
                     gbx_attach: our WRAM pages point into the image's RAM
```

Results (GBRV-002 `log/02` Steps 10-13, `log/03` Steps 7-8):

- All three games are identical to our runtime on all 8,000 frames on x86 (flat C), and SML is identical on the
  board through both the `.S` image and the `toC` image.
- Super Mario Land: 2,178 blocks, 385 groups, Host IR 452,156 → 204,474 instructions after O2 (16.8 s); building the
  whole module takes about 22 s and 1.2 GB of memory in node.
- Text: the `.S` image 1,068,798 bytes after a relaxed link, the `toC` image 1,119,360, against about 392 KB for our
  gcc regions of the same game (371 KB of region functions before linking, §5.3).
- Slices that ran nothing ("empty": no block at PC, or it did not fit), x86, 8,000 frames: SML 68,008 of 158,771
  (43%), Metroid II 39,897 of 137,386 (29%), SML2 40,198 of 190,517 (21%). (The diary summarises this as "26-43%";
  its table gives 21-43%.)

### 4.1 What the 128 µs of structure are made of

These are the book version's costs that our structure does not have. They were listed in GBRV-002 but **not
separated** by measurement; GBRV-003's model is meant to attribute them:

- **Per-slice copies** in `hir/gbx.c`: the registers (19 bytes of `st`, `gbx.c:133-138`) in and back, IE/IF, and
  127 bytes of HRAM each way.
- **`after()` after every device access**: three stores into the image, and `g->rom_bank % g->rom_banks`, a division.
- **Empty slices**: 21-43% of the calls into the image ran nothing — a call, two table loads, a return.
- **Guest registers in `st`**: `promote` keeps a field in a variable only between calls that cannot touch it; around
  the device calls they may be stored and reloaded.
- **Code size**: 1.07-1.12 MB of text against about 0.39 MB. On this chip instruction fetch from PSRAM through a 16 KB
  L1 I-cache and a 256 KB L2 decided the first region measurements (GBRV-002 §8.2).

The backend's own 24% (414.6 against 335.0 µs on the *same* module) is not touched by any of this. Its causes are
also unmeasured: selection, allocation and layout quality against gcc's, and code size (the `.S` image is slightly
smaller than the `toC` one, so size alone does not explain it).

## 5. Measurements made for this guide

All on the host, with the main tree's training profiles, regions of 32 blocks, the firmware bench's input (3,000
frames, start keys, `--monkey 77:500`) and no drawing (`--renderer none`) unless stated. Scripts are in this
ticket's `scripts/`; the design diary (`log/02-diary-design.md`, Steps 2-3) has the commands and raw outputs.

### 5.1 Why compiled mode still interprets (Track A item 1)

**Method.** `scripts/02-coverage-run.c` is a copy of `gb_run_frame` that, wherever the dispatcher calls the
interpreter, decides *why* and charges the whole interpreted run to that cause. `scripts/03-coverage.sh` links it into
`host/main.c` (`-Dgb_run_frame=cov_run_frame`) with each game's regions, and first checks that the copy decides
exactly like the original: its 8,000-frame hash list must equal `build/hir/ref/GAME-compiled.txt` (it does, for all
three games). The causes:

| Cause | Test at the interpreter call |
|---|---|
| `ram_hram` / `ram_other` | PC ≥ 0xFF80 / 0x8000 ≤ PC < 0xFF80 (code in RAM is never compiled) |
| `horizon_refused` | a block starts at PC but `cyc + maxcyc > horizon` |
| `irq_return_mid_block` | PC is inside a block, and an interrupt was dispatched at this PC (hook `on_irq`) |
| `resync_bank` / `resync_other` | PC is inside a block, and the previous run stopped here because `resync` was set, with / without a ROM bank change during that run |
| `horizon_continuation` | PC is inside a block; the previous run stopped here at the horizon |
| `mid_block_other` | PC is inside a block for any other reason |
| `rom_not_in_any_block` | PC is in ROM but in no block: discovery missed it |
| `after_ei` | the one instruction the dispatcher interprets after `EI` |

T-cycles are the wrong unit for this question: the OAM DMA wait loop in HRAM accounts for 74% of SML's interpreted
T-cycles, but `gb_interp_run` already skips it in one step. So `scripts/04-coverage-cost.sh` runs the same binary under
callgrind, where each cause's interpreter calls go through their own non-inlined function, and reports **host
instructions** per cause as a share of the whole run loop (CPU and devices):

| Cause (share of the run loop's host instructions) | SML | Metroid II | SML2 |
|---|---|---|---|
| `resync_bank`: the rest of a block after a ROM bank switch | 2.14% | 5.29% | **14.04%** |
| `ram_hram`: the OAM DMA routine in HRAM | 1.92% | 1.46% | 1.00% |
| `horizon_refused` | 0.49% | 0.00% | 0.02% |
| `mid_block_other` + `after_ei` (the `EI` pattern, below) | 0.35% + 0.34% | 0 + 0.00% | 0.06% + 0.06% |
| `irq_return_mid_block` | 0.31% | 0.00% | 0.01% |
| `resync_other`, `horizon_continuation` | 0.02% | 0.00% | 0.02% |
| `rom_not_in_any_block`, `ram_other` | 0, 0 | 0, 0 | 0, 0 |
| **all interpretation** | **5.57%** | **6.76%** | **15.21%** |
| bound on the saving if all of it were compiled | 4.49% | 5.23% | 12.79% |
| `compiled_share` (T-cycles) of the same run | 0.9441 | 0.9503 | 0.9354 |

How to read it:

- **Bank switches dominate, not missing code.** A write to the MBC that changes the bank sets `resync`; the block
  stops right after it, and the rest of the block, up to the next transfer, is interpreted. SML2's continuations
  cluster in bank 0 around 0x3E17-0x3E45 (its bank-switch helpers), 35 runs per frame. Discovery found every ROM
  instruction these runs executed (`rom_not_in_any_block` = 0), and no game ran code in WRAM.
- **The `EI` pattern** (SML): `EI` ends a block; the dispatcher interprets the next instruction (`after_ei`), and the
  instruction after that is inside the block that started after `EI`, so the interpreter runs to that block's end
  (`mid_block_other` at the same place, 3:666e).
- **Interrupt returns and horizon refusals** are linked: a block that does not fit is interpreted up to the horizon,
  the interrupt is taken there, and its `RETI` returns into the middle of the block.
- **The main agent's estimate** of about 30 µs (15%) for SML's 5.6% interpreted M-cycles is too high: by host
  instructions SML spends 5.6% interpreting and could save at most 4.5%. SML2 is where coverage matters (≈ 13%).
- **Is the host a fair proxy for the board?** For SML, the interpreter alone costs 2.76 times compiled mode on the
  host (callgrind: 378,332,760 against 136,870,399 instructions) and 2.95 times on the board (611.3 / 207.2 µs). Close
  enough to rank causes; converting shares to board microseconds (SML 4.5% of 207.2 µs ≈ 9 µs; SML2 12.8% of
  314.6 µs ≈ 40 µs) is an estimate to confirm on the **BOARD**.
- The "saving" column charges the interpreted T-cycles at the compiled regions' average cost per T-cycle (1.47-1.61
  host instructions, which includes average device work); it is an upper bound.

### 5.2 The dispatcher's own cost

In the plain SML binary (3,000 frames, CPU only) `gb_run_frame`'s exclusive cost — the loop, the lookup cache, the
binary search, the checks — is 17,056,004 of 136,870,399 host instructions, **12.5%**. 182,311 region calls ran
1,225,725 blocks (6.7 blocks per call). Device work for comparison: `gb_ppu_catch_up` 17.1%, `stat_update` 6.0%,
`gb_write_slow` 6.6%. (6.8% is `gb_crc32` at start-up, not per frame.) The dispatcher's 12.5%, plus loading and storing
the guest registers at every region call, bounds what chaining regions to each other (Stage 2, §7.3) can remove.

### 5.3 RV32 code size of the regions against training heat (Track A items 3-4)

`scripts/06-region-heat-size.sh` compiles each game's regions with ESP-IDF 5.4's `riscv32-esp-elf-gcc` 14.2 (`-O2
-march=rv32imafc_zicsr_zifencei -mabi=ilp32f`), sizes every region function with `nm`, and weighs it by the training
heat at its blocks' first instructions (= block executions in training):

| | SML | Metroid II | SML2 |
|---|---|---|---|
| regions / RV32 text before linking | 264 / 371.3 KB | 521 / 559.0 KB | 942 / 920.3 KB |
| regions of one block (of them never executed) | 108, 33.7 KB (35) | 266, 63.6 KB (141) | 569, 146.3 KB (444) |
| regions never executed in training | 67, 45.3 KB | 198, 84.8 KB | 608, 301.6 KB |
| hottest regions covering 90% of block executions | 29, 154.3 KB | 42, 195.7 KB | 49, 265.3 KB |
| ... 99% | 64, 212.9 KB | 101, 299.9 KB | 96, 387.2 KB |
| ... 99.9% | 93, 252.5 KB | 172, 387.6 KB | 152, 497.6 KB |

Two facts frame item 3 (GBRV-003 design doc §3.3): the L1 caches serve internal memory too, but **the L2 cache serves
only flash and PSRAM**; and HP SRAM runs at half the CPU clock. So code moved into internal RAM saves L2 misses (and
the PSRAM behind them), not L1 misses. SML's 99% hot set (213 KB) already fits the 256 KB L2; SML2's (387 KB) does
not. And the free internal heap (about 164 KB) is smaller than any game's 90% set, because a hot region carries its
cold blocks with it.

### 5.4 Flags at interrupt entries (Track A item 5)

`scripts/05-flags-at-interrupts.js` walks each interrupt handler the training runs executed and reports, per flag,
whether a read or a write comes first. Every one pushes AF before writing any flag: SML's VBlank, STAT, Timer and
Joypad handlers at their first or second instruction, Metroid II's and SML2's VBlank handlers at their third. `PUSH AF`
writes all four flags into guest memory (the stack), so all flags are live wherever an interrupt can be dispatched.

### 5.5 32-bit addresses on the x86 host (Track B Stage 0)

`toC`'s output treats addresses as 32-bit integers. A non-PIE x86-64 build places static data and code below 4 GB:
`cc -O2 -fno-pie -no-pie` put a static array at 0x406060 and a function at 0x4011a0 (a PIE build: 0x5968c41b2060),
while `malloc(512 KB)` still returned 0x7e040c877010 (it uses `mmap`). So a host binary can run a module that keeps
guest pointers in 32 bits if every memory the module touches is static. `host/main.c` keeps `gb_t` static already;
the ROM would have to move from `malloc` to a static buffer.

## 6. Track A: faster C regions

Track A keeps gcc as the backend and changes the runtime, the recompiler and the firmware build. Its items, in the
order recommended by §5's measurements (largest measured cost first, board-only experiments last):

| # | Item | Measured cost today (host) | Section |
|---|---|---|---|
| A1 | A ROM bank switch no longer stops code running in bank 0 | SML2 14.0%, Metroid II 5.3%, SML 2.1% | §6.1 |
| A2 | One load and compare per direct jump instead of two | ≈ 2 instructions per block executed (estimate) | §6.2 |
| A3 | The OAM DMA routine in HRAM as one dispatcher step | 1.0-1.9% | §6.3 |
| A4 | Compact regions: one-block regions without switches; never-executed blocks out of hot regions | text: SML2 302 KB never executed | §6.4 |
| A5 | The `EI` pattern and interrupt returns: more block entries | SML 0.7% + 0.3% | §6.5 |
| A6 | Hot regions in internal RAM | unknown; **BOARD** | §6.6 |
| A7 | Cross-region flag liveness | not pursued (verdict) | §6.7 |
| A8 | The hybrid loop with the firmware's miss bits | no misses in these runs; a safety net | §6.8 |

Every item has the same acceptance gate, then its own: `make cpu-test` passes; `tools/recompile-game.sh GAME`
reports lockstep 0 failures and "equivalence: IDENTICAL"; GBRV-002 `scripts/19-hash-lists.sh check build/hir/ref`
reports all six lists identical (a copy of the main tree's reference lists); and on the **BOARD**
`tools/gbrv.py compare GAME 6000` matches and `tools/gbrv.py bench` shows the µs.

### 6.1 A1: a bank switch must not stop bank-0 code

**Why the block stops today.** `mbc_write` sets `g->resync = 1` when the bank at 0x4000-0x7FFF changes, because a
compiled block *in* 0x4000-0x7FFF must not run on into the new bank's bytes, and because a region resolves its
direct jumps into 0x4000-0x7FFF assuming the bank it was compiled for. Neither reason applies to code running in
0x0000-0x3FFF: bank 0 does not move (except in MBC1 mode 1, `rom0_bank`), and a bank-0 block's reads of 0x4000-0x7FFF
go through the page table, which `mbc_write` has already updated, exactly as in the interpreter. Games switch banks
from bank-0 helpers, so this is where the continuations are (SML2: 0x3E17-0x3E45).

**Design: two kinds of resync.** `resync` becomes a small bit set:

```c
/* runtime/gb.h */
enum {
  GB_RESYNC_ALL  = 1,  /* every engine stops after this instruction: an interrupt may be pending, next_event moved,
                          or the bank at 0x0000-0x3FFF changed */
  GB_RESYNC_ROMX = 2,  /* the bank at 0x4000-0x7FFF changed: code running there stops; bank-0 code may continue */
};
/* runtime/gb_core.c mbc_write */
if (bank0 != g->rom0_bank) { ...; g->resync |= GB_RESYNC_ALL; }
if (bank  != g->rom_bank)  { ...; g->resync |= GB_RESYNC_ROMX; }
/* every other site that sets resync today (io_write, IE in gb_write_slow, gb_ppu_write): |= GB_RESYNC_ALL */
```

The emitted checks (`recomp/emit.js`) change as follows; `b.bank === 0` means the block's code lies in 0x0000-0x3FFF:

```
after a write that may resync (needsResyncCheck):
    bank-0 block:  if (g->resync & GB_RESYNC_ALL) { npc = next; goto out; }
    banked block:  if (g->resync)                 { npc = next; goto out; }      # unchanged
L-check of any block (arrival by a direct jump):
    if ((g->resync & GB_RESYNC_ALL) || BEFORE(g->horizon, cyc + MAXCYC)) { npc = pc; goto out; }
again:
    if ((g->resync & GB_RESYNC_ALL) || g->halted || g->stopped || g->ei_pending || (IME && IE & IF)) goto out;
    switch (npc) { ...; case 0x4a3c: if (g->rom_bank == 3) goto L40; goto out; ... }  # banks checked explicitly
```

Why the L-check may ignore `GB_RESYNC_ROMX`: a banked block exits right after any write that may switch banks
(post-write check above), so it never reaches a direct jump with the bit set; a bank-0 block's known successors are
all in bank 0 (`regions.js` `resolve` never resolves 0x4000-0x7FFF from bank 0); and the way from bank-0 code into
banked code is through `again`, whose switch compares `g->rom_bank` explicitly. Stack writes never resync today
(`needsResyncCheck` returns false for `writes: 'stack'`), and that assumption is unchanged.

Optional, in the interpreter (`gb_interp.c` `interp`): stop on `g->resync & (npc < 0x4000 ? GB_RESYNC_ALL : 0xff)`
instead of `g->resync`, so interpreted bank-0 code also runs on. Stopping is always safe, so this can come later.
`hir/gbx.c` `after()` keeps stopping the book's images on any bit (conservative). The dispatcher still clears
`resync` after every run.

**Acceptance.** The gate above; `scripts/03-coverage.sh` + `04-coverage-cost.sh` show `resync_bank` near zero for
continuations in bank 0; GBRV-002 `scripts/08-cpu-only-counts.sh` shows fewer host instructions per frame; **BOARD**
bench. Expected: up to 12% of SML2's CPU-only host instructions (≈ 40 µs if the proxy holds), up to 4% for Metroid II,
1.6% for SML.

### 6.2 A2: one load and compare per direct jump

Every direct jump today runs `if (g->resync || BEFORE(g->horizon, cyc + MAXCYC))`: a byte load of the `volatile`
flag, a word load of the horizon, two branches. If every write that sets `GB_RESYNC_ALL` also pulls the horizon down
to the write's own time, the horizon test alone catches it:

```c
/* runtime/gb.h */
static inline void gb_resync_all(gb_t *g, uint32_t cyc) { g->resync |= GB_RESYNC_ALL; g->horizon = cyc; }
/* used at every GB_RESYNC_ALL site; mbc_write needs the access time as a new parameter for its rom0 case */

/* recomp/emit.js, the L-check */
L7:  if (BEFORE(g->horizon, cyc + 24)) { npc = 0x3ef9; goto out; }
```

Why it is correct: after a clamp, `g->horizon` ≤ the write's time ≤ `cyc`, so `BEFORE(g->horizon, cyc + MAXCYC)` is
true and the region leaves before the next block, as `resync` made it do before. The dispatcher sets `g->horizon`
afresh before every run (`gb_run.c:85`), so a clamp never outlives the run that made it; the interpreter receives the
horizon by value and keeps checking `resync`; `again` keeps its full checks. Gain (estimate, to measure with
cachegrind): one load and one branch per block executed — SML runs about 409 blocks per frame. Combine with A1: the
post-write checks inside blocks stay one byte load each.

### 6.3 A3: the OAM DMA routine as one step

Nearly every Game Boy game copies its sprite table with a short routine it has placed in HRAM, because the CPU can
only run from HRAM during an OAM DMA. It is the standard sequence `LDH [$FF46], A; LD A, n; DEC A; JR NZ, -3; RET`
(see the Pan Docs on OAM DMA). Today each frame's DMA costs about four dispatcher round trips with interpreter runs
(SML: 11,897 runs in 3,000 frames), on top of the wait-loop shortcut that already exists.

```
gb_interp_run(g, horizon):                                     # runtime/gb_interp.c, before today's shortcut
    if pc >= 0xff80 and hram_routine_at(pc) == OAM_DMA(n):     # matched opcode by opcode, n read from the routine
        t_write = cyc + ticks_before_write(LDH)                 # from LDH's snippet in recomp/sm83.js
        total   = 12 + 8 + (16 n - 4) + 16                      # LDH, LD A,n, n × (DEC A + JR), the last JR not taken, RET
        if cyc + total <= horizon:
            gb_write8(g, 0xff46, A, t_write)                   # the DMA itself (one memcpy since GBRV-002)
            A = 0; FZ = 1; FN = 1; FH = 0                      # as after the last DEC A; FC unchanged
            PC = pop16(); cyc += total; stats.interp_insns += 2n + 3
            return
    ... today's code ...
```

The exact access time of the `LDH` write and the flags after the last `DEC A` must come from `recomp/sm83.js`, not
from this sketch; the hash lists will catch an error. Expected: 1.0-1.9% of host instructions. The general
alternative — compiling RAM code ahead of time behind a check that the RAM still holds the expected bytes — is more
work and none of our games needs it.

### 6.4 A4: compact regions (GBRV-002 task "compact regions")

Two changes in `recomp/regions.js` and `recomp/emit.js`:

1. **A region of one block needs no switches.** Its entry is always 0, and its `again` switch has one case, which a
   return to the dispatcher handles as well. Emit it like GBRV-001's `emitBlock` (a self-loop keeps its `goto top`
   with the L-check), with the region signature `uint16_t f(gb_t *, unsigned entry)` so the tables do not change.
   Sizes: SML 108 such regions (33.7 KB), Metroid II 266 (63.6 KB), SML2 569 (146.3 KB).
2. **Blocks the training never executed stay out of hot regions.** In `groupsOf`, `next(k)` skips successors with zero
   heat, so a hot region ends at a dispatcher exit instead of carrying cold code; every zero-heat block becomes a
   one-block function (change 1) in a separate cold section (`__attribute__((section(".text.gbrv_cold")))`). They
   stay compiled — if a later play session reaches them they run as fast as single blocks did in GBRV-001 — but they
   no longer dilute the hot code. SML2 has 608 regions (302 KB) that never executed in training.

Acceptance: the gate; `scripts/06-region-heat-size.sh` shows the smaller text and a smaller 90%/99% hot set;
cachegrind; **BOARD** bench (the gain, if any, comes from fewer I-cache and L2 misses, which the host cannot show).

### 6.5 A5: more block entries — after `EI`, and where interrupts return

- **`EI`.** In `recomp/discover.js` `discover`, when an instruction is `EI`, also mark as a leader the instruction
  *after the one following* `EI`. The dispatcher then interprets one instruction after `EI` (as it must: IME turns on
  after it) and finds a compiled block right after. Removes SML's `mid_block_other` (0.35%).
- **Interrupt returns.** The profiler can record where interrupts return (`on_irq_prof` knows `ret_pc`): new lines
  `R bank pc n`. The recompiler then gives the hottest such points a **secondary entry**: a label `E<i>_<j>` before
  instruction j of block i, a new entry index in the region's switch, and a table entry `{pc_j, maxcyc of the rest,
  entry, fn}`. SML: 0.31%. Lowest priority of the measured items.
- **Horizon refusals** (SML 0.49%) stay interpreted: the event really is due inside the block.

### 6.6 A6: hot regions in internal RAM (BOARD experiment)

Mechanism: the emitter writes the hottest regions (by training executions per byte) into separate files
(`rgnhotNNN.c`), and an ESP-IDF linker fragment in `firmware/main/` places them in internal RAM:

```
# firmware/main/linker.lf (sketch; add it to idf_component_register(... LDFRAGMENTS linker.lf))
[mapping:gbrv_hot]
archive: libmain.a
entries:
    rgnhot000 (noflash)
    rgnhot001 (noflash)
```

Budget: internal code and data share the HP SRAM; about 164 KB of heap is free today, and the LCD's DMA bounce
buffers and the emulation task's stack need part of it. Nothing larger than about 96 KB should be planned without
measuring the heap after boot. That is less than any game's 90% hot set today (§5.3), so do A4 first: it shrinks the
hot regions without moving anything.

What it can gain is **unknown**: code in internal RAM avoids L2 misses only (the L2 cache serves only flash and PSRAM),
SML's hot code already fits the L2, and HP SRAM runs at half the CPU clock. GBRV-003's model can predict the effect
from the firmware's ELF once it is calibrated; then measure L2 instruction misses with the P4's cache counters (GBRV-003
§3.3) and µs on the **BOARD**. A larger L2 (`CONFIG_CACHE_L2_CACHE_512KB`) would take another 256 KB of HP SRAM, more
than is free: not possible without freeing internal RAM elsewhere.

### 6.7 A7: cross-region flag liveness — verified that it is not worth doing

The question was whether the four flag bytes stored at a region's exit (and loaded at the next region's entry) could
be skipped when the next code overwrites them. The answer is no, for three reasons:

1. **Interrupts are taken exactly at region exits.** The dispatcher is the only place an interrupt is dispatched
   (§2.6); inside a region, the L-checks guarantee none can become pending.
2. **Every handler pushes AF first** (§5.4), which writes all four flags into guest memory. So at any exit after
   which an interrupt may be dispatched, all flags are live. Whether one will be dispatched depends on the run-time
   horizon, IF and IE — not something the compiler can know, except where IME is statically 0 (after `DI`), which is
   rare.
3. **The prize is small.** A region call stores at most four flag bytes and loads four: SML makes 182,311 calls in
   3,000 frames, about 61 per frame, so ≤ 500 host instructions per frame of 45,681 (≈ 1%), and only a fraction of
   exits would qualify.

Within a region, gcc already removes flag computations that are overwritten before use (the flags are C locals). The
flags' store at exits disappears for free in Stage 2 (§7.3), where guest registers stay in host registers between
chained regions.

### 6.8 A8: the hybrid loop with the firmware's miss bits

GBRV-001 left open a loop that feeds the dispatcher's misses on the board back into the recompiler (`on_miss`, the
console's `misses [clear]`, `M` lines that `parseProfile` reads as leaders). In these runs discovery missed nothing
(`rom_not_in_any_block` = 0), so this is a safety net for long play sessions the training never saw, not a speed item.
Keep it in the backlog; if a board session reports misses, add them to `build/games/GAME/prof/` and recompile.

## 7. Track B: our own compiler

Track B replaces C as the language our regions are written in. It is built in four stages, each with a measurable
result, so that every stage separates one question:

```
                        recomp/discover.js + recomp/regions.js  (the same blocks and groups as Track A)
                                         │
                                         ▼
                        hir/ours/module.js: OUR region structure as Host IR
                        (registers as values, direct branches, horizon checks, guarded loads, calls into our C)
                                         │  P.optimize(m, P.O2)
              ┌──────────────────────────┼───────────────────────────────┬─────────────────────────────────┐
              ▼                          ▼                               ▼                                 ▼
   Stage 0: toC → gcc          Stage 1: the book's backend      Stage 2: our backend work:        Stage 3: the same
   "is our IR right, and       (hir/rv32 fork, hir/asm.js)      pinned guest registers,           compiler under QuickJS
   as fast as our C?"          "what does the backend cost      chaining, inline caches           on the P4, per region
   expect ≈ 207 µs             on our structure?"               "can an own compiler beat gcc?"   "can the P4 compile
                               expect: slower than gcc          the only place it might            for itself?"
```

The question of whether this pays is answered stage by stage; §8 collects the expectations.

### 7.1 Stage 0: our region structure as Host IR, through `toC` and gcc

**Goal.** Exactly the regions `recomp/emit.js` writes today — same groups, same entry indices, same checks, same exits
— but generated as a Host IR module whose instruction semantics come from the book's specification. Printed through
`toC` and compiled by gcc, they must reproduce our hash lists and our speed. If they do, the IR generator is right and
Stage 1 measures the backend alone; if they are slower, the cost is in our IR or the book's passes, not in a backend.

**Files** (new): `hir/ours/gbt.js` (the `gb_t` layout as the module sees it), `hir/ours/sem.js` (a fork of the
book's `lib/hir/sem.js` lowering), `hir/ours/module.js` (the generator), `hir/ours/print.js` (`toC` plus linkage
edits), `hir/ours/build.js` (the command line). Output in `build/games/GAME/ours/`. Changed: `runtime/gb.h`,
`runtime/gb_core.c` (D1, D2), `hir/gbx.c` (uses the page helper), `host/main.c` and `Makefile` (D8), later
`firmware/` (`engine oursc`).

> **As built (host, commits 0c8994e and the Track A follow-up; diary `log/02` Steps 6-8).** No runtime file changed.
> D1 and D2 turned out unnecessary: `hir/ours/gbt.js` asks the C compiler for every offset per target (host `cc`;
> `riscv32-esp-elf-gcc -S` for the P4), and the module reads a page pointer as its low 32 bits at stride
> `sizeof(void *)`, which on the host is the whole pointer because the host build is non-PIE and `host/main.c` is
> compiled with `-Dmalloc=gbrv_lo_malloc ...` into a static arena (`hir/ours/lowmem.c`). Instead of D8's Makefile
> target there is `scripts/15-ours-host-build.sh`. Results: the six hash lists identical, lockstep clean, a
> differential test of every instruction against `emit.js` (scripts 18-20). Printed as SSA after O2, Stage 0 costs
> +5.0% to +6.7% host instructions per frame and +22% to +28% RV32 text: 8-bit values in `uint32_t` hide their range
> from gcc. Printed with the registers as `uint8_t`/`uint16_t` locals (`--opt none`), +2.5% to +3.1% and +6.7% to
> +7.1%.

**D1. How the module reaches `gb_t`.** Host IR has no external globals, so each region function takes the machine as
a parameter, as our C does: `func gbrv_GAME_rN(%g, %entry) -> 1`, with every field at a constant offset from `%g`.
The offsets must be the same on x86-64 (host checks) and RV32 (the chip). They are, for fixed-width fields placed
before the first pointer in `gb_t`: today that prefix holds the registers, `ime`..`stopped`, `cyc`, `next_event`,
`horizon` and `resync` (offsets 0-32). Move into it what compiled code also touches — `if_`, `rom_bank`, `wram[0x2000]`,
`hram[0x80]`, a 32-bit block counter — and the page tables of D2. C code uses field names, so nothing else changes.
`hir/ours/gbt.js` lists the offsets, and `hir/ours/build.js` writes a header of `_Static_assert(offsetof(gb_t, cyc)
== 20, "...")` lines that both the host build and the firmware build compile, so a layout change fails the build.

**D2. Page tables of 32-bit addresses.** `rmap`/`wmap` hold pointers (8 bytes on x86-64). Add
`uint32_t rpage[256], wpage[256]` to the prefix, written by one helper wherever a page changes:

```c
static inline void gb_set_page(gb_t *g, int p, const uint8_t *r, uint8_t *w) {
  g->rmap[p] = r; g->wmap[p] = w;
  g->rpage[p] = (uint32_t)(uintptr_t)r; g->wpage[p] = (uint32_t)(uintptr_t)w;   /* 0 = slow path */
}
/* used by map_all, gb_map_rom, map_eram, mbc_write (gb_core.c) and gbx_attach (hir/gbx.c) */
```

On the chip the two tables hold the same values. On the host they are valid only if every guest memory lies below
4 GB, which D8 guarantees and checks. (The alternative — making `rmap`/`wmap` themselves 32-bit offsets from a base —
touches every user of the page tables; rejected for now.)

**D3. Guest registers as values.** The generator declares locals `A B C D E H L FZ FN FH FC SP cyc npc nb`, loads them
from `%g` in the entry block and stores them in `out`, as our C does with C locals. The first O2 pass, `ssa`, turns
them into SSA values and block parameters; across a region they are values, which the backend (gcc in Stage 0) keeps
in registers. No `st` array, no `promote` needed.

**D4. Instruction semantics from the book.** For each instruction of a block, call the book's specializer on that one
instruction, `specializeBlock(machine, code, pc, { maxInstrs: 1 })` (`lib/sem/specialize.js`), and lower its residual
statements with `hir/ours/sem.js`, a fork of `lib/hir/sem.js` `emitStmts` that maps:

| sem | Host IR in our module |
|---|---|
| locations `A`..`L`, `FZ`..`FC`, `SP` | the locals of D3 |
| `PC` | the local `npc` |
| `IME`, `EIP` | `load/store.u8 state %g + OFF.ime / OFF.ei_pending` |
| `tick` (M-cycles) | `cyc = add cyc, 4·n` |
| a load from a constant WRAM/HRAM address | `load.u8 ram %g + OFF.wram/hram + offset` (as `emit.js` `specialize`) |
| a load from a constant IO address or IE | `call gb_read_slow(%g, a, cyc)` |
| any other load (address in a register) | the guarded load below |
| stores | the same three cases, then the post-write check of §6.1 when the write may resync |

```
; the guarded load, for an address %a known only at run time (our gb_read8 in Host IR)
  %pg = shru %a, 0x8
  %ix = shl %pg, 0x2
  %pe = add %g, %ix
  %p  = load.32 state %pe + OFF.rpage
  %ok = ne %p, %zero
  br %ok, fast, slow !likely
fast:
  %lo = and %a, 0xff
  %q  = add %p, %lo
  %v1 = load.u8 ram %q + 0x0
  jump join(%v1)
slow:
  %v2 = call gb_read_slow(%g, %a, %t)          ; a host function: our C runtime
  jump join(%v2)
join(%v):
```

Three special cases:
- `HALT`, `STOP`, `EI` and illegal opcodes have *our* semantics, not the specification's (our runtime has no halt bug;
  `hir/module.js` `FOREIGN` lists them). The generator writes their few statements itself, from `recomp/sm83.js`
  (`g->halted = 1`, `g->stopped = 1`, `g->ei_pending = 1`), and ends the block with `jump out`, as `emit.js` does.
- **Constant reads of 0x4000-0x7FFF from bank-0 code must not be folded.** The specializer treats ROM reads at constant
  addresses as static and folds them with `code.bank`; that is right for code in a switchable bank (it runs only while
  its bank is mapped, and exits after any bank switch, §6.1) but wrong for bank-0 code, which runs under any bank. For
  bank-0 blocks, specialize with a copy of the machine whose 0x4000-0x7FFF read class is not `static`. Check how
  `specialize.js` classifies before relying on this; the hash lists will catch a mistake.
- **Access times.** Each residual access happens at the `cyc` of the lowering, i.e. at the M-cycle the specification
  gives; `make cpu-test` has already shown those agree with `recomp/sm83.js`, so the slow paths see the same times.

**D5. The region's shape.** The generator writes, in Host IR, exactly `emitRegion`'s control flow (§2.5), with the A1
and A2 checks if Track A has landed by then:

```
func gbrv_GAME_rN(%g, %entry) -> 1 {
entry:    lset A, load.u8 state %g + OFF.a ...; lset cyc, load.32 state %g + OFF.cyc; lset nb, 1
          switch %entry [0x0 -> E0, 0x1 -> E1, ...] default out
again:    %r = load.u8 io %g + OFF.resync                  ; `io`: never cached or moved, like C's volatile
          ... halted, stopped, ei_pending, IME && IE & IF ...       br → out | sw
sw:       switch npc [0x3ef9 -> L0, ..., 0x4a3c -> B40] default out
B40:      %b = load.32 state %g + OFF.rom_bank; br (eq %b, 3), L40, out
L0:       %h = load.32 state %g + OFF.horizon; %late = lts (sub %h, (add cyc, 24)), 0
          br %late, X0, N0 !unlikely
X0:       lset npc, 0x3ef9; jump out
N0:       lset nb, (add nb, 1); jump E0
E0:       ... the block's instructions (D4) ...
          br (eq npc, 0x3ef9), L0, T0                       ; known successors in the group
T0:       br (eq npc, 0x3efd), L1, again
out:      store.u8 state %g + OFF.a, A ...; store.32 state %g + OFF.cyc, cyc; ...; ret npc
}
func gb_read_slow(%g, %a, %t) -> 1 noinline host { ... }    ; stand-ins that may read and write any `state`,
func gb_write_slow(%g, %a, %v, %t) -> 0 noinline host { ... } ; `ram` or `io` byte reachable from %g
```

The stand-ins must make the passes assume that a slow call can change the horizon, `resync` and the page tables, so
those are loaded again after every call. Check this in the printed C (a test in Stage 0's checklist).

**D6. Tables, dispatcher, linking.** The C dispatcher, the bank tables and `program.c` stay as they are: the
generator reuses `emitProgram`'s table writer with the Host IR functions' names. `toC` prints `uint32_t
f(uint32_t p0, uint32_t p1)`, which on RV32 has the same calling convention as `uint16_t (*)(gb_t *, unsigned)` (the
callee zero-extends its 16-bit result); on the host the tables point to small wrappers that pass `(uint32_t)(uintptr_t)g`.

**D7. Printing.** `hir/ours/print.js` = `toC(m)` plus linkage edits made on the text and checked, as `hir/c32.js`
does (it throws when an expected string is not found exactly once): region functions global with the game's prefix,
the stand-ins replaced by calls to the real `gb_read_slow`/`gb_write_slow` through casts.

**D8. The host build.** A make target (`make host-ours GAME=sml`) compiles with `-fno-pie -no-pie`, reads the ROM into
a static buffer (`host/main.c` under a define), and asserts at start that `&G`, the ROM and every page pointer are
below 4 GB (§5.5).

**How to proceed** (each step ends with a check):

1. D1/D2 in the runtime alone: the gate of §6 (nothing may change).
2. Generate one region of SML, print it, read the C. Unit-test the generator on a few hand-picked blocks against
   `recomp/emit.js`'s C for the same blocks (equal register effects and access times on random states — the same idea
   as `make cpu-test`).
3. The whole game: `IR.verify`, O2 (time and memory: GBRV-002 needed 22 s and 1.2 GB for a module of this size), print,
   build `host-ours`, compare hash lists, lockstep, `scripts/03-coverage.sh` (the same exits as the C path).
4. **BOARD**: firmware `engine oursc` (a second `gb_program` per game; `apply_mode` sets `G.prog` and clears the
   lookup cache), GBRV-002 `scripts/24-board-hash-list.py`, `tools/gbrv.py bench`.

**Acceptance.** Hash lists identical to the reference for all three games; lockstep 0 failures; host CPU-only
instructions per frame within ±5% of the C regions (GBRV-002 `scripts/08-cpu-only-counts.sh`); RV32 text within ±10%
of the C regions (`scripts/06-region-heat-size.sh` applied to the printed C); **BOARD**: identical hashes and about
207 µs per SML frame.

**Risks.** `sem.js` masks every value to its width (more `and`s; `fold` and gcc should remove them); `toC`'s C has a
label and temporaries per edge, and gcc might compile it worse than our hand-shaped C; the specializer's folding
(D4); time and memory of O2 on whole games.

### 7.2 Stage 1: the same module through the book's backend

**Goal.** Measure the book's backend on *our* structure. The Phase B gap (24% on the book's module) may differ here:
our module has fewer calls but more values live across long regions, so register pressure is higher.

**Changes.** `hir/asm.js` and `hir/rv32/` (already forked in GBRV-002) need: a host-function map (`gb_read_slow`,
`gb_write_slow` instead of `gbx_dev_rd/wr`); region functions as global symbols `gbrv_GAME_rN`; no `run`, no ROM copy,
no `RGN0`/`RGNX` (our C tables index the regions); data reduced to the switches' jump tables. The calling convention
already fits: the book's code follows ilp32 and never touches `gp`/`tp` (GBRV-002 `log/02` Step 2), and our
dispatcher calls `b->fn(g, entry)` with `g` in a0 and `entry` in a1.

**A host check before the board.** The book's RV32 interpreter (`tools/host/rv32-interp.js`) runs RV32IMF without
compressed instructions and checks the calling convention at every call. Compile the runtime and a small `main` (run N
frames, write the hashes to a buffer) with `riscv32-esp-elf-gcc -march=rv32imf -mabi=ilp32f -nostdlib` (plus a minimal
`memcpy`/`memset`), link them with the Stage 1 `.S` assembled without RVC, load the segments into the interpreter as
GBRV-002 `scripts/23-hir-rv32-interp-check.js` does, and compare 300 frames with the host's hash list. This checks
selection, allocation and printing end to end, including every call between our C and the generated code.

**BOARD.** `engine ours` (the backend's image) next to `gcc` and `oursc`, all on one firmware: hash list, bench, text
size. **Expectation:** probably slower than gcc, as on the book's module; how much slower is the measurement.

> **As built (host; diary `log/02` Steps 10-11).** `hir/ours/asm.js` prints the module through Phase B's allocation
> driver; `hir/ours/build.js --backend book`. The host check runs the *whole* emulator in the interpreter instead of
> loading segments beside the book's FullMachine: runtime, `hir/ours/rvmain.c`, tables and regions as one RV32IM
> program (`-march=rv32im`, no F needed; rv32i libgcc), every frame's hash line written to memory and compared with
> our reference lists (scripts 25-27). It also counts executed instructions per part of the program, which makes it a
> host-side measure of the backend. All three games: 8,000 frames identical. Region code runs +6.5% (SML), +10.4%
> (Metroid II), +4.8% (SML2) RV32 instructions against gcc's, after four Host IR clean-ups in `hir/ours/bits.js`
> (threading constant npc past compare-only joins, folding tick chains, known-bits mask removal, sinking slow-path
> values) and split large `gb_t` offsets; without them +22-30%. The 8-bit masks were a small part. Text is +36-41%:
> saves and copies around the cold slow-path calls (Steps 11-12). The firmware has `engine ours` and `engine oursc`
> for SML (scripts/28; built, not flashed).

### 7.3 Stage 2: backend work — pinned registers, chaining, inline caches

**Why only here can an own compiler win.** gcc compiles one region function at a time. Between functions it must
follow the C calling convention: every region call loads the guest registers from `gb_t` and stores them back, and
every region exit returns to the dispatcher, which looks up the next block (§5.2: the dispatcher is 12.5% of SML's
host instructions; the register traffic of about 61 calls per frame adds roughly 2-3%, an estimate). An own backend
can choose a different contract for the code it generates:

- **Pinned guest registers.** The guest state lives in fixed callee-saved RV32 registers across *all* compiled code,
  e.g. `s0` = `g`, `s1` = `cyc`, `s2`-`s8` = A B C D E H L (or BC, DE, HL as pairs), `s9` = SP, `s10` = the flags
  packed, `s11` = the horizon. Calls into our C slow paths preserve them for free (callee-saved under ilp32); after a
  slow call only the horizon needs reloading (A2 makes it the single thing a write can change).
- **Guaranteed chaining.** An exit to a successor in *another* region whose block is known at compile time becomes a
  direct jump to that region's L-check, with no return to C. The L-check (`resync & ALL`, horizon) is exactly what a
  direct jump inside a region checks today, so the argument of GBRV-002 §5.3 carries over unchanged.
- **Inline caches for `RET` and `JP HL`.** Per exit site: `if npc == cached_pc and rom_bank == cached_bank: jump
  cached_entry` else leave to C, which fills the cache. The cached path must run `again`'s full checks (after `RETI`,
  IME may have just turned on).
- **Entering and leaving.** A trampoline `gbrv_enter(g, entry_addr)` loads the pinned registers and jumps; `gbrv_leave`
  stores them and returns `npc` to the C dispatcher, which still owns events, interrupts, `HALT`, `EI` and the
  interpreter.

**Stage 2a first: test the hypothesis in C, with gcc.** Two GCC features express most of this without an own backend:
global register variables (`register uint32_t gA asm("s2");` in a header that every generated region file and the
dispatcher include — they must be `uint32_t`, masked on use; library code compiled without the declaration still
preserves `s2` because it is callee-saved, and ESP-IDF's context switches save it) and sibling calls between region
functions (`return gbrv_sml_r5(g, 3);`, which gcc -O2 compiles to a `tail` jump when it can — count `tail` against
`call` in the assembly). An inline cache for `RET` is plain C. If 2a shows no gain on the host and the **BOARD**, an
own backend will not find one either; if it does, Stage 2b builds the same contract into `hir/rv32/` (pinned registers
excluded from allocation, a cross-function `jtail`, the inline-cache lowering), where it is guaranteed instead of hoped
for.

**GBRV-003's model** predicts what the board would say before a flash: it executes the firmware's own ELF with a
calibrated cost per instruction kind and simulated caches, so it can compare layouts, trampoline sizes and
inline-cache hit rates. Use it to choose between variants; confirm the winner on the **BOARD**.

**Expectation.** This is the only stage that could beat gcc for the Game Boy. Upper bound from host proxies: the
dispatcher's 12.5% plus the register traffic, for SML; the real gain is lower, because events, interrupts, `HALT` and
interpreted code still go through C. Unknown until measured.

### 7.4 Stage 3: compiling on the P4 under QuickJS

The user wants a compiler that runs on the P4 itself. The evidence below comes from a feasibility survey made for this
guide (diary `log/03-diary-quickjs-feasibility.md`, scripts 10-14); the facts about our firmware's memory protection
were re-checked against ESP-IDF 5.4.2's source and our `build/fw/sdkconfig`.

#### 7.4.1 A precedent: ds-js-os already compiles to RV32 on the P4

ds-js-os (`/home/manuel/code/wesen/2026-10-20--ds-js-os`, the firmware the PicoCalc shipped with) runs QuickJS on the
P4 and compiles its "Typed" apps to RV32 on the device:

- The compiler is ds-js-os's own `compiler/typed`, bundled as JS (`typed-wasm.js`, `typed-rv32.js`), run in a fresh
  QuickJS runtime per compile (`firmware/port/esp32p4/main/typed_p4.c:144-249`), with a PSRAM compile heap limited to
  4 MB per app and a deadline (`typed_compile_heap.c`), a 56 KB JS stack (`port_p4.c:45`), on core 1.
- JS sources are stored in the firmware as C arrays (`bundle_js.cmake`), run as plain scripts (not ES modules);
  bytecode is cached after the first compile; JS reaches C through global `JS_NewCFunction`s.
- Generated code is linked into a prebuilt ELF's `.text` slot (`candela_slot.S`: entry stubs, then a 64 KB area;
  `rv32/link.js` `linkSlot` patches it), loaded by the `elf_loader` component into a PSRAM `heap_caps_malloc`
  allocation, and made visible to instruction fetch with `Cache_WriteBack_All` (`esp_elf_adapter.c:56-77, 172-176`).
- Compiled modules are cached in the `/files` partition (`typed_cache_p4.c`), so a warm boot skips the compile.
- Recorded device costs: one app's compile call 2.50 s, another 4.02 s (ds-js-os ticket
  `PICOCALC-COMPILER-DEVICE-COST`, quoted in diary log/03 Step 2).

This works there because ds-js-os does **not** execute from PSRAM (`# CONFIG_SPIRAM_XIP_FROM_PSRAM is not set`), so no
PMP entry covers the PSRAM heap and machine-mode code may execute it.

#### 7.4.2 Executable memory in *our* firmware

Our firmware sets `CONFIG_SPIRAM_XIP_FROM_PSRAM=y`, `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION=y` and
`CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y` (`build/fw/sdkconfig:1303-1365`). With these, ESP-IDF
(`components/esp_hw_support/port/esp32p4/cpu_region_protect.c:174-225`) sets the PMP so that:

| Memory | PMP permission | Can hold generated code? |
|---|---|---|
| our own code copied to PSRAM (`SOC_EXTRAM_LOW` .. `_instruction_reserved_end`, entry 7) | RX | executable, not writable at that address |
| PSRAM rodata (entry 9) and the PSRAM heap (entry 10) | R / RW | writable, **not executable** |
| internal IRAM text (.. `_iram_text_end`, entry 4) | RX | not writable |
| internal DRAM and heap (entry 5) | RW | **not executable** |

So the ds-js-os approach (load into a PSRAM heap block and jump) faults here. The options, all to be tried on the
**BOARD**:

1. **Turn off `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION`.** Then the PSRAM entries 6-10 are not set this way (the
   `#else` branch covers only flash), the PSRAM heap becomes executable, and so does writable data in PSRAM: we lose
   W^X for everything in PSRAM. Simplest; least safe.
2. **A slot in our `.text` plus a writable alias.** Reserve an area in our own code (like `candela_slot.S`): it is RX
   at its instruction address. Map the same physical PSRAM pages a second time with `esp_mmu_map` at an address the PMP
   leaves writable, write the code through that alias, write back the D-cache, invalidate the I-cache lines, `fence.i`.
   Keeps the protection; depends on where the alias lands relative to PMP entry 10. Unknown until tried.
3. **Internal RAM.** Turn off `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT` (internal RAM becomes RWX) and allocate with
   `MALLOC_CAP_EXEC`. Fast to fetch (no L2 miss path, §5.3), but small: about 164 KB of heap is free in total. This
   meets Track A's item A6: the same few KB of hot code could be compiled there.

Cache maintenance is the same for all three: the P4's L1 D-cache is write-back (GBRV-003 §3.3), so code written by
the CPU must be written back (`esp_cache_msync(addr, size, ESP_CACHE_MSYNC_FLAG_DIR_C2M)` from
`esp_mm/include/esp_cache.h`, or the ROM's `Cache_WriteBack_Addr`), and the instruction cache must not hold stale
lines for that range (`esp_cache_msync` with `ESP_CACHE_MSYNC_FLAG_INVALIDATE | ESP_CACHE_MSYNC_FLAG_TYPE_INST`, or
`Cache_Invalidate_Addr`; then `fence.i`). Which combination the P4 needs for each memory is part of the test. Note
that ESP-IDF's heap already tags internal RAM `MALLOC_CAP_EXEC` (`heap/port/esp32p4/memory_layout.c:43`); it is the PMP
split, not the heap, that forbids executing it. Write a micro-test first: copy a `ret` (`0x00008067`) into each
candidate memory, sync, call it.

#### 7.4.3 Does our compile path run under QuickJS?

Yes, after shims, and it produces the same output. The survey built a host QuickJS from ds-js-os's sources (QuickJS
2026-06-04, `scripts/10-qjs-runner.c`), wrote a Node shim (`scripts/11-node-shim.js`) and ran our Phase B compile
path for single regions of SML (`scripts/12-region-compile.js`, driver `scripts/14-node-vs-qjs.sh`):

- **Node APIs the path uses**, each a `ReferenceError` without a shim: `require` (CommonJS everywhere), `vm` and
  `child_process` (loaded at start-up by `tools/host/tiers.js:26`), `TextEncoder` (`vendor/irwb/irwb.js:344`),
  `Buffer` (base64; `lib/hir/runtime.js:41` and others), `structuredClone` (`passes.js:1852`), `performance`
  (`passes.js:1857`). `fs` is only needed to read inputs.
- **Output**: the `.S` text under QuickJS is byte-identical to node's for every selection tried (no region, the
  hottest, a median one, the largest).
- **Cost on the host** (QuickJS; the whole-ROM part = discovery, blocks, groups; the per-region part = `regions` +
  O2 + allocation + printing):

  | Work | Time (host QuickJS) | JS heap |
  |---|---|---|
  | whole-ROM analysis | 7-9 s | 137 MB peak (94 MB with forced GC) |
  | a one-block region | 0.3 s | +0.1 MB |
  | the hottest region (94 SM83 instructions) | 2.3 s | O2 +5 MB, allocation +20 MB |
  | the largest region (221 instructions) | 4.6 s | O2 +14 MB, allocation +39 MB (23 MB of it liveness sets) |

  Node is 5-10 times faster. A 56 KB stack (the P4's) is enough.
- **Host-to-P4 factor**: ds-js-os's Agenda compile takes 52 ms on the host QuickJS and took 2.50 s on the P4, a factor
  of 40-48; heap peaks agree within 1%. Applied to the table: **about 1-2 minutes per hot region and 3-4 minutes for the
  largest, on the P4**; the whole-ROM analysis (5-7 minutes and more heap than the 32 MB PSRAM) cannot run there.

Conclusion: running *this* compiler on the P4 is possible per region but 20-50 times too slow to be useful while
playing. The whole-ROM part must stay on the host; the per-region part needs a cheaper allocator (liveness as bit
sets) and a trimmed bundle before it is worth putting on the chip.

#### 7.4.4 Per region, not per game

The node build of a whole game's module needs about 1.2 GB; the P4 has 32 MB of PSRAM. So the P4 compiles **one region
at a time** from inputs the host prepared:

```
host (once per game):  profiles → discovery → blocks → groups → per region: the block list, entry order, known
                       successors, and the region's bank → build/games/GAME/ours/regions.bin (no ROM bytes: it
                       refers to ROM offsets; the P4 has the ROM)
P4 (per region):       read region k's record → specialize its instructions from the ROM (D4) → Host IR (D5)
                       → O2 → selection, allocation → machine code bytes (a new encoder: the book's emit.js or
                       the workbench/ds-js-os encoders) → executable memory (§7.4.2) → patch the bank table
                       entries of region k's blocks to the new function → the dispatcher runs it from then on
```

The swap is safe between two dispatcher iterations (the compiled function is only reachable through the tables). The
compiler can run in the background on the other core; whether it disturbs the LCD and keyboard tasks on core 0 (or
the emulation on core 1) is a **BOARD** measurement.

#### 7.4.5 One firmware with QuickJS and our emulator

| Option | What | Cost | Verdict |
|---|---|---|---|
| A | QuickJS as a component in **our** firmware | QuickJS ≈ 0.72 MB of RV32 code (721,696 B measured), compiler bytecode 0.25-0.4 MB; the app partition has 1,302,832 B free with all engines linked (GBRV-002 log/03 Step 8: "0x13e130 bytes (16%) free"), so it fits, tightly; dropping the book's two engines frees about 3.6 MB | **recommended target** |
| B | our emulator inside ds-js-os | ds-js-os's image is 6.75 MB; with our ~3.5 MB of engines it exceeds 8 MB; its kernel gives each "world" turn budgets | no |
| C | two apps, two partitions, a boot switch | changes the partition table, which `AGENTS.md` asks us to keep identical | not without the user |
| D | compile on the host only (as today), keep the compiler QuickJS-clean | none | **the default meanwhile** |

(The survey's own estimate for option A, "8.0-8.2 MB against 8 MB", compares decimal megabytes with a binary 8 MiB
partition; with the measured free space it fits.)

**Recommendation.** Keep option D as the production path, and build toward A as Stage 3's research goal, in this
order: (1) keep the compile path QuickJS-clean with `scripts/14-node-vs-qjs.sh` as a regression guard for all three
games; (2) a per-region compile entry point fed by host-prepared records (§7.4.4); (3) bit-set liveness in the
allocator and a trimmed, stripped bundle, aiming at the 20-50x the P4 needs; (4) a machine-code encoder checked
against GNU `as` (the `.S` route needs an assembler, which the P4 does not have); then the **BOARD** steps.

#### 7.4.6 Feasibility test plan

| # | Step | Where | Pass criterion |
|---|---|---|---|
| 1 | QuickJS guard: `scripts/14-node-vs-qjs.sh` on all three games | host | `.S` byte-identical to node |
| 2 | Per-region records from the host; one region compiled from its record alone, under host QuickJS with a 4 MB heap limit and a time budget | host | identical `.S`, within budget |
| 3 | Bit-set liveness in the allocator | host | identical `.S`; allocation heap down ≥ 5x |
| 4 | Machine-code bytes from our own encoder, compared with `as` + `objcopy` of the `.S` | host | byte-identical code |
| 5 | Firmware with QuickJS linked (build only) | host | fits the 8 MB partition; internal heap after boot recorded |
| 6 | Executable memory: a `ret` in each candidate (§7.4.2 options 1-3) | **BOARD** | the call returns; no PMP fault |
| 7 | Calibration: ds-js-os's Agenda compile, then one region compile, on the chip | **BOARD** | measured factor; region compile time |
| 8 | Compile while playing: emulator µs per frame while a region compiles on the other core | **BOARD** | frame time and LCD unaffected, or the cost recorded |
| 9 | A P4-compiled region swapped in: 8,000-frame hash list against the host's | **BOARD** | identical |

### 7.5 What to reuse from the compiler workbench

The compiler workbench (`/home/manuel/code/wesen/2026-11-24--compiler-workbench`) has a checked-compilation framework
and a Typed → RV32 backend (`src/typed/backend/`). Checked against its source for this guide:

| Claim | Verified |
|---|---|
| Its IR (`src/typed/model.ts`, `ValueOp`) has `load`, `load16u`, `call`, and no indirect call | yes; and selection emits only `lw`/`lhu`/`flw` and `sw`/`sh`/`fsw` (`select.ts:570, 805`): **no byte loads or stores** |
| Its output is an image for its own emulator and loader | yes: `run.ts:93` builds `{ image, entries, relocations: [], imports: [] }` |
| No ELF or assembler output | none found in `src/typed/backend/` |
| No RVC | no compressed-instruction encoder found; `encode.ts` reuses ds-js-os's 32-bit format encoders |
| Its register allocator | a plain linear scan, one interval per virtual register (`regalloc.ts` header) — simpler than the book's (holes, coalescing, frequency-weighted spills, IPRA, shrink-wrapping) |

**Worth reusing: the method.** Every step of the workbench produces an artifact with a checker (`select-check.ts`,
`imageAgrees`, `loweringContract`, `equations.ts`), and variants are chosen by measured cost (`variants.ts`). Track B
should work the same way: each stage's output is checked against the previous stage's (Stage 0 against our C on hash
lists; Stage 1 against Stage 0 in the RV32 interpreter; Stage 3's on-device code against the host's bytes), and
GBRV-003's model plays the role of the measured cost. Its block-frequency estimate (`frequency.ts`) and block layout
(`layout.ts`) are small enough to compare with the book's `freq.js` and `cleanup.js` `layout` if Stage 2 needs better
layout. And the P4 side of ds-js-os (§7.4.1: the compile heap, the cache of compiled modules on `/files`, the bundle
build) is the practical template for option A.

**Not worth reusing: the IR and the backend.** A Game Boy compiler is byte loads and stores; the Typed IR has none,
nor indirect calls (needed for jump tables and the dispatcher's tables). Its images need its own loader. Its allocator
is weaker than the book's, which we already use. Adapting it would mean rebuilding what the book's backend already
gives us.

## 8. What to expect, plainly

| Item | Expected effect | Basis | Confidence |
|---|---|---|---|
| A1 bank switches | SML2 up to −12.8% of CPU-only work (≈ 40 µs of 314.6), Metroid II up to −4%, SML −1.6% | host instructions per cause (§5.1) | measured on the host; **BOARD** to confirm |
| A2 one-load check | about −1% to −2% | 409 blocks per SML frame × 2 instructions (estimate) | estimate |
| A3 OAM DMA routine | −0.9% to −1.7% | §5.1 | measured bound |
| A4 compact regions | text −10% to −35% (SML2 has 302 KB never executed); speed: unknown | §5.3 | size: likely; speed: **BOARD** |
| A5 entries after `EI`, at interrupt returns | SML −0.3% to −0.6%; others ≈ 0 | §5.1 | measured bound |
| A6 hot code in internal RAM | unknown; possibly nothing for SML (its hot code fits the L2) | §5.3, GBRV-003 §3.3 | **BOARD** + GBRV-003 model |
| A7 cross-region flags | not pursued | §5.4, §6.7 | verified |
| Stage 0 | equal to the C path: ≈ 207 µs for SML | same structure, gcc as backend | high if the generator is right |
| Stage 1 | probably slower than gcc | the book's backend was 24% slower on the book's module | the size of the gap is the measurement |
| Stage 2 | the only place an own compiler can beat gcc; bound ≈ the dispatcher's 12.5% plus register traffic (SML) | §5.2 | unknown; test with Stage 2a in C first |
| Stage 3 | works per region; today 1-4 minutes per region on the P4 (estimate) | host QuickJS × 40-48 (§7.4.3) | a research result, not a speed-up |

The main agent's own expectation, which these measurements support: Stage 0 equals the C path, Stage 1 is probably
slower, and Stage 2 is the only place where our own compiler could beat gcc for the Game Boy. Track A item 1 is the
largest measured gain available now, and it is a runtime and emitter change of a few dozen lines.

## 9. Task list

The same list is in `tasks.md`. **BOARD** marks steps that need the PicoCalc (after GBRV-003 releases it).

**Track A — faster C regions**

- [x] A0 Measure why compiled mode interprets, per cause, all three games (scripts 01-04)
- [ ] A1 `GB_RESYNC_ALL` / `GB_RESYNC_ROMX`: a bank switch does not stop bank-0 code (runtime, emitter); gate + scripts 03/04
- [ ] A2 Writes that set `GB_RESYNC_ALL` clamp the horizon; the L-check becomes one load and compare; gate + cachegrind
- [ ] A3 The HRAM OAM DMA routine as one dispatcher step; gate
- [ ] A4 Compact regions: one-block regions without switches; zero-heat blocks out of hot regions into a cold section; script 06
- [ ] A5 A leader after the instruction following `EI`; `R` lines and secondary entries at hot interrupt returns; gate
- [ ] A6 **BOARD** Hot regions in internal RAM (linker fragment, heat per byte, ≤ 96 KB), with GBRV-003's model and the cache counters
- [x] A7 Cross-region flag liveness: verified not worth doing (script 05)
- [ ] A8 Backlog: the hybrid loop with the firmware's miss bits
- [ ] A9 **BOARD** Bench all three games after A1-A5 (CPU only and with `pie`); board-vs-host hashes; update this guide

**Track B — our own compiler**

- [ ] B0.1 `gb_t` prefix of fixed-width fields, `rpage`/`wpage`, `gb_set_page`; layout asserts generated from `hir/ours/gbt.js`; gate
- [ ] B0.2 Host build for 32-bit modules: non-PIE, static ROM buffer, address assert (`make host-ours`)
- [ ] B0.3 `hir/ours/sem.js` (lowering fork) and `hir/ours/module.js` (generator); unit test against `emit.js` on sample blocks
- [ ] B0.4 `hir/ours/print.js` (`toC` + linkage) and tables; whole games: hash lists, lockstep, cachegrind ±5%, text ±10%
- [ ] B0.5 **BOARD** `engine oursc`: 8,000-frame hash list, bench (≈ 207 µs for SML)
- [ ] B1.1 `hir/asm.js`/`hir/rv32` for our module: host-function map, global region symbols, jump tables only
- [ ] B1.2 Host check: runtime + Stage 1 code (rv32imf, no RVC) in the book's RV32 interpreter, 300 frames identical
- [ ] B1.3 **BOARD** `engine ours`: hash list, bench, text size
- [ ] B2.1 Stage 2a in C: global register variables, sibling-call chaining, an inline cache for `RET`; host and **BOARD**
- [ ] B2.2 If 2a pays: pinned registers, cross-region `jtail` and inline caches in our backend fork; GBRV-003 model; **BOARD**
- [ ] B3.1 QuickJS guard (`scripts/14-node-vs-qjs.sh`) for all three games
- [ ] B3.2 Per-region records from the host; compile one region from its record under host QuickJS within a heap and time budget
- [ ] B3.3 Bit-set liveness in the allocator; a trimmed bundle
- [ ] B3.4 A machine-code encoder checked byte for byte against `as`
- [ ] B3.5 Firmware with QuickJS linked (build only): size, heap after boot
- [ ] B3.6 **BOARD** Executable memory test (`ret` in PSRAM with protection off, a `.text` slot with an MMU alias, internal RAM)
- [ ] B3.7 **BOARD** Calibrate, compile a region on the chip, compile while playing, swap it in, hash list identical

## 10. Risks and open questions

1. **The host proxy.** Host instruction shares rank causes well (interpreter/compiled ratio 2.76 on x86 against 2.95
   on the chip), but the P4's cost per instruction differs by kind and by cache behaviour. Every "%" in §8 becomes µs
   only on the **BOARD**; GBRV-003's model is the in-between.
2. **A1's correctness argument** rests on two facts of today's code: stack writes never resync, and bank-0 blocks
   never have banked known successors. If either changes, A1's L-check must check `GB_RESYNC_ROMX` again.
3. **Stage 0 on x86** depends on non-PIE addresses below 4 GB; a libc or toolchain that maps static data high would
   break it (the address assert of D8 catches that at start).
4. **The specializer's folding** of ROM reads (D4) is the one place where the book's semantics and our runtime's could
   legitimately differ; `make cpu-test` does not cover specialization.
5. **Memory protection** (Stage 3): turning protection off is easy and unsafe; the alias route keeps it but is
   untested. Do not ship a firmware with protection off without the user's decision.
6. **Firmware size**: all three games' book images do not fit together (GBRV-002); Stage 1 images for three games plus
   QuickJS need a budget check (B3.5) before linking.
7. Open from GBRV-002 and still open: the PPU timing convention (ours vs the book's), the best region cap on the chip.

## 11. Reference

### 11.1 API

| Function / type | File | Purpose |
|---|---|---|
| `gb_run_frame(g)`, `lookup(g, pc)` | `runtime/gb_run.c` | the dispatcher (§2.6) |
| `gb_interp_run(g, horizon)`, `gb_interp_one(g)` | `runtime/gb_interp.c` | the interpreter; the DMA wait-loop shortcut |
| `gb_read8`, `gb_write8` (inline), `gb_read_slow`, `gb_write_slow` | `runtime/gb.h`, `runtime/gb_core.c` | the bus: page tables, slow paths |
| `gb_t.resync`, `gb_t.horizon`, `gb_t.next_event` | `runtime/gb.h` | the run contract (§2.6); A1/A2 change `resync`'s meaning |
| `gb_block_fn`, `gb_block_ent {pc, maxcyc, entry, fn}`, `gb_program` | `runtime/gb.h` | what a compiled game provides |
| `gb_t.slice`, `gb_t.on_irq`, `gb_t.on_block`, `gb_t.on_miss` | `runtime/gb.h` | hooks (another engine; interrupts; lockstep; misses) |
| `discover(rom, profile)`, `blocks(found, {maxLen})`, `parseProfile`, `mergeProfile`, `keyOf` | `recomp/discover.js` | discovery |
| `groupsOf(blocks, profile, cap)`, `successorsOf(b, byKey)`, `CHAIN` | `recomp/regions.js` | regions |
| `emitRegion(fname, group, byKey)`, `emitProgram(...)`, `specialize(code)`, `needsResyncCheck(d)` | `recomp/emit.js` | C emission |
| `decode(read, pc)`, `constSnippet(d)`, `ENDS` | `recomp/sm83.js` | the instruction table |
| `buildModule(rom, {profiles, cap})` | `hir/module.js` | Phase B's module (the book's structure) |
| `toAsm(m, {name, crc, romPath})`, `toC32(m, {name, crc})`, `toFlatC(m, {prefix, host})` | `hir/asm.js`, `hir/c32.js`, `hir/cflat.js` | Phase B's printers |
| `gbx_use(g, p)`, `gbx_slice(g)`, `gbx_dev_rd/wr` | `hir/gbx.c` | Phase B's glue |
| `specializeBlock(machine, code, pc, opts)` | book `lib/sem/specialize.js` | the specializer (Stage 0's semantics) |
| `emitStmts(fb, stmts, opts)` | book `lib/hir/sem.js` | sem → Host IR (forked in Stage 0) |
| `TX.parse`, `TX.print`, `IR.verify`, `IR.layout`, `P.optimize(m, P.O2)` | book `lib/hir/text.js`, `ir.js`, `passes.js` | Host IR |
| `compile(m, opts)`; `allocateModule` (our fork) | book `lib/hir/rv32/index.js`; `hir/rv32/index.js` | the backend |
| `toC(m)` | book `lib/hir/c.js` | Host IR → C |

### 11.2 Commands

| Command | Purpose |
|---|---|
| `tools/recompile-game.sh GAME` (`REGION_CAP=N`) | profile if needed, recompile, build the host binary, lockstep, equivalence |
| `make cpu-test` | instruction semantics against the book's specification |
| GBRV-002 `scripts/19-hash-lists.sh save|check DIR` | per-frame hash lists, all games, both modes |
| GBRV-002 `scripts/08-cpu-only-counts.sh GAME CAPS...` | host instructions per frame, CPU only |
| `scripts/03-coverage.sh [GAMES] [FRAMES]` | interpreted T-cycles per cause; checks the copy against the reference list |
| `scripts/04-coverage-cost.sh [GAMES] [FRAMES]` | host instructions per cause (callgrind) |
| `scripts/05-flags-at-interrupts.js ROM PROFILES` | flags at interrupt handler entries |
| `scripts/06-region-heat-size.sh [GAMES]` | RV32 region sizes against training heat |
| `scripts/14-node-vs-qjs.sh SELECTION` | the compile path under host QuickJS against node (`.S` identical) |
| `node hir/build.js --rom ROM --name GAME --flat|--c32|--asm` | Phase B's module and printers |
| `python3 -I tools/gbrv.py bench|compare|cmd ...` | **BOARD** |

### 11.3 Files

| Path | What |
|---|---|
| `runtime/gb.h`, `gb_run.c`, `gb_interp.c`, `gb_core.c`, `gb_ppu.c`, `gb_cpu.h` | the runtime (Track A changes here; Stage 0's D1/D2) |
| `recomp/discover.js`, `regions.js`, `emit.js`, `sm83.js`, `gbrv-recomp.js` | the recompiler (Track A) |
| `host/main.c`, `Makefile`, `tools/recompile-game.sh` | host harness and builds |
| `firmware/main/app_main.c`, `firmware/main/CMakeLists.txt`, `firmware/sdkconfig.defaults` | firmware, engines, configuration |
| `hir/` | Phase B (GBRV-002) and, new, `hir/ours/` (Track B) |
| `imports/one-machine-many-targets/book/lib/{hir,sem,sm83}/`, `tools/host/rv32-interp.js` | the book |
| `ttmp/2026/12/04/GBRV-004--*/scripts/` | this ticket's measurements (01-06 Track A, 10-14 Stage 3) |
| `ttmp/2026/12/04/GBRV-004--*/log/02-diary-design.md`, `log/03-diary-quickjs-feasibility.md` | how this guide's numbers were obtained |
| GBRV-002 `design-doc/01-*.md`, `log/02-*.md`, `log/03-diary.md` | regions, fast paths, Phase B |
| GBRV-003 `design-doc/01-*.md` | the P4's memory system and the cost model |

## 12. Glossary

| Term | Meaning |
|---|---|
| block | a straight run of SM83 instructions from a leader to a transfer (or the next leader) |
| leader | an address control reaches other than by falling through |
| region | a group of blocks compiled into one function, with direct jumps among them |
| L-check | the two tests a direct jump makes before a block (resync, horizon) |
| horizon | the time by which compiled code must stop: `min(next_event, end of the frame budget)` |
| resync | a flag set by writes that change events or the ROM bank; A1 splits it into `ALL` and `ROMX` |
| continuation | the rest of a block after a run stopped inside it (resync, horizon, interrupt) |
| slice | one call of the book's image in Phase B |
| Host IR | the book's SSA intermediate language |
| `toC` | the book's printer from Host IR to C |
| Stage 0-3 | Track B's steps: our IR through gcc, through the book's backend, our backend work, on the P4 |
| pinned registers | guest registers kept in fixed host registers across all compiled code (Stage 2) |
| chaining | jumping from one region to the next without returning to the dispatcher |
| inline cache | a per-site guess of an indirect successor (`RET`), checked before it is used |
| PMP | RISC-V physical memory protection; ESP-IDF uses it to make code read-only and data non-executable |
| BOARD | needs the PicoCalc |

## 13. Results (added after implementation)

This section records what was built and measured after the guide was written. The diaries hold the details:
log/01 (main agent: Track A, merges, board) and log/02 (Track B).

### 13.1 Track A on the host

Host instructions per frame, CPU only (cachegrind, 3,000 bench frames, `--renderer none`), after each item. Every item
passed the gate of §6: `make cpu-test`, lockstep 0 failures, compiled equal to interpreted over 8,000 frames, and the
six reference hash lists (from before Track A) identical.

| Item | SML | Metroid II | SML2 |
|---|---|---|---|
| baseline | 45,627 | 64,631 | 96,798 |
| A1 bank switch does not stop bank-0 code | 44,281 | 60,802 | 87,534 |
| A2 one test per direct jump | 43,213 | 59,232 | 85,877 |
| A3 the OAM DMA routine as one step | 42,542 | 58,512 | 85,190 |
| A5 a leader two instructions after `EI` | 42,322 | 58,507 | 85,160 |
| A4 part 1 one-block regions without switches | 42,053 | 58,271 | 84,826 |
| fix (resync after a block's last write), A3 out of line | 42,052 | 58,300 | 84,839 |
| **change** | **-7.8%** | **-9.8%** | **-12.4%** |

Two corrections to §6 came out of the implementation:
- **A1's first version made SML worse.** A leftover `GB_RESYNC_ROMX` bit stopped banked code entered through `again` at
  its first IO write. `again` now clears the bit after its own test.
- **§6.3's pattern never matched.** All three games' DMA routines begin with `LD A,page`.

Stage 0's script 24 then found a gap in A1 and A2: a block that ends on a write was not followed by a resync test.
That is fixed (`emit.js` tests after the last instruction too).

RV32 region text (§5.3's measurement): SML 371.3 -> 349.1 KB, Metroid II 559.0 -> 520.9 KB, SML2 920.3 -> 851.6 KB.

### 13.2 On the board

All engines give the host's frame hash and cycle count on every one of 8,000 frames: SML gcc, oursc and ours; Metroid II
and SML2 gcc. HRAM is now aligned by default (`GB_HRAM_ALIGN` 4, GBRV-003's finding). µs per frame, 3,000 bench frames:

| | before Track A (GBRV-003 V0) | Track A (gcc) | oursc (Stage 0) | ours (Stage 1) |
|---|---|---|---|---|
| SML, CPU only | 208.1 | **188.3** (-9.5%) | 190.2 (+1.0%) | 195.2 (+3.7%) |
| Metroid II, CPU only | 259.8 | **218.8** (-15.8%) | | |
| SML2, CPU only | 320.6 | **259.5** (-19.1%) | | |
| SML / Metroid II / SML2, with PIE | 561.8 / 696.0 / 671.9 (GBRV-002) | 544.7 / 664.9 / 619.6 | 547.4 | 552.1 |
| interpreter only, SML / Metroid II / SML2 | 630.8 / 850.3 / 1075.0 | 643.4 / 866.7 / 1097.4 (+2%) | | |

How to read it:
- **Track A gains more on the chip than on the host.** It removes instructions and 6-7.5% of the code, and code size
  costs more on the P4.
- **Our own compiler is now close to gcc.** Through the book's backend (Stage 1), our region structure runs SML at 3.7%
  over gcc. The book's own region engine took 371 µs even with HRAM aligned, so §8's expectation was right: the
  structure mattered more than the backend.
- **Stage 1's region text is 36% larger than gcc's** (486 vs 354 KB linked). Nearly all of the difference is register
  saves around slow-path calls; that is Stage 2's first target.
- **The interpreter got about 2% slower** (host: 1% after A3 moved out of line). Not investigated.

### 13.3 What remains

- **Track A, board items:**
  - A4 part 2: blocks never executed in training go into a cold section.
  - A6: hot regions in internal RAM.
  - SML2's 99% hot set (362 KB) still exceeds the 256 KB L2, so SML2 has the most to gain.
- **Track B:**
  - Stage 2: register allocation around slow-path calls, pinned guest registers and chaining between regions, using
    GBRV-003's model as the cost function.
  - Stage 3: compiling on the P4 under QuickJS (§7.4).
  - Metroid II and SML2 for `ours`/`oursc` on the board. The 8 MB partition holds the C path plus both of ours for SML,
    but not also the book's two images.
