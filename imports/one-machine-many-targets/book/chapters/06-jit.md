# Dynamic translation

Chapter 3 measured its engines as if translation were free: the C for its blocks was written before the run, from blocks a previous run had found. A dynamic translator, or JIT, translates while the guest program runs, so every translation must pay for itself before the program ends. It must also notice when the code it translated changes underneath it, as code in RAM can and as a bank switch makes ROM do. This chapter builds a JIT with two tiers in C, runs it on the RV32 interpreter of §P.5, and counts everything in the cost unit: the loop that chooses each block, the interpreter, the translator, the code it writes, and the bus. It shows when translating pays, how translated blocks find each other without returning to the dispatcher, how a store that rewrites code is caught, and how to leave a translated block at any instruction boundary. Like Chapter 3's C engines, this JIT has no devices: its bus counts the accesses a device would see and does nothing else, the next device event never comes, and a run stops when the CPU halts or an interrupt is pending. So it runs the three programs of Chapter 3 and two of this chapter, all with interrupts off, and each run is checked against the JavaScript machine by its result and its total M-cycles. Of the three threads of §P.3, the chapter advances binding time: what Chapter 3 decided before the run, this chapter decides during it, block by block, from counts.

## 6.1 Tiers and their economics

A JIT cannot know, when it first meets a block, how often the block will run. Translating it costs work now and saves work on every later run. Interpreting it costs nothing now and more on every run. **Tiered translation** keeps several engines for the same guest code, each costing more to prepare and less to run, and moves a block up when it has run often enough. Chapter 3 called each such engine a tier. Here there are two. Tier 1 is an interpreter that starts at once (§6.2). Tier 2 is a translator that copies prepared machine code (§6.3).

Neither is Chapter 3's block specializer. Chapter 3's machine is already a JIT of that kind, in JavaScript: it specializes a block when execution first reaches it (§3.7). To be counted in the cost unit, a translator must run on RV32, and this chapter's runs only the specializer's first step at that moment, binding each instruction's bytes and address. Tier 1 binds them into a cache, as Chapter 3's predecoded engine does. Tier 2 binds them into machine code compiled ahead of time for each template, and lays the copies end to end, so no value crosses an instruction boundary except through the guest state in memory. The blocks of Chapter 3, lowered and optimized by Chapters 4 and 5, would be a third tier. Their code costs 10.7, 6.7 and 11.9 RV32 instructions per M-cycle on the three programs with Chapter 5's selector (§5.5). This book does not port the specializer, the dialects and the selector to C, so it does not measure what that tier's translation costs, nor when it would pay.

**Tier economics** is the arithmetic of moving a block up. Measure the cost of a guest instruction in tier 1 as c₁ host instructions and in tier 2 as c₂, and the cost of translating one as X. All three are per guest instruction, not per M-cycle like Chapter 3's figures; `cold`, below, takes 1.875 M-cycles per instruction. A block of s instructions that runs n times costs n·c₁·s in tier 1. Translated at its first run, it costs X·s + n·c₂·s. Translating pays if

$$
n > n^* = \frac{X}{c_1 - c_2}
$$

and n* is the break-even count. The JIT does not know n when it decides. It counts runs, and translates a block at its k-th run, for a threshold k. This is the ski-rental problem: rent until the rent paid equals the price, then buy ([Karlin et al., 1988](https://doi.org/10.1007/BF01762111)). Every run costs at least c₂ per instruction under any policy, so compare only what a policy pays beyond that: c₁ − c₂ per instruction for a run in tier 1, the rent, and X to translate, the price. With k at the break-even count, no block pays more than twice what it would pay had the JIT known n in advance. A block that runs fewer than k times pays exactly the clairvoyant choice's rent. One that runs more has paid (k − 1)(c₁ − c₂)·s ≤ X·s in rent before it is translated, and then the price, X·s.

The three programs of Chapter 3 do not test the choice. Each runs a few loops thousands of times, and every threshold from 1 to 16 is within 2.4 percent of the best. A game's code is different: much of it runs a few times, to set up a level or a menu, and a little of it runs all the time. `lib/gb/cold.js` is that profile in miniature. It has 64 short routines, and calls routine i floor(4,096 / (i + 1)²) times: 4,096 times for the first, 16 times for the sixteenth, once for each of the last nineteen. It runs 106,442 instructions in 199,591 M-cycles.

<!-- fig: 06-economics -->

**Figure 6.1.** The `cold` program on the JIT, by threshold, counted on RV32 (`tools/host/jit.js`). Black: the JIT as built. Red, dashed: the clairvoyant policy, which translates, at its first run, every block that will run at least k times; the counts come from a run with translation off. Dotted: the model above, with c₁, c₂ and X measured. Translating everything costs 3.64 million instructions, translating nothing 5.06 million, and the best threshold, 16, 3.10 million.

The three numbers measured on this program are c₁ = 47.5, c₂ = 25.8 and X = 782, so n* = 36 runs. c₁ comes from the run that translates nothing, and c₂ and X from the run that translates everything, so the model is exact at those two ends. Between them it predicts every measured total in Figure 6.1 within 1.7 percent, from the run counts of the blocks alone, and under-predicts the JIT by up to 1.1 percent: a block translated early cannot chain (§6.4) to a successor still in tier 1. The best threshold measured is 16, and 32 is within 0.5 percent of it; the thresholds measured are powers of two. Its total is 4.0 percent above the best clairvoyant policy's, far inside the factor of two the bound allows. The bound is for the worst case, and a threshold below n* pays here because of the profile: 101,494 of the 106,442 instructions run are in blocks that run at least n* times, and each step of the threshold costs all of them rent, while only 2,203 are in blocks that run from 16 to 35 times. On every integer threshold the model's best is 21. Translating everything at once costs 17 percent more than the best threshold, translating nothing 63 percent more.

A JIT can also move the translation off the guest's path. In **asynchronous tier-up**, a block that reaches its threshold is queued, translated on another core, and installed when ready; until then it keeps running in tier 1. Translation then costs the guest's thread nothing, at the price of a delay. Here translation is 894,085 instructions of the 3.64 million at threshold 1, so with a free second core and no delay, translating everything would cost the guest's thread 2.74 million, 12 percent less than the best synchronous threshold. That is the most asynchrony can buy on this program, and this chapter's JIT does not build it.

> **Try it.** Open [when to translate](lab:sketch?id=06-jit/economics&j=4&cost=measured) and step the threshold from 1 to 256. Then make translation four times dearer: the break-even count moves right, and so does the best threshold.

## 6.2 Tier 1: threaded code

Chapter 3's predecoded engine decodes each instruction once and keeps its handler and operand bytes in a cache by address, but returns to a central loop after every instruction. The loop's call and return, and its own bookkeeping, cost 23 to 26 host instructions per M-cycle (§3.6). **Threaded code**, as Chapter 3 defined it, removes the loop: each routine ends by jumping straight to the next.

Tier 1 is threaded predecoded code. An entry holds a handler and two operand bytes. Every entry starts out pointing to `predecode`, which fills the entry in from the instruction's bytes and jumps on to the handler it chose, so the first visit decodes and later visits do not. Each handler ends with the macro `NEXT`, which finds the next instruction's entry and calls its handler as a tail call:

```
#define NEXT(cyc) do { if (T + (cyc) >= horizon) return (cyc); const Pre *n_ = pre_of(st->PC); __attribute__((musttail)) return n_->f(st, n_, (cyc)); } while (0)
```

clang's `musttail` attribute makes the call a jump, or refuses to compile. The first test in `NEXT` is the probe of §3.5, made at every instruction rather than folded into one per block: it stops when the guest's time reaches the next device event, which here never comes. Here is the handler for `LD A, B`, generated from its template:

```
static uint32_t p_op_78(St *st, const Pre *e, uint32_t cyc) {
  const uint32_t pc0 = st->PC; uint32_t imm[3]; imm[0] = 0; imm[1] = e->i1; imm[2] = e->i2;
  uint32_t t_v = 0;
  (void)pc0; (void)imm;
  cyc += 1;
  st->PC = (uint16_t)(pc0 + 1);
  t_v = st->B;
  st->A = t_v;
  NEXT(cyc);
}
```

A handler whose template writes PC or the CPU's control state (IME, EIP, MODE, the halt bug) returns instead, to the **dispatcher**, the JIT's loop in C that looks up the next block, runs it in one tier or the other, and keeps the counts between blocks. So tier 1 runs from where the dispatcher starts it to the next jump, call, return or change of control state. Unlike Chapter 3's blocks, that run does not follow a call to a known address, and does not stop after a store to a device register or after 32 instructions. The dispatcher counts the run, checks for interrupts, and decides whether to translate the block that starts there. Code outside ROM is not predecoded. Its handlers read their bytes from the bus at every visit, so a store into code there needs nothing from tier 1.

<!-- fig: 06-tiers -->

**Figure 6.2.** Host instructions per M-cycle on RV32IM: Chapter 3's interpreters and specialized blocks (`tools/host/tiers.js`), and the JIT's two tiers, each alone (`tools/host/jit.js`): tier 1 with translation off, tier 2 translating every block at its first run. Light: choosing what to run next, as a dispatch loop, the JIT's dispatcher, or in tier 2 the code that ends each block (§6.4); dark: running it; red: translating. For tier 1, `NEXT`'s lookup of the next handler is in the dark part.

Threading makes tier 1 10 to 21 percent cheaper than Chapter 3's predecoded engine. It removes the loop's call and return, not the lookup: each handler still finds the next entry, by `NEXT`, and that is in the figure's dark part. What remains of the loop is the dispatcher's work at the end of each run: 74 host instructions on `sieve` and `crc`, 80 on `banks`, and 40 to 42 percent of all tier 1 costs on the three programs. Of the 47,895 instructions `sieve` runs, 55 are decoded.

## 6.3 Tier 2: copy and patch

A JIT that compiled each block with clang would pay clang's cost while the program runs, far more than a block will ever save. Chapter 5's selector is cheaper but still selects, allocates and encodes. **Copy-and-patch** moves all of that before the run ([Xu and Kjolstad, 2021](https://doi.org/10.1145/3485513)). Each template is compiled once, by clang, into a **stencil**: machine code in which every value not known until translation, an operand byte, the instruction's address, the address of the next stencil, is left as a **hole**. The holes are the object file's relocations, which the linker would normally fill. The translator copies each instruction's stencil into a buffer and writes the values into its holes, as a linker does. QEMU's first translator, dyngen, worked this way, with GCC's output for small operations ([Bellard, 2005](https://www.usenix.org/legacy/event/usenix05/tech/freenix/bellard.html)).

`tools/host/stencils.js` writes one C function per template, and an exit stencil, which §6.4 describes. Each instruction's stencil declares its unknown values as external symbols named `HOLE_B1`, `HOLE_B2`, `HOLE_PC` and so on, sets PC past its instruction, runs the template's body with the operand bytes taken from the holes, and ends with a tail call to `HOLE_NEXT`. clang compiles the 512 functions in one object file, and a small ELF reader in the same file reads each function's code and its relocations: 40,404 bytes of code in all. In every instruction stencil the call to the next stencil is the last two instructions. When the next stencil is copied right after it, the translator drops them, and control falls through.

<!-- fig: 06-stencil -->

**Figure 6.3.** The stencil of `ADD A, n8` as clang compiled it, with its relocations, and the copy the translator makes of it for `ADD A, $ED` at 0x0421 in the `cold` program. Red lines are holes. The operand byte and PC + 2, unknown when the stencil was compiled, are holes of two instructions each, as an address would be, and the byte is masked again by a third instruction, `andi a3, a2, 0xff`. A value known to fit 12 bits could be one immediate field. The copy drops the jump to the next stencil.

A **translation block** is the run of guest instructions translated together, the unit QEMU names the same way. Here it is tier 1's unit, from its first instruction to the first that writes PC or the control state, cut at 32 instructions and at the boundaries between the map's regions (ROM bank 0, the switchable bank, work RAM, high RAM). After the last stencil comes an exit stencil.

Translation costs 782 to 1,059 host instructions per guest instruction, for the four programs that run from ROM. The copying is not most of it. On `cold`, copying the stencil's words is 16 percent of translation, finding each hole's value by its kind and patching it 56 percent, and the translator's own loop, which decodes the next instruction and marks pages (§6.5), 26 percent; the other programs are within two points of these. The stencils count M-cycles as they run, adding each instruction's fetches to an argument, because a stencil is compiled before its place in a block is known. A hole for the offset would make the count a constant, as Chapter 2 expects of a JIT (§2.5); this one does not, and its bus ignores the cycle it is given. The copies go into a code buffer of 128 KB that is never reclaimed: `cold`, translating every block at its first run, fills 84 percent of it. When it is full, new blocks stay in tier 1.

Including translation, tier 2 costs 1.16 to 1.27 times Chapter 3's block engine (Figure 6.2), and 1.07 to 1.20 times without it. Its two parts compare differently. Choosing the next block, in the dispatcher and the exit stencils, costs about half what Chapter 3's dispatch loop costs, because blocks chain (§6.4). The code the stencils make costs 1.5 to 2.2 times the bodies of Chapter 3's blocks, bus included, and most on `crc`, whose loop is all flags. Each stencil stores every location its template writes, as an interpreter must, where a block compiled whole keeps values in registers and writes each location once at its exit. And each memory access calls the runtime's bus, which tier 1 has inlined: 15 percent of the instructions on `sieve`, 11 on `banks`. The code buffer holds 32,768 words and is never reclaimed; when it fills, new blocks stay in tier 1. `cold` at threshold 1 fills 84 percent of it.

## 6.4 The block cache and chaining

The **block cache** maps a block's key to its translation. The key is PC alone in bank 0 and RAM, and the bank with PC in the switchable region, because the same address holds different code in different banks. Here the cache is a hash table of 4,096 entries, with a run count for each key.

Returning to the dispatcher after every block would cost what tier 1's dispatcher costs. **Block chaining** lets a translated block jump straight to the next one. The exit stencil is:

```
uint32_t s_exit(St *st, uint32_t cyc) {
  const uint32_t t = T + cyc;
  T = t;
  if (t < chain_limit) {
    const uint32_t pc = st->PC;
    if (pc == HOLE(PCA)) __attribute__((musttail)) return HOLE_CHA(st, 0);
    if (pc == HOLE(PCB)) __attribute__((musttail)) return HOLE_CHB(st, 0);
  }
  last_exit = HOLE(ID);
  return 0;
}
```

It adds the block's M-cycles to the guest's time and compares PC with two slots, each a guest address and the translation to jump to. A block that ends in a jump taken or not has two successors, and the slots cover them. A return or `JP HL` may go anywhere; its slots hold the first two targets it is seen to take. Both slots start empty. When a block returns to the dispatcher and the block for the new PC is translated, the dispatcher patches the next free slot. `chain_limit` is the probe again: a chain is followed only while the time is far enough from the next device event that a whole block fits. QEMU chains its blocks in the same way, by patching the jump at a block's end ([Bellard, 2005](https://www.usenix.org/legacy/event/usenix05/tech/freenix/bellard.html)).

A chain tests PC only, not the bank. A block in the switchable region runs only in its own bank, and a bank switch ends a block (§6.5), so a chain from it to another address in the region finds the same bank. A block elsewhere may run under any bank, so a chain from it into the region could jump to another bank's code. The dispatcher does not chain such an exit, and the cache decides each time.

Without chaining, every translated block returns to the dispatcher. On `crc`, the 69,635 returns become 18, and the total halves, from 9.40 million host instructions to 4.59 million. On `sieve` and `banks` chaining saves 43 percent. The exit stencils still cost 14 to 15 host instructions each time a block ends, 20 to 23 percent of what translated code executes on the three programs.

**Trace compilation** removes that cost on hot paths. It records the sequence of blocks a hot loop actually runs, and compiles the sequence as one unit, with checks where the path could leave it. Dynamo did this for native PA-RISC code ([Bala et al., 2000](https://doi.org/10.1145/349299.349303)), and TraceMonkey for JavaScript ([Gal et al., 2009](https://doi.org/10.1145/1542476.1542528)). A trace also lets a compiler optimize across what were block boundaries: Chapter 5's flag liveness inside the trace, and values kept in registers from one block to the next. This chapter's JIT stops at chaining.

## 6.5 Guards, self-modifying code and invalidation

A translation is a promise that the code it was made from has not changed. Chapter 3's blocks made a promise of the same kind about the bank mapping (§3.4). A **run-time guard** is a check that a translation's assumption still holds, with a way to leave the translation when it does not. The JIT needs two.

The first is about code in RAM. **Self-modifying code** is code that stores into its own instructions, or into code it will run later. Game Boy programs copy routines to RAM and run them there, and a program may patch an operand in place. `lib/gb/smc.js` does both: it copies an eight-byte routine to 0xC100, and before every fourth call it rewrites the routine's immediate operand at 0xC101. The second guard is about banks: a store to 0x2000–0x3FFF maps a new bank. Blocks keyed by the old bank stay valid for it, as Chapter 3's promises do, but the running block must stop, so that no chain carries on under a bank that is no longer mapped.

Both are checked in the bus, once for every store. When it translates a block, the translator marks every 256-byte page that holds a byte of one of its instructions, in work RAM or high RAM. A store to a marked page records the page in a set, and a store to a marked page or to the bank register sets a flag, `jit_stop`. Every stencil that can store tests the flag after its instruction and, if set, adds its M-cycles to the guest's time and returns to the dispatcher. The state it leaves is exact, since each stencil has already written everything its instruction changed. The dispatcher then performs **invalidation** for each page in the set: it forgets every block with a byte on the page, and empties every chain slot in every block. All of them, because a chain is a direct jump that bypasses the cache, and the cache does not record who jumps where. Tier 1 does not test the flag, so one of its runs may write several pages before the dispatcher looks; the set keeps them all.

Five small programs in `lib/gb/smc.js` try the ways a store can reach code: a routine in high RAM patched by `LDH`; routines on two pages patched by one block; a jump whose target's low byte is on the next page; one `PUSH` that writes code on two pages; and a patch through echo RAM, the mirror of work RAM at 0xE000. At thresholds 0, 1, 2 and 4, each gives the machine's result.

Code that changes as often as `smc`'s defeats a JIT. With translation off, the program costs 700,678 host instructions. Translating at the first run and invalidating on every rewrite costs 3.00 million, 4.3 times as much. The routine's page is invalidated 139 times and 382 translated blocks are thrown away, until the discarded copies fill 88 percent of the code buffer and new blocks stay in tier 1. So the JIT gives up on a page. After a page's code has been invalidated twice, it is no longer translated, and runs in tier 1 from then on, even if the program later stops changing it. With that limit, translating at the first run costs 865,881, 24 percent more than not translating at all. The routine's two translations account for about 27,000 of the difference, some 14,000 a kill. The rest is tier 2 on `smc`'s ROM code: short blocks of calls whose successors stay in tier 1, so almost none chains, and every push goes through the bus. With the page never translated, the loss is still 20 percent, and at threshold 256 it is 8 percent. The limit stops the JIT from paying again and again for code that keeps changing. Whether tier 2 pays for the rest is the threshold's question, and on `smc` the answer is never.

## 6.6 Leaving a block early

Two engines are in question in this section. This chapter's tier 2 writes every location at every instruction, so at every boundary the guest state is in memory and the simulation relation of §1.5 is the identity. A tier compiling Chapter 3's blocks would not: it keeps values in temporaries. This section gives the cases in which a block leaves before its exit, then builds what such a tier would need to leave at any boundary, and checks it on the residual programs in JavaScript, not on compiled code.

A translated block may have to stop at an instruction boundary that is not its exit. Chapter 4 asked which cases there are (§4.6), and what a JIT needs to stop at such a point. The cases are these:
- a store fires a run-time guard (§6.5): the block stops after the store's instruction. In this JIT, only this case arises.
- a store with an address known only at run time lands in a shared, device or remap region: the class check of §3.3 stops the block after it. In Chapter 3's blocks it leaves through the residual program's own exit, which writes the state.
- an interrupt cannot stop a block in the middle, by §3.5: a block runs only if it ends before the next device event, provided every store that can move that event ends its block. Chapter 3's blocks end after any store to a device register. This JIT's translation blocks do not; with devices, they would need a guard on stores to IE and to the timer's and the PPU's registers.

In each case the guest state at the boundary must be written to memory, so that the dispatcher, tier 1 or a device can read it. **Precise state recovery** is producing that state at a boundary where the translated code holds it elsewhere.

For this chapter's tier 2 it costs nothing at the boundary: every stencil writes its locations to memory as it goes. That is one reason the stencils run slower than Chapter 3's blocks (§6.3). Chapter 3's blocks keep values in temporaries and write each location once, at an exit. To leave such a block at boundary k, a tier needs a map from each guest location to the value that holds it there. That map is a **frame state**. Chapter 4 recorded, for each operation, where it came from. The frame state is the other direction, and the specializer of Chapter 3 already has it: its environment before each instruction maps each location to a constant, to the location's value at the block's start, or to a temporary of the residual program. `specializeBlock` now keeps that environment with each instruction, with the M-cycles taken so far and whether a class check may leave after it (`lib/sem/frames.js` reads them).

**Deoptimization** is leaving optimized code for a simpler tier in the middle of its work, by rebuilding the simpler tier's state from such a map ([Hölzle, Chambers and Ungar, 1992](https://doi.org/10.1145/143095.143114)). `deopt(blk, k, …)` runs the residual statements of a block's first k instructions, recovers the state at boundary k from the frame, and runs the remaining instructions one at a time, from their templates, as tier 1 would. The chapter's check does this at every boundary of the 129 blocks of Chapter 4's corpus, 478 boundaries, from 40 sampled states each, half of them with each location at 0, 1 or its largest value. 540 of the 5,160 sampled runs leave a block early at a class check. In each of the 14,486 cases where a run reaches the boundary, the recovered state and M-cycles equal those after stepping that many instructions, and the deoptimized run ends with the same state, memory and M-cycles as the block's residual program. The check keeps every temporary, so what it establishes is the identity.

The price is in what the frames refer to. Of the 9,082 entries of the 478 frames, 960 name temporaries. 58 of those temporaries are values the residual program would not compute once its dead code is removed, so an optimizing tier that must be able to stop anywhere has to keep them. All 58 are flags, and at the boundaries where frames name them, a later instruction of the same block writes them before any instruction reads them and before any class check may leave.

That is the simulation relation of §1.5 for a translated block: at a boundary inside a block, R maps each guest location to the value the frame names, and lets a flag nobody reads hold anything. Chapter 5's pruning needs the same relation at block exits (§5.4). The check tries it: at each of the 7,873 boundary cases where a flag is dead, it complements every dead flag before deoptimizing, and every run still ends with the residual program's state, memory and M-cycles. Under R, then, precise state at every boundary costs nothing beyond what the residual program computes anyway. After Chapter 5's rewriting it would cost more: each frame entry would have to be mapped through the e-graph's choices and the register allocator, which this book does not build. And a flag dead by the block's code stays dead only while that code is there: a tier that compiles code in RAM must recover every flag when a guard stops it, because the code after the boundary may be new.

There is one place where a dead flag's value can be seen. A program that enables interrupts runs handlers, and a handler's `PUSH AF` writes F to the stack before its `POP AF` reads it back. If a dead flag were stale, the byte on the stack would differ from the guest's. R would then have to relate memories as well as registers, allowing a byte that differs if nothing reads it except the `POP AF` that restores a flag still dead. Whether anything else reads the byte depends on code the translator has not seen, a handler or a debugger reading the stack, so Chapter 5 treats every flag as live in such a program, and this chapter's tier 2 computes every flag.

The JIT finds blocks as it runs. Chapter 5's flag liveness was computed over the blocks of one complete run (§5.4). An optimizing tier that used it would have to recompute it, or undo its pruning, whenever a new block appeared that could follow a pruned one, under a new bank, say. That is one more reason this JIT's tier 2 keeps every flag.

## 6.7 Toward a reusable API

- `source(rom, table)`, `build(src, dir, name)` and `run(b, threshold, kills, { oracle, noChaining })` in `tools/host/jit.js`: the JIT as C, compiled for RV32 and run with a threshold and a limit on invalidations; `node tools/host/jit.js` writes `checks/out/jit.json` and `lib/host/jit-data.js`.
- `stencilSource()`, `stencils({ listing })` and `tableC(stencils)` in `tools/host/stencils.js`: one stencil per template, read from clang's object file with their holes, and written as C tables for the translator.
- `exec: { base, size }` in `tools/host/rv32-interp.js`: a window of memory the interpreter executes from, counting each word it runs.
- `frames(blk)`, `recover(frame, start, tmp)`, `deopt(blk, k, start, io)`, `frameCheck(items)` and `frameCost(blk)` in `lib/sem/frames.js`; each instruction of a specialized block keeps its `frame`, `cycles` and `check`.
- `smc`, its five `tests`, and `cold` in `lib/gb/smc.js` and `lib/gb/cold.js`: code that rewrites itself, and a program whose code is mostly cold.

## Key points

- Translating a block pays when it runs more than n* = X / (c₁ − c₂) times. Translating at the k-th run is the ski-rental choice, within twice the clairvoyant cost when k = n*. On a program whose code is mostly cold, n* is 36, the best threshold measured is 16, and it costs 4.0 percent more than the clairvoyant policy.
- Threaded code removes the interpreter's loop but not its lookup: tier 1 is 10 to 21 percent cheaper than Chapter 3's predecoded engine, and its dispatcher is still 40 to 42 percent of its cost.
- Copy-and-patch translates by copying clang's code for each template and filling its holes, at 782 to 1,059 host instructions per guest instruction, most of it spent on the holes. The code costs 1.5 to 2.2 times Chapter 3's compiled block bodies; with chaining, the engine costs 1.07 to 1.20 times Chapter 3's block engine.
- Chaining translated blocks halves the cost of `crc`; what remains of dispatch, 20 to 23 percent of translated code, is what trace compilation removes.
- Run-time guards in the bus catch stores to translated code and to the bank register, and invalidation forgets every block on every page written. Five patterns of self-modifying code run correctly, and a limit on invalidations per page stops the JIT from paying again and again for code that keeps changing.
- A frame state from the specializer's environment recovers the guest state at any boundary of a block, and deoptimizing there was checked at all 478 boundaries of the corpus. The temporaries it needs beyond the block's own are all dead flags, and complementing them changes no result.

## Further reading

- Haoran Xu and Fredrik Kjolstad, "[Copy-and-Patch Compilation](https://doi.org/10.1145/3485513)", OOPSLA 2021: stencils compiled by clang with holes as relocations, the design followed here.
- Fabrice Bellard, "[QEMU, a Fast and Portable Dynamic Translator](https://www.usenix.org/legacy/event/usenix05/tech/freenix/bellard.html)", USENIX 2005: dyngen, translation blocks, direct block chaining and self-modifying code in a working emulator.
- Vasanth Bala, Evelyn Duesterwald and Sanjeev Banerjia, "[Dynamo: A Transparent Dynamic Optimization System](https://doi.org/10.1145/349299.349303)", PLDI 2000: interpret, find hot traces, compile them.
- Andreas Gal et al., "[Trace-based Just-in-Time Type Specialization for Dynamic Languages](https://doi.org/10.1145/1542476.1542528)", PLDI 2009: trace trees and the guards on them.
- Urs Hölzle, Craig Chambers and David Ungar, "[Debugging Optimized Code with Dynamic Deoptimization](https://doi.org/10.1145/143095.143114)", PLDI 1992: frame states and deoptimization, from SELF.
- Anna Karlin, Mark Manasse, Larry Rudolph and Daniel Sleator, "[Competitive Snoopy Caching](https://doi.org/10.1007/BF01762111)", Algorithmica 1988: the competitive analysis behind the ski-rental argument.
