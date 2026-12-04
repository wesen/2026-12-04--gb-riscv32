---
Title: 'Stage 2 intern guide: our backend''s remaining costs and how to remove them'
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
    - Path: repo://costmodel/gbrun.js
      Note: engines ours/oursc, chain group
    - Path: repo://hir/ours/asm.js
      Note: tailCalls, stripSaves, wrapper (T2, T4a)
    - Path: repo://hir/ours/bits.js
      Note: threadEdges drops unreachable blocks
    - Path: repo://hir/ours/chain.js
      Note: C and assembler helpers, entry routine
    - Path: repo://hir/ours/module.js
      Note: chainExits (T2/T3)
ExternalSources: []
Summary: 'Where the P4 time of our own compiler''s code (Track B Stage 1, engine ours) went against gcc''s, the techniques that remove it (chaining between regions by tail calls, run-time targets through the dispatcher''s cache, an entry routine instead of callee-saved saves, the allocator''s rare-call rule off), each with pseudocode, a prediction from GBRV-003''s cycle model and acceptance tests; results: ours beats gcc on the board by 4.6-7.7% on SML, Metroid II and SML2, all hash lists equal.'
LastUpdated: 2026-12-04T12:26:57.075870503-05:00
WhatFor: Onboarding for Track B Stage 2 and the record of its predictions before the board measured them.
WhenToUse: Before changing hir/ours/, hir/rv32/ or the dispatcher for speed; when reading GBRV-004's Stage 2 diary steps.
---

# Stage 2 intern guide: our backend's remaining costs and how to remove them

This guide continues `01-intern-guide-faster-c-regions-our-regions-as-host-ir-and-a-compiler-on-the-p4.md` (the
"first guide"; read its §2-§4 and §7 first if the words *region*, *dispatcher*, *Host IR* or *slow path* are new). It
is written for someone who joins the work at Stage 2 and has to make decisions with numbers.

## 1. Where we are

Our emulator runs Game Boy code three ways on the ESP32-P4 ("compiled mode"):

| Engine | What runs the guest code | SML, CPU only, µs per frame (board) |
|---|---|---|
| `gcc` | our C regions (`recomp/emit.js`) compiled by gcc | **188.3** |
| `oursc` | Stage 0: the same regions written as the book's Host IR, printed as C, compiled by gcc | 190.2 |
| `ours` | Stage 1: the same Host IR through the book's RV32 backend, our printer, our clean-ups | 195.2 |

(GBRV-004 main diary `log/01-diary.md` Step 10; renderer none, 3,000 frames of the standard input.) All three give
the host's frame hash on every one of 8,000 frames. Stage 1 is 7 µs (3.7%) behind gcc. **Stage 2's goal: beat 188.3 µs
on SML with `ours`, or show with evidence why not; and run Metroid II and SML2 on `ours` on the board too.**

Why bother, when gcc is there? Because Stage 3 compiles *on the P4* (QuickJS running our compile path), where there is
no gcc: whatever Stage 2 gains is what a self-hosted compiler gets. And because a backend we own can do what gcc
cannot be told to do: keep guest registers in host registers across functions, jump from region to region without a
dispatcher, specialise call conventions.

## 2. The system in one page

```
 host (node)                                         firmware (ESP32-P4, core 1)
 ───────────                                         ───────────────────────────
 ROM + profiles                                      gb_run_frame(g)                    runtime/gb_run.c
   │ recomp/discover.js   blocks                       loop until the frame is done:
   │ recomp/regions.js    groups (cap 32)                service events, interrupts, HALT, EI
   ▼                                                     horizon = min(next event, frame end)
 hir/ours/module.js   one Host IR function per group     b = lookup(bank, pc)       (lcache, bank tables)
   │  each instruction: the book's SM83 spec,            if b fits before the horizon:
   │  specializeBlock(maxInstrs 1), hir/ours/sem.js        g->pc = b->fn(g, b->entry)   ◄── a region
   ▼                                                     else interpret up to the horizon
 book O2 passes (lib/hir/passes.js)
   │
 hir/ours/bits.js  thread, fold, bits, sink          a region function (any engine):
   ▼                                                   load guest registers from g (A..L, flags, SP, cyc)
 hir/ours/asm.js   hir/rv32 (book selection with        switch(entry) → block
   │  symbols) + book regalloc + our printer            blocks: guest instructions; RD/WR: page table
   ▼                                                       fast path, else call gb_read_slow/gb_write_slow
 oursNNN.S  + bank tables (recomp/emit.js               direct jumps between its blocks (horizon test)
   emitProgram) + layout_check.c                        `again`: an unknown successor in the region?
   ▼                                                    out: store registers, cyc, stats; return next PC
 firmware/main (engine ours: G.prog = gbrv_program_sml_ours)
```

Key files: `hir/ours/{module,sem,bits,asm,build,gbt,print}.js`, `hir/rv32/{index,select}.js` (GBRV-002's fork of the
book's selection), the book's `lib/hir/rv32/regalloc.js` (allocator, options below), `runtime/gb_run.c` (dispatcher),
`runtime/gb.h` (`gb_t`, `gb_block_ent`), `firmware/main/app_main.c` (engines), `costmodel/` (GBRV-003's cycle model).

Two measuring instruments exist on the host, besides the board:

- **The book's RV32 interpreter** with our whole emulator inside (scripts 25-27): exact RV32 instruction counts per
  function and the dynamic mnemonic mix, 8,000 frames in under a minute; no caches, no timing.
- **GBRV-003's cycle model** (`costmodel/gbrun.js`, params `p4-v1`): runs the firmware ELF itself with a calibrated
  model of the P4's pipeline, caches and memories; µs per frame within 8% of the board at the normal 256 KB L2,
  attributed per function and per event class (`retire`, `i.l2`, `d.l2`, `br.mis`, ...). GBRV-003 design doc §8, §13.

## 3. Where Stage 1's remaining cost is

### 3.1 What the interpreter shows (instructions)

8,000 frames, region code only, RV32 instructions per frame (diary `log/02` Step 12):

| Game | `ours` | `gcc` | |
|---|---|---|---|
| SML | 16,837 | 15,805 | +6.5% |
| Metroid II | 20,155 | 18,255 | +10.4% |
| SML2 | 30,540 | 29,151 | +4.8% |

The rest of the program (dispatcher, slow paths, devices, PPU) is the same code in both builds. So on instructions
alone Stage 1 is close; the board's 7 µs must come from more than instruction count.

### 3.2 Text: saves around cold calls (+36-41%)

Region text with RVC, before linking: SML 488.6 KB against gcc's 358.2 KB, Metroid II +39.5%, SML2 +40.8%; plus the
switches' jump tables (64-106 KB). The static instruction mix of SML's 265 regions (`scripts/22-ours-insn-mix.sh sml
265 book`): 124,164 instructions for gcc, 176,248 for ours; `sw` +20,047, `lw` +18,737, `mv` +11,214 — 50,000 of the
52,000 extra. Dynamically `lw`/`sw` differ by only about 1,100 per frame. The extra text is the code around the slow
calls: the book's allocator keeps a value that crosses a *rare* call in a caller-saved register and stores it before
each such call and loads it after (regalloc.js, "shrink-wrapping in its simplest form"), because that is cheaper in
*executed* instructions than a callee-saved register saved at every entry. A region has a slow path at every memory
access that is not a known WRAM/HRAM address, so the guest registers (all live across the whole region) are saved and
restored around hundreds of call sites. That code rarely runs, but it sits between the hot blocks: the P4's 16 KB
instruction cache and the L2 see a region 40% larger.

### 3.3 Per region call: entry, exit, prologue

Every region call loads the guest registers from `g` (12 loads plus `cyc`), stores the ones it may have changed and
`cyc` at `out`, adds to the 64-bit `stats.region_blocks`, and saves/restores the callee-saved registers it uses
(region 0 of SML: a 208-byte frame, 10 saves and 10 restores). About 50-60 instructions per call, whatever the
region does. gcc's regions do the same loads and stores (the C path has the same shape), so this is not a difference
between the engines; it is a cost both pay, and the place where a backend of our own can beat gcc.

### 3.4 Dispatcher round trips

Every region returns to `gb_run_frame`, which checks HALT/STOP/EI/interrupts, recomputes the horizon, looks the next
PC up (`lcache`, then the bank table) and calls the next region. In GBRV-003's model the dispatcher is 25 µs of gcc's
205 µs per frame on SML (§13.4 there, before Track A).

A census of the transitions (`various/stage2-transitions.md`, scripts 38-39, diary `log/04`; the gcc C path on the
host with a probe per exit, its hash lists unchanged) counts what happens between one region return and the next
call, per frame of the bench input:

| per frame | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| region calls | 56.7 | 72.7 | 94.3 |
| returns followed at once by the next region call ("chainable") | 51.1 (90%) | 70.7 (97%) | 91.9 (97.5%) |
| of those, to a PC known at generation time / known only at run time | 72% / 28% | 75% / 25% | 83% / 17% |
| one-entry cache per exit site, hit rate on the run-time ones | 98.2% | 99.1% | 91.3% |
| blocks per region call | 7.2 | 7.1 | 6.8 |

Two conclusions. Almost every round trip could be skipped, but there are few of them: whatever a round trip costs,
chaining saves it 51-92 times per frame, not thousands. And the run-time targets (RET, JP HL) are predictable enough
that a cache in front of the dispatcher's own lookup would take most of them. What is left for the dispatcher: HALT,
EI, a call into HRAM (the OAM DMA routine), about 1-2 per frame each.

### 3.5 What the model says about Stage 1

A model subagent ran GBRV-003's model on this branch's firmware ELF (`various/stage2-model-baseline.md`, diary
`log/05`, scripts 35-37). SML, 3,000 frames, µs per frame:

| engine | model | board | instructions/frame | region calls/frame |
|---|---:|---:|---:|---:|
| gcc | 185.2 | 188.3 (model -1.7%) | 45,759 | 56.7 |
| oursc | 185.1 | 190.2 (-2.7%) | 45,321 | 56.7 |
| ours | 191.8 | 195.2 (-1.7%) | 47,095 | 56.7 |

The model reproduces ours' gap to gcc (+6.6 µs; board +6.9). All of it is in the region code (+7.5 µs): +1,337
instructions per frame (retire +3.7 µs), of which **1,138 are saves and restores around slow-path calls** (ours
stores and reloads about 9 registers per slow call, gcc about 1.8; oursc, the same IR through gcc, behaves like gcc,
so the cause is the book's allocator, not the IR); 37.5% more text (+2.2 µs of instruction fetch); jump tables
(+0.5 µs, 48 unpredicted `jr` per frame); far calls (+0.4 µs, `ret.miss`). Outside the regions: the dispatcher is
**21.2 µs** per frame (5,555 instructions for 56.7 calls, about 136 cycles per round trip), the same for all engines.

## 4. Techniques

Each technique below has: the idea, pseudocode, what it changes in our files, a prediction (from the model; §5 says
how each was obtained), and acceptance tests (§7 has the common gate).

### 4.1 T2 — chaining between regions (static targets)

**Idea.** When a region's next PC is the start of a block in *another* region, and nothing would happen in the
dispatcher first, go there directly. For a successor known when the region is generated (a jump, call, RST or
fall-through out of the region: `recomp/regions.js` `successorsOf`), the generator knows the target region's function
and the block's entry index, so the exit can be a direct jump.

Why no more checks are needed than the horizon test: a jump to a known successor *inside* a region already skips the
dispatcher with only the resync flag and the horizon checked (`recomp/regions.js`, the CHAIN kinds), and the argument
does not depend on where the target lives. An event cannot be due, since `cyc + maxcyc <= horizon <= next_event`; a
block of a CHAIN kind cannot have halted, stopped or run EI (those end a block and are not CHAIN kinds); an interrupt
can only have become pending by a write to IF or IE, which sets `resync` and leaves the region at that write.

```
exit to the known successor t (region R', entry e', maxcyc m'):           hir/ours/module.js chainExits().exitTo
    if BEFORE(horizon, cyc + m'):  goto out              # the dispatcher would refuse it too
    g->resync = 0                                          # what the dispatcher does after every region
    goto exit(R', e')

exit(fn, x):                                             # one per region; every way out goes through it
    store the registers the region writes, cyc; stats.region_blocks += nb
    return fn(g, x)                                        # printed as a tail call: no frame of ours stays
out:  goto exit(gbrv_<tag>_chain_ret, npc)               # the helper returns npc to the dispatcher
```

**The tail call.** The book's IR and allocator have none. The IR says `%r = calli fn, %g, %x; ret %r`; after
allocation the block reads `pcopy (a0, a1); callr rX; [lw ra|s*, k(sp)]*; [addi sp, sp, k]; jalr zero, 0(ra)` —
the restores after the call touch only `ra`, the callee-saved registers and `sp`, none of which the target reads as
an argument. `hir/ours/asm.js` `tailCalls()` drops the call (moving rX to t1 first) and prints the return as `jr t1`;
anything else between the call and the return is an error, not a silent fallback. The target region pushes its own
frame on the caller's `sp` and returns to the dispatcher with the next PC.

**Changes (as built).** `hir/ours/build.js --chain` (a map from every block key to its region symbol, entry index
and maxcyc); `hir/ours/module.js` `chainExits` (the `exit` block, the per-successor horizon tests, host stand-ins
`tail_<sym>` that may touch any memory); `hir/ours/asm.js` `tailCalls`; `hir/ours/print.js` (the same module as C for
the host: gcc makes the calls sibling calls, so Stage 0 gets chaining too and the host lockstep check covers the
logic).

**Prediction (T2 and T3 together, firmware ELF `--chain`, model before the board).** SML ours **175.3 µs** per
frame (-16.5 against Stage 1's 191.8; gcc 185.2 in the model): the dispatcher 21.2 -> 4.5 µs (dispatcher-level region
calls 56.7 -> 5.7 per frame), the region code 102.4 -> 99.9 µs (the `again` path and `out` are shorter than a return
through the dispatcher), the helpers +2.5 µs (614 instructions). With the model's -1.7% error on this engine the board
should show about 178 µs, 10 µs under gcc.

**Accept.** Hash lists identical (host and interpreter, 8,000 frames, three games), lockstep clean on the host's Stage
0 build of the same module (the lockstep hook sees one dispatcher call per chain and compares after it, against the
interpreter run for as many cycles), the dispatcher's instructions down in the interpreter and its time in the model.

### 4.2 T3 — run-time targets through the dispatcher's own cache

**Idea.** RET, RETI and JP HL leave a region for a PC known only at run time. The census found a one-entry cache per
exit site would hit 91-99%. A per-site cache needs a fill path and RAM per site; the dispatcher already keeps a
direct-mapped cache of 4,096 entries (`g->lcache`, filled by `lookup()`), which after the first frames holds every
target. So the region looks the PC up there, after the dispatcher's checks, and leaves for the dispatcher on a miss.

```
gbrv_<tag>_chain_look(g, npc):                            # hir/ours/chain.js, C, one copy per program
    bank = npc < 0x4000 ? g->rom0_bank : npc < 0x8000 ? g->rom_bank : return npc
    slot = (npc ^ bank * 0x9e3) & 4095;  key = (bank << 16 | npc) + 1        # as lookup() in gb_run.c
    if g->lcache[slot].key != key: return npc                                 # a miss: the dispatcher fills it
    e = g->lcache[slot].e
    if !e || BEFORE(g->horizon, g->cyc + e->maxcyc): return npc
    g->resync = 0;  return e->fn(g, e->entry)                                # a sibling call
gbrv_<tag>_chain_dyn(g, npc):  the dispatcher's checks (resync & ALL, halted, stopped, ei_pending, ime && IE & IF),
                               then _look                 # for one-block regions, which have no `again`
region: `again`'s switch default -> exit(_chain_look, npc); a one-block region's other exits -> exit(_chain_dyn, npc)
```

A hit is exactly `lookup()`'s answer, whatever slot it was found in, because the key is compared. A first version
inlined the lookup into every region: the same instructions per transition, 25 more per region (text +6%).

**Prediction.** Included in T2's: the model was run on the firmware with both (a lookup costs about 20
instructions in the helper; `lookups` in the dispatcher 1,871 -> 886, half of them misses that fill the cache).

**Accept.** As T2.

### 4.3 T4a — no callee-saved registers kept for the caller (one entry routine per dispatcher call)

**Idea.** Once regions chain, a region is almost never returned *to*: it is entered by a jump and left by a jump.
Yet each one still saves the callee-saved registers it uses in its prologue and restores them before its tail call
(about 8-9 of each in SML's regions), for a caller that does not need them: the next region overwrites them anyway.
Only the C side (the dispatcher) needs s0-s11 intact. So the regions stop saving them, and the dispatcher's call
goes through one routine that saves all of them once.

```
gbrv_<tag>_r<i>:          # what the bank tables point to: a 12-byte wrapper (norvc, norelax)
    auipc t1, 0
    far jump gbrv_<tag>_enter
gbrv_<tag>_r<i>_body:     # the region, its saves removed; chained exits jump here
gbrv_<tag>_enter:         # save ra, s0-s11 (64-byte frame); jump to t1 + 12
gbrv_<tag>_chain_ret:     # a0 = npc; restore ra, s0-s11; ret        <- every chain ends here
gbrv_<tag>_chain_look/_dyn: as T3, in assembler; a miss jumps to _chain_ret, a hit to e->fn + 12
```

The book's RV32 interpreter checks, at every call and every return, that sp, ra and s0-s11 are as they were: from
its point of view the dispatcher makes one call and gets one return with everything intact; inside, there are only
jumps, and the slow-path calls, whose C callees keep the convention. That is why the helpers had to move from C to
assembler: a C helper's `return npc` would return through `ra` straight to the dispatcher with the s-registers
clobbered.

**Changes (as built).** `hir/ours/build.js --enter` (needs `--chain`); `hir/ours/asm.js` `stripSaves` (deletes
exactly the prologue stores and epilogue loads `mf.saved` lists at `4*k(sp)`; the frame keeps its size) and the
wrapper; `hir/ours/chain.js` `chainS` (`ours_chain.S`).

**Prediction (firmware `--chain --enter --farcall` against `--chain`).** 175.3 -> **173.9 µs**: the region code
-870 instructions (-2.3 µs), the entry routine and the assembler helpers +337 (+1.2 µs). Of that, `--farcall` alone is
about +0.5 µs: the model counts `jalr ra, lo(t1)` as an unpredicted indirect jump (+83 `jalr` events, +0.8 µs) and
saves only 24 `ret.miss` (-0.3 µs). So T4a alone predicts about -1.9 µs and `--farcall` is dropped.

**Accept.** As T2, with the interpreter's call/return checks on.

### 4.4 T1 — the slow paths' cost on the hot path (calling convention, cold placement, far calls)

Three small knobs, each measured before deciding:

1. *Callee-saved registers for values that cross calls* (`--ra '{"callSaves":false}'`, the allocator's option): no
   save and restore around each slow call, as gcc does it. Text -23% on the host, but +3% executed instructions
   (more values compete for 12 callee-saved registers and spill). The model: SML ours 191.8 -> 196.0 µs, **slower**.
   Rejected.
2. *Cold blocks out of line* (`--cold`): the slow-path and exit blocks printed after the hot ones. Every allocated
   block ends in an explicit jump (`scripts/30-mir-block-ends.js`: 6,816 of 6,816), so the order is free. SML:
   -35 instructions per frame (fewer taken jumps), text unchanged.
3. *Far calls through t1* (`--farcall`): in the firmware our regions lie more than 1 MiB from `gb_read_slow`, so
   `call` stays `auipc ra; jalr ra, N(ra)`. The P4 treats `jalr` with rd = rs1 = ra as a return and a call (GBRV-003's
   calibration kernel `callfar8`: about 5 cycles per far call), and the return-address stack loses the region's own
   entry. `auipc t1; jalr ra, lo(t1)` is a plain call. The model's baseline: 36 `ret.miss` events per frame in ours'
   regions (0.4 µs), 0 in gcc's.

A preserving stub for the slow paths (the allocator told that a slow call clobbers only a0) was considered and not
built: the slow paths run about 81 times per frame (37 reads, 44 writes; model subagent), and a stub saving the
caller-saved registers would add about 30 instructions to each, more than the saves it removes.

**Prediction.** (1) +4.2 µs (model, rejected); (2) not modelled (35 instructions per frame); (3) +0.5 µs in the model
(see T4a), dropped. The saves around slow calls stay the largest item (§3.5, 1,138 instructions); with T4a the
callee-saved registers cost a region nothing, so the allocator's `shrinkWrap: false` (which stops treating rare calls
as a reason to keep values in caller-saved registers) should move the values that cross slow calls into s-registers
without the spills of `callSaves: false`. Interpreter (SML, regions, RV32 instructions per frame): `--chain --enter`
15,729; with `callSaves: false` 16,087; with `shrinkWrap: false` **15,251** (gcc 15,805), stack loads 1,298 and
stores 461 against 1,425 and 698.

**Prediction for the board firmware** (build/fw-s2, after the merge of GBRV-005's sound, which the model and the
board now run every frame: about 20,000 more instructions per frame for every engine). Model, SML, µs per frame:
gcc **256.1**, ours with `--chain --enter --ra '{"shrinkWrap":false}'` **241.5** (-14.6, -5.7%): region code
94.6 µs (Stage 1 102.4 before the merge, gcc 94.9), dispatcher 4.6, the entry routine and helpers 3.8. With the
model's usual -1.7% the board should show about 260 against 246. The same firmware's `oursc` slot holds chaining
alone (`--chain`): model **247.8**.

**Prediction for the three-game firmware** (build/fw-3g, `scripts/33`; model with GBRV-003's V0 heap addresses for
Metroid II and SML2, `scripts/34`), µs per frame, gcc -> ours: Metroid II **261.0 -> 243.1** (-6.9%), SML2
**366.4 -> 343.3** (-6.3%).

### 4.5 T4b — guest registers pinned in host registers across regions (not built)

**Idea.** Keep A, the flags, BC, DE, HL, SP and `cyc` in fixed host registers while compiled code runs; a chained
region inherits them, and the entry loads (13) and exit stores (up to 13, plus the 64-bit block counter) disappear
from every transition, leaving them to the entry routine and `_chain_ret` of T4a.

```
register map (example): s1 = A, s2..s7 = B, C, D, E, H, L, s8 = SP, s9 = flags, s10 = cyc
entry routine: as T4a, then load s1..s10 from g;  _chain_ret: store them, then as T4a
a region: reads its guest registers from s1..s10 at entry and leaves them there at every exit
```

**Why it is not built.** The book's allocator has no pre-coloured values at function boundaries: parameters and
results travel in a0-a7 only, and its options (holes, coalesce, callSaves, remat, frequencies, shrinkWrap, floor,
share, calleeSteal) include no reserved registers. T4b needs a fork of `regalloc.js` (reserve s1-s10, constrain the
entry and exit values to them) and a convention for the C helpers. Passing the registers as arguments instead
(a0-a7: g, entry and six packed values) costs as much in packing (about 13 instructions) and unpacking (about 17) as
the loads and stores it removes (about 26). Its upper bound: SML enters about 57 regions per frame; 13 loads plus 10
stores plus 7 for the counter is about 30 instructions per transition, about 1,700 per frame.

**Prediction.** Upper bound about 1,700 instructions per frame; at the model's CPI of about 1.48 and 360 MHz, about
7 µs per frame on SML. Not built in Stage 2 (§9.5).

## 5. How the predictions were made

Every prediction comes from GBRV-003's cycle model (`costmodel/`, parameters `p4-v1`, validated within 8% of the
board at the normal 256 KB L2) running the **firmware ELF** of the variant: the real link, the real addresses, the
same 3,000 frames of the bench input (`START` keys, monkey 77:500, renderer none) as the board's bench. The driver
(`costmodel/gbrun.js`) knows the engines `ours` and `oursc` (a model subagent added them; diary `log/05`), and
`scripts/35-37` attribute cycles per function and per event class and diff two runs. The guest clock is compared
with the host's after every frame, so a model run is also a correctness check of the ELF.

The order for each technique: build it, pass the host gate (§7), build its firmware (`scripts/28`, with `OURS_ARGS`
and `FW_DIR`), run the model, **write the prediction into this guide and the diary**, and only then measure on the
board. For T2 and T3 the host gate (instruction counts) came before the prediction, the board after it.

The model's known weakness is instruction fetch from a larger text through the L2 (GBRV-003 §13.5: 8-22% too fast
at L2 128 KB); its baseline errors here are all negative (-1.7 to -2.7%), and it does not reproduce oursc's +1.9 µs
over gcc (it says -0.1). Differences between variants of the same engine are what it is best at.

## 6. Order of work

1. T2 + T3 (chaining): the dispatcher is 21 µs of a 192 µs frame and chaining removes most of its calls.
2. T4a: about 17 saves and restores per region entered.
3. T1's far calls and cold placement: small, cheap, measured together with T4a.
4. Metroid II and SML2 on `ours` in the firmware (§8), board hash lists and benches for all three.
5. T4b only if the board still says gcc is faster.

## 7. Acceptance gate and measurement protocol

Every variant, before the board:

1. `make cpu-test`; `scripts/20-ours-optest.sh` (1,151 opcode variants against `emit.js`).
2. `scripts/31-stage2-gate.sh [GAMES] -- OPTIONS`, game by game: the host's Stage 0 build of the same module
   (`15-ours-host-build.sh --keep-c [--chain]`, `16-ours-check.sh`: 8,000-frame hash lists compiled and interpreted,
   4,000 frames of lockstep), then Stage 1 in the book's RV32 interpreter (`26-ours-rv32-elf.sh GAME ours OPTIONS`,
   `27-ours-rv32-check.js GAME ours 8000 mix`: identical to the reference, calling-convention checks on).
3. The firmware (`28-ours-firmware-prep.sh` with `OURS_ARGS`, `OURSC_ARGS`, `FW_DIR`; `33-fw-three-games.sh`) and
   the model on its ELF (`36-stage2-model-runs.sh`, `34-model-game.sh`, reports by `37-stage2-model-report.js`): the
   prediction is written into this guide and the diary *before* the board run.

On the board (`tools/board-lock.sh acquire stage2` first, at most about 30 minutes, release after; flash our own
firmware at the start of every session, `python3 -I tools/gbrv.py flash BIN`): `scripts/32-board-bench.py GAMES
ENGINES 3000 2 --hashes 8000` — per engine the 8,000-frame hash list (GBRV-002 `scripts/24-board-hash-list.py`, "0
differ") and two 3,000-frame runs, renderer none; `sound off` / `sound on` on the console around it for the
CPU-only numbers.

## 8. Three games on `ours` in 8 MB

The app partition is 8 MB (`firmware/partitions.csv`; it must not change: the user's `/files` partition follows
it). The coordinator's Stage 1 board firmware had SML's gcc, ours and oursc regions and Metroid II's and SML2's gcc
regions (the book's Phase B image was not built into it): 4.87 MB, 42% free. Stage 1 text for Metroid II and SML2
is 0.75 and 1.23 MB plus 86 and 106 KB of jump tables, about 2.2 MB more; Stage 0 (`oursc`) for both would add about
1.5 MB more and does not fit. So the three-game firmware has `ours` for all three games and `oursc` for SML only
(`OURSC=0` in `scripts/28` for the other two, `OURS_GAMES="sml;metroid2;sml2"`, `HIR_GAMES=none`).

## 9. Results

**Stage 2 beats gcc on all three games, on the board, by 4.6-7.7%**, with every frame hash equal to the host's on
8,000 frames. The options: `hir/ours/build.js --backend book --chain --enter --ra '{"shrinkWrap":false}'` (T2, T3,
T4a and the allocator change of §4.4). The model's predictions of the differences held within 1 µs on SML and Metroid
II; T4b was not needed and is not built.

### 9.1 On the chip

All runs: `scripts/32-board-bench.py`, 3,000 frames of the bench input, renderer none, compiled mode, two runs each
(the two runs differ by at most 0.6 µs); hash lists: 8,000 frames against `build/hir/ref/GAME-compiled.txt`, "0
differ" for every engine listed. The firmware now carries GBRV-005's sound unit, which runs in every engine; with
sound on it also mixes samples. µs per frame (`various/stage2-board-bench*.txt`):

| firmware | sound | game | gcc | ours (Stage 2) | | chaining alone (`oursc` slot) |
|---|---|---|---:|---:|---:|---:|
| fw-s2 (SML only) | on | SML | 280.2 | **265.1** | -5.4% | 273.1 |
| fw-s2 | off | SML | 202.6 | **187.9** | -7.3% | 195.8 |
| fw-3g (three games) | on | SML | 281.4 | **266.6** | -5.3% | 278.2 |
| fw-3g | on | Metroid II | 286.1 | **268.1** | -6.3% | |
| fw-3g | on | SML2 | 390.0 | **371.9** | -4.6% | |
| fw-3g | off | SML | 203.6 | **189.3** | -7.0% | |
| fw-3g | off | Metroid II | 227.8 | **210.2** | -7.7% | |
| fw-3g | off | SML2 | 270.6 | **252.1** | -6.8% | |

The goal "beat gcc's 188.3 µs on SML": that number was measured before the sound unit existed. In today's firmware
with sound off, gcc runs SML at 202.6 µs and ours at **187.9**, under the old 188.3 as well. Stage 1 (195.2 against
188.3, +3.7%) is now -7.3%: about 11 percentage points.

### 9.2 Prediction against measurement

| | model Δ (µs) | board Δ (µs) |
|---|---:|---:|
| SML, chaining alone against gcc (fw-s2, sound on) | -8.3 | -7.1 |
| SML, Stage 2 against gcc (fw-s2) | -14.6 | -15.1 |
| Metroid II, Stage 2 against gcc (fw-3g) | -17.9 | -18.0 |
| SML2, Stage 2 against gcc (fw-3g) | -23.1 | -18.1 |

The model's absolute numbers are 8-9% under the board with sound on (gcc SML 256.1 against 280.2), against -1.7%
before the merge: the sound unit's code is new to it. Its differences between engines held: within 1.2 µs on SML and
0.1 µs on Metroid II; SML2's it overestimated by 5 µs (that run used heap addresses from GBRV-003's V0 firmware, the
only ones recorded for SML2). The two techniques it said to drop (`callSaves: false`, +4.2 µs; `--farcall`,
+0.5 µs) were not measured on the chip.

### 9.3 Where the gain comes from (RV32 instructions per frame, interpreter, 8,000 frames)

| | gcc: regions + dispatcher | Stage 1 | Stage 2: regions + helpers + dispatcher | |
|---|---:|---:|---:|---:|
| SML | 15,805 + 4,530 = 20,335 | 16,837 + 4,530 | 15,251 + 818 + 879 = **16,948** | -16.7% |
| Metroid II | 18,255 + 5,424 = 23,679 | 20,155 + 5,424 | 17,943 + 803 + 559 = **19,305** | -18.5% |
| SML2 | 29,151 + 9,531 = 38,682 | 30,540 + 9,531 | 27,706 + 855 + 339 = **28,900** | -25.3% |

- Chaining (T2, T3) took the dispatcher from 4,530 to 870 instructions per frame on SML and the dispatcher-level
  region calls from 56.7 to 5.7 per frame (model); in µs, the model's dispatcher went 21.2 -> 4.5.
- T4a removed about 17 saves and restores per region entered; with it, `shrinkWrap: false` moved the values that
  cross slow-path calls into callee-saved registers: SML's region code now executes fewer instructions than gcc's
  (15,251 against 15,805), where Stage 1 executed 6.5% more.
- Region text (firmware, linked, RVC): SML 446,760 bytes against gcc's 364,742 (+22%; Stage 1 +37.5%), Metroid II
  685,426 / 532,006 (+29%), SML2 1,114,426 / 885,610 (+26%). Jump tables come on top, in .rodata.

### 9.4 Three games in 8 MB

fw-3g (`scripts/33-fw-three-games.sh`): gcc and Stage 2 regions for all three games, the chaining-only variant for
SML in the `oursc` slot; no Stage 0 for Metroid II and SML2 and no book image (Phase B). 0x6cc2b0 bytes, 15% of the
8 MB partition free. Dropped to make room: `oursc` (Stage 0) for Metroid II and SML2, and the book's RV32 image
(`GBRV_HIR_GAMES=none`), which was already out of the Stage 1 board firmware.

### 9.5 What is left

- T4b (guest registers pinned across regions): about 30 instructions per region entered, 1,700 per frame on SML
  (model: about 7 µs); needs a fork of the book's allocator (§4.5).
- Far calls: our regions are linked more than 1 MiB from the slow paths; a link order that places them near (or a
  near veneer per file) would turn `auipc; jalr ra` into `jal` without the model's `jalr` penalty of `--farcall`.
- Jump tables for the entry switch and `again` (48 unpredicted `jr` per frame in Stage 1); with chaining most entries
  come from known exits, so a direct entry per block (an extra symbol per entry) would skip them.
- The model with sound: recalibrate or add a kernel for the sound unit's code before using absolute numbers again.

## 10. References

- First guide (`design-doc/01-*.md`) §7.2 (Stage 1 as built), diary `log/02` Steps 10-12.
- GBRV-003 design doc §8 (the model's workload), §13 (results, validation, limits).
- `imports/one-machine-many-targets/book/lib/hir/rv32/regalloc.js` (header comment: the allocator's steps and options).
- `runtime/gb_run.c` `gb_run_frame` (the dispatcher's order of checks, which chaining must reproduce).
- `recomp/emit.js` `emitRegion`, `emitSingle` (the C path's region shape), `recomp/regions.js` `successorsOf`.
