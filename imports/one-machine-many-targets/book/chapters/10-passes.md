# Optimizing Host IR

Chapter 9 compiled each engine's Host IR to RV32 with nothing in between, and the result retired two to three times clang's instructions. This chapter writes the passes that close that gap and then pass clang: SSA construction, devirtualization and inlining, folding with the values' ranges, value numbering, dead code, dead stores and control-flow cleanup, promotion of state to variables, moving a switch's work into its cases, branch splitting and loop-invariant code motion. It sets each against what LLVM does to the same module, and measures what each pass is worth by taking it away. Of the three threads of §P.3, the chapter advances binding times in a new place: what the engines know about memory when they generate the program, recorded as memory regions, lets the compiler do what clang cannot prove safe.

## 10.1 What clang does to the same module

A pass in `lib/hir/passes.js` is a function that changes a module in place and returns how many changes it made. `optimize(m, names)` runs a list of them on a copy of the module. Two lists are named: `O1` builds SSA form, inlines, and then folds, numbers values, removes dead code and cleans up the graph twice; `O2` adds devirtualization (§10.3), promotion (§10.7), the case pass and branch splitting (§10.8), dead stores (§10.6) and code motion:

```
O2 = ssa devirt inline fold gvn dce cfg  promote ssa fold gvn dce cfg  fold gvn dce cfg
     cases fold gvn dce cfg  dse splitbr licm gvn dce
```

Every pass must keep the module's meaning. `tools/hir/measure.js` checks this directly: it runs each engine's module after `O2` under the evaluator, and the run must leave the program's result, its M-cycles, every byte of work RAM and every location but IF as the machine does, before the backend or clang compiles it.

To see where the book's passes stand against an industrial pipeline, `tools/hir/llvm-passes.js` follows one function through LLVM. clang emits the printed C as LLVM IR with every LLVM pass disabled, `opt` runs the standard O2 pipeline and prints the function after each pass that changed it, and `llc` stops after instruction selection and again after register rewriting so that the machine code can be counted. The same tool prints the book's pipeline the same way. Here is `run` of the direct-jump engine on `crc`, at the steps where most changes, counting each block parameter as a phi:

| Pipeline | After | Instructions | Loads | Stores | Calls | Phis |
|---|---|---|---|---|---|---|
| LLVM | SROA | 773 | 86 | 102 | 21 | 5 |
| LLVM | the first InstCombine | 404 | 72 | 65 | 21 | 17 |
| LLVM | the inliner | 632 | 133 | 93 | 4 | 15 |
| LLVM | GVN | 982 | 61 | 100 | 4 | 480 |
| LLVM | the last pass | 963 | 61 | 100 | 4 | 462 |
| the book's | nothing | 1083 | 88 | 102 | 23 | 0 |
| the book's | `ssa` | 844 | 86 | 102 | 21 | 5 |
| the book's | `inline` | 24733 | 1820 | 1623 | 292 | 896 |
| the book's | `promote` | 18220 | 440 | 101 | 292 | 144 |
| the book's | the second `ssa` | 15464 | 440 | 101 | 292 | 448 |
| the book's | the last pass | 10278 | 426 | 101 | 292 | 419 |

The two pipelines do the same jobs in a different order, and one job that only the book's does. SROA, LLVM's scalar replacement, turns the C printer's temporaries into values as the book's `ssa` turns variables into values; the inliner copies `probe`, `add_T` and the bus functions into `run` in both. The job LLVM does not do is the fallback's: where no block starts, `run` interprets one instruction through the templates' table of handlers (§7.6). LLVM leaves that a call through a table. The book's `devirt` turns it into a switch whose cases call each handler directly, and `inline` copies the handlers into `run`, which is why the row after inlining holds 24,733 instructions and 292 calls: nearly all of them are the interpreter's, in a path that `crc` rarely takes. LLVM's GVN forwards loads through the loop, and the phis it adds carry the loaded values around it, so that 42 loads disappear. From inlining to the end of the book's pipeline, loads fall from 1,820 to 426 and stores from 1,623 to 101, most of it at `promote`, for a reason §10.7 gives. LLVM's IR ends with 963 instructions, 462 of them phis, which cost nothing unless a copy is left behind; after register allocation `llc` leaves 613 machine instructions in `run`.

## 10.2 Building SSA form

`toSSA(f)` in `lib/hir/ssa.js` turns a function's variables, `lget` and `lset`, into values and block parameters, the job LLVM's `mem2reg` does for stack slots. The method is Cytron's ([Cytron et al., 1991](https://doi.org/10.1145/115372.115320)): a variable needs a parameter in each block of the iterated dominance frontier of the blocks that assign it, and a walk down the dominator tree gives each use the value that reaches it. The dominance frontiers come from the framework's dominators by Cooper, Harvey and Kennedy's walk up from each predecessor of a join ([Cooper, Harvey and Kennedy, 2001](https://www.cs.rice.edu/~keith/EMBED/dom.pdf)). A parameter goes only where its variable is live, so that a variable used in one block costs nothing elsewhere; liveness is solved by the framework's worklist solver over sets of variables. A variable starts at 0, as the evaluator's do, so the entry assigns each one a constant 0, which the cleanup removes wherever nothing reads it.

The framework's own liveness function stops after 10,000 block visits and does not let its caller raise the limit. `run` of the direct-jump engine on `cold` has 12,340 blocks after `O2`, and each block may be visited more than once, so `lib/hir/flow.js` calls the solver directly, with a limit that grows with the graph.

## 10.3 Devirtualization and inlining

Every engine runs guest instructions through a table of handlers: the templates engine for every instruction, the blocks engine where no block starts, the direct jumps in their fallback. The C printer writes the table as `void *const T[]` and the call through it as an indirect call, and clang keeps it one. `devirt` turns such a call into a switch on the index, with a direct call in each case. The table must be a `table` global whose elements are functions' addresses, and nothing in the module may store to it: the regions say that nothing outside the module can, and a store anywhere in the module would show. The call must read its target with a 32-bit load from the table's address, or from that address plus the index shifted left by two. An element that holds no function, and an index past the table, go to a block that traps, as the evaluator does when it calls address 0 or loads outside the table. This is the compile-time resolution of indirect calls that Calder and Grunwald measured for C++'s virtual calls ([Calder and Grunwald, 1994](https://doi.org/10.1145/174675.177973)), made exact by the regions: the table cannot change.

A switch of 256 direct calls is no faster than one indirect call. What it allows is the next pass, since each handler is now called from one place.

`inline` copies a callee's blocks into its caller in place of the call. The block that held the call is split after it; the copy's `ret` becomes a jump to the second half, with the result as that block's parameter. A callee is copied if it is small, at most 80 instructions, or called from one place, and never if it is marked `noinline` or calls itself. Leaves go first: a function is copied into its callers only once no call left in it can be inlined, so that `probe`, which calls nothing, goes into `run` whole. A function that nothing calls or takes the address of afterwards is removed. `sync_at` is marked `noinline` and stays a call: it is the one place where the devices catch up, and a run measures how often it is reached.

Each copied instruction keeps its origin, so that after inlining an instruction of `rd` in `run` still says it came from the access of the guest instruction it was generated for. The table of §10.1 shows the cost on the direct jumps: devirtualization and inlining raise `run` from 844 instructions to 24,733, which the passes after it bring down to 10,278. On the templates engine the interpreter is the whole program, and the same two passes make `run` one loop that reads an opcode and switches straight into the handler's own code; §10.10 measures what that is worth.

## 10.4 Folding

`fold` visits the blocks in reverse postorder, so that a value's definition is seen before its uses wherever there is no loop, and simplifies each pure instruction. An operation on constants becomes a constant, computed by `fold(op, a, b)` in `lib/hir/ir.js`, the function the evaluator itself uses, so the pass cannot disagree with the IR's meaning about a shift by 33 or a division by zero. The usual identities hold: adding 0, multiplying by 1, `x xor x`, `x < x`. A branch or switch on a constant becomes a jump, and blocks no path reaches go.

The pass also tracks how many low bits each value can have. A `load.u8` has eight, a comparison one, an `and` the fewer of its operands', and a mask that keeps every bit a value can have is dropped. The engines write `and (load.u8 ...), 0xff` wherever the C they came from masks a byte; the mask does nothing in Host IR, whose 8-bit loads are already zero-extended, and `fold` removes it. For a block parameter, and for a call's result, the bits come from `bounds(f)` in `lib/hir/flow.js`, the largest value each value can take: a byte load 255, an `and` the smaller of its operands' bounds, a block parameter the largest of what its edges pass, and a call what `returnBounds(m)` says its callee can return. The parameters start from nothing and grow, round by round, to what their arguments reach; one still growing after four rounds, a counter around a loop, is given up on. The opcode that the templates' dispatch reads arrives in a block parameter from three paths of `rd`, each a byte load or a call of one, so its bound is 255 and its mask goes.

A load from `rom` at a global's address plus a constant is that global's data, since nothing writes the ROM, and `fold` replaces the load with the constant. The engines' table of instruction lengths is such a global, read with the opcode as index; §10.8 shows where the opcode becomes a constant.

One more rule matters to the runtime's code. `is_device` tests an address against ranges, `0x8000 <= a && a < 0xa000` and three more, each written as two comparisons and an `and`. `fold` turns each into one comparison, `a - 0x8000 < 0x2000` unsigned, which is also what LLVM's InstCombine does with a range test.

## 10.5 Value numbering

`gvn` walks the dominator tree with a scoped table. A pure operation is keyed by its operation, its attributes and its operands, sorted if the operation is commutative; when a key is already in the table from a block that dominates this one, the later operation is replaced by the earlier value. This is the dominator-based value numbering of Briggs, Cooper and Simpson ([Briggs, Cooper and Simpson, 1997](https://doi.org/10.1002/(SICI)1097-024X(199706)27:6%3C701::AID-SPE104%3E3.0.CO;2-0)). It merges the many `gaddr st` and `const 0xff` that the engines write, one for each access, into one each per dominating block.

A load from `rom` is numbered with the pure operations, since nothing writes the ROM: it holds wherever its block dominates. Loads from any other region but `io` are forwarded by a dataflow of their own over the blocks, whose state is, for each field (region, base, offset, width and sign), the value its next load would give. A load records its value, or reads the one recorded; a store forgets its region and, when it is 32 bits wide, records its value, while a narrower one would need a mask; a call forgets what its callee may write, by the mod/ref summary of §10.7. At a join a field stays known if every predecessor knows a value the join can name for it: the same value, defined where it dominates the join, or the argument every edge passes to one of the join's parameters. LLVM's GVN does the same by asking its memory analysis whether a store between two loads may change what they read, which is how it removed 42 loads in §10.1; the regions answer that question here without an analysis. The loads that matter most, the guest's locations, go further still, by promotion (§10.7).

## 10.6 Dead code, dead stores and the graph

`dce` marks what is needed, starting from every instruction with an effect, every terminator, and the operands of each, and following block parameters back to the edge arguments that feed them; everything unmarked goes, parameters included. A load is an effect only in the `io` region. Anywhere else an unused load is removed, which the memory regions make safe: a load from `ram` or `state` cannot change anything.

`dse` removes a store of the value memory already holds. A forward dataflow over the blocks finds, for each field reached through `gaddr`, the values memory is known to hold: a load adds its value, a store makes its value the only one, a call forgets the fields its callee may write, and a store through an address the dataflow cannot follow forgets its region. At a join a value is known only if every predecessor knows it, and a block parameter is known if every edge passes a known value; the solution starts from knowing everything at the loops' back edges and shrinks to a fixpoint. After promotion (§10.7) it finds write-backs of fields that nothing changed since they were loaded. It removes no store from the templates' `run` and ten from the blocks engine's functions, none of them on a hot path.

`cfg` cleans up the graph in rounds. A block entered only by an unconditional jump joins the block before it, a block that does nothing but jump on is skipped when its parameters are read nowhere else, and a branch whose two edges are the same becomes a jump. Each round makes every change it can see and then applies the substitutions of values together, so that the pass costs a few walks over the function rather than one for each change.

## 10.7 Promotion

The guest's registers, flags, PC and the engine's counters live in fields of the global `st` and a few others in the `state` region. Every guest block loads the fields it reads and stores the fields it writes, and in the direct-jump engine every one of them is in `run`, inside one loop. Keeping these fields in host registers across the loop is the largest single improvement available, and clang does not make it.

**Promotion** turns a field of a `state` global into a variable of the function, which `ssa` then turns into values. A field qualifies if every access to it is at a constant offset from its global's address, and no access to the same global overlaps it with another width. The variable is loaded once at the function's entry; each load of the field reads the variable instead, and each store writes it, masked to the field's width. Around a call, the field must be in memory if the callee may read it and must be loaded again if the callee may write it. Which fields a callee may read or write comes from a mod/ref summary of every function: the globals it loads and stores, closed over the call graph. A call through an address, `calli`, may reach every function whose address is taken, so its summary is all of theirs. Before each return, the variable is stored back if the function ever stores the field.

Here is a small function before `O2`: a loop that adds 1 to a byte of `st` once per trip.

```
global st state u8[4]
func count(%n) -> 1 {
b0:
  %z = const 0
  jump loop(%z)
loop(%i):
  %g = gaddr st
  %a = load.u8 state %g + 0x1
  %one = const 1
  %b = add %a, %one
  store.8 state %g + 0x1, %b
  %i1 = add %i, %one
  %c = ltu %i1, %n
  br %c, loop(%i1), done
done:
  %h = gaddr st
  %r = load.u8 state %h + 0x1
  ret %r
}
```

And after it, as `print` writes it, values renumbered:

```
global st state u8[4]

func count(%0) -> 1 {
b0:
  %18 = const 0x0
  %15 = gaddr st
  %16 = load.u8 state %15 + 0x1
  %5 = const 0x1
  %11 = const 0xff
  jump loop(%18, %16)
loop(%2, %17):
  %6 = add %17, %5
  %12 = and %6, %11
  %7 = add %2, %5
  %8 = ltu %7, %0
  br %8, loop(%7, %12), done
done:
  store.8 state %15 + 0x1, %12
  ret %12
}
```

The field is now the loop's second parameter. Its load happens once, before the loop, and its store once, at the return; the mask to eight bits stays in the loop, since a store of eight bits would have dropped the rest. The constants and the address of `st` have left the loop too (§10.9). For 300 trips the evaluator counts 2,405 steps before and 1,508 after.

Why does clang not do this? In C, `st` is an array that `run` and the handlers can all see. LLVM's GVN forwards a load only where its alias analysis shows that nothing in between may write the field, and the calls through the handler table may write any of them. Promotion forwards across the calls as well, by writing back and reloading only around the calls that touch the field, which the mod/ref summary can say because the regions guarantee that nothing else reaches `st`. A store to `ram` cannot change it, and neither can an `io` access, since `io` is a region of its own. The effect shows when clang compiles the book's output instead of the raw module: on the direct jumps, clang's `crc` drops from 5.16 instructions per M-cycle to 4.15, below the 4.73 of the C that Chapter 7 wrote by hand.

Promotion has a price, paid at each call that touches a promoted field, and so it is applied only when a field is used more than it costs. A use counts once, ten times inside a loop, a hundred times in a loop inside that, and so on. The cost is 1 for the load at the entry, the weight of each return if the field is ever stored, and twice the weighted count of the write-backs and reloads that calls require. A template that reads a flag once and writes it once would gain nothing from a variable, and the rule declines. In the direct jumps' `run` on `crc`, it promotes 25 fields: the seven 8-bit registers, SP and PC, the four flags, the six fields of interrupt and halt state, the three bytes of `IMM` in which the templates keep an instruction's operands, the counters `T` and `horizon`, and the bank. Every one of them is used in the interpreter that inlining copied into the fallback.

> **Careful.** The weights are guesses about how often code runs, and three programs show them wrong. In the direct jumps, the calls that remain in `run` are `sync_at` and the few handlers too large to inline, nearly all of them in the fallback, and each writes back and reloads the promoted fields it touches. The rule counts those calls once per loop level, like any other block's, and promotes. On `smc`, which runs most of its time from RAM through the fallback, and on `cold` and `disc`, which reach it often, promotion then costs more than it saves: `smc` retires 25.48 instructions per M-cycle with it and 25.02 without, `cold` 7.35 and 6.86, `disc` 9.00 and 8.38. The backend can be given a profile of the run (§11.5); this pass, so far, cannot.

## 10.8 Branches and switches

The probe at the head of each guest block tests three things: whether an interrupt is enabled and pending, and whether the CPU has reached its horizon. The runtime computes each as 0 or 1 and branches on their `or`. **Branch splitting** turns a branch on an `or` into a branch on each operand in turn: `br (or p q), T, E` becomes `br p, T, B` with a new block `B` holding `br q, T, E`. A branch on an `and` splits the other way, `br p, B, E`, when both operands are known to be 0 or 1. Only the branch may use the `or` or `and`, and a pure instruction whose every use is in the new block moves into it, so that it runs only when the first test does not decide.

The gain comes in the backend. A comparison whose only use is a branch is not computed there at all: the branch compares its operands (§11.2). Before splitting, the probe computed three comparisons as values, combined them and branched once; after it, it branches three times and computes nothing. LLVM's instruction selection splits such branches too, on targets where a jump is cheap, which is why clang's code for the probe was already a sequence of branches.

The templates' dispatch shows a second pattern. After devirtualization and inlining, one block of `run` holds the opcode, tests it for the CB prefix, computes the next PC from the table of instruction lengths, and switches on the opcode to 256 handlers. Everything it computes after the test is used only inside the cases. `cases` moves such work into them. A pure instruction, or a load from `rom`, whose every use lies under a case, a successor that only the switch's block enters, is copied to the top of each case that uses it and removed from the switch's block. In a case that one key alone reaches, the switch's value is that key, so the copies read a constant: `LEN[op]` becomes the handler's own instruction length once `fold` reads the table (§10.4), and the next PC is one `addi`. Then a branch on `eq x, K` whose other edge goes to a block holding nothing but a switch on x becomes that switch, with K as one more case: the CB prefix becomes entry 0xCB of the jump table. What remains of the dispatch is the load of the opcode and a jump through the table, and the price is code, since each moved instruction is made once per case.

## 10.9 Loop-invariant code motion

`licm` moves a pure instruction out of a loop when all of its operands are defined outside the loop, or are themselves moved: to the end of the loop's preheader, the block through which every entry to the loop passes. The loops are the framework's natural loops, innermost first, so that an instruction can leave a nest one level at a time. A loop whose header has no single predecessor outside it that leads only to it gets a preheader: a new block with the header's parameters, to which every edge from outside is redirected. Moving a pure instruction is always safe, even off a path that did not run it, because no pure operation traps: a division by zero has a result in Host IR, as it has in RISC-V. Loads stay where they are, since a store or a call in the loop may change what they read.

In the engines, the invariant instructions are constants and global addresses: the address of `T`, the masks, the bounds of the memory map. Moved before the loop, they occupy registers for the whole loop; §11.6 explains how the allocator decides which of them deserve one.

## 10.10 What each pass is worth

`tools/hir/ablate.js` runs three programs, one for each engine, with the pipeline cut down: no passes, `ssa` alone, `O1`, and `O2` without each of its passes in turn. Every variant ran correctly. The cost is RV32 instructions per guest M-cycle, compiled by the book's backend:

| Pipeline | direct jumps, `crc` | templates, `sieve` | blocks, `banks` |
|---|---|---|---|
| none | 13.56 | 64.71 | 22.00 |
| `ssa` | 12.00 | 62.30 | 19.79 |
| `O1` | 7.43 | 43.53 | 14.01 |
| `O2` without `devirt` | 3.54 | 30.68 | 11.39 |
| `O2` without `inline` | 8.02 | 56.76 | 14.95 |
| `O2` without `fold` | 4.30 | 23.80 | 12.21 |
| `O2` without `gvn` | 3.81 | 24.04 | 14.03 |
| `O2` without `dce` | 3.78 | 26.53 | 11.85 |
| `O2` without `cfg` | 4.45 | 25.24 | 12.48 |
| `O2` without `promote` | 5.96 | 26.89 | 11.39 |
| `O2` without `licm` | 4.01 | 23.69 | 12.91 |
| `O2` without `splitbr` | 4.72 | 23.37 | 12.49 |
| `O2` without `dse` | 3.78 | 20.43 | 11.39 |
| `O2` without `cases` | 3.78 | 23.64 | 11.39 |
| `O2` | 3.78 | 20.43 | 11.39 |

Inlining is worth the most on every engine, and on the templates devirtualization is next: without it the handlers stay calls through the table, and `sieve` costs 30.68 instead of 20.43. The case pass is worth 16 percent there, and nothing on the other two, whose hot code has no dispatch of its own to move work into. Promotion is worth the most on the direct jumps, where it keeps the guest's registers in host registers: without it `crc` costs 5.96 instead of 3.78. Dead stores change nothing on these three runs, and devirtualization costs the direct jumps on `crc` a little, 3.78 against 3.54, because the interpreter it lets `inline` copy into the fallback makes `run` larger for the allocator, though `crc` seldom runs it. On `smc`, which lives in the fallback, the same copy is the largest gain of all: without devirtualization the direct jumps retire 36.29 instructions per M-cycle there, with it 25.48, against clang's 30.48.

Over all fifteen runs, the book's compiler with `O2` retires from 0.58 to 1.17 times the instructions clang retires on the same raw module, fewer on fourteen of fifteen; the geometric mean is 0.77. Given a profile of the run (§11.5), the backend makes it 0.53 to 0.99 times, fewer on all fifteen:

| Engine | Compiler | `sieve` | `crc` | `banks` | `smc` | `cold` | `disc` |
|---|---|---|---|---|---|---|---|
| templates | clang | 35.41 | 35.31 | 38.84 | 36.18 | 35.74 | 33.70 |
| templates | the book's, `O2` | 20.43 | 21.15 | 23.50 | 24.48 | 20.98 | 20.39 |
| templates | the book's, `O2` and a profile | 18.89 | 19.40 | 21.47 | 22.80 | 20.18 | 19.73 |
| blocks | clang | 10.82 | 8.18 | 12.05 |  |  |  |
| blocks | the book's, `O2` | 10.48 | 7.62 | 11.39 |  |  |  |
| blocks | the book's, `O2` and a profile | 10.11 | 7.23 | 10.79 |  |  |  |
| direct jumps | clang | 7.27 | 5.16 | 8.35 | 30.48 | 6.27 | 9.20 |
| direct jumps | the book's, `O2` | 6.57 | 3.78 | 6.43 | 25.48 | 7.35 | 9.00 |
| direct jumps | the book's, `O2` and a profile | 5.98 | 3.34 | 5.66 | 23.75 | 6.22 | 7.97 |

On the templates the book's compiler retires 0.58 to 0.68 of clang's instructions: devirtualization, inlining and the case pass have turned the interpreter's dispatch into a jump table into the handlers' own code, which clang's code still reaches through a call. The blocks engine, whose loop calls a function for every guest block, gains least. On the direct jumps it is ahead on five of six programs; `cold` is behind by the promotion of §10.7's warning, and the profile brings it level. Chapter 11 shows where the remaining instructions go.

## 10.11 The passes and the framework

The passes use the framework of §9.7 for the algorithms that are the same in every compiler: dominators and the dominator tree for `ssa`, `gvn` and `verify`, reverse postorder for `fold`, natural loops for `licm` and for promotion's weights, and the dataflow solver for liveness. What is particular to Host IR, which instructions are pure, what a region guarantees, what a call may touch, stays in `passes.js`.

The passes are not yet transformations in the framework's sense, which declare what they read and what they may change and leave a record of each step; they are plain functions over the native module. Making them so would let the framework show, for any instruction of the output, the passes that made it and the instructions it came from. The instructions' origins already carry half of that record through inlining and promotion.

## 10.12 Toward a reusable API

`lib/hir/` adds:

- `passes.js`: `optimize(m, names)`, a copy of a module with the named passes run in order, and the counts of what each changed; `PASSES`, the passes by name (`ssa`, `devirt`, `inline`, `fold`, `gvn`, `dce`, `cfg`, `promote`, `cases`, `dse`, `splitbr`, `licm`); `O1` and `O2`; `modref(m)`, every function's mod/ref summary;
- `ssa.js`: `toSSA(f)` and `removeUnreachable(f)`;
- `flow.js`: `liveness(graph)`, the framework's solver with a limit that grows with the graph; `bounds(f, { returns })`, the largest value each value can take; `returnBounds(m)`, what each function can return;
- `tools/hir/llvm-passes.js`: one function through LLVM's O2 and the book's, pass by pass, and through both backends;
- `tools/hir/ablate.js`: the book's compiler with one pass, or one part of the backend, taken away at a time;
- `tools/hir/measure.js`: every engine on every program, before and after `O2`, with and without a profile, with `devirt` and `promote` each taken away, checked against the machine.

## Key points

- Two pipelines, `O1` and `O2`, of twelve passes over Host IR, each checked by running the result under the evaluator against the machine.
- `ssa`, `inline`, `fold`, `gvn`, `dce` and `cfg` do what LLVM's SROA, inliner, InstCombine, GVN, dead-code elimination and SimplifyCFG do, in simpler forms; `fold` knows each value's range, and reads constants out of the ROM.
- Memory regions make two passes possible that clang does not make. Devirtualization turns a call through a handler table into a switch of direct calls, which the inliner then copies; promotion turns a field of `state` into a variable, written back and reloaded only around the calls whose mod/ref summary says they touch it.
- The case pass moves a dispatch's work into the cases, where the opcode is a constant: the templates' dispatch becomes a jump table into the handlers' own code.
- Promotion's cost rule guesses how often code runs from loop depth; `smc`, `cold` and `disc`, which reach the fallback, show the guess failing.
- With `O2`, the book's compiler retires 0.58 to 1.17 times clang's instructions over fifteen runs, fewer on fourteen; with a profile, fewer on all fifteen.

## Further reading

- Brad Calder and Dirk Grunwald, [Reducing Indirect Function Call Overhead in C++ Programs](https://doi.org/10.1145/174675.177973), POPL 1994: turning indirect calls into direct ones at compile time, and what it gains.
- Ron Cytron, Jeanne Ferrante, Barry Rosen, Mark Wegman and Kenneth Zadeck, [Efficiently Computing Static Single Assignment Form and the Control Dependence Graph](https://doi.org/10.1145/115372.115320), ACM TOPLAS, 1991: the construction of §10.2.
- Keith Cooper, Timothy Harvey and Ken Kennedy, [A Simple, Fast Dominance Algorithm](https://www.cs.rice.edu/~keith/EMBED/dom.pdf), 2001: the dominators and dominance frontiers the framework computes.
- Preston Briggs, Keith Cooper and L. Taylor Simpson, [Value Numbering](https://doi.org/10.1002/(SICI)1097-024X(199706)27:6%3C701::AID-SPE104%3E3.0.CO;2-0), Software: Practice and Experience, 1997: value numbering over the dominator tree.
- The [LLVM passes reference](https://llvm.org/docs/Passes.html): what each pass in the table of §10.1 does.
