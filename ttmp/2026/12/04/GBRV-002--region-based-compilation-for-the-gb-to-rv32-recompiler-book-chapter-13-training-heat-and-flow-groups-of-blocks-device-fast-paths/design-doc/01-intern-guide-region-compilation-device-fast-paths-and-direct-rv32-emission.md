---
Title: 'Intern guide: region compilation, device fast paths and direct RV32 emission'
Ticket: GBRV-002
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: recomp/regions.js
      Note: groupsOf and successorsOf, the grouping of blocks into regions
    - Path: recomp/emit.js
      Note: emitRegion, one C function per region
    - Path: host/main.c
      Note: the profiler's heat and flow (the training data)
    - Path: runtime/gb_run.c
      Note: the dispatcher calls a region with an entry index
    - Path: runtime/gb.h
      Note: gb_block_fn, gb_block_ent.entry, GB_ALWAYS_INLINE bus fast paths
    - Path: imports/one-machine-many-targets/book/chapters/13-machine.md
      Note: the book chapter this ticket implements
ExternalSources: []
Summary: "How the recompiler groups blocks into regions compiled as single functions (the book's Chapter 13), what the devices cost and how to make them cheaper, and how the book's own Host IR backend can emit RV32 for the P4 directly. For a new intern."
LastUpdated: 2026-12-04T10:00:00-05:00
WhatFor: "Understanding and extending region compilation, the device fast paths and the direct-RV32 phase."
WhenToUse: "Read after the GBRV-001 intern guide; keep open while changing recomp/, runtime/gb_run.c or the profiler."
---

# Intern guide: region compilation, device fast paths and direct RV32 emission

## 1. What this ticket is about

Ticket GBRV-001 built a system that compiles three Game Boy games (Super Mario Land, Metroid II and Super Mario
Land 2) into RV32 machine code for the ESP32-P4 in a PicoCalc. Read its intern guide first
(`ttmp/2026/12/04/GBRV-001--*/design-doc/01-*.md`); this guide assumes its vocabulary: blocks, leaders, the
dispatcher, the event horizon, `resync`, lockstep and equivalence.

GBRV-001 compiles each **block** (a straight run of SM83 instructions ending at a control transfer) into its own C
function. Every time a block ends, control goes back to the dispatcher, which looks up the next block and calls it.
That round trip costs more than many of the blocks themselves. The updated version of the book "One Machine, Many
Targets" (imported in this ticket, `imports/one-machine-many-targets/book/`) adds a Chapter 13 that removes most of
those round trips by compiling **regions**: groups of blocks that ran together in a training run, compiled into one
function with direct jumps among them. The same chapter writes the devices in the book's intermediate language and
measures three ways to make them cheaper.

This ticket does three things, in this order:

| Phase | What | Status |
|---|---|---|
| A | Regions in our C emitter (gcc still produces the RV32) | done: verified on host and board, 14-22% less CPU time than single blocks on the chip (§8) |
| A′ | Device fast paths from the book's §13.4, adapted to our runtime | done: commit 7384567, CPU time −26% to −45% on the chip (§9) |
| B | Emit RV32 directly through the book's own Host IR backend, compare with gcc on the chip | designed (reference/01); steps 1-3 in progress |

The user chose this order (diary Step 1): regions in C first, because they give a measured baseline quickly and keep
all of GBRV-001's checks; then direct RV32 emission, measured against that baseline.

## 2. The cost this ticket attacks

### 2.1 What one block call costs

The dispatcher of GBRV-001 (`runtime/gb_run.c`) runs this for every block:

```
loop:
    service due events; check halted, stopped, EI, pending interrupts     (several loads and branches)
    horizon = min(next_event, frame limit)
    b = lookup(bank, PC)                                                  (hash, compare, maybe binary search)
    if cyc + b.maxcyc <= horizon:
        PC = b.fn(g)                                                      (indirect call)
            inside: load 12 registers from g, run the block, store the changed registers back, return PC
```

A block of Super Mario Land runs 4.3 SM83 instructions on average. Its own work is a few dozen RV32 instructions;
the round trip around it (the dispatcher's checks, the lookup, the call, the loads and stores of the guest registers,
the return) is of the same size. Before this ticket, one dispatcher round trip ran 1.18 blocks on average (the extra
0.18 is a block looping on itself inside its function).

### 2.2 The idea: keep going without returning

If a block's successor is known when the code is compiled (a `JR` target, the fall-through of a conditional branch,
a `CALL` target), and the successor's code is in the same C function, the block can jump to it with `goto`. The guest
registers then stay in C locals, which gcc keeps in RV32 registers; nothing is stored, looked up or reloaded. The
dispatcher's checks still have to hold before each block, but most of them can be proven unnecessary (§5.3), so a
direct jump costs two tests.

Which blocks belong in one function? Not "all of them": one giant function is slow to compile and, as §6 shows, can
defeat the C compiler. The book's answer is to group blocks by where a **training run** of the game actually went.

## 3. The book's Chapter 13

Read `imports/one-machine-many-targets/book/chapters/13-machine.md`, §13.1 and §13.2 (about 40 lines of prose). The
code is in `lib/hir/game.js` (114 lines) and `lib/hir/engines.js` (`regions`, `regionFunction`, `successors`, lines
496-704).

### 3.1 The training run

`train(rom, script, frames)` plays the game once on the book's reference machine, with its own key presses, and
records three things:

- **entries**: every place control arrived other than by falling through (a jump, call, return or interrupt);
  discovery starts from them (the book's §7.6 hybrid recompilation, done before the first compile);
- **heat**: for each instruction, how often it started;
- **flow**: for each arrival, where control arrived next, with counts.

The run is trained on 400 frames with different keys than the 600 frames that are measured, "so the run measured is
not the run that found the code".

### 3.2 Basic blocks

Chapter 7's blocks may run on past the start of another block (an instruction can be in several blocks).
`gameBlocks(rom, trained, { basic: true })` ends every block where another starts, so each instruction is in exactly
one block. Our blocks have always been basic: `recomp/discover.js` `blocks()` cuts at every leader.

### 3.3 Groups

`groupsOf(blocks, trained, cap)`:

```
order = all blocks, hottest first
for each block k0 in order, not yet in a group:
    group = [], todo = [k0]
    while todo is not empty and group has fewer than cap blocks:
        k = todo.shift()
        if k is taken: continue
        take k; append it to group
        append to todo: the blocks next(k) that are not taken, where
            next(k) = k's known successors (weighted by their heat)
                      plus the places the training run went from k (weighted by how often),
                      sorted by weight, highest first
```

"A loop and the routines it calls tend to share a group; a block the training run never reached is a group's last, or
a group of its own." It is the same choice a trace compiler makes at run time (Dynamo), made before the game runs.

### 3.4 The region function

`regionFunction` emits a group as one function:

```
entry:     switch (PC, and the bank for 0x4000-0x7FFF) → E_k of the block there; else return "nothing ran"
for each block k:
  L_k:     the dispatcher's checks (stopped? an interrupt to take?) → if so, return
  E_k:     may the block run whole before the horizon? if not, return
           the block's code
           for each known successor t in the group: if PC == t (and the bank matches): goto L_t
           goto again
again:     the dispatcher's checks, then the entry switch again (a return or a jump table may land in the group)
```

### 3.5 What the book measured

Cost per awake M-cycle in RV32 instructions on the book's two games (`snake`, `breakout`), §13.1-13.2:

| Engine | `snake` | `breakout` |
|---|---|---|
| templates (one instruction at a time) | 22.49 | 24.32 |
| blocks found through a table (GBRV-001's design) | 11.43 | 16.82 |
| every block in one function, direct jumps | 9.86 | 15.47 |
| regions, at most 1 block | 19.14 | 21.54 |
| regions, at most 8 blocks | 13.78 | 17.60 |
| regions, at most 32 blocks | 9.91 | 16.25 |
| regions, any size | 10.17 | 15.85 |

Groups of 32 match "everything in one function" on `snake` with 30% less code; a group of one block costs more than a
plain block, because it pays the group's switch and the return without any direct jump to repay them.

## 4. Our implementation, end to end

```
 gbrv-host-profile --profile P        recomp/gbrv-recomp.js --region-cap 32
 ┌──────────────────────────────┐      ┌───────────────────────────────────────────────────────────────┐
 │ I bank pc        executed    │      │ discover.js   parseProfile, mergeProfile → executed, leaders, │
 │ L bank pc        leader      │ ───► │                heat, flow; discover(); blocks()               │
 │ H bank pc n      heat        │      │ regions.js    groupsOf(blocks, profile, cap) → groups         │
 │ F bank pc bank pc n   flow   │      │ emit.js       emitProgram → regions.h, rgnNNN.c, bankNN.c,    │
 └──────────────────────────────┘      │                program.c                                     │
                                       └───────────────────────────────────────────────────────────────┘
                                                          │ gcc (host) / riscv32-esp-elf-gcc (P4)
                                                          ▼
 runtime/gb_run.c   b = lookup(bank, PC); if it fits: PC = b->fn(g, b->entry)     (one call runs many blocks)
```

### 4.1 Training data in the profiler (`host/main.c`)

Our training run is the profiling run GBRV-001 already had: `tools/recompile-game.sh` plays each game with six
seeded random key sequences of 20,000 frames on the interpreter, built with `GB_PROFILE` so that a hook sees every
instruction. Two records were added to its profile files:

| Line | Meaning | Recorded by |
|---|---|---|
| `H bank pc n` | the instruction at `bank:pc` started `n` times | `heat[off]++` in `on_insn` |
| `F bank pc bank pc n` | `n` transfers from the instruction at the first address to the second | `flow_add(prev_off, off)` when an instruction starts other than by falling through |

Two details differ from the book, deliberately:

- **Flow starts at the transferring instruction**, not at the previous arrival. A transfer always ends a block, so its
  source instruction is a block's last instruction and the edge maps exactly to a block-to-block edge. The book's
  arrival-to-arrival edges skip blocks that were entered by falling through.
- **Interrupts are left out.** An interrupt can arrive before any instruction, and its return lands wherever it came
  from. The runtime reports each dispatch through the hook `gb_t.on_irq(g, ret_pc)` (`runtime/gb_core.c`
  `gb_service_interrupt`); the profiler records no flow into a handler and no flow for, and no leader at, the matching
  return. (Before this rule, interrupt returns had cut Super Mario Land's wait loops into one-instruction blocks:
  GBRV-001 diary Step 9.)

`recomp/discover.js` `parseProfile` reads the new lines into `heat: Map(key → n)` and `flow: Map(key → Map(key →
n))`; `mergeProfile` sums several profiles.

### 4.2 Known successors (`recomp/regions.js` `successorsOf`)

A block's known successors are the constant addresses its last instruction may continue at, as block keys:

| Last instruction | Known successors |
|---|---|
| ordinary instruction (the block was cut by a leader or the length limit) | the fall-through |
| `JP n16`, `JR e8`, `CALL n16`, `RST n` | the target |
| `JP cc`, `JR cc`, `CALL cc` | the target and the fall-through |
| `RET cc` | the fall-through (the return address is not known) |
| `RET`, `RETI`, `JP HL` | none: the target is a run-time value |
| `HALT`, `STOP`, `EI`, illegal | none: these always return to the dispatcher |

A target in `0x0000-0x3FFF` is a bank-0 block. A target in `0x4000-0x7FFF` resolves to the block of the *same* bank,
and only from a block in a switchable bank: the bank can change only through a write to the MBC, which sets `resync`,
and every direct jump checks `resync` (§5.3). From bank 0, a target in `0x4000-0x7FFF` depends on the bank at run
time, so it is not a known successor.

### 4.3 Grouping (`recomp/regions.js` `groupsOf`)

The algorithm of §3.3, unchanged, with heat taken at a block's first instruction and flow taken from its last
instruction. Ties in heat are broken by key so the output is deterministic. `--region-cap N` (default 32, environment
`REGION_CAP` in `tools/recompile-game.sh`) bounds a group's size.

Super Mario Land at cap 32: 1,599 blocks in 264 regions, the largest 32 blocks, 108 regions of a single block
(code the training run never reached, or reached once).

## 5. Emitting a region (`recomp/emit.js` `emitRegion`)

### 5.1 The shape of the code

Here is the part of Super Mario Land's first region that holds the wait loop at `0x3ef9` (generated code, unedited):

```c
uint16_t gbrv_sml_r0(gb_t *g, unsigned entry) {
  uint32_t cyc = g->cyc, nb = 1;
  uint16_t npc;
  uint8_t A = g->a, B = g->b, C = g->c, D = g->d, E = g->e, H = g->h, L = g->l;
  uint8_t FZ = g->fz, FN = g->fn, FH = g->fh, FC = g->fc;
  uint16_t SP = g->sp;
  switch (entry) { case 0: goto E0; case 1: goto E1; ... }    /* the dispatcher already checked this block fits */
  npc = g->pc;
  goto out;
again:                                                          /* a successor not known when compiling */
  if (g->resync || g->halted || g->stopped || g->ei_pending || (g->ime && (g->hram[0x7f] & g->if_ & 0x1f))) goto out;
  switch (npc) {
  case 0x0153: goto L72;
  ...
  case 0x4a3c: if (g->rom_bank == 3) goto L40; goto out;        /* a block in a switchable bank */
  default: goto out;                                            /* not in this group: back to the dispatcher */
  }
L0: /* 0:3ef9 */
  if (g->resync || BEFORE(g->horizon, cyc + 24)) { npc = 0x3ef9; goto out; }
  nb++;
E0:
  /* 3ef9  ADD HL, DE */
  TICK(8); ADDHL(DE);
  /* 3efa  DEC B */
  TICK(4); DEC8(B);
  /* 3efb  JR NZ, $3ef9 */
  npc = 0x3efd;
  TICK(8); if (!FZ) { TICK(4); npc = 0x3ef9; }
  if (npc == 0x3ef9) goto L0;                                   /* known successors in this group */
  if (npc == 0x3efd) goto L1;
  goto again;
L1: /* 0:3efd */
  ...
out:
  g->cyc = cyc; g->a = A; g->b = B; ... g->sp = SP;             /* every register any block of the group writes */
  g->stats.region_blocks += nb;
  return npc;
}
```

Each block has two labels. `E<i>` is its code. `L<i>` is where a direct jump arrives: it performs the checks the
dispatcher would have made, then falls into `E<i>`. The dispatcher enters at `E<i>` directly, because it has made the
checks itself.

The tables in `bankNN.c` now say which region holds each block and at which entry:

```c
const gb_block_ent gbrv_sml_bank00[] = { ..., {0x3ef9, 24, 0, gbrv_sml_r0}, {0x3efd, 32, 1, gbrv_sml_r0}, ... };
/*                                           pc     maxcyc entry region */
```

and `runtime/gb_run.c` calls `g->pc = b->fn(g, b->entry)`.

### 5.2 Files

`emitProgram(name, crc32, nbanks, blocks, groups)` writes:

| File | Contents |
|---|---|
| `regions.h` | a prototype for every region function `gbrv_<game>_r<i>` |
| `rgnNNN.c` | 24 region functions per file (more files compile in parallel) |
| `bankNN.c` | each bank's table of block entries, sorted by PC |
| `program.c` | the bank list and the ROM's CRC-32 |

Region functions are global symbols with the game's name in them, so the firmware can link all three games.

### 5.3 Why two checks are enough on a direct jump

Between two blocks the dispatcher of GBRV-001 checks, in order: due events, `stopped`, `halted`, `ei_pending`, a
pending enabled interrupt (`IME && IE & IF`), whether a block exists, and whether it fits before the horizon. A direct
jump in a region checks only `resync` and the horizon. The others cannot have changed:

- **Due events.** The previous block was allowed to run only if it finished by the horizon, and the horizon is at most
  `next_event`. If the next block also finishes by the horizon, no event falls due on the way.
- **A newly pending interrupt.** `IF` bits are set by devices only at events (beyond the horizon), or by a program's
  write to `IF`; `IE` changes by a write to `IE`; and every such write takes the slow path, which sets `resync`
  (`runtime/gb_core.c`: `io_write` for IF, the timer and serial; `gb_write_slow` for IE and the MBC). `IME` turns on
  only through `EI` (which always returns to the dispatcher) and `RETI` (which has no known successor, so it goes
  through `again`, where the full checks run).
- **halted, stopped, ei_pending.** Set only by `HALT`, `STOP` and `EI`, which always return.
- **The block exists.** Known successors are resolved when compiling.

`again` performs the full set, because it is reached after `RET`, `RETI` and `JP HL`, where none of this is known.

### 5.4 What the dispatcher sees

One call of a region may run many blocks. `gb_stats.blocks_run` counts calls; the new `gb_stats.region_blocks`
counts the blocks they ran, so `region_blocks / blocks_run` is the mean number of blocks per call. The lockstep check
of GBRV-001 needed no change: it copies the machine before a call, runs the interpreter on the copy until it has used
as many cycles as the call, and compares, which works for one block or forty.

## 6. A trap: the C compiler's inlining budget

The first timing sweep (diary Step 2) made Metroid II and Super Mario Land 2 *slower* with larger regions (SML2: 0.719 s
for 20,000 frames with one block per region, 1.451 s with 32). The cause was not the regions' logic but gcc: every
guest memory access is `gb_read8`/`gb_write8`, a `static inline` page-table lookup, and gcc stops inlining into a
function once the function has grown past its budget for large functions. Compiling Metroid II's regions to assembly
showed 1,477 calls to `gb_read8` and 1,144 to `gb_write8` (`scripts/02-count-helper-calls.sh`). Marking both
`__attribute__((always_inline))` (`GB_ALWAYS_INLINE` in `runtime/gb.h`) brought those counts to 0.

The lesson generalizes: a region compiler that hands its output to a C compiler inherits that compiler's limits. The
book's own backend (§9 below) inlines by its own rules and does not meet this.

## 7. Verification

The checks of GBRV-001 apply unchanged, and all three passed for all three games at every cap tried:

| Check | Command | Result |
|---|---|---|
| Lockstep (each call against the interpreter) | `REGION_CAP=32 tools/recompile-game.sh GAME` | 0 failures (SML 2,496,636 blocks in 397,761 calls) |
| Equivalence (whole runs, compiled vs interpreted) | same script | "IDENTICAL over 8000 frames" |
| Board vs host (frame hashes) | `python3 -I tools/gbrv.py compare GAME 6000` | see §8 |

Lockstep checks a region call as a unit; it does not see a block that a region skipped by mistake, but the
equivalence check does, because every frame's hash and cycle count must match an interpreter-only run.

## 8. Measurements

### 8.1 On the host: instructions retired

`scripts/01-region-cap-sweep.sh` recompiles each game at several caps and counts the x86 instructions per frame with
cachegrind (`scripts/03-instr-count.sh`; wall time was useless while other jobs loaded the machine). These counts
include drawing with the `words` renderer, 3,000 frames of scripted input:

| Game | interpreter | cap 1 | cap 8 | cap 32 | cap 128 |
|---|---|---|---|---|---|
| Super Mario Land | 374,201 | 317,838 | 299,338 | 295,786 | 295,117 |
| Metroid II | 460,129 | 378,912 | 357,818 | 353,567 | 351,426 |
| Super Mario Land 2 | 532,802 | 427,281 | 407,263 | 402,940 | 403,502 |

As in the book, most of the gain arrives by a cap of 8 and nearly all of it by 32. Blocks per call rise from 1.18 at
cap 1 to 4.8-5.8 at cap 32.

### 8.2 On the chip: instruction fetch decides

The first board measurement contradicted the host: with regions, compiled code ran *slower* than the interpreter,
even at cap 1. The reason is where the code runs from. The recompiled code is 3.5-4 MB and executes in place through
the cache, from flash in DIO mode at 80 MHz (about 20 MB/s) with a 128 KB L2 cache. The interpreter is a small loop
that stays in the L1 cache. Regions make the image larger (every region carries its own entry switch, `again`
switch and exit) and spread hot blocks among cold ones, so the compiled code took more cache misses, each one
expensive.

Two configuration changes in `firmware/sdkconfig.defaults` fixed it: `CONFIG_SPIRAM_XIP_FROM_PSRAM=y` copies the
program into the 200 MHz hex PSRAM at boot and runs it from there, and `CONFIG_CACHE_L2_CACHE_256KB=y` doubles the L2
cache (leaving 106 KB of internal heap). CPU only (`renderer none`), µs per Game Boy frame, compiled / interpreted
(`scripts/18-board-cap-bench.sh`):

| Configuration | Metroid II | Super Mario Land | Super Mario Land 2 |
|---|---|---|---|
| before this ticket: flash, 128 KB L2, one block per function | 588.1 / 945.2 | 419.6 / 698.0 | 1,183.2 / 1,333.3 |
| flash, 128 KB L2, cap 1 | 1,058.9 / 933.0 | 494.5 / 694.8 | 1,681.7 / 1,322.1 |
| flash, 128 KB L2, cap 32 | 1,849.5 / 933.1 | 621.5 / 694.8 | 2,498.3 / 1,322.0 |
| PSRAM, 128 KB L2, cap 32 | 501.9 / 904.3 | 310.8 / 674.4 | 787.7 / 1,278.2 |
| PSRAM, 256 KB L2, cap 1 | 435.0 / 903.4 | 352.7 / 674.3 | 659.1 / 1,278.2 |
| PSRAM, 256 KB L2, cap 8 | 351.1 / 903.9 | 281.4 / 674.0 | 571.3 / 1,278.1 |
| **PSRAM, 256 KB L2, cap 32 (current)** | **346.9** / 904.3 | **275.4** / 674.2 | **567.9** / 1,278.1 |

With the current configuration, regions of 32 blocks take 14-22% less CPU time than single blocks, and compiled code
takes 38-44% of the interpreter's time.

### 8.3 Whole frames

With drawing, at the current configuration (µs per Game Boy frame, compiled / interpreted; `pie` is the PIE renderer
of GBRV-001, commit 6a7303a, pixel-identical to `words`):

| Renderer | Metroid II | Super Mario Land | Super Mario Land 2 |
|---|---|---|---|
| `words` | 1,410.0 / 1,966.8 | 1,229.9 / 1,630.1 | 1,525.2 / 2,234.5 |
| `pie` (default) | **798.1** / 1,353.4 | **629.3** / 1,034.3 | **926.7** / 1,638.5 |

A frame lasts 16,742 µs, so a whole frame now uses 3.8-5.5% of one core. Board and host frame hashes are identical
for all three games in this configuration (60 of 60 per game).

### 8.4 What to take from this

- Judge a code-generation change on the chip, not only by instructions retired: on the P4, code size and layout
  decide how often instruction fetch stalls.
- Keep the regions' code compact. A region of one block does not need the `again` switch (the dispatcher does the
  same work), and blocks the training run never reached could be compiled without regions at all.

## 9. Device fast paths (Phase A′)

The book's §13.4 measures its devices, written as its reference machine writes them, at four to thirteen times the
CPU's cost, and cuts them to less than half with three options of `machine(rom, opts)`: examine STAT's interrupt line
only when a source is selected (`quiet`), bring the PPU to the end of a line in one step (`lines`), and copy OAM DMA
from WRAM a word at a time (`dma`). A survey (`reference/02-device-fast-paths-...md`, diary `log/01-...`) compared them
with our runtime and prototyped each change as a switch in a copy of the runtime (`scripts/09-device-fastpaths-prototype.patch`).
Every change kept frame hashes, cycle counts and statistics identical over 8,000-20,000 frames.

Host instructions saved per frame, CPU only (renderer none), from that survey:

| Change | SML | Metroid II | SML2 | Risk |
|---|---|---|---|---|
| 1. Cartridge mapping: remap only the half that changed, mask instead of `%`, map enabled cartridge RAM for writes | 2.7k | 5.7k | 27.9k | low |
| 2. The OAM DMA wait loop (`DEC A; JR NZ` in HRAM) in one step | ~6.6k | ~6.6k | ~6.6k | medium |
| 3. PPU: a whole line per step, mode-change check, `quiet` | 6.3-6.9k | | | low-medium |
| 4. OAM DMA as one `memcpy` (also from cartridge RAM) | 1.7k | | | very low |
| all together | 59.1k → 41.7k (−29%) | 82.1k → 61.2k (−26%) | 111.9k → 68.8k (−39%) | |

Two of the book's options do not transfer as written: `quiet` alone made SML slower (it selects the LYC source, and
the larger `stat_update` stopped being inlined), and the book's DMA test covers only WRAM, while SML2 copies from
cartridge RAM. Super Mario Land 2's 367 cartridge-RAM writes per frame (its stack is there) all take the slow path
today, which change 1 removes.

The survey also found a **convention difference**: the book applies a device's change point once time is *past* it
(its horizon is the event plus one), ours applies it when time *reaches* it, so in our runtime STAT, LY and IF
changes are seen, and interrupts taken, one M-cycle earlier than in the book. Our checks cannot see this, because
they compare our engines with each other. Which convention matches the hardware is an open question (§11).

All four changes are now permanent (commit 7384567). They were checked against per-frame hash and cycle lists saved
*before* the change (`scripts/19-hash-lists.sh save|check DIR`, 8,000 frames × 3 games × compiled/interpreted): the
equivalence check alone would not catch a device bug, because it compares compiled and interpreted runs of the same
runtime. All six lists stayed identical, `make cpu-test` and lockstep passed, and the board still matches the host.

| Measured | Metroid II | Super Mario Land | Super Mario Land 2 |
|---|---|---|---|
| host, CPU only, x86 instructions per frame, before → after | 86,378 → 63,994 | 62,936 → 45,158 | 162,498 → 95,867 |
| board, CPU only, µs per frame, before → after | 346.9 → 251.0 | 275.4 → 203.7 | 567.9 → 314.6 |
| board, whole frame with `pie`, µs | 798.1 → 696.0 | 629.3 → 558.0 | 926.7 → 671.9 |

One behaviour changed meaning: `eram_dirty` now says the cartridge RAM was *enabled*, not written, because enabled
cartridge RAM is mapped for direct writes. Battery saves (not implemented yet) must not treat it as a write flag.

## 10. Phase B: emitting RV32 directly

Today `recomp/emit.js` writes C and gcc writes the RV32. The book has its own compiler from its intermediate language
(Host IR) to RV32, with passes that, in its measurements, beat clang (Chapters 9-11). A survey (`reference/01-direct-rv32-emission-...md`,
diary `log/02-...`) ran the book's whole Chapter 13 pipeline on our three ROMs, unchanged:

```
train (book's FullMachine) → gameBlocks → groupsOf(…, 32) → machine()/hosted() regions → passes O2 → RV32 select
→ register allocation → emit → the book's RV32 interpreter
```

| | SML | Metroid II | SML2 |
|---|---|---|---|
| blocks | 2,154 | 3,023 | 5,177 |
| text | 1.43 MB | 1.62 MB | 3.13 MB |
| data | 0.78 MB | 2.56 MB | 4.91 MB |
| RV32 instructions per frame, without drawing | 149 K | 120 K | 132 K |
| build time / peak memory on the host | 42 s / 1.2 GB | 94 s / 1.2 GB | 127 s / 2.0 GB |

Every one of 300 frames per game matched the book's reference machine. The book's emitter produces an image for its
own simulator (text at address 0, data at 0x100000, host functions as imports), so the P4 needs an output stage. The
survey's prototype prints the allocated machine functions as GNU assembler text: the 8,219 constants that are data
addresses become symbolic, and the printed file, linked at a different data address, reproduced the book's image byte
for byte. The code already fits the ESP-IDF calling convention (it never touches `gp` or `tp`, keeps the stack 16-byte
aligned and saves `s0-s11`).

Two integration designs:

| Design | What runs where | Can it match our frame hashes? |
|---|---|---|
| (i) the whole machine in Host IR (the book's `devices.js`), only drawing in C | replaces our runtime for these games | no: the book's VBlanks come 36 T-cycles later than ours after the LCD is turned on (the convention of §9), and it has no serial port |
| (ii) only the CPU regions in Host IR (`hosted()`), calling our C devices through `dev_rd`/`dev_wr` | our runtime stays | yes: our CPU matches the book's specification to the access timing (GBRV-001's oracle test) |

Recommended order, (ii) first, estimated at 6.5-9 days:

1. Fork the book's instruction selection into our tree so data addresses keep their symbols.
2. Turn the prototype printer into the production output stage (`.S` per game, assembled by the firmware build).
3. Write the glue in C and test it on x86, through the book's `toC()` (the same optimized module printed as C).
4. Link Super Mario Land into the firmware and compare it on the chip with the gcc build of §8.
5. Compile the same Host IR through gcc (`toC()`), to separate the book's passes from its backend.
6. Shrink the region tables (below).

Risks: the three images total about 14.4 MB against the 8 MB application partition (SML2 alone is 8.0 MB, mostly a
4 MB region table indexed by bank and PC, which can become a sorted table like ours, or be loaded from the `/files`
partition into PSRAM); the book's time counter is not wrap-safe after 68 minutes (rebase it each slice); its RAM layout
does not match `gb_t` (one side must be remapped); and speed is not known until the A/B on the chip, because the
book counts instructions in an interpreter while the P4's caches and flash decide real time.

## 11. Open questions

1. **Which PPU timing convention is right**, ours (a change point applies when time reaches it) or the book's (once
   time is past it)? A hardware test ROM with known STAT/LY timing, or a comparison with an accurate emulator, would
   settle it. Changing it moves every cycle count and every frame hash.
2. **The best region cap on the P4.** 8 and 32 are within 2% of each other on the chip (§8.2); larger caps were
   not tried on the chip. Code layout (hot blocks first in a region, cold blocks out of regions) is untried.
3. **The DIV write.** The book counts an extra TIMA tick after a DIV write; ours does not.

## 12. Reference

### 12.1 API

| Function | File | Purpose |
|---|---|---|
| `parseProfile(text)` → `{executed, leaders, heat, flow}` | `recomp/discover.js` | read I/L/M/H/F lines |
| `mergeProfile(into, one)`, `emptyProfile()` | `recomp/discover.js` | sum profiles |
| `successorsOf(block, byKey)` → `[key]` | `recomp/regions.js` | known successors a direct jump may take |
| `groupsOf(blocks, profile, cap)` → `[[block]]` | `recomp/regions.js` | the book's grouping |
| `CHAIN` | `recomp/regions.js` | last-instruction kinds after which a direct jump is safe |
| `emitRegion(fname, group, byKey)` → C text | `recomp/emit.js` | one region |
| `emitProgram(name, crc, nbanks, blocks, groups)` → `{file: text}` | `recomp/emit.js` | all files |
| `typedef uint16_t (*gb_block_fn)(gb_t *, unsigned entry)` | `runtime/gb.h` | a region function |
| `gb_block_ent {pc, maxcyc, entry, fn}` | `runtime/gb.h` | a block's table entry |
| `gb_stats.region_blocks` | `runtime/gb.h` | blocks run inside region calls |
| `gb_t.on_irq(g, ret_pc)` | `runtime/gb.h`, `gb_core.c` | hook: an interrupt is dispatched |
| `GB_ALWAYS_INLINE` | `runtime/gb.h` | forces the bus fast paths inline |

### 12.2 Command line

| Command | Purpose |
|---|---|
| `REGION_CAP=N tools/recompile-game.sh GAME` | profile (if needed), recompile with regions, lockstep, equivalence |
| `node recomp/gbrv-recomp.js ... --region-cap N` | recompile only; `stats.json` gains `regions`, `largestRegion`, `regionsOfOne` |
| `gbrv-host-GAME ROM --block-stats FILE` | calls, cycles and usual successor per region entry |
| `gbrv-host-GAME ROM --renderer none` | no drawing: the CPU and devices alone |
| `scripts/01-region-cap-sweep.sh GAME CAPS...` | recompile at each cap, time and count instructions |
| `scripts/02-count-helper-calls.sh GAME` | calls to the bus helpers left in the region code |
| `scripts/03-instr-count.sh GAME FRAMES [opts]` | instructions per frame (cachegrind), independent of machine load |
| `scripts/08-cpu-only-counts.sh GAME CAPS...` | the same, CPU only, against the interpreter |
| `scripts/18-board-cap-bench.sh FRAMES RENDERERS CAPS...` | recompile, build, flash and benchmark on the board for each cap |

### 12.3 Files

| Path | What |
|---|---|
| `recomp/regions.js` | grouping |
| `recomp/emit.js` | `emitRegion`, `emitProgram` |
| `recomp/discover.js` | profile parsing with heat and flow |
| `host/main.c` | profiler (`on_insn`, `on_irq_prof`, `flow_add`), `--block-stats`, `--renderer none` |
| `runtime/gb.h`, `runtime/gb_run.c`, `runtime/gb_core.c` | entry index, statistics, interrupt hook, inlining |
| `firmware/sdkconfig.defaults` | PSRAM execution, 256 KB L2 cache (§8.2) |
| `imports/one-machine-many-targets/book/chapters/13-machine.md` | the book's chapter |
| `imports/.../lib/hir/game.js`, `lib/hir/engines.js`, `lib/hir/devices.js` | the book's code |
| `reference/01-direct-rv32-emission-...md` | Phase B survey |
| `reference/02-device-fast-paths-...md` | Phase A′ survey |
| `scripts/` | every measurement and prototype script of this ticket |
| `log/03-diary.md` | the main diary; `log/01-...`, `log/02-...` the surveys' |

## 13. Glossary

| Term | Meaning |
|---|---|
| region | a group of blocks compiled into one function, with direct jumps among them |
| cap | the most blocks a region may hold |
| training run | a profiled run whose heat and flow decide the groups |
| heat | how often an instruction started in the training run |
| flow | how often control went from one block to another by a transfer |
| known successor | a constant address a block may continue at, resolved to a block when compiling |
| direct jump | `goto L<i>` from one block to a known successor in the same region |
| entry index | which block of a region the dispatcher starts with |
| Host IR | the book's intermediate language, compiled to RV32 by its own backend |
| design (ii) | the book's CPU regions calling our C devices |
