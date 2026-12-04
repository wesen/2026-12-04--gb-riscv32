# Diary: Host IR, a compiler of the book's own (Chapter 9)

The user asked (2026-12-03 19:46): implement Host IR, vendor r5, write a detailed chapter about it and the work,
keep a detailed diary, update the chapter as I go, publish at milestones. The goal stated earlier: a whole-program
IR below the book's block IR, compiled to RV32 by our own backend, and printed as C for clang as the reference,
"to see if we can match clang / gcc performance using our own compiler implementation".

Each step: what I did, what I found, the numbers, what I decided and why. Commands are runnable from the repo root.

## Step 1: vendoring r5 (2026-12-03, evening)

- r5 is `wesen/2026-11-24--compiler-workbench`, branch `research/r5`, commit `1a40417` (2026-12-01). Checked out
  beside the main branch at `/home/claude/wesen/cw-r5`, built with `npm ci && npm run build`.
- Measured before deciding how to use it: Typed's O2 pipeline on r5 compiles chess-search (1,647 statements) in
  5.5 s, the same as on main. A CPU profile on main put most of the time in the framework's bookkeeping (canonical
  data and hashes of each revision about 30%, re-checking meaning by evaluation about 20%, GC 13%), and a few percent
  in the optimizations. Decision: every pass is a plain function over a mutable working copy; the framework's
  `transformation` wraps it. Whole programs compile by calling the functions; the wrapper is for inspection.
- What we use from r5: `defineIR`/`defineAdapter` (an IR's schema and its projection to entities and relations),
  `transformation` (a pass's declaration), derivation steps (provenance), and the stdlib: `dominators`,
  `dominatorTree`, `naturalLoops`, `stronglyConnected`, `depthFirst`, `liveness`, `solve` with the lattices, and
  the term library (`TermRule`, `rewriteInnermost`, `verifyRule`).
- `tools/hir/vendor.js <r5 checkout>` bundles `src/framework/index.ts` and `src/stdlib/index.ts` with esbuild into
  `vendor/irwb/irwb.js` (CommonJS, platform-neutral, 365 KB): 123 framework exports, 78 stdlib exports. The
  Node-only file store is not in the framework's barrel, and hashing finds `node:crypto` through
  `process.getBuiltinModule` and falls back to a portable SHA-256, so the bundle runs in the page too.
  `vendor/irwb/VENDOR.json` records the commit. Smoke test: `dominators` on a diamond gives idom(d) = a.
- esbuild 0.24 added as a dev dependency of the book.

## Step 2: Host IR's core (2026-12-03, night)

- `lib/hir/ir.js`: the model (module = globals + functions; function = blocks with parameters; 32-bit values;
  loads/stores with width and region), a builder, `verify` (one definition per value, defined before use by
  dominance using r5's `dominators`/`dominates`, edge arity, operand counts, known callees and globals), `layout`
  (globals from 0x100000, each aligned), and `fold`, the value of every pure operation (RISC-V's results for
  division by zero, shift amounts mod 32).
- Bug: I named the module builder `module()`, which shadowed CommonJS's `module`, so `module.exports` was
  undefined. Renamed `createModule`, which also takes an existing module (one parsed from text) to extend.
- `lib/hir/text.js`: printer and parser. Names like `%a` in hand-written text are numbered after the numbered ones,
  so the runtime can use readable names. Round trip print(parse(print(m))) === print(m) on the test program.
- `lib/hir/eval.js`: the evaluator, decoded once into arrays (numeric op codes, resolved block targets), block
  arguments as a parallel copy. Function addresses are FN + 16 * index so handler tables hold numbers that map back.
  About 10M Host IR instructions a second (crc's templates engine: 31M steps in 4.1 s).
- `lib/hir/fw.js`: `defineIR` + `defineAdapter` over a module (entities: globals, functions, blocks, values,
  valueless instructions; relations: contains, operand, succ, calls, addresses). `createIRArtifact` works.

## Step 3: the engines as Host IR, and the C printer

- `lib/hir/runtime.js`: Chapter 3's runtime written by hand in Host IR text: `sync_at` (noinline, counts),
  `is_device`, `rd`, `wr` (MBC1 bank select), `boot`. ~130 lines of text for ~15 lines of C: Host IR has no
  immediates, so every constant is a `const`.
- `lib/hir/sem.js`: sem statements to Host IR through the builder, as `lib/host/c.js` does to C; temporaries and
  `cyc` are locals (lget/lset), each instruction's origin is its statement ('0150:body/2', 'op:3C/body/4').
- `lib/hir/engines.js`: `templates` (one function per template, OPS/CBS tables of function addresses, `calli`),
  `blocks` (residual programs, BLK0/BLKX tables of functions and max cycles), `statics` (Chapter 7's direct jumps:
  all blocks in `run`, dispatcher as two `switch`es, L/E entries, known successors jumped to directly).
- Bug: the block lookup first selected the max-cycles table by `pc < 0x4000`, which is wrong for a low address
  found in the banked table; each lookup path now passes its own max-cycles entry as a block argument.
- The evaluator agrees with the JavaScript machine on result, M-cycles, every WRAM byte and every register but IF:
  templates on all six programs, blocks on sieve/crc/banks, statics on all six. First runs, apart from the two bugs.
- `lib/hir/c.js`: the C printer. Addresses made from a global print as pointers into it, so clang knows the object.
  Tables of handlers are `void *const T[] = {[i] = f}`. Locals start at 0 as in the evaluator.
- clang -O2 on the printed C, run on the RV32 interpreter: every engine and program correct. RV32 instructions per
  M-cycle, Host IR via clang vs the book's hand-written C:

  | engine | sieve | crc | banks | smc | cold | disc |
  |---|---|---|---|---|---|---|
  | templates | 37.00 (34.18) | 36.86 (33.38) | 39.97 (37.92) | 37.07 (35.63) | 37.34 (34.14) | 34.84 (33.23) |
  | blocks | 10.93 (10.17) | 8.32 (7.56) | 12.35 (11.73) | | | |
  | static | 8.16 (7.85) | 5.42 (4.73) | 10.05 (9.28) | 31.65 (35.05) | 8.28 (6.46) | 9.58 (9.69) |

  So the Host IR versions are within ~10% of the hand-written C under clang (the probe is a call, the block lookup
  is written differently, the static program's guard reads are separate loads). The reference for our backend is
  clang on the *same* Host IR, not the book's C.

## Step 4: the measurement tool, the chapter, the first publication

- `tools/hir/measure.js` runs each engine on each program by the evaluator and through clang, and also builds the
  book's own C for the engine (`bookC`), all checked against the machine; writes `checks/out/hir.json`. The book's
  C reproduces the published numbers exactly (7.85, 4.73, 9.28, 35.05, 6.46, 9.69 for the direct jumps).
- The evaluator now checks every access against the region it names (a per-byte region map over the data):
  every engine's runs pass, and a load of a `ram` global marked `state` traps. Bug on the way: `decode` did not
  copy `r` into the decoded record, so every access looked region-less.
- The appendix moved to `chapters/10-appendix.md` (and `checks/10-appendix.js`, `figs/10-engines.js`); it is still
  Appendix A. `tools/appendix.js` read chapters `0[0-8]` only; now `0[0-9]`, and its check expects 9 API lists.
- Glossary: Host IR, memory region (order: false, since Chapter 7 says "memory region" in the ordinary sense),
  block parameter. I first bolded "steps" too, then dropped it: the word is everywhere in its ordinary sense.
- Chapter 9 sections 9.1-9.7 written; `checks/09-host-ir.js` asserts every number and both listings (rd's is a
  substring of lib/hir/runtime.js, INC A's equals printFunc's output). I removed two causal explanations of the
  table's differences that I had not measured; the text now states only what differs in how the engines are written.
- `node harness/check.js`: 0 errors, 0 warnings over the whole book. Published the book (version 1796346735-2dcd).

Next: the RV32 backend. Plan: SSA (locals to values; Braun et al. or dominance frontiers with r5's dominators),
then selection by tiles from Host IR, linear scan over whole functions with liveness from r5's stdlib, an encoder
and an image in the format tools/host/tiers.js's run takes (text at 0, data at 0x100000, `run` the entry).

## Step 5: the RV32 backend, no optimization yet (milestone 2)

- `lib/hir/rv32/isa.js`: register numbers, the encodings (R, I, S, B, U, J), the convention. The interpreter checks
  that x2, x3, x4 and s0-s11 survive every call (`CALLEE_SAVED = [2, 3, 4, 8, 9, 18..27]`), so gp and tp are not
  free scratch registers: scratch is t4-t6, allocatable t0-t3 (values not live across a call) and s0-s11.
  a0-a7 are never allocated, so moving arguments into them can overwrite no value.
- `select.js`: Host IR to MIR over virtual registers (value v is 100 + v, each variable one more). Constants that fit
  12 bits fold into I-type instructions; eq/ne by xor + sltiu/sltu; leu/les by the swapped slt and xori 1; select
  branch-free (b ^ ((a ^ b) & -(c != 0))); an edge with arguments from a block with two successors gets its own block
  holding a parallel copy; switch: a jump table when there are at least 4 keys and the range is at most 8192 and at
  most 64 per key, else a binary search of compares.
- `regalloc.js`: liveness by r5's `stdlib.liveness` ('all-blocks' scope), one interval per virtual register,
  linear scan; an interval live across a call takes a callee-saved register; spill the interval that ends last.
  Rewrite with t5/t6 for spilled operands and t4 for a spilled result; parallel copies resolved by emitting a move
  whose destination nobody still reads, breaking a cycle through t6. Frame: ra and the callee-saved registers used,
  then the slots, 16-aligned; offsets past 2047 through a scratch register.
- `emit.js`: layout in module order, a `j` to the next block elided, branch relaxation (a bcc that does not reach
  4 KB becomes the inverted branch over a jal; iterate), encode, the data (globals as `ir.layout`, handler tables with
  real function addresses, then the jump tables).
- First run of the small test program: right on the first try (loop with block parameters, table call, switch).
  First run of static sieve: correct, 32.12 per M-cycle. All 15 engine/program runs correct; compile 0.1-0.4 s.
- Unoptimized, ours is 2.7x-4.3x clang on the same Host IR (static crc 22.96 vs 5.42, templates sieve 102.97 vs 37.00).

## Step 6: the first passes (SSA, inline, fold, gvn, dce, cfg)

- `lib/hir/ssa.js`: Cytron et al. with Cooper-Harvey-Kennedy dominance frontiers on r5's `dominators`, pruned by
  r5's `liveness`, renaming along r5's `dominatorTree`. Variables start at 0: the entry gets one `const 0`.
  Correct on the first run on all three engines; static crc 22.96 -> 17.78 (the copies of lget/lset are gone).
- `lib/hir/passes.js`: `inline` (leaves first, callee <= 80 instructions or called once, never `noinline`;
  removes functions nobody calls or takes the address of), `fold` (constants, identities, and known bits: a mask
  that keeps every bit a value may have is dropped, e.g. `and (load.u8 ..), 0xff`), `gvn` (scoped table over r5's
  dominator tree), `dce` (mark from effects and terminators, through block parameters), `cfg` (merge a block into
  its only predecessor, skip a block that only jumps on unless its parameters are read elsewhere, br with equal
  edges to jump). Pipeline O1 = ssa, inline, fold, gvn, dce, cfg, fold, gvn, dce, cfg. ~0.3 s per module.
- Bug: `cfg`'s skip rule removed a block whose parameters were read by a block it dominated; now it skips only
  when they are read nowhere else (caught by reasoning before the run; the run was then clean).
- Results (ours per M-cycle, clang in parentheses): static crc 12.62 (5.42), templates sieve 65.80 (37.00),
  blocks banks 23.42 (12.35). All correct.
- Profile of static crc after O1: every guest block's entry reloads MODE, IME, IE, IF, T, horizon (the inlined
  probe) and its E entry reloads EIP, HBUG, T and horizon; the body loads and stores the guest's registers in st.
  clang does about the same work per block but in fewer instructions. Plan:
  (1) fuse a compare into the branch that uses it (backend);
  (2) `promote`: a global field accessed only at constant offsets (the guest's registers, T, horizon) becomes a
      variable in the function, written back before a call that may read it and reloaded after one that may write
      it, by a mod/ref summary of every function (calli: every function whose address is taken). Then SSA gives the
      guest's registers host registers across blocks, which clang cannot do across the calls to step1.

## Step 7: compare fusion, promote, and the cost rule

- Compare fusion in `select.js`: a compare whose only use is the `br` that ends its block becomes one `bcc`
  (eq beq, ne bne, ltu bltu, lts blt; leu and les are bgeu and bge with the operands swapped). O1 + fusion: static
  crc 12.62 -> 12.18, templates sieve 65.80 -> 64.04, blocks banks 23.42 -> 21.98.
- `promote` in `passes.js`. A state field reached only at constant offsets from its global's address becomes a
  variable of the function: loaded once at the entry, written back before every call whose callee may read it,
  reloaded after every call whose callee may write it, written back before every `ret`. Which callee reads or
  writes what comes from a mod/ref summary of every function, closed over the call graph; `calli` counts as every
  function whose address is taken. Then `ssa` turns the variables into values.
- First result was worse: static crc 15.52 per M-cycle with 308 spills, templates sieve 155. Every promoted field
  is a value live across the whole function, and the old allocator (one interval from first to last position)
  could not hold that many.
- The cost rule: a field is promoted only if its uses outnumber twice the write-backs and reloads around calls.
  Static crc 14.00 (241 spills), templates sieve 64.14, blocks banks 24.04. Promotion halves the evaluator's steps
  on static crc (4.2M -> 2.4M), so the loss is all in the backend.

## Step 8: the allocator, three rounds

1. a0-a7 become allocatable. Parameters and call arguments are now parallel copies (`pcopy`) from and to the a
   registers, so a value can stay in a0 when it is passed straight on. A value live inside a call's span (from its
   argument copy to the jump) must avoid a0-a7, which the copy writes (`nearCall`). Hints: two registers joined by
   a pcopy or mv prefer the same register. The spill victim is the interval of lowest density, uses weighted by
   10^(loop depth) over r5's `naturalLoops`, divided by its length. Static crc 13.83 (231 spills), templates sieve
   58.96 (44), blocks banks 20.66 (77).
2. Intervals with holes (Wimmer and Mössenböck): a value live in blocks 3 and 40 no longer takes its register in
   blocks 4 to 39. Built backwards over each block from its live-out set. This is the big one:
   static crc 13.83 -> 7.85 (24 spills), templates sieve 58.96 -> 56.88 (11), blocks banks 20.66 -> 18.69 (38).
   (Why it helps this much is not yet measured; to do: count, per function, how much of each interval is holes.)
3. Speed. static cold (6,020 blocks in `run` after inlining, 53,078 machine instructions) failed: r5's
   `stdlib.liveness` stops after 10,000 block visits and does not let its caller raise the limit. New
   `lib/hir/flow.js`: the same liveness over `stdlib.solve`, with a limit that grows with the graph. Then static
   cold took 86 s: `cfg` 36 s (it restarted the function after every change: now rounds, all changes then one
   substitution, 0.19 s) and the allocator 38-44 s (every step walked every inactive interval and every range:
   cursors that only move forward, binary search for calls, and the holders of each register in place of the
   active and inactive lists, so most intervals look at a few registers; 1.2 s). Same allocation as before.
   Note for r5: `liveness` could take the solver's options; `solve` picks the next block by a linear scan of the
   worklist, which is quadratic on a graph this size.
- C printer: inlined blocks are named `callee.n.label`, which is not a C label. Names that are not identifiers now
  print with `_` and the block's number. And `assign` no longer finds the target block by a linear search.

## Step 9: measuring O2

`tools/hir/measure.js` now records `opt`: the module after O2, checked under the evaluator, compiled by ours, and
printed as C for clang. All 15 runs agree with the machine all four ways.

| engine | program | clang | ours, no passes | ours, O2 | O2 / clang | clang on O2's IR | book's C |
|---|---|---|---|---|---|---|---|
| templates | sieve | 37.00 | 93.27 | 56.88 | 1.54 | 37.55 | 34.18 |
| templates | crc | 36.86 | 91.93 | 54.48 | 1.48 | 37.33 | 33.38 |
| templates | banks | 39.97 | 100.20 | 62.42 | 1.56 | 39.66 | 37.92 |
| templates | smc | 37.07 | 96.04 | 61.95 | 1.67 | 38.34 | 35.63 |
| templates | cold | 37.34 | 94.30 | 56.13 | 1.50 | 37.24 | 34.14 |
| templates | disc | 34.84 | 85.19 | 53.61 | 1.54 | 35.41 | 33.23 |
| blocks | sieve | 10.93 | 29.95 | 17.52 | 1.60 | 11.99 | 10.17 |
| blocks | crc | 8.32 | 21.69 | 12.18 | 1.46 | 8.55 | 7.56 |
| blocks | banks | 12.35 | 31.66 | 18.69 | 1.51 | 12.75 | 11.73 |
| static | sieve | 8.16 | 29.37 | 12.37 | 1.52 | 6.26 | 7.85 |
| static | crc | 5.42 | 20.93 | 7.85 | 1.45 | 4.04 | 4.73 |
| static | banks | 10.05 | 31.10 | 11.37 | 1.13 | 6.74 | 9.28 |
| static | smc | 31.65 | 91.63 | 83.17 | 2.63 | 42.02 | 35.05 |
| static | cold | 8.28 | 27.80 | 12.42 | 1.50 | 6.14 | 6.46 |
| static | disc | 9.58 | 35.18 | 17.72 | 1.85 | 9.31 | 9.69 |

Readings:
- ours is now 1.13x-2.63x clang (was 2.7x-4.3x with no passes). "No passes" also improved (static crc 22.96 ->
  20.93) from the allocator alone.
- On the static engine, clang does better on our O2 output than on the raw module: crc 4.04 against 5.42, below
  the book's own C (4.73). That is `promote`: the region rule lets us keep the guest's registers in host registers
  across calls, which clang cannot prove safe from C.
- smc is the outlier both ways (ours 2.63x; clang on O2's IR 42.02 against 31.65): the program leaves compiled
  code all the time, and every exit writes the promoted fields back. The cost rule counts sites, not how often
  they run.
- clang still warns about `v13 < v13`: `fold` does not yet simplify a comparison of a value with itself.

## Step 10: what LLVM does to the same module (tools/hir/llvm-passes.js)

- Modelled on ds-js-os's `PICOCALC-ROW-IR/scripts/02-passes.py`: clang with `-Xclang -disable-llvm-passes` gives
  raw.ll; `opt-18 -passes='default<O2>' -print-changed -filter-print-funcs=run` gives `run` after every pass that
  changed it (streamed and counted, never held whole); `llc-18 -stop-after=finalize-isel` and
  `-stop-after=virtregrewriter` give the machine IR before and after register allocation. Output in
  `out/llvm/<engine>-<program>/` (report.md, passes.json).
- Static crc, raw module: SROA takes `run` from 4,748 to 711 instructions (the C printer's temporaries and their
  lifetime intrinsics); InstCombine and SimplifyCFG bring it to ~550; GVN takes loads from 103 to 61 and adds 470
  phis (it forwards loads through the loop: LLVM's form of our `promote`); llc after register rewriting: 616
  instructions, no stack-slot loads or stores. Ours at the time: 798 machine instructions after selection, 1,142
  after allocation, 13 values spilled. The allocator, not the passes, was where we lost.
- `tools/hir/mix.js`: the retired instructions by kind (moves, constants, stack loads and stores, other loads and
  stores, ALU, branches, jumps, calls). `tools/host/tiers.js` run() now also returns the per-word counts.
  Static crc, per M-cycle, ours against clang on our own O2 IR: moves 1.91 vs 0.40, constants 1.01 vs 0.60, stack
  loads 0.78 vs 0.01, ALU 2.91 vs 2.20, jumps 0.58 vs 0.05.

## Step 11: the backend, after the mix

1. Selection: `eq x, 0` and `ne x, 0` now test x itself (was a copy first); a constant in a fused compare uses
   the constant's own register (was a second `li`).
2. `lib/hir/rv32/cleanup.js`: `dead` (before allocation) removes pure instructions nobody reads: the `li` of a
   constant that selection folded into every use's immediate stayed behind. `thread` (after allocation): a block
   that is only `j L` is skipped by every branch, jump and jump table; unreachable blocks go; `bcc X; j Y` with X
   next becomes the opposite branch to Y. Allocator: a move with both sides in one register is dropped.
   Static crc 7.85 -> 6.64.
3. Coalescing: a pcopy's two sides become one interval when they do not meet (copies in deeper loops first).
   The loop's back edges were rotating the guest's registers through t6 every iteration. 6.64 -> 5.61.
4. Values that cross a call may take caller-saved registers when storing before each crossed call and loading
   after is cheaper than the stack (call cost 2 x 10^depth against the value's weighted uses). The saves go before
   the argument copy, the loads after the call and its result move; a value that is live inside the span but does
   not cross the call (an indirect call's target) still avoids a0-a7. 5.61 -> 4.86: below clang's 5.42.
5. LICM (passes.js `licm`): pure instructions with operands from outside the loop move to the preheader (made when
   missing), innermost loop first; then gvn and dce. Static crc 4.86 -> 4.68, templates sieve 50.66 -> 45.05,
   blocks banks 16.29 -> 14.54.
6. Rematerialization: a spilled value made by one one-instruction `li` is made again at each use and never
   stored. With 0.5x weight and two-instruction constants included it was worse (templates 46.65); as now it
   changes almost nothing on these runs.
7. Tried and reverted: evicting by total spill cost instead of density. Static cold went from 8.58 to 31.81: with
   spill-everywhere, a short temp in a hot block loses to a long value with many uses and is stored and reloaded
   in the hot block. What both want is splitting; noted for later.

## Step 12: promote's cost rule, range tests, branch splitting

- Ablation (`tools/hir/ablate.js`) showed `promote` making templates sieve worse (43.71 without, 45.05 with). In
  the templates, promote turned the handlers' fields into variables: each handler loads every promoted field at
  its entry and stores every stored one at its return, even a flag it only writes. New rule: promote only if the
  weighted uses beat 1 (the entry load) + the weighted returns if stored + 2 x the weighted calls around which it
  must be written back or reloaded; uses and calls in loops weigh 10 per level. Templates sieve 45.05 -> 42.57.
- `fold`: `x < x` and friends; and a range test `and(leu K1 a, ltu a K2)` becomes `ltu (sub a K1) (K2-K1)`.
- `splitbr`: br (or p q) -> br p, then br q in a new block; br (and p q) likewise when p and q are 0 or 1. Pure
  instructions whose every use is in the new block move into it. Selection now fuses a compare from any block
  (the operands are values that reach the branch). Static crc 4.68 -> 3.86, templates sieve 42.57 -> 37.82,
  blocks banks 14.40 -> 13.22, smc 52.93 -> 45.10, disc 13.57 -> 11.08.

## Step 13: where O2 stands (milestone 3)

| engine | program | clang | ours O2 | ratio | clang on our O2 IR | book's C |
|---|---|---|---|---|---|---|
| templates | sieve | 37.00 | 37.82 | 1.02 | 33.00 | 34.18 |
| templates | crc | 36.86 | 36.01 | 0.98 | 32.62 | 33.38 |
| templates | banks | 39.97 | 40.28 | 1.01 | 36.07 | 37.92 |
| templates | smc | 37.07 | 38.05 | 1.03 | 35.01 | 35.63 |
| templates | cold | 37.34 | 37.98 | 1.02 | 34.04 | 34.14 |
| templates | disc | 34.84 | 36.34 | 1.04 | 33.10 | 33.23 |
| blocks | sieve | 10.93 | 12.25 | 1.12 | 10.70 | 10.17 |
| blocks | crc | 8.32 | 8.26 | 0.99 | 7.48 | 7.56 |
| blocks | banks | 12.35 | 13.22 | 1.07 | 11.64 | 11.73 |
| static | sieve | 8.16 | 6.68 | 0.82 | 6.40 | 7.85 |
| static | crc | 5.42 | 3.86 | 0.71 | 4.20 | 4.73 |
| static | banks | 10.05 | 6.88 | 0.68 | 7.38 | 9.28 |
| static | smc | 31.65 | 45.10 | 1.42 | 44.28 | 35.05 |
| static | cold | 8.28 | 7.19 | 0.87 | 6.88 | 6.46 |
| static | disc | 9.58 | 11.08 | 1.16 | 9.10 | 9.69 |

- Ours is at or below clang on the raw module in 7 of 15 runs, within 12% in 6 more; smc (1.42) and disc (1.16)
  remain. On the same O2 IR, our backend beats clang's on static crc (3.86 vs 4.20) and banks (6.88 vs 7.38).
- smc: the static engine compiles only the ROM's code; smc runs from RAM, so 5,630 of 6,656 dispatches go to the
  fallback, which calls a template. With `promote`, every such call writes back and reloads all sixteen promoted
  fields (O2 without promote: 44.77 then, against 52.93 with). clang on our O2 IR suffers the same (44.28 against
  31.65 on the raw module). A static rule cannot see that this program lives in its fallback.

## Step 14: loads in gvn, stores of zero, frozen numbers

- `gvn` now numbers loads in a second table: key = region | address value | offset | width | signed. `rom`
  loads hold wherever the block dominates; other loads hold until a store to their region or a call, and only into
  a child in the dominator tree whose single predecessor is its parent; a 32-bit store leaves its value as the next
  load. `io` never. Templates sieve 37.82 -> 36.90, smc 45.10 -> 42.68.
- Selection: a stored constant 0 uses x0 (`li t5, 0; sb ...` was in the templates' hot loop). Templates sieve
  36.90 -> 36.25, blocks banks 13.22 -> 13.00.
- Seen and left: in the templates, `go` loads IME again after `probe` did; `go` has several predecessors after
  branch splitting, so the new load numbering starts over there. clang's GVN follows the value in.
- Frozen for the chapters (measure.js, ablate.js, llvm-passes.js rerun): O2 against clang on the raw module
  0.68-1.34 over 15 runs, below clang on 9, within 2% on 2 more; left: blocks sieve 1.11, blocks banks 1.05,
  static smc 1.34, static disc 1.15. Backend against clang on the same O2 IR: 0.92-1.22. No passes: 1.80-2.89.

## Step 15: the chapters (milestone 3)

- Chapter 10, "Optimizing Host IR" (`chapters/10-passes.md`, `checks/10-passes.js`): the LLVM trace against ours
  (table of selected rows from `checks/out/hir-llvm.json`), one section per pass, the promotion example (a loop
  over a byte of `st`; the check parses the listing, runs O2 and compares the printed result with the second
  listing, and the evaluator's steps 2,405 -> 1,508), the smc warning, branch splitting, LICM, the pass ablation,
  the O2 vs clang table, the framework's part, the API. New glossary terms: promotion, branch splitting.
- Chapter 11, "The RV32 backend" (`chapters/11-backend.md`, `checks/11-backend.js`): machine instructions and the
  pseudo-instruction table, selection in full, intervals with holes, coalescing, assignment (order, hints, calls,
  density, remat), rewriting, clean-up and emission, the two instruction-mix tables, LLVM's machine-IR counts, the
  backend ablation, ours vs clang on the same IR, the API.
- Chapter 9 §9.6 is now a summary: the no-pass table (1.80-2.89), the profile (10.28 in run, 3.35 in probe and
  add_T), and a pointer to 0.68-1.34 with O2. Its check computes those numbers.
- Appendix renamed again: `chapters/12-appendix.md`, `checks/12-appendix.js`, `figs/12-engines.js`;
  `tools/appendix.js` now takes two-digit chapter numbers (API heading `(\d+)`, glossary sections), apis = 11.
  Build header "Chapters 1 to 11"; shoot.mjs has c10 and c11.
- `node harness/check.js`: 0 errors, 0 warnings (2.5 min). Built and published.
- Next: an allocator that splits intervals (the templates' hot constants on the stack); load forwarding into
  blocks with several predecessors; block layout (jumps 1.28 vs 0.83 on templates); smc's promotion problem.

## Step 16: the code view in the reader

- `harness/build.js` now bundles every file of `lib/hir/`, `lib/hir/rv32/`, `tools/hir/` and
  `tools/host/rv32-interp.js` as `book.code` (~205 KB of text). `harness/reader.js` has a code view: `#code` (an
  index by group, each file's first sentence, a search over file names, function names and text), `#code/FILE`,
  `#code/FILE:LINE`, `#code/FILE@NAME` (the function's lines marked). A small tokenizer colors comments, strings and
  keywords; a function's name links to its definition (in the file, or the one file of the compiler that defines
  it); a `require('./x.js')` string links to the file.
- In the chapters, a code span that is a file path (or a file name only one bundled file has) links to the code
  view everywhere; in Chapters 9 to 11 a span that is a top-level name of the compiler (3+ characters, or a constant
  like `O2`) links to its definition when only one file defines it, or when "X in `file`" follows it, or (for a
  call) when its paragraph names one of the files, or else to the file the chapter names most. Checked by hand in
  Chrome: c9 69 links, c10 99, c11 54; `fold` goes to passes.js where it is the pass and to ir.js where it is
  `fold(op, a, b)` in `lib/hir/ir.js`.
- Contents rail: a "Source" part with "The compiler's code". Phone width: the code scrolls inside its box.

## Step 17: smc and promotion, three tries

1. The fallback as a loop of its own (`interp`, noinline, in `engines.js statics`): run writes back and reloads once
   per entry into the fallback instead of once per instruction. smc enters it 1,024 times for 5,630 instructions.
   Ours: smc 42.32 -> 41.51 at first. But disc enters it 192 times for 256 instructions, and pays interp's prologue
   (12 callee-saved registers) each time: 11.06 -> 11.87. And clang on the same module got slower: smc 31.65 ->
   36.55, disc 9.58 -> 10.45 (sieve, crc, banks, cold a little faster). Letting clang inline interp: smc 32.92 but
   crc 6.03. Reverted: a wash for ours, worse for the reference.
2. `dse` (passes.js): a store of a value memory is known to hold is removed; forward dataflow of the values memory
   holds per field, block parameters known when every edge passes a known value, optimistic at back edges. First
   version removed T's write-back at `done`: a block's own parameters, and values defined inside a loop, were
   carried across the back edge as if they named the same value. Now a value crosses an edge into B only if B can
   name it (defined in a block that strictly dominates B, or a parameter of the function). It removes 9 to 11
   stores per module (mostly `LD r,r` handlers); it cannot remove the fallback's write-backs, since compiled code
   changes those fields between fallback steps.
3. `reuse` (cleanup.js, after allocation): a scratch register that already holds a constant or a stack slot's
   value is not loaded with it again. smc's fallback block was `li t5, 0x110000` before each of 18 stores and 19
   loads (the address of st, spilled and rematerialized at each use).
- With the engine as it was: smc 42.32, disc 10.58 (was 11.06), sieve 6.61, crc 3.85, banks 6.81, cold 7.19.
- What it would take: where the write-backs go is a placement problem with no static answer. Before the fallback's
  call costs once per fallback instruction (smc: 5,630); on the edges from compiled code into the dispatcher costs
  once per dispatch (cold: 6,650 dispatches and no fallback at all). A run's profile, or the engine choosing its
  fallback's shape from Chapter 7's record of where the fallback ran, would decide it; promotion's static weights
  cannot.

## Step 18: loads across joins, hints, frequencies, shrink-wrapping, layout

1. `gvn`: pure numbering stays a dominator-tree walk (with `rom` loads, which nothing writes); other loads move to
   `forwardLoads`, a forward dataflow: per field (region | base global or address value | offset | width | sign)
   the value its next load gives; a store forgets its region (a 32-bit store records its value); a call forgets
   what its callee may write (mod/ref); at a join a field is known when every predecessor gives a value the join can
   name (dominating, or the argument every edge passes to one parameter). Small gains (crc 3.85 -> 3.82, smc
   42.32 -> 41.19): the templates' IME double load was already gone.
2. Diagnosis (/tmp/hir/t13.js: per register, the dynamic uses of the values it holds): in the templates' run, s4,
   s5, s6, s10, s11 held values used once in the whole run, while three constants used 47,896 times sat on the stack.
   Weights by loop depth cannot tell the hot path of a loop from its cold paths.
3. Branch hints in Host IR: `br %c, a, b !unlikely` (then edge), in the builder, the text form, inline, splitbr,
   select (bcc.hint, flipped when thread inverts), and the C printer as `__builtin_expect`, so clang gets them too.
   Marked: the probe's stop, the dispatcher's halt test, a busy block going to the fallback, a direct successor's
   test (likely), a device access in rd/wr, and the CB prefix. (Clang's raw numbers moved with them: cold 8.28 ->
   6.27.)
4. `lib/hir/rv32/freq.js`: block frequencies without running: entry 1; a hinted branch 15/16 : 1/16; a loop exit
   1/8; beq 3/8, bne 5/8; a jump table evenly; summed in reverse postorder over forward edges; a loop header x10.
   Tried as the allocator's weights: alone, crc 3.72, templates 35.70, but banks 13.29 and cold 7.62 (worse); the
   estimate damped (ten per loop level times the block's share of its loop, never below a quarter) was best or tied
   everywhere: kept. With the CB hint, the templates' hot constants get registers: sieve 35.70 -> 33.58.
5. Rare calls: a value that crosses only calls rarer than the function's entry tries caller-saved registers first
   (saved around those calls); and a function that spills nothing and uses no callee-saved register, with calls
   rarer than its entry, makes its frame around each call instead of at the entry (shrink-wrapping). The template
   handlers saved ra and s0-s2 on every call because of a rare `sync_at` path. Templates sieve 33.58 -> 30.10,
   blocks banks 12.85 -> 11.79, blocks sieve 12.01 -> 10.74, smc 41.01 -> 38.35.
6. Block layout: a greedy top-down order made things worse (more jumps: the engines' own order is already good);
   Pettis-Hansen chains (heaviest edge first, ties to the edge that already falls through, chains in their first
   block's order) never worse: crc 3.83 -> 3.67, templates crc 29.31 -> 28.85, cold 7.19 -> 7.12.
7. What the user asked as "splitting": the hot constants now stay in registers, by frequencies + hints, not by
   splitting. A diagnosis of why splitting alone would not have done it: the cold values holding s-registers were
   live across the whole loop too, so a split would only move the conflict; deciding who keeps the register across
   the loop needs to know which path is hot. Splitting at calls (values saved around calls, frames around rare
   calls) is in; splitting at arbitrary points (Wimmer's) is not.

## Step 19: 80 columns

- User: code formatted 60-80 columns wide in the book's code view. Done in the source itself, so that the view shows
  the code as it runs: prettier 3.8.1 (`--print-width 80 --single-quote --trailing-comma all`) on lib/hir, lib/hir/rv32
  and tools/hir; `tools/hir/wrap-comments.py 80` re-flows `//` comments (paragraphs filled, list items with a hanging
  indent, aligned tables left); then by hand: every aligned header table rewritten as "name, then an indented
  description", long template strings split into named parts, the three long regular expressions built from
  String.raw pieces (text.js GLOBAL_LINE and STORE_LINE, llvm-passes.js DUMP and OMITTED). The re-flow had merged two
  comments in regalloc.js and taken "4:" for a list item: fixed by hand. Longest line now 80.
- Same numbers after formatting (crc 3.67, templates sieve 29.62, blocks banks 11.79).

## Step 20: measurements (milestone 4)

| engine | program | clang | ours O2 | ratio | clang on our O2 IR | backend ratio |
|---|---|---|---|---|---|---|
| templates | sieve | 35.41 | 29.62 | 0.84 | 31.23 | 0.95 |
| templates | crc | 35.31 | 28.85 | 0.82 | 31.05 | 0.93 |
| templates | banks | 38.84 | 34.29 | 0.88 | 34.37 | 1.00 |
| templates | smc | 36.18 | 32.82 | 0.91 | 34.25 | 0.96 |
| templates | cold | 35.74 | 30.49 | 0.85 | 32.24 | 0.95 |
| templates | disc | 33.70 | 28.74 | 0.85 | 31.74 | 0.91 |
| blocks | sieve | 10.82 | 10.69 | 0.99 | 10.48 | 1.02 |
| blocks | crc | 8.18 | 7.89 | 0.96 | 7.21 | 1.09 |
| blocks | banks | 12.05 | 11.79 | 0.98 | 11.19 | 1.05 |
| static | sieve | 7.27 | 6.39 | 0.88 | 5.32 | 1.20 |
| static | crc | 5.16 | 3.67 | 0.71 | 4.03 | 0.91 |
| static | banks | 8.35 | 6.73 | 0.81 | 6.84 | 0.98 |
| static | smc | 30.48 | 37.69 | 1.24 | 41.38 | 0.91 |
| static | cold | 6.27 | 7.12 | 1.14 | 6.18 | 1.15 |
| static | disc | 9.20 | 10.27 | 1.12 | 8.95 | 1.15 |

(clang's raw numbers include the hints now.) Ours beats clang on 12 of 15 runs; on the same O2 IR, our backend is
0.91 to 1.22 times clang's.

## Step 21: clang -O3, and what promotion costs smc

- User: "what about clang -O3?" Measured (/tmp/hir/o3.js -> checks/out/hir-o3.json): -O3 is within a few percent
  of -O2 on every run; ours vs -O3 0.76 to 1.24. User then: "keep to -O2 it's fine": -O2 stays the yardstick and
  -O3 stays out of the book.
- Without promotion, direct jumps: smc 30.03 (with: 37.69), disc 9.84, cold 7.33, sieve 8.09, banks 9.16, crc
  5.69. smc pays for promotion on every fallback call: kept as `opt.noPromote` for Chapter 10's warning.

## Step 22: devirtualization, and the backend for one giant loop

- User: "use every opportunity we have that is 'unfair' ... squeeze more ... even more custom".
- `devirt` (passes.js): a `calli` whose target is loaded from a `table` global with refs that nothing stores to
  becomes a switch on the index with a direct call per element (an empty element or an index past the table traps,
  as the evaluator does). Placed after the first `ssa`; `inline` then inlines the small handlers into the case
  blocks. Templates: 2,661 blocks in `run`, 291 calls left (the big handlers, rd/wr's slow paths). Evaluator steps
  3.1M -> 1.8M on sieve. But ours got worse (sieve 29.62 -> 30.53, static crc 3.67 -> 4.44) while clang on the same
  IR got better (26.83): the backend did not cope with the giant loop.
- Why (/tmp/hir/t16.js: register holders and spilled values with their dynamic uses): T and the horizon, used every
  iteration, sat on the stack; the guest registers held the registers. The weights' floor ("never below a quarter
  of the loop's weight") made every handler block weigh 2.5, and A, F, B... have hundreds of static uses in them.
  Fix (freq.js `share`, regalloc `least`): the floor is a quarter of the block's share of its loop once the guesses
  are set aside, with a jump table still splitting evenly: a handler weighs 1/256 of the floor. Sieve 30.53 ->
  26.61. (Floor 0 everywhere: better with devirt, worse without; the share keeps both.)
- Jump tables (select.js): no `li 0; sub` when the lowest key is 0; no bounds check when the value cannot pass the
  last key, from a new analysis (flow.js `bounds`: the largest value each value can take, through block parameters,
  rounds capped at 4, with `returnBounds` for calls); the table's address as `lahi` (lui) plus the load's offset
  (`lw rd, rs, %lo(table)`), one instruction instead of two. Sieve 26.61 -> 25.02. A first condition `>=` instead
  of `>` kept the check on a byte switch of 256 keys: found by tracing the bound of the switch value (/tmp/hir/t18.js).
- fold uses the bounds for block parameters and calls too: `and x, 0xff` of a byte parameter goes. Sieve 25.02 ->
  23.65. (remu's first bound, min(x, y-1), was wrong when y may be 0: now x.)
- fold reads a load from rom at gaddr+constant as the constant (the global's bytes, base64 decoded once per
  global: elementOf per byte decoded the 32 KB ROM 32,768 times).

## Step 23: the case pass

- `cases` (passes.js): work a switch's block does only for its cases moves into the cases (a pure instruction or a
  rom load whose every use is under a case of one predecessor); in a case one key reaches, the switch's value is
  that key; then a `br (eq x K)` whose other side is an empty block switching on x becomes that switch with K as one
  more case. For the templates: `LEN[op]` becomes each handler's own constant, and the CB test is entry 0xCB of the
  table. Placed after the third cfg, followed by fold, gvn, dce, cfg. Sieve 23.65 -> 20.43; clang on the same IR
  26.17 -> 20.88. The dispatch is now: load the opcode, `slli; lui; add; lw; jr`.
- First version: a Set where an array was meant (`cs.some`): crashed at once.

## Step 24: the backend, again

- A value crossing a hot call that only finds a caller-saved register takes a callee-saved one from holders worth
  less than its saves (`calleeSteal`): mostly constants LICM hoisted for the interpreter fallback. Blocks banks
  12.32 -> 11.41, blocks crc 8.42 -> 7.62. (Counting rematerialized holders as free was too eager: they cost an li
  per use.)
- select: an add of two known values (constants, globals' addresses) is one `li`; a load or store at a known address
  is `lui` plus the offset, with one `lui` per block for nearby addresses; a load at `add x, K` uses x with offset
  K when it fits; a `select` whose condition is 0 or 1 skips its `sltu`.
- reuse: after a spill store, the stored register holds the slot; a reload of it into a scratch register renames
  the next uses instead (unless the holder changes first).
- IPRA (index.js): functions compiled callees first; each records the registers it writes (callee-saved ones it
  restores aside); a call clobbers only its callee's set plus the argument registers its copy fills, so a value may
  stay in a caller-saved register across `sync_at`. First version counted the function's own `ret` (jalr x0) as an
  indirect call and changed nothing. Static disc 9.77 -> 9.06.

## Step 25: profiles

- eval.js counts edges too (E.edges, 'func/from>to'); select tags each machine block with its Host IR block (src)
  and an edge block with its target (edgeTo); freq.js `profiled`: known counts for those, flow for the blocks
  selection makes inside one (jump table halves, switch searches), branch probabilities from the Host IR edges;
  the allocator trusts a profile's counts as they are. `compile(m, { profile })`.
- With a profile from the same run (what a JIT would see): geometric mean 12.43 -> 11.44 (clang on the same IR
  11.84). Static disc 9.0 -> 7.97, templates sieve 20.43 -> 18.89.

## Step 26: real games

- User: "how would i test this with a real gameboy ROM? I have a couple", then attached three cartridges. They stay
  in the workspace, out of the book and of anything published.
- `lib/hir/hosted.js`: the templates engine for a whole machine. Every address but WRAM and HRAM goes to the host
  through two host functions, `dev_rd(a, t)` and `dev_wr(a, v, t)` (a new `host` attribute: never inlined; the
  body is a stand-in that tells modref what the call may touch; a call's address goes into `relocations` so the
  interpreter calls the host). IE and IF move from `st` to a global `ints`, so a device call reloads two promoted
  values, not twenty. `run` is a slice: no boot; stops at the horizon, an enabled pending interrupt, a halt or the
  halt bug.
- `lib/hir/host.js`: the full machine (lib/gb/full.js) keeps the devices, the cartridge and its RAM; its WRAM and
  HRAM are views of the compiled program's memory (the interpreter now runs in a caller's memory and adds to a
  caller's counts). Between slices the machine's own step dispatches interrupts, skips halts, does the halt bug;
  after a slice it catches up when T passed the horizon, as the machine does after a step.
- First run: the frames differed. Two causes: cartridge RAM read while disabled (the machine says 0xFF, the
  program's RAM said 0) -> the cartridge's RAM, the echo and the unusable area go to the host too; and a frame
  finishing inside a long slice (the machine's runFrames stops after the step that finished it) -> a device call
  that finishes a frame sets the horizon to 0, ending the slice after that instruction.
- Then: all three games frame-for-frame identical with the machine (700 frames each, 1,500 for one), unoptimized
  and at O2. One: 25.9 RV32 instructions per M-cycle while awake, awake 32% of the time over its intro and first
  steps; unoptimized 66.
- The book's own games then went through the same path (tools/hir/hosted.js -> checks/out/hir-hosted.json): snake
  and breakout, 600 frames each with a script of keys, every frame and T equal to the machine's; awake 1.8% and
  3.7% of the time, 23.78 and 25.70 instructions per awake M-cycle at O2, 63.85 and 69.31 unoptimized.

## Step 27: two inliner experiments, both undone

- devirt costs the direct jumps on crc (3.54 without, 3.78 with): the interpreter inlined into the fallback makes
  `run` larger for the allocator. Tried: (1) a large callee not inlined at a call site reachable only through an
  unlikely edge. It never fired: the fallback is also reached from the banked lookup's unhinted branch and from a
  switch's default. A first version without the size threshold left small CB handlers as calls in the templates'
  run, and promotion then declined every field (sieve 20.43 -> 25.75): undone. (2) No inlining that merges two
  functions of over 1,000 instructions: crc 3.53, but smc 25.48 -> 63.04 (the fallback is smc's hot path):
  undone. devirt stays in O2 for every engine; the chapter says what it costs crc and what it gives smc
  (36.29 -> 25.48, measure.js `noDevirt`).

## Step 28: measurements and the book (milestone 5)

- measure.js gained `opt.profiled` (a profile from the evaluator's run of the O2 module) and `opt.noDevirt`;
  ablate.js gained devirt, cases, and three backend switches (the flat floor, no taking from cheap holders, every
  call clobbering). Full runs: checks/out/hir.json, hir-ablate.json, hir-llvm.json.
- Ours O2 vs clang -O2 on the raw module: 0.58 to 1.17, fewer on 14 of 15, geometric mean 0.77; with a profile 0.53
  to 0.99, fewer on all 15. Backend vs backend on the same O2 IR: 0.91 to 1.27, with a profile 0.80 to 1.16.
- Chapter 10: devirtualization in §10.3 (with inlining), ranges and rom constants in §10.4, the loads dataflow in
  §10.5, dse in §10.6, the new warning in §10.7 (smc, cold, disc pay for promotion), the case pass in §10.8
  ("Branches and switches"), new tables in §10.10. Chapter 11: a new §11.5 on frequencies and profiles, IPRA,
  stealing and shrink-wrapping in §11.6/§11.7, reuse and layout in §11.8, new mixes and ablation, and §11.11 on
  the whole machine with the book's games. Chapter 9's table of the unoptimized backend moved with the backend
  (1.75 to 3.27 times clang). Checks rewritten to match; all pass.

## Step 29: Chapter 12, the picture

- The question that started it: with the CPU at about 26 RV32 instructions per awake M-cycle, what does the
  picture cost? Drawn a pixel at a time it costs far more than the CPU: on the book's games 46 to 53 instructions
  per pixel, 23,040 pixels a frame, against a CPU that is awake 2 to 4 percent of the time.
- `lib/ppu/span.c`: five renderers of one span (the full machine's lazy PPU draws a line in spans, one per
  catch-up, with the registers fixed within it), all with the same arguments. `tools/ppu/spans.js` replaces the
  machine's draw with a call into the C, compiled by clang -O2 for RV32IM and run on the book's interpreter in the
  machine's own memory views, and compares every pixel. All five exact on snake and breakout (600 frames, the key
  script of tools/hir/hosted.js), and on three other games kept outside the book (700 frames each).
- Instructions per pixel, snake / breakout: a pixel at a time 46.40 / 52.77; a tile row (SPREAD: two bytes to
  eight 2-bit colours) 17.96 / 24.00; four pixels to a word through a line buffer (SHADE4: a nibble from each
  plane to four shades in one word, 256 words per palette) 9.04 / 12.03; words straight into the frame buffer
  with masked ends 7.35 / 10.34; the modelled SIMD unit 4.54 / 7.53.
- The SIMD model: custom-0 (opcode 0x0b) in rv32-interp.js behind `{ vector: true }`, eight 16-byte registers and
  a shift amount, eleven operations each counted as one instruction. A shade is S0 ^ (l&A) ^ (h&B) ^ (l&h&C) with
  A = S0^S1, B = S0^S2, C = S0^S1^S2^S3, so a block of sixteen pixels is eleven vector operations once its two
  plane bytes are expanded (EXPM). The background then costs 3.87 per pixel against 6.75; finding the tiles is
  scalar and is now most of it.
- Bugs on the way: SHADE4's nibble order reversed; sprites drawn in the wrong priority (the `taken` mask
  initialised wrongly, now drawn in reverse priority); row_vec overwrote q5 before VOR read it; vector stores need
  the frame buffer aligned to 16.
- Other emulators (tools/ppu/others.js, sound off in both): Peanut-GB d0bcca77 and gnuboy from retro-go 4ced1206,
  built the same way, 600 frames with the same keys, drawing and not. Drawing costs 31.44 / 33.54 (Peanut-GB) and
  34.65 / 39.99 (gnuboy) per pixel: a line at a time, a bit at a time, between the first renderer and the second.
  Peanut-GB would not start the book's games (header checksum 0): the copy it gets has the checksum. gnuboy needed
  rand, feof, strncmp and a 3 MB heap. Their C support was first template strings in others.js; it is now
  libc.c, shim/*.h, run-peanut.c, run-gnuboy.c and gnuboy-sound.c, same numbers to the instruction.
- Not in the chapter: without drawing, Peanut-GB costs 60k and 90k instructions a frame on snake and breakout,
  gnuboy 322k and 333k. These are not comparable with §11.11's numbers, whose devices run in the host and are not
  counted; a fair CPU comparison needs the hosted blocks engine and the devices in C.
- The reader shows C now: symbols for functions, structs, tables and macros, and a C file's opening comment as
  its description. The appendix became Chapter 13 (checks/13-appendix.js).

## Step 30: blocks for games

- `hosted(rom, { engine, blocks, groups })`: any engine for the whole machine. The engines gained `opts.slice`
  (no boot; the loop stops at the halt bug too), `opts.privateAt` (sem.js: which constant addresses are plain RAM;
  for a hosted machine WRAM and HRAM only, since the spec's private SRAM and echo are the host's) and, later,
  `opts.loop`. The bus tests ROM, WRAM and HRAM first; the rest is `rd_far`/`wr_far`, noinline in the block engines
  (snake's blocks module 292 KB -> 212 KB) and inlined in the templates. Echo now goes to WRAM in the compiled bus
  (`ram_at`), and the host hands back the bank after every device access (dev_wr's stand-in writes `bank`).
- A cfg bug, found by the blocks engine at O2: a block that took in its successor this round, and then was
  forwarded over by another jump in the same round, passed a value the round's substitutions had yet to replace;
  the jump got the other predecessor's argument. Fix: no forwarding over a block that grew this round. Only one
  earlier number moved: disc's direct jumps through clang 7.25 -> 7.28, and without promotion 8.30 -> 8.38
  (Chapters 10 and 11 updated).
- The bus change moved §11.11's numbers: snake O2 23.78 -> 22.49, breakout 25.70 -> 24.32 (unoptimized 63.85 ->
  61.59, 69.31 -> 63.90; per M-cycle 0.44 -> 0.41, 0.95 -> 0.90). Chapter 11's table and Chapter 12's comparison
  (now seventy to a hundred and fifty times) updated.
- The comparison with the full machine changed: a block runs past the access that finished a frame, so the run
  is compared at its own ends: the full machine is stepped to the same M-cycle and caught up (catching up early is
  invisible: a request is stamped with its own time, a span drawn with its own registers), then picture, frame
  count and registers; keys are pressed on both after that.
- Discovery for games: recursive descent plus a training run's arrival points (`lib/hir/game.js`). On the book's
  games recursive descent alone finds every instruction run; the entries matter on games with jump tables.
- First numbers (snake, 300 frames, per awake M-cycle): templates 25.1, blocks 13.0, static 10.0. The static engine
  is one function, which grows with the game and became too large to compile for a game kept outside the book.
- Regions (`regions()` in engines.js): a group's function with direct jumps, its own switch on PC for unknown
  successors, return to `run` for PCs outside it. Groups by heat from the hottest block along known successors
  and the training run's flow. First try, successors only: 79 groups, 10.7; with the flow: 36 groups, 9.88.
  Basic blocks (no overlap) halve the region code at the same speed.
- Code past 1 MiB: a jal reaches 1 MiB. The encoder now refuses an out-of-range branch or jal, and the emitter
  relaxes a far call to auipc + jalr (relocation at the jalr).
- Final (600 frames, trained on 400 frames of other keys): templates 22.49 / 24.32, blocks 11.43 / 16.82, static
  9.86 / 15.47, regions (32) 9.91 / 16.25. breakout's HRAM DMA routine, 169 M-cycles a frame, runs in the
  fallback in every engine.

## Step 31: the devices in Host IR

- `lib/hir/devices.js`: the PPU's timing (position kept incrementally; nextEvent per source in closed form instead
  of walking points), timer, IF/IE, joypad, DMA, serial byte, cartridge (only the header's MBC kind, banks as a
  constant), catchUp, horizon, sync points as the full machine has them, and `run` as the machine's step: catch-up
  at the horizon, halt wake/skip, irq:dispatch from the spec template through sem.js, the halt bug, the engine.
  Drawing and the picture's hand-over stay host functions. Text with `#K` constants and `ld G.f`/`st G.f`.
- All in M-cycles: every event falls on an M-cycle; horizon = next M-cycle + 1 as in hosted mode.
- Exact on both games at the first try with the templates engine (100 frames), then with regions, then 600.
  Also exact on three other games kept outside the book, 1,000 frames each, trained and measured with different
  keys.
- Faithful port, snake: 40,879 instructions a frame, devices 37,928 (the PPU's three points per line, each with
  the STAT line). quiet (STAT line only when a source or the line is up): 34,460. Whole lines: 18,046. DMA from
  WRAM a word at a time: breakout 31,657 -> 27,716 (snake, no DMA, +151 from code moving).
- The boundary is crossed 6.2 reads and 9-10 writes a frame on these games: inlining across it would buy
  nothing here. A polling game would be different (hypersimulation; not done).
- Drawing through Chapter 12's C (`tools/ppu/spans.js` `renderer`): whole machine snake 187,884 a frame with the
  word renderer, breakout 266,401; Peanut-GB 785,633 / 864,082, gnuboy 1,121,292 / 1,255,874. Drawing is 90%.

## Step 32: Chapter 13

- Chapter 13, "The whole machine": 13.1 blocks for a game, 13.2 regions, 13.3 the devices in Host IR, 13.4 what
  they cost, 13.5 the whole machine, 13.6 API. `tools/hir/machine.js` -> checks/out/hir-machine.json (every run
  checked against the full machine); checks/13-machine.js. The appendix became Chapter 14 (checks/14-appendix.js,
  apis 13). Glossary: training run, heat, compilation region (and Chapter 12's span and model, missed before).

## Step 33: what the code costs

- Peanut-GB is 15-18 KB; the whole machine compiled was 195-201 KB for the book's games. Two findings:
  1. Every template was in the image twice: inlined into `run` (devirt makes step1's table call a switch, each
     template then has one call site) and as a function, kept alive by the handler table nothing read any more.
     `unused(m)` in passes.js (run by the inliner and now by dce) drops a table no code reads, and the handlers
     only it held; a module without `run` keeps everything. The machine's step1 takes the halt bug too
     (step_hbug was a second call of every template). No instruction count of Chapters 9-11 moved; the pass
     statistics did (they counted work on the dead copies): dse removes no store in the templates' `run`, ten in
     the blocks engine's (Chapter 10's sentence corrected). The whole machine: snake 131 KB, templates alone 54 KB.
     Chapter 13's numbers moved a little with it (hosted regions 9.91 -> 9.88, breakout 16.25 -> 16.08, machine
     18,197 -> 18,189); chapter and check regenerated from the JSON.
  2. Compiling only the hottest groups (`hottest(groups, trained, share)`): 99.9% of the training run's
     instructions costs nothing measurable and takes a tenth of the code off; 90% leaves snake at 83 KB for 1.3%
     more instructions, breakout +10%. What remains is the interpreter (48 KB inlined in run) and the devices (6 KB).
- On the three games kept outside the book, compiling only the groups the training run reached halves the code
  at under 2% more instructions; it stays above half a megabyte. The region code is about 500 bytes a block: the
  next lever is the blocks themselves and a smaller interpreter.
- Chapter 13 gained §13.6, "What the code costs"; the API section is §13.7.

## Step 34: a compact interpreter, and code in HRAM

- Without the interpreter (step1 a trap) the image loses 46.7 KB (`run` 47.6 KB -> 0.9 KB), but neither game passes
  frame 2: the instruction after EI needs a single step. Counting why the fallback runs, per frame: breakout's
  HRAM DMA routine (84 instructions), after EI (under 0.1), and on games kept outside the book also code no block
  covers and, rarely, a block that would pass the next event. So: keep an interpreter, make it small; compile the
  HRAM routine.
- `lib/hir/compact.js`: templates grouped by shape (registers renamed by first use, constants' values hidden):
  511 -> 147 handlers; at most one constant differs within a shape. Registers' `st` offsets packed a byte each,
  the constant as a second argument, from tables OPA/OPK, CBA/CBK. sem.js's emitter takes `fb.locAt(name)` and
  `fb.constAt`. First try: 44 KB (each handler inlined the bus); handlers calling one copy of the bus (rd_i,
  wr_i): 28 KB; the handler table kept as a table (`keep`, devirt skips it: its switch of 256 calls was 6 KB, and
  not faster): 24.6 KB for the whole machine with only this interpreter (16.6 KB of handlers).
- devirt made one block per callee label, which broke on a table naming one function twice (the compact tables,
  and the region tables); now one block per function. The region tables are `keep` too: devirtualized, each
  group's function had one call left and was inlined into `run`, the one-function engine again.
- Code in HRAM: train() records arrivals in HRAM and HRAM's bytes; gameBlocks({ ram }) specializes from them
  (specialize.js `opts.codeAt`: fetches from the given bytes, data stays dynamic); each block compares its bytes
  in RAM before running; regions() has a table RGNH. breakout: 4 blocks, 29,897 -> 22,189 a frame.
- groupsOf now follows the run's flow through places that are no block (two hops): with HRAM arrivals recorded,
  the edge from a caller to its return site went through the routine.
- Chapter 13's regions without HRAM code moved (breakout hosted 16.08 -> 17.48, the dispatcher now looks at HRAM
  and calls the group through its table instead of a switch); chapter regenerated. Chapters 9-11: no change.
- On the games kept outside the book (compact interpreter, HRAM compiled, groups the training run reached): code
  0.66-1.46 MB, 2-9% fewer instructions than before; at 99% of the training run 0.5-1 MB. The groups are the size.

## Step 35: sound, Chapter 14

- The appendix moved to Chapter 15 (`chapters/15-appendix.md`, `checks/15-appendix.js`, `tools/appendix.js`); the
  API count in its check is 14.
- `lib/gb/apu.js`, the sound unit, from Pan Docs ("Audio", "Audio Registers", "Audio details") and the gbdev wiki:
  frame sequencer from DIV's bit 4 (its own `seqAt`, so a DIV write needs only its T: a step if the next falling
  edge is at most 4,096 T away, then the next 8,192 on), four channels, the mixer, a sample every 128 T at
  T = 128k. Order at equal T: write, sequencer, clocks, sample. Left out and listed in the file: the high-pass
  filter, Vin, the obscure behaviours, read conflicts in wave RAM. `FullMachine({ apu: true })` catches it up at
  its writes, DIV writes, NR52 reads and the frame's end; without the option nothing changed (Chapter 13's module
  text compared equal for both games).
- `lib/gb/tune.js`: a tune for the book (A minor, F, C, G), a music routine per frame, vibrato and arpeggio as
  per-frame period writes, length-cut bass and hi-hat, and effects on the keys: sweep jump, a noise burst the
  program waits out by reading NR52, NR51 panning, NR52 off and on. games.js now exports `common`, `shared` and
  `dbLines`; the games themselves are unchanged, and the tune is not in `games` (every earlier tool walks that).
- `lib/apu/apu.c` in four stages, each checked sample for sample against the JS on the tune (tools/apu/samples.js):
  1 the JS loop (227 a sample), 2 spans with countdowns, packed stereo with a 0x80008000 bias (61), 3 runs, and
  sequencer steps that change nothing taken without ending the span (37), 4 the LFSR's next outputs from its low
  bits, m clocks at once, k clocks by two tables (24). On the way: a first span loop spilled; the hi-hat's 8 LFSR
  clocks a sample were a third of stage 3's cost; a 32-entry wave table built per span cost more than it saved;
  the fill loop wanted unrolling.
- The compiled machine: `machine(rom, { apu })` logs writes (and DIV's) to `SND`, an io global, 512 entries; host
  calls `apu_flush`, `apu_read`; the frame's samples at `ppu_vblank` from `ppu.now`. Exact against the full
  machine with its APU on all 600 frames; the log costs 109 instructions a frame. Peanut-GB with minigb_apu and
  gnuboy with its own sound.c (its reset's double-precision line replaced by integers; tables.h's second copy
  renamed) measured on the tune: their sound 108,604 and 72,522 a frame against 13,544.
- On the three games kept outside the book: every stage of the C equal to the JS, lazy equal to eager, and the
  compiled machine with sound exact.
