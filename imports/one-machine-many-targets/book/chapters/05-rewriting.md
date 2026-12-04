# Rewriting

Chapter 4's stack can be checked at every step, and it costs up to 3 percent at run time (§4.4). It writes what each guest statement says, in the order the guest says it. This chapter makes that code good and puts it on two hosts. Its tool throughout is the rewrite rule, proved before the book uses it. Rules simplify dialect `w`. An e-graph applies them all at once and lets a host's costs choose among the results. Search finds rules no one wrote. A liveness analysis across blocks deletes the flags no later instruction reads. Then tiles, rules whose right sides are host instructions, turn `w` into RV32 code and, with a second set, into WebAssembly. Of the three threads of §P.3, the chapter advances representation.

## 5.1 Rewrite rules

Chapter 4's lowering writes each operation as its own small piece of `w`, and the pieces do not know about each other. `crc`'s block at 0x015A, `LD A, [HL+]` and six more instructions, builds HL from H and L twice, adds 1 to the 16-bit pair and masks it to 16 bits, then shifts the result right by 8 and masks it again to get the new H. Each step is correct, and most are redundant once their neighbours are known.

A **rewrite rule** is a pair of patterns: wherever the left one matches, the right one computes the same value and may replace it. **Term rewriting** is computing with such rules, by replacing a subterm that matches a left side with the right side until no rule applies ([Baader and Nipkow, 1998](https://doi.org/10.1017/CBO9781139172752)). The rules here are written as data in `lib/ir/rewrite.js`. A pattern is an S-expression over `w`'s operations. `?x` matches any value, `#c` inside `const` matches a constant and binds it, and a shift's amount is matched the same way. A rule may carry a guard on the matched constants and on an upper bound on each matched value's significant bits, which the pass computes from the operations: a `get` of an 8-bit register has 8, a comparison 1, a sum one more than its larger operand. Here is the rule that turns a class check's range test into one comparison:

```js
  { name: 'range', lhs: ['and', ['xor', ['ltu', '?x', C('#a')], C(1)], ['ltu', '?x', C('#b')]], rhs: ['ltu', ['sub', '?x', C('#a')], C(['-', '#b', '#a'])],
    guard: (e) => e['#a'] <= e['#b'], proof: () => [{ consts: {}, pre: 'ULE(a, b)' }] },
```

The left side is the test a ≤ x < b as the bus map writes it, "not below a, and below b"; the right side is the unsigned comparison x − a < b − a. The guard is JavaScript, which the optimizer runs. The `proof` field states separately, for Z3, what the guard promises.

Every rule is proved by the chapter's check before the book uses it. `proveRules` turns each rule into Z3 queries over 32-bit inputs, as Chapter 4 did for the lowering: is there an input that satisfies the precondition on which the two sides differ? A rule whose guard fixes a constant's shape, like a mask of k ones, is stated once for each k from 1 to 31. The 32 rules of `RULES` make 273 queries, and Z3 answers "unsatisfiable" to all of them in under a second. With its condition on l removed, the rule that takes the high half of a register pair, `shr(or(shl(h, k), l), k)` to h, gets a counterexample at once, in which l has a bit at or above k.

The proof covers the precondition, and nothing makes the guard the same statement. `testGuards` checks the guard itself: it samples constants and bounds, and wherever the guard admits them it compares the two sides, by `IR.run`, on values within the bounds. Over the 34 guarded rules, the hand-written and the synthesized, it tests 37,576 admitted samples. It found two guards that admitted shift amounts of 32 and more, which no block contains and no instance proves; both now say k ≤ 31. A guard that admits one bit too many for `and-mask` fails at once. The bounds the guards read are proved too: each case of `bitsOf`, the bound analysis, is one Z3 query over symbolic bounds, seven in all.

The simplest way to apply rules is greedily. `rewriteBlock` walks a block, replaces each operation whose tree matches a rule's left side, and repeats until nothing matches. Over the 129 blocks of Chapter 4's corpus it takes the 4,279 operations of `w` to 3,970, in at most 5 rounds. Two things limit it. The order of the rules decides which one applies where two could. And some rules hold in both directions, with neither side better in general: INC's zero flag is `eq(and(add(A, 1), 255), 0)` or `eq(A, 255)`, and which is cheaper depends on whether the block computes `add(A, 1)` anyway, as INC does for A's new value. A greedy rewriter must orient each such rule once and for all, and it must put the operands of commutative operations in a canonical order, as `lower` already does, rather than try both, or it would never stop.

## 5.2 E-graphs and equality saturation

An **e-graph** holds many equivalent programs at once. Its nodes are operations, as in a dataflow graph, but their operands are e-classes rather than nodes. An **e-class** is a set of nodes known to compute the same value. Adding a node that already exists returns its class, so equal subterms are shared, which is hash-consing. Recording that two values are equal merges their classes with a union-find, and a rebuilding step restores congruence: two nodes with the same operation and equal operands must be in the same class ([Nelson and Oppen, 1980](https://doi.org/10.1145/322186.322198)). **Equality saturation** applies every rule at every match, adding the right side and merging it with the left, until nothing new appears or a limit is reached. Nothing is ever replaced, so the order of the rules does not matter, and a rule that holds both ways is simply used both ways ([Tate et al., 2009](https://doi.org/10.1145/1480881.1480915)). A program is then extracted: one node chosen in each class, the cheapest under a cost model of the host. The design of `lib/ir/egraph.js` follows egg ([Willsey et al., 2021](https://doi.org/10.1145/3434304)), at a few hundred lines.

A block of Chapter 4 is more than pure terms. It has regions, tokens and accesses that must not be merged or moved. The e-graph holds a block's pure operations only. Each load becomes a leaf of its own, so no two accesses are ever merged. Stores, bus calls, branches and exits stay in the block, in order, with their tokens and cycles, and `toBlock` puts each chosen value back before its first use, in the region of that use. A value first needed in both arms of an `if` is computed in each. Cranelift's optimizer has the same shape: an e-graph of pure values beside a skeleton of effects. The e-graph works on `w`, after lowering, so that one cost model per host can price its nodes. The price is the bound analysis, which recovers the widths that `g` states as types.

<!-- fig: 05-egraph -->

**Figure 5.1.** The e-graph of one instruction, `INC A`, after saturation, from `lib/ir/egraph.js`. Each box is an e-class; the operations in it compute the same value, and an operand names a class by its box's letter. Constants are written inline rather than drawn as classes. Red marks the operation extracted under the RV32 cost model. FZ could test A against 255 directly, but p, A's new value, is computed anyway, so testing it against zero costs one instruction instead of two. Class r contains `add(r, 0)`, a node whose operand is its own class: e-graphs have cycles.

Each class also carries two facts, kept up to date as classes merge: the upper bound on its value's bits, and its value if it is a constant. A node whose operands are all constants is folded when it is added, by `IR.evalOp`, which runs the operation with `IR.run`; as in `lower`, folding adds no meaning of its own. The guards of the rules read the bound, so a rule like "a mask of 8 ones on a value of at most 8 bits is the value itself" applies wherever any member of a class shows the bound.

Saturation needs limits. Over the corpus, with the hand-written rules and the synthesized ones of §5.3, 125 of the 129 blocks saturate within 8 iterations, with 35 nodes on average and 264 at most. The other four stop after 8 iterations, at 563 and 1,055 nodes; three of them are the same checkerboard block, which all three programs of Chapter 2 contain. Given 12 iterations, one of them grows past 20,000 nodes, as commutativity and the rules that combine constants feed each other. The whole corpus takes about 0.4 seconds.

The cost model gives each node the host instructions it costs. On RV32 an addition costs 1, a constant 0 if it fits a 12-bit immediate field where it is used and 1 or 2 otherwise, an equality with zero 1 and with another value 2, and an unsigned comparison 1. The model is static and approximate: it counts each chosen node once, and it is written beside the tiles of §5.5, not derived from them. Extraction first gives each class the cost of its cheapest node plus its operands. That counts a shared operand once for each use, so a second step searches locally on the block's true total, in which each chosen node counts once, and keeps any change of choice that lowers it. The search improves 33 of the 129 blocks. Figure 5.1's zero flag is one: by itself, `eq(A, 255)` and `eq(p, 0)` cost the same, but p is needed anyway.

Saturation takes the corpus from 4,279 operations to 3,073. Much of that is sharing alone: an e-graph with no rules takes the corpus to 3,699. Greedy rewriting followed by sharing, run twice, reaches 3,186, and saturation with the same hand-written rules 3,090; the synthesized rules of §5.3 do the rest. Over a rewrite-then-share loop, saturation gains about 3 percent on these blocks, from the two-way rules and from making the choice last, with the whole block in view.

> **Try it.** Open [one block, two hosts](lab:sketch?id=05-rewriting/targets&program=crc&block=6&view=lowered%20w) and switch between the views of `crc`'s `DEC B; JR NZ` block. Chapter 4 lowered it to 16 operations; Chapter 5's passes leave 9. Then step through the blocks of `sieve` and compare the two hosts' versions of `w`: where they differ, it is usually in how a class check tests for 0xFFFF.

## 5.3 Rules found by search

The rules of §5.1 were written by someone who looked at the corpus and noticed a pattern. **Rule synthesis** finds rules by search instead. `lib/ir/synth.js` does it in three steps, after Souper, which finds missed optimizations in LLVM's IR this way ([Sasnauskas et al., 2017](https://arxiv.org/abs/1711.04422)).

First it harvests: every pure operation in the corpus, as the hand-written rules leave it, with its operands up to one, two and three operations, with every leaf that is not a constant turned into a variable of the width its value can have (1, 8 or 16 bits). There are 226 distinct expressions. Then, for each one, it enumerates every smaller expression over the same variables and constants, smallest first, and keeps the cheapest that computes the same value. The enumeration is bottom-up and keeps one expression for each behaviour on a set of 40 sample inputs, so it never builds two expressions the samples cannot tell apart; this is observational equivalence, the device that makes enumerative synthesis practical ([Udupa et al., 2013](https://doi.org/10.1145/2491956.2462174)). An expression that matches on the samples is then checked on every input in its variables' ranges. At most 20 bits of variables, so at most 1,048,576 inputs, makes that check a proof.

It finds 22 rules, checked on 462,344 inputs in all, in about 9 seconds. Some are what a person would write after the fact: a comparison of a 16-bit address built from H and L against 0xA000 does not depend on L, because 0xA000 is a multiple of 256. Others say something about the guest. DEC's zero flag is `eq(and(sub(x, 1), 255), 0)`, and synthesis replaces it with `eq(x, 1)`: the counter reaches zero exactly when it was 1.

A synthesized rule is found at the constants the corpus happens to contain. A first round of synthesis, run with fewer hand-written rules, found that last rule six times, at the constants 1, 32, 46, 48, 144 and 200. Those are instances of one law, for any 8-bit x and any k up to 255: `eq(and(sub(x, k), 255), 0)` is `eq(x, k)`. That law is now a hand-written rule, `cp-zero`, with k symbolic and proved by Z3, and so are five others found the same way. The 22 rules are what synthesis finds once those are in place. Two of them are instances of hand-written laws found again, `eq(x, 1)` among them: synthesis harvests the blocks after extraction, and in those blocks extraction had declined the law, because the new counter is needed anyway. Search proposes, a person generalizes, and the prover checks the generalization. The 22 rules are proved by Z3 too, each for every input in its variables' ranges.

Synthesis judges an expression by its own cost, and in a block that can be wrong: DEC's `eq(x, 1)` is cheaper than testing the new counter against zero only if nothing else needs the new counter. In the e-graph a synthesized rule adds an alternative and removes none, and extraction chooses with the block in view. Over the corpus, the synthesized rules lower the RV32 cost model's total from 2,031 to 2,015 instructions, under 1 percent. The hand-written rules had already taken most of what there was.

But extraction chooses by the model, and the model is not the code. With the synthesized rules, the selector of §5.5 writes 6,179 RV32 instructions for the six programs instead of 6,069, 1.8 percent more. The code it writes executes up to 1.1 percent more RV32 instructions, and the WebAssembly code of §5.6 up to 1.6 percent more. In `banks`, a synthesized rule lets extraction test SP − 1, SP − 2 and SP unmasked in the class check after a call's two pushes. Those values then stay live across both calls into the bus, beside their masked forms, and the block saves 7 callee-saved registers instead of 4. The model charges nothing for a register. The measurements of §5.5 and §5.6 use all the rules, so that they measure the pipeline this chapter describes. The remedy is a model that charges a value for living across a call, not fewer rules.

## 5.4 Flags across blocks

The specializer of Chapter 3 deleted flag writes that a later instruction of the same block overwrites. It could not see past the end of a block. `crc`'s inner loop is a block that ends in `JR NC`, followed by blocks that set every flag again before reading any. A **live** flag, at a point, is one that some path from that point reads before writing; **flag liveness** is the analysis that finds them, and a flag written at an exit where it is not live is dead.

It is the textbook backward dataflow problem, over a graph whose nodes are blocks and whose edges are their exits. For a block B and each of its exits e:

$$
\mathit{in}(B) = \mathit{use}(B) \cup \bigcup_{e} \big(\mathit{out}(e) \setminus \mathit{def}(e)\big), \qquad \mathit{out}(e) = \bigcup_{B' \text{ starts at } e\text{'s PC}} \mathit{in}(B')
$$

`use(B)` is the set of flags B reads on entry, its `get`s of FZ, FN, FH and FC, and `def(e)` is the set an exit writes. An exit whose PC is a constant has successors: the blocks that start there, under any bank. One whose PC is computed, by a return or a jump through HL, has none that the analysis can name, so every flag is live there. So is every flag at a PC where no block was specialized, because the code there is not known. Iterating from empty sets reaches the least fixpoint in 2 to 4 rounds.

The analysis sees only the blocks specialized in one run. A PC with no block counts as reading every flag, but a bank never mapped in that run does not: an exit to 0x4005 in `banks` takes the union of the blocks there under the three banks the run mapped. A JIT, which finds blocks as it goes, must keep a block's flags or recompute liveness when a block appears under a new bank. A static translator must find the whole set first, by code discovery (§7.3).

Liveness needs nothing from Chapter 4's dialect `f`. It reads which flag locations an exit writes, which §1.1's split of F keeps apart. Nor does the e-graph: it works on `w`, and finds the same formulas from its rules. Without raising, the corpus saturates to 3,077 operations instead of 3,073.

Interrupts add edges the block graph does not show. A handler can run at any block boundary where IME is set, and a handler's `PUSH AF` reads every flag. IME starts clear; `EI` sets it, and so does `RETI`, which returns from a handler. A program that never executes either has no such edges. One that does is treated as if every flag were live at every exit. The instructions are looked for in the specialized blocks, so an `EI` that only the stepper runs, in RAM say, would be missed; none of the six programs has one.

| Flag writes at exits | `sieve` | `crc` | `banks` | `still` | `wave` | `split` |
|---|---|---|---|---|---|---|
| written | 104 | 42 | 90 | 103 | 111 | 118 |
| dead | 84 | 38 | 54 | 0 | 0 | 0 |

In the three programs of Chapter 3, 176 of the 236 flag writes that survived the specializer are dead. The three of Chapter 2 run with interrupts enabled, and keep all of theirs. Their handlers push AF and pop it back unchanged, so a stale value in a dead flag would be seen only as a byte on the stack below SP. Whether an engine may leave that byte different from the guest's is a question about the simulation relation.

Pruning already changes that relation. With dead flags left stale, the engine's state at a block exit no longer equals the guest's: the relation R of §1.5 holds on every location except the flags dead at that exit. Chapter 6 (§6.6) states it for translated code and returns to the byte on the stack. The checks compare what can be observed: the timed traces, the results and the pictures, and the state at the end, where every flag is live.

`pruneFlags` removes the dead writes from each exit, and dead-code elimination then removes what computed them. Saturation and extraction run once more, since a value that was shared with a dead flag may no longer be. The result is checked by running all six programs in the machine with every block replaced by its pruned version: the timed traces, the results and the pictures are those of stepping.

## 5.5 Selecting instructions

A translator that runs while the guest program runs cannot call clang. This section builds a selector of the book's own; Chapter 6 finds another way around clang. Clang is the yardstick.

**Instruction selection** chooses host instructions for each operation of the IR. Done by **tiling**, it covers the IR's trees with tiles, each a pattern of operations paired with the instructions that compute it ([Aho, Ganapathi and Tjiang, 1989](https://doi.org/10.1145/69558.75700)). A tile here is a rewrite rule whose right side is in the host's language. `lib/host/rv32sel.js` lists 23 of them, in the order it tries them, larger before smaller. The first that matches wins, the way maximal munch covers a tree, rather than the optimal cover Aho, Ganapathi and Tjiang compute by dynamic programming. Extraction's result is a DAG, and a value used twice is computed once, into a register:

```js
  { name: 'seqz', w: ['eq', '?x', ['const', 0]], rv: [['seqz', 'd', 'x']] },
  { name: 'eqi', w: ['eq', '?x', ['imm', 'k']], rv: [['xori', 't', 'x', 'k'], ['seqz', 'd', 't']] },
  { name: 'eq', w: ['eq', '?x', '?y'], rv: [['xor', 't', 'x', 'y'], ['seqz', 'd', 't']] },
```

`['imm', 'k']` matches a constant that fits a 12-bit immediate field, which RV32 sign-extends; d is the result's register, x and y the operands', t a scratch register. Five tiles cover the condition of an `if` and branch on it, so that `if (eq(x, y))` becomes one `bne` to the else arm and the comparison is never computed as a value. Like the rules, every tile is proved by the chapter's check before the book uses it. `proveTiles` defines the RV32 instructions the tiles use, from the ISA manual, as Z3 terms, and checks each tile in 85 queries. A tile that matched an immediate up to 4,095, forgetting that `andi` sign-extends it, fails with the counterexample k = 2,048.

Registers are allocated by **linear scan**: the block's operations are put in a line, each value's interval runs from its definition to its last use, and the intervals are given registers in order of their start, each register returning to the pool when its interval ends ([Poletto and Sarkar, 1999](https://doi.org/10.1145/330249.330250)). A tree of regions in a line is a little conservative: a value defined before an `if` and used only in its second arm stays live through the first. A value live across a call into the runtime's bus goes in a callee-saved register, any other in a caller-saved one, and one that finds no register goes to a stack slot. After saturation no block of the six programs needs a slot, and the largest uses 9 callee-saved registers; without saturation one block of `sieve` spills once. The code runs for `sieve`, `crc` and `banks`, where the check compares each program's result and its total M-cycles. For the three programs of Chapter 2 it is selected and counted but not run; the WebAssembly code of §5.6 runs for all six, with timed traces compared.

`crc`'s `DEC B; JR NZ` block, which Chapter 4 lowered to 16 operations of `w` and emitted as C (§4.4), becomes:

```
blk_016D:
  lbu t0, 1(a0)
  addi t1, t0, -1
  andi t0, t1, 255
  beqz t0, .Lblk_016D_0
  sb t0, 1(a0)
  li t5, 351
  sh t5, 20(a0)
  li a0, 4
  ret
.Lblk_016D_0:
  sb t0, 1(a0)
  li t5, 368
  sh t5, 20(a0)
  li a0, 3
  ret
```

The three flags DEC writes are gone: every block that can follow this one sets them before reading them. The branch tests B's new value against zero directly, through the `beqz` tile.

<!-- fig: 05-cost -->

**Figure 5.2.** Host instructions per M-cycle on RV32IM for the block engines of Chapters 3 to 5, from `tools/host/tiers.js`. Grey bars compile C with clang at `-O2`; red bars are the book's selector.

| RV32 instructions per M-cycle | `sieve` | `crc` | `banks` |
|---|---|---|---|
| residual `sem` as C (Chapter 3) | 10.17 | 7.56 | 11.73 |
| `w` as C (Chapter 4) | 10.38 | 7.61 | 12.03 |
| `w`, saturated, as C | 9.80 | 7.53 | 11.92 |
| `w`, dead flags removed, as C | 9.68 | 6.90 | 10.88 |
| `w`, both, as C | 9.29 | 6.87 | 10.73 |
| `w`, both, as C calling the bus | 10.39 | 6.93 | 11.59 |
| `w`, dead flags removed, own selector | 13.68 | 6.93 | 13.04 |
| `w`, both, own selector | 10.74 | 6.67 | 11.87 |

For clang, saturation is worth 1 to 6 percent over Chapter 4's C, because clang already performs most of the same simplifications. On `sieve` and `crc` it brings the stack's code below Chapter 3's; on `banks`, not quite. Removing dead flags is worth 7 to 10 percent, because clang cannot do it: a store to the state structure is visible to whoever reads the structure next, and clang does not know that the next reader is another block that will overwrite the flag. Together they make the C from `w` 10 to 11 percent cheaper than Chapter 4's.

For the book's own selector, saturation matters much more. Given dead-flag removal, it is worth 4 to 21 percent with the selector and 0.4 to 4 percent with clang, because the selector has no optimizer of its own. The e-graph is its optimizer. Against clang compiling the same `w` with the same calls into the runtime's bus, the selector is 2 to 3 percent slower on `banks` and `sieve` and 4 percent faster on `crc`. These totals include the dispatch loop every engine shares, 3.5 to 5.8 instructions per M-cycle. Outside it, the selector is about 5 percent dearer than clang on `sieve` and `banks` and 10.5 percent cheaper on `crc`.

With the bus functions inline, clang's code costs 9.29 and 10.73 on `sieve` and `banks`, and the selector's costs 16 and 11 percent more. Inlining helps clang because a class check repeats the bus handler's own range tests on the same address; with the handler inline, clang computes them once. `w` hides the handler behind a call, so the e-graph cannot. Clang also turns a chain of tests joined by `or` into branches that leave early, and merges the stores two exits share: changes to the block's control flow, which a tree tiler does not make.

> **Careful.** Z3 proves each rule and each tile on its own, under the precondition its proof states, against definitions of the instructions written for the purpose. The rest is held by tests and by running. The guards are tested against the rules' meaning, and the bounds they read are proved. Extraction, the rebuilding of a block, liveness, `pruneFlags`, the register allocator and the encoders have no proof. Each saturated block is compared with the specializer's residual program by Chapter 4's `blockCheck`, and the six programs run in the machine with pruned blocks, and in WebAssembly. The RV32 and WebAssembly instruction definitions are not compared with the interpreter and the engine that run the code.

## 5.6 A second host

**Retargeting** is moving a translator to a new host. Here it costs a selector of its own: 13 tiles, a cost model, the code that turns a tiled block into stack code with locals, and a binary encoder. The IR, the rules, the e-graph and the liveness pass do not change, and no new dialect is needed. `lib/host/wasm.js` retargets `w` to WebAssembly ([WebAssembly Core Specification 1.0](https://www.w3.org/TR/wasm-core-1/)).

WebAssembly is a stack machine, so a tile pushes its operands' code and then its own instructions: `add` is `x`, `y`, `i32.add`, and the test of a branch is its operand followed by `if`. A value used more than once, and every load from the bus, is kept in a local. So is every read of the CPU's state, because an exit's stores would otherwise change what a later operand reads. There are 13 tiles, proved like RV32's against a definition of the instructions as operations on the stack, in 75 queries. A tile that swaps `select`'s operands fails at once.

The cost model changes too. WebAssembly has no immediate fields, so every constant costs one `i32.const` where it is used, and a comparison with zero costs nothing beyond `i32.eqz`, or nothing at all as a branch's test. Extraction with this model chooses differently from RV32's in 37 of the 129 blocks. Most often it tests a value for equality with a constant, as in the class check's test for 0xFFFF, where RV32's model prefers an unsigned comparison followed by an exclusive or. On RV32, a constant too wide for an immediate field costs an extra instruction to load, and an equality two more; in WebAssembly every constant costs one push and every test one instruction.

`moduleOf` writes the binary itself: the type, import, function, global, export and code sections, with their LEB128 integers, about 60 lines. The module imports its memory and the two bus functions, and the machine of Chapter 2 runs it: its work RAM and high RAM are placed inside the module's memory, and each block's function replaces the block's residual program. For all six programs the timed traces, the results and the pictures are those of stepping.

The selector counts what it runs. Each straight-line stretch of a function starts by adding its own length to a global, so the count of WebAssembly instructions executed is exact; the counting itself is left out of it. Here is the `DEC B` block again:

```
(func (param $st i32) (result i32) (local 2 i32)
  ;; count += 11
  local.get $st
  i32.load8_u offset=1
  local.set 1
  local.get 1
  i32.const 1
  i32.sub
  i32.const 255
  i32.and
  local.set 2
  local.get 2
  if
    ;; count += 8
    local.get $st
    local.get 2
    i32.store8 offset=1
    local.get $st
    i32.const 351
    i32.store16 offset=20
    i32.const 4
    return
  else
    ;; count += 8
    local.get $st
    local.get 2
    i32.store8 offset=1
    local.get $st
    i32.const 368
    i32.store16 offset=20
    i32.const 3
    return
  end
  unreachable
)
```

| WebAssembly instructions per M-cycle in blocks | `sieve` | `crc` | `banks` | `still` | `wave` | `split` |
|---|---|---|---|---|---|---|
| extracted with Wasm's costs | 6.98 | 4.47 | 6.98 | 7.34 | 7.76 | 7.29 |
| extracted with RV32's costs | 7.09 | 4.47 | 6.99 | 7.46 | 7.86 | 7.42 |

The host's own cost model saves 0 to 1.7 percent. These counts are of WebAssembly instructions, not a cost. Between 33 and 40 percent of the instructions the selector writes are `local.get` and `local.set`, which the cost model does not charge and a WebAssembly engine mostly removes. They are not RV32 instructions either, and a WebAssembly engine compiles each one into some number of its own host's. They are not comparable with Figure 5.2's.

The selector's code is not compact. For the three programs of Chapter 3, clang compiling the same blocks' C to WebAssembly at `-O2` writes 607, 238 and 958 instructions; the selector writes 1,007, 421 and 1,345. Part of the difference is local traffic, 381 of `sieve`'s 1,007; part is clang's changes to control flow, merged stores and shared exits; and part is the copies of computations that extraction places in both arms of an `if`. Copies in both arms cost nothing at run time, since only one arm runs, but they cost space. This chapter does not count clang's WebAssembly as it runs: doing that needs a pass that inserts the counting into a module someone else wrote.

## 5.7 Toward a reusable API

- `RULES` and `proveRules(rules)` in `lib/ir/rewrite.js`: rewrite rules over `w` as data, and their proof by Z3. `rewriteBlock(block)` applies them greedily.
- `fromBlock(block)`, `saturate(eg, rules, limits)`, `extract(eg, cost)` and `toBlock(eg, block, best)` in `lib/ir/egraph.js`, and `optimize(block, { rules, cost })` for all four; `RV32` and `WASM` are cost models.
- `harvest(blocks)`, `synthesize({ term, widths })` and `synthRules(blocks)` in `lib/ir/synth.js`; the rules the book uses are in `synth-rules.js`, written by `tools/synth-rules.js`.
- `flagLiveness(blocks, { interrupts })` and `pruneFlags` in `lib/ir/liveness.js`; `optimizeProgram(blocks)` in `lib/ir/opt.js` runs saturation, liveness and saturation again for every block of a program.
- `selectBlock(w, name)`, `TILES` and `proveTiles()` in `lib/host/rv32sel.js`: RV32 assembly, by tiling and linear scan.
- `moduleOf([[name, w], …])`, `instantiate(bytes, machine)`, `show(w)`, `TILES` and `proveTiles()` in `lib/host/wasm.js`: WebAssembly, run inside the machine.
- `new Machine(rom, { engine: 'blocks', compile })` runs each block through `compile(block, key)`; `node tools/host/wasm-run.js` writes `checks/out/wasm.json`.

## Key points

- A rewrite rule is a pair of patterns with a guard; each of the 32 hand-written rules is proved by Z3 for all 32-bit inputs its precondition admits, in 273 queries, and each guard is tested against the rule's meaning.
- Greedy rewriting must order and orient its rules. An e-graph applies every rule at every match, the two-way rules in both directions, and lets extraction choose last, with the host's costs and the whole block in view. It takes the corpus from 4,279 operations to 3,073; sharing alone gives half of that, and greedy rewriting with sharing comes within 3 percent.
- Rule synthesis harvests small expressions, enumerates smaller equals and checks them on every input; it found 22 more rules, and instances of six general laws that a person then wrote and Z3 proved. The 22 lower the cost model's total by 0.8 percent and make the selected code 1.8 percent larger: the model does not see registers.
- Flag liveness across blocks finds 176 of 236 flag writes dead in the programs that keep interrupts off; a program that can be interrupted at any boundary keeps them all.
- Tiles are rewrite rules into the host's language, proved against a definition of its instructions. With linear scan, 23 RV32 tiles come within 2 to 4 percent of clang when clang also calls the bus; with the bus inline, the selector's code costs 11 to 16 percent more than clang's on `sieve` and `banks`.
- Retargeting to WebAssembly costs a selector: 13 tiles, a cost model, stack code and a binary encoder. The IR, rules, e-graph and liveness are unchanged, and all six programs run exactly.

## Further reading

- Max Willsey et al., "[egg: Fast and Extensible Equality Saturation](https://doi.org/10.1145/3434304)", POPL 2021: e-graphs with rebuilding and e-class analyses, the design followed here.
- Ross Tate, Michael Stepp, Zachary Tatlock and Sorin Lerner, "[Equality Saturation: A New Approach to Optimization](https://doi.org/10.1145/1480881.1480915)", POPL 2009: optimization as saturation and extraction.
- Chandrakana Nandi et al., "[Rewrite Rule Inference Using Equality Saturation](https://doi.org/10.1145/3485496)", OOPSLA 2021: Ruler, which synthesizes whole rule sets and keeps them small.
- Raimondas Sasnauskas et al., "[Souper: A Synthesizing Superoptimizer](https://arxiv.org/abs/1711.04422)", 2017: synthesis of cheaper equivalents for expressions harvested from a compiler's IR.
- Alfred V. Aho, Mahadevan Ganapathi and Steven W. K. Tjiang, "[Code Generation Using Tree Matching and Dynamic Programming](https://doi.org/10.1145/69558.75700)", TOPLAS 1989: tiling with tree patterns.
- Massimiliano Poletto and Vivek Sarkar, "[Linear Scan Register Allocation](https://doi.org/10.1145/330249.330250)", TOPLAS 1999.
