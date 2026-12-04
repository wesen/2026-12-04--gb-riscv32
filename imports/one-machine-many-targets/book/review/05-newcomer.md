# Newcomer review: Chapter 5, Rewriting

Reader profile: has written compilers (SSA, lattice dataflow, liveness, dominance, register allocation, instruction selection, peepholes, interpreters). Knows nothing about emulation, the Game Boy, binary translation, partial evaluation, abstract interpretation, e-graphs, equality saturation, program synthesis, MLIR or hardware description beyond what the Preface and Chapters 1 to 4 teach. Cares about IR design, and about whether a claim of proof or measurement says exactly what is and is not established.

Files read, in order: `review/04-newcomer.md` (for depth and tone). Then `chapters/00-preface.md`, `01-specifying.md`, `02-time.md` and `03-binding.md`, skimmed for definitions and promises, with their Key points read closely; `04-ir.md` read closely; and `review/01-notes.md` to `04-notes.md`. Then `harness/glossary.js`, and `chapters/05-rewriting.md` from first line to last. I rendered the figures once with `node harness/figpng.js 05` and viewed `05-egraph.png` and `05-cost.png` at their markers.

I opened code only to compare it with the prose: `lib/ir/rewrite.js`, `egraph.js`, `synth.js` (with `synth-rules.js` and `tools/synth-rules.js`), `liveness.js`, `opt.js`, `lib/host/rv32sel.js`, `lib/host/wasm.js`, `tools/host/tiers.js` with `checks/out/tiers.json`, `tools/host/wasm-run.js` with `checks/out/wasm.json`, and `checks/05-rewriting.js`. Four claims sent me further:
- `sketches/05-rewriting/targets.js`: the Try it's block index.
- `lib/ir/corpus.js` and `pipeline` in `lib/ir/passes.js`: what the corpus is, and how to run the stack without `raiseFlags`.
- `lib/ir/emitc.js` and `run`/`count` in `lib/ir/ir.js`: what "calling the bus" means in the C, and what an "operation" counts.
- `lib/ir/validate.js`: whether Chapter 4's `blockCheck` is used here (it is not).

I ran `node checks/05-rewriting.js` (it passes, in 25 s including Z3 and clang; note that it reruns `tools/host/wasm-run.js`, which rewrites `checks/out/wasm.json` with the same values) and `node harness/check.js chapters/05-rewriting.md` (0 errors, 0 warnings). I also ran read-only `node -e` one-liners:
- the corpus through greedy rewriting, greedy rewriting followed by sharing, and the e-graph with no rules, with the hand-written rules with and without commutativity, and with all rules;
- the stack with `raiseFlags` left out;
- the RV32 selector's static instruction counts, and the WebAssembly instructions executed in the machine, with and without the 22 synthesized rules;
- one `banks` block selected both ways, by opcode;
- `and-mask`'s guard made one bit too generous, in memory, against `proveRules` and against the chapter's block check;
- saturation sizes and time, and which blocks hit the limit;
- liveness successors by bank, and where `EI`/`RETI` are looked for;
- the largest callee-saved count and the bus accesses per program;
- the share of `local.get`/`local.set` in the WebAssembly selector's output;
- `sieve`'s block at 0x015A compiled by clang for RV32IM with the bus inline and called, through stdin with assembly to stdout.

I wrote no files except this report and the figure PNGs.

Counts: **3 high, 7 medium, 14 low** (the ten most useful low items are listed; the other four are in the term inventory and "Across the chapter boundary").

Numbers I checked and found consistent:
- 32 rules = 27 + 5 commutativity rules, 3 of them two-way. 273 queries = 7 rules × 31 mask widths + `shr-and`'s 32 shift amounts + 24 rules with one query each.
- The six laws generalized from synthesis are in `RULES` by name: `ltu-zero`, `snez`, `cp-zero`, `mask-in-add`, `mask-in-sub`, `xor-xor`.
- Greedy rewriting: 4,279 → 3,970 operations, at most 5 rounds.
- Saturation: 125 of 129 saturate; the four others stop at 8 iterations, well under the 4,000-node limit. 63 nodes on average, 1,055 at most. 0.46 s for the corpus on my run, so "about 0.4 seconds" holds.
- Extraction's local search improves 33 blocks. The model total drops from 2,031 to 2,015 with the synthesized rules, 0.8 percent. 3,073 operations after saturation.
- The DEC block: 16 operations lowered, 9 after. The sketch's `block=6` is 0x016D, because `crc`'s blocks sorted by address are 0x0100, 0x0101, 0x0151, 0x015A, 0x015F, 0x0165, 0x016D, ….
- `crc`'s block at 0x015A is `LD A, [HL+]` and six more instructions. Its lowered `w` builds `{H, L}` twice (`%41`/`%42` and `%44`/`%45`), adds 1, masks with 0xFFFF and shifts right by 8 for H, as §5.1 says.
- Synthesis: 226 expressions, 22 rules. 462,344 = 7 × 65,536 + 10 × 256 + 2 × 512 + 4 + 2 + 2. The first round's constants 1, 32, 46, 48, 144 and 200 are reproduced by the check.
- Liveness: 84 + 38 + 54 = 176 and 104 + 42 + 90 = 236; 2 to 4 rounds. These are static counts of writes at exits.
- Tiles: 23 = 18 + 5 branch tiles; 85 queries = 2 shift tiles × 32 + 21. The `andi` counterexample is k = 2,048.
- No spill and at most 9 callee-saved registers for the blocks of `optimizeProgram`.
- The RV32 listing:
  - 351 = 0x15F and 368 = 0x170, and the returns 4 and 3 match Chapter 4's exits.
  - B at offset 1 and PC at offset 20 match `St`, whose layout the check compares with clang's `offsetof`.
- The WebAssembly listing: `count += 11` and `count += 8` match the instructions of each stretch.
- Figure 5.2's bars equal the table. The percentages:
  - saturation 5.6, 1.1, 0.9;
  - dead flags 6.7, 9.3, 9.6;
  - both 10.5, 9.7, 10.8;
  - the selector's saturation 21.5, 3.8, 9.0;
  - selector against clang calling the bus +3.4, −3.8, +2.4.
- The WebAssembly table matches `wasm.json`. Savings from raw counts: 1.60, 0.00, 0.08, 1.69, 1.16, 1.67 percent, so "0 to 1.7". 37 blocks differ between the two extractions. Static counts are 607/238/958 against 1,007/421/1,345. 13 tiles, 75 queries = 2 × 32 + 11.
- The first two rows of the RV32 table are Chapter 3's 10.2, 7.6, 11.7 and Chapter 4's 10.4, 7.6, 12.0, to two decimals.
- Every number the chapter states is asserted by `checks/05-rewriting.js`, and the two plain listings and the two `js` listings are compared verbatim.

The numbers and claims that disagree with the code or with measurements I could make are in H2, H3, M1, M2, M6, M7, L1, L2, L3 and L4.

---

## High

### H1. "Proved" covers each rule and tile on its own; what decides when a rule may fire, and four more written meanings of `w`, are unproved, and the block check is the weak one Chapter 4 replaced
- **Location:** §5.1: "Every rule is proved before any pass uses it." Key point 1: "proved by Z3 for all 32-bit inputs the guard admits".
- **Category:** confusing or contradictory; unexplained figure or code.
- **Severity:** high.
- **What I did not understand:** After §5.1, §5.3 and §5.5 I believed every step from lowered `w` to host code rested on a proof, except linear scan. Chapter 4's revision had just taught me to expect a precise account of what is exhaustive, what is proved and what is only run, ending in a Careful box. Chapter 5 has no Careful box, and the code shows seven gaps.
  1. **The guard the optimizer runs is not the precondition Z3 proves.** Each rule has a JavaScript `guard` and, separately, a Z3 string `pre` in its `proof` field. The comment in `rewrite.js` states the obligation: "A guard that admits a constant must admit it only where some instance covers it." Nothing checks it. By my reading the two agree for all 32 rules, but I tested the gap:
     - I made `and-mask`'s guard admit a value one bit wider than its mask, in memory, and left its proof alone. `proveRules` still reports 31 of 31 instances proved.
     - The optimizer then changes the output of 45 of the 129 blocks.
     - The chapter's block check flags 22 of them. So the check as a whole would fail, but the proof did not.

     The check's own demonstration ("With its guard on l removed …") edits the Z3 precondition, not the guard. It shows that the proof needs the precondition, not that the optimizer enforces it.
  2. **The bound analysis every guard reads is new, and nothing checks it.** `bitsOf` in `rewrite.js` is a second bound analysis, beside `lower`'s. Chapter 4's revision validates `lower`'s claims per rule instance. `bitsOf` serves the greedy rewriter, the e-graph's class facts and synthesis, and no check, proof or test covers it. It looks sound to me (sum: larger plus one; `and`: the smaller; `shr`: minus k, at least 1), but the soundness of every guarded rule rests on it. Each transfer function is one Z3 query.
  3. **The e-graph folds constants with its own table.** `FOLD` in `egraph.js` (with its own `shl`/`shr`) is a separately written meaning of `w`. Chapter 4's revision removed exactly that from `lower`: "folding adds no meaning of its own". Rule right sides also compute constants with `constOf` in JavaScript, while Z3 proves them with `z3Of`'s encoding. The two agree by inspection only.
  4. **The synthesized rules are checked by a fourth evaluator, and never by Z3.** `evalTerm` in `synth.js` enumerates them. The check re-verifies them with the same `evalTerm`. `proveRules` would take them unchanged, with `pre` = each variable below 2^w. Chapter 1's Careful box, "Two implementations agreeing proves they agree", applies here with only one implementation.
  5. **The instruction definitions the tiles are proved against are not compared with what runs or counts.** `RV_SEM` in `rv32sel.js` and the stack model in `wasm.js` are written "from the ISA manual". The RV32 interpreter that produces every count in the book (`tools/host/rv32-interp.js`) is not checked against them, nor is Node's WebAssembly engine.
  6. **What holds extraction, `toBlock`, `pruneFlags` and the second saturation is a weak check.** §5.2's check runs each optimized block against its lowered block from 100 uniformly random states, with a memory that answers every read with the next of eight random bytes, whatever the address. That is the check Chapter 4's review criticized and Chapter 4's revision replaced with `blockCheck` (half boundary states, a memory that remembers stores). Chapter 5 does not use `blockCheck`. In the experiment above, boundary values mixed in catch 43 of the 45 blocks instead of 22. The pruned and re-saturated blocks are checked only by the six program replays.
  7. **Register allocation, scratch registers, branches and callee-saved saves** are not in any tile proof. See M7 for how little of the selector's output runs.

  So "proved" means each rule or tile, under its stated precondition, against hand-written semantics. That is valuable, but it is less than the chapter's wording, and the text never says where proof stops.
- **Smallest fix:**
  - In the code:
    - have `proveRules` also sample each guard on bound and constant values and assert that guard ⇒ precondition, or generate the precondition from the guard;
    - prove each case of `bitsOf` with Z3;
    - fold with `IR.run`, as `lower` now does;
    - give each synthesized rule a `proof` (`pre`: every variable below 2^w) and run them through `proveRules`;
    - run each instruction of `RV_SEM` against `rv32-interp.js` on random inputs;
    - use `blockCheck` in §5.2's check.
  - In §5.5, add a Careful box: "Z3 proves each rule and each tile on its own, under the precondition its proof states, against definitions of the instructions written for that purpose. It does not prove that a rule's guard implies that precondition, that the bound analysis the guards read is sound, or the e-graph's folding, extraction and rebuilding of the block. The synthesized rules are checked by enumeration, with their own evaluator. Liveness, `pruneFlags`, the register allocator and the encoders have no rules. All of these are held by running: 100 random states per block, the six programs in the machine, and three programs on RV32."

### H2. The cost model is the only judge in §5.2 and §5.3; it does not predict what either selector emits, and the synthesized rules make both hosts' code worse
- **Location:** §5.3: "In the e-graph that costs nothing to get wrong." Also "lower the RV32 cost model's total from 2,031 to 2,015".
- **Category:** confusing or contradictory; number noise.
- **Severity:** high.
- **What I did not understand:** §5.3 concludes that the synthesized rules help a little (16 model instructions out of 2,031) and cannot hurt, "A synthesized rule adds an alternative and removes none". That verdict rests entirely on the static RV32 cost model. I measured what the selectors actually produce, with all rules against the hand-written rules only, everything else equal (`optimizeProgram`, liveness included):
  - **RV32 selector, static instructions:** 6,069 → 6,179 over the six programs (+1.8 percent), worse on five of six. `banks` grows from 898 to 932 (+3.8 percent). Its three CALL blocks (0x015E, 0x0166, 0x016E) grow from 121 to 131–133 instructions. The synthesized rules let extraction test `SP − 1`, `SP − 2` and `SP` itself, unmasked, in the class check after the two pushes, so those values stay live across both bus calls beside their masked forms. The block then needs 7 callee-saved registers instead of 4, saved once and restored on each of three exits. The model charges nothing for any of that.
  - **WebAssembly, instructions executed in the machine:** worse on five of six:

    | Program | change |
    |---|---|
    | `sieve` | +1.6 percent |
    | `wave` | +1.5 percent |
    | `still` | +1.1 percent |
    | `split` | +1.1 percent |
    | `banks` | +0.2 percent |
    | `crc` | 1 instruction fewer |

    This loss is as large as the 0 to 1.7 percent that §5.6 credits to WebAssembly's own cost model.
  - **RV32 executed instructions:** not measured at all. No `tiers.js` engine leaves the synthesized rules out.

  Reading `egraph.js` against `rv32sel.js`, the model and the tiles disagree in systematic ways:
  - `sub(x, 1)` is charged 2 (the constant is not "free" for `sub`), while the `subi` tile emits one `addi`;
  - a comparison that only feeds a branch is charged 1 or 2, while the branch tile emits one `bne`/`bgeu`;
  - the copies `toBlock` places in both arms of an `if` are not charged;
  - register pressure and callee-saved saves are not charged;
  - WebAssembly's model charges nothing for `local.get`/`local.set`, which are 38 to 40 percent of what its selector emits (381 of 1,007 for `sieve`).

  The other yardstick, "4,279 operations to 3,073", counts constants (1,488 of the 4,279 lowered operations) and copies. Saturation raises the count in 18 blocks, by 60 operations in all, and `crc`'s nine blocks go from 148 to 156 while their cost falls. I finished §5.2 and §5.3 not knowing which of three metrics (operations, model cost, RV32 instructions executed) predicts which.
- **Smallest fix:**
  - Measure the synthesized rules on what runs: add a `tiers.js` engine with `RULES` only, and report RV32 executed instructions, the selectors' static counts and WebAssembly executed instructions. If they do not pay, take them out of `ALL_RULES` and say so; §5.3's method still stands as a way to find laws like `cp-zero`.
  - Replace "In the e-graph that costs nothing to get wrong …" with: "In the e-graph a synthesized rule adds an alternative and removes none, so extraction chooses with the block in view. But extraction chooses by a cost model, not by the code the selector writes. The model does not see register pressure across bus calls, the copies placed in both arms of an `if`, or which comparisons a branch absorbs, and on these programs the synthesized rules make the selected code slightly larger."
  - After the cost model paragraph in §5.2: "The model is static and approximate: it counts each chosen node once, and it is not derived from the tiles of §5.5."

### H3. Dialect `f` plays no part in Chapter 5, though Chapter 4 justified it by what Chapter 5 would do
- **Location:** Chapter 4 §4.3: "Chapter 5 uses that statement twice: to delete flags that no block reads". In Chapter 5: nowhere (§5.2, §5.4).
- **Category:** cross-chapter; missing motivation.
- **Severity:** high.
- **What I did not understand:** Chapter 4 built a whole dialect, records and projections, and when it found that raising changes no RV32 instruction, deferred the payoff: "what it buys there is what Chapter 5 does with it". Chapter 4 also promised two uses: deleting flags no block reads, and choosing the cheapest way to compute each flag. I read Chapter 5 looking for both.
  - **Liveness** (§5.4) reads which flag locations each exit writes, and the `get`s of flags. It needs Chapter 1's split of F into four locations, which Chapter 1 promised "Chapter 5 depends on". It needs nothing from `f`.
  - **The e-graph** works on `w`, after records are lowered. The flag choices it shows (Figure 5.1: INC's zero flag as `eq(p, 0)`, its half carry as `shr(r, 4)`) come from rules over `w`.
  - **The words** "record", "projection", "raise" and "`f`" do not occur in the chapter.

  I ran the stack with `raiseFlags` left out (`lift`, then `lower`). The corpus lowers to 4,234 operations instead of 4,279. Saturation with all rules gives 3,077 operations at a model cost of 2,021, against 3,073 and 2,015 with raising. That is 6 model instructions in 2,015. As an IR designer I now cannot tell why `f` exists in this book, which is about IR design.
- **Smallest fix:** Either use it or retract the promise.
  - **Use it:** let the e-graph see `f.add8`/`f.sub8` and their projections as nodes, with per-host rules for each projection, so that extraction really chooses each flag's formula. That is Chapter 4's second promised use.
  - **Retract it:** in §5.4, after the equations, add: "Liveness needs nothing from dialect `f`: it reads which flag locations an exit writes, which §1.1's split keeps separate. Nor does the e-graph, which works on `w` and finds the same formulas from its rules; without raising, the corpus saturates to 3,077 operations instead of 3,073." In Chapter 4, §4.3 and §4.4, replace the promise: "On RV32 raising buys nothing measurable, here or in Chapter 5. Records pay on a host whose flags register keeps the same carries, which this book does not build."

---

## Medium

### M1. Greedy rewriting is compared without sharing; with sharing it comes within 3 percent of saturation
- **Location:** §5.2: "The difference from greedy rewriting is not mainly in the rules." §5.1: "it cannot use commutativity at all, because it would never stop."
- **Category:** missing motivation; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** A compiler writer's alternative to an e-graph is a greedy combiner followed by value numbering, iterated (InstCombine and GVN). `rewriteBlock` does no value numbering, so 3,970 against 3,073 mixes two things: what the e-graph adds, and plain sharing. I separated them over the corpus:

  | Pipeline | operations | model cost |
  |---|---|---|
  | lowered | 4,279 | 2,541 |
  | e-graph with no rules (sharing and folding only) | 3,699 | |
  | greedy | 3,970 | 2,343 |
  | greedy, then sharing | 3,365 | 2,343 |
  | greedy, sharing, greedy, sharing | 3,186 | 2,087 |
  | e-graph, hand-written rules without commutativity | 3,096 | 2,042 |
  | e-graph, hand-written rules | 3,090 | 2,031 |
  | e-graph, all rules | 3,073 | 2,015 |

  The model cost is computed on an e-graph, which shares as it is built, so a row's cost is the same with or without the sharing step.

  So sharing alone gives about half of the reduction. A conventional rewrite-then-share loop with the same rules gets within 3 percent of saturation, in operations and in model cost. Commutativity is worth 6 operations, because `lower` already puts constants second, which is the canonical order a greedy rewriter would use. The paragraph names sharing first, which is right, but its numbers make the e-graph look far ahead of the alternative I would actually build. Key point 2 also says the e-graph applies "every rule in every direction". Only the 3 two-way rules and the 5 commutativity rules are applied both ways.
- **Smallest fix:**
  - In §5.2, after "to 3,073": "Much of that is sharing alone: an e-graph with no rules takes the corpus to 3,699. A greedy rewriter followed by value numbering, run twice, reaches 3,186. Saturation with the same rules reaches 3,090. On these blocks, what saturation adds over that loop is about 3 percent, mostly from the two-way rules and from choosing last."
  - In §5.1, replace the commutativity clause: "it must put commutative operands in a canonical order, as `lower` already does, rather than try both."
  - In Key point 2: "applies every rule at every match, and the two-way rules in both directions".

### M2. The comparison with clang: the Key point uses the handicapped baseline, the totals dilute the difference, and the saturation percentages use different baselines
- **Location:** Key points: "come within 2 to 4 percent of clang on the same code". §5.5: "Clang's main advantage is elsewhere".
- **Category:** confusing or contradictory; number noise.
- **Severity:** medium.
- **What I did not understand:** Three things made me unsure what Figure 5.2 establishes.
  1. **"The same code" means clang forbidden to inline the bus.** With the bus inline, as in every other grey bar, clang's code costs 9.29 and 10.73 on `sieve` and `banks`. The selector is then 15.6 and 10.6 percent dearer, and 2.9 percent cheaper on `crc`. The body discloses this; the Key point does not.

     I looked for the reason, and it bears on the IR. In `sieve`'s block at 0x015A, the class check after the store through HL repeats the bus handler's own range tests on the same address. With `wr` inline, clang computes `HL − 0xFE00` and its neighbours once and uses them for both. The selector cannot see into `bus_wr`, and `w` has no way to say what the bus handler tests. Lowering the bus access's region test into `w` would let the e-graph share it, and would make the comparison like with like in the other direction.
  2. **The totals include the same dispatch loop for every engine**: 3.5, 4.4 and 5.8 instructions per M-cycle (`loop` in `tiers.json`). Outside the loop (`body`, which also holds the bus functions), the selector compares as follows:

     | Program | against clang calling the bus | against clang with the bus inline |
     |---|---|---|
     | `sieve` | 5.1 percent dearer | 25 percent dearer |
     | `banks` | 4.8 percent dearer | 23 percent dearer |
     | `crc` | 10.5 percent cheaper | 8.4 percent cheaper |

     "2 to 4 percent" is a property of the whole engine, not of the selector.
  3. **"Saturation matters much more" compares different baselines.** For clang, saturation is measured without liveness (`ir` → `ir-eg`: 6, 1, 1 percent). For the selector, it is measured with liveness (`ir-sel-raw` → `ir-sel`: 21, 4, 9). With liveness for both, clang gains 4.0, 0.4 and 1.4 percent. The conclusion survives, but the two ranges are not comparable as printed.

  Separately, "merges the stores two exits share" and "a sequence of branches that leaves early" are changes to the block's control flow, not tiles. A tree tiler cannot have them, whatever its tile set.
- **Smallest fix:**
  - Key point: "With linear scan, 23 RV32 tiles come within 2 to 4 percent of clang when clang also calls the bus; with the bus inline, the selector's code costs 11 to 16 percent more than clang's on `sieve` and `banks`."
  - In §5.5, after the selector paragraph: "These totals include the same dispatch loop, 3.5 to 5.8 instructions per M-cycle. Outside it, the selector is about 5 percent dearer than clang calling the bus on `sieve` and `banks` and 10 percent cheaper on `crc`. Inlining helps clang because a class check repeats the bus handler's own range tests on the same address; with the handler inline, clang computes them once. `w` hides the handler behind a call, so the e-graph cannot."
  - Replace "two tiles the selector does not have" with "two changes to the block's control flow that the selector does not make".
  - State both saturation figures with liveness: "Given dead-flag removal, saturation is worth 0.4 to 4 percent with clang and 4 to 21 percent with the selector."

### M3. How the e-graph fits the IR of Chapter 4 is never said: which level, and what happens to effects, tokens and regions
- **Location:** §5.2: "follows egg, at a few hundred lines".
- **Category:** missing motivation; unexplained figure or code.
- **Severity:** medium.
- **What I did not understand:** Chapter 4 gave every block a tree of regions, effect tokens checked by `verify`, and volatile accesses that must not be merged or moved. §5.2 explains e-graphs over pure terms and stops there. A compiler writer's first two questions are what the e-graph does with a load, a store, an `if` and an exit, and why it saturates `w` rather than `g`. I found the answers in `egraph.js`:
  - The e-graph holds only pure operations.
  - Each load becomes a leaf keyed by its own id, so two loads are never merged.
  - Stores, bus calls, branches and exits stay where they were, in order, with their tokens and cycles, as a skeleton. This is the right design, and it is why `verify` still passes on the output.
  - `toBlock` puts each chosen value back at its first use, in the region of that use, reusing it in nested regions. A value first used in both arms is computed in each, never once before the `if`. That is §5.6's "copies in both arms", and the source of H2's 18 blocks that grow.
  - Nothing guarantees that a chosen node's leaves are available where the value is needed. `toBlock` throws ("is not available here") rather than miscompiling, and extraction avoids it in practice because such nodes are dearer. I could not tell that from the text.

  On the level: saturating `w` keeps one cost model per host. But it works after the types of `g` are erased, which is why the chapter needs a bound analysis (H1.2) and rules like `and-mask` and `pair-high` that recover what `g` states as widths. The closest production design I know is Cranelift's: an e-graph of pure values, a skeleton of effects, and elaboration back to uses. A reader who knows it would want the comparison. A reader who does not needs the explanation either way.
- **Smallest fix:** After "at a few hundred lines": "The e-graph holds a block's pure operations only. Each load becomes a leaf of its own, so no two accesses are ever merged. Stores, bus calls, branches and exits stay in the block, in order, with their tokens and cycles, and `toBlock` puts each chosen value back at its first use, in the region of that use. A value first needed in both arms of an `if` is computed in each. The e-graph works on `w`, after lowering, so that one cost model per host can price its nodes; the price is the bound analysis below, which recovers widths that `g` states as types."

### M4. Flag liveness is sound only for the blocks one run found, and the chapter does not say so
- **Location:** §5.4: "the blocks that start there, under any bank."
- **Category:** missing motivation; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** I checked the analysis for unknown successors, and it is careful for PCs. A computed PC, or a PC with no block, makes every flag live. But "under any bank" means under any bank that has a block there. `liveness.js` keys successors by PC alone and takes the union of the blocks it has. In `banks`, the exits to 0x4005, 0x400B, 0x400C and 0x400F take the union of banks 1 to 3, and would be wrong for a bank the run never mapped. Interrupts are found the same way: `opt.js` looks for `EI` or `RETI` among the instructions of specialized blocks. An `EI` that only the stepper runs is missed: the first instruction, code in RAM, or after a failed probe. The check replays the same deterministic run, so it cannot find either case. For Chapter 6's JIT, which finds blocks as it goes, liveness computed early becomes unsound when a block appears under a new bank at a known PC. For Chapter 7, it needs the full set from code discovery.
- **Smallest fix:** After "so every flag is live there": "The analysis sees only the blocks specialized in one run. A PC with no block counts as reading every flag, but a bank never mapped in that run does not: an exit to 0x4005 in `banks` takes the union of the three banks' blocks there. Interrupts are looked for in the same blocks. A JIT must keep a block's flags, or recompute liveness, when a block appears under a new bank; Chapter 7's code discovery must find the whole set."

### M5. Removing dead flags changes the simulation relation now, and the chapter sends the question to Chapter 8
- **Location:** §5.4: "a question about the simulation relation, which Chapter 8 takes up."
- **Category:** cross-chapter; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** Chapter 1 said R is the identity for the interpreter, and that "In Chapter 6, R … says that a flag nobody reads may hold anything." Chapter 5 already removes 176 flag writes from `sieve`, `crc` and `banks`. At their block exits, the engine's flags then differ from the guest's, so R is no longer the identity. The chapter discusses R only for the interrupt programs, where nothing is pruned, and points to Chapter 8. The Preface says Chapter 8 is about GPUs, structured targets and hardware, and Chapter 1 named Chapter 6. The checks also use three different criteria:
  - the machine replay compares timed traces, M-cycles and results or pictures;
  - `wasm-run.js` also compares the full final state, which agrees because every flag is live at the last exit;
  - the RV32 run compares a 16-bit result and the total M-cycles.

  Chapter 3 compared final states.
- **Smallest fix:** At the end of §5.4: "With dead flags left stale, the engine's state at a block exit no longer equals the guest's. The relation R of §1.5 now holds on every location except the flags that are dead at that exit, the relation Chapter 1 promised for Chapter 6. The checks compare timed traces, results and pictures, and the final state, where every flag is live." Then either say why the interrupt case waits until Chapter 8, or point it to Chapter 6.

### M6. What retargeting costs, and the unit the WebAssembly host is measured in
- **Location:** §5.6: "Here it costs two things". Key point 6: "costs 13 tiles, a cost model and a binary encoder".
- **Category:** confusing or contradictory; number noise.
- **Severity:** medium.
- **What I did not understand:**
  - **What a host costs.** The text says two things, the Key point says three, and the Preface (§P.3) promised "a new host costs a dialect (Chapter 4) and a set of rules". The code shows more than any of these. `wasm.js` has its own selector: tree emission, a policy for locals, branch covering, counting, about 90 lines. It also has the encoder and the `instantiate` glue that copies `St` in and out with a special rule for IE and IF. The tiles are 15 lines of 289. `rv32sel.js` is the same shape. No new dialect is needed, which is good news for `w`, but the reader should be told that each host costs a selector, not only tiles.
  - **What the count measures.** The book's cost unit is the RV32 instruction (§P.5). For WebAssembly, the chapter counts WebAssembly instructions, and rightly says they are not comparable with RV32's. But 38 to 40 percent of the selector's instructions are `local.get` and `local.set`. WebAssembly's cost model charges nothing for them, and an engine's register allocator largely removes them. So "saves 0 to 1.7 percent" is measured in a unit that is neither the model's nor a speed. The size comparison with clang is static. Its explanation ("Most of the difference is the same two missing tiles … and the copies") is not measured, while local traffic alone is 381 of `sieve`'s 1,007 instructions.
- **Smallest fix:**
  - "Here it costs a selector of its own: 13 tiles, a cost model, about 90 lines that turn a tiled block into stack code with locals, and a binary encoder. The IR, the rules, the e-graph and the liveness pass do not change, and no new dialect is needed." Make §P.3 and Key point 6 agree.
  - After the table: "These are WebAssembly instructions, not a cost: 38 to 40 percent of them are `local.get` and `local.set`, which the cost model ignores and an engine mostly removes."
  - Either measure the size difference with clang or drop "most of".

### M7. The RV32 selector's code runs for three programs and is checked by one result and a cycle total
- **Location:** §5.5: "No block of the six programs needs a slot".
- **Category:** unexplained figure or code.
- **Severity:** medium.
- **What I did not understand:** I assumed "the six programs" had been run on RV32 through the selector, as they were through WebAssembly. `tiers.js` runs only `sieve`, `crc` and `banks`, and compares each program's 16-bit result and total M-cycles. The runtime's `sync_at` ignores the cycle each bus call passes (`1 + (cyc & 0)`), so the `li a1, cycle` the selector emits is never checked. For `still`, `wave` and `split`, RV32 code is selected and counted but never run. That is 80 of the 129 blocks, 116 of the 140 bus accesses, and the block at 0x0170 that needs 9 callee-saved registers. So the register allocator's hardest case, and almost every call into the bus, are untested on RV32. The WebAssembly path, by contrast, runs all six programs in the machine and compares timed traces, which checks every access's cycle.
- **Smallest fix:** In §5.5, after the register sentence: "The RV32 code runs only for `sieve`, `crc` and `banks`, where the check compares each program's result and total M-cycles; for the three programs of Chapter 2 it is selected and counted but not run. The WebAssembly code of §5.6 runs for all six." Better, run the RV32 blocks of the Chapter 2 programs from the machine through the RV32 interpreter, as `instantiate` does for WebAssembly, and compare timed traces.

---

## Low (the ten that would help most)

### L1. "The four flags are gone"; DEC B writes three
- **Location:** §5.5: "The four flags are gone".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** Chapter 4's exits write FZ, FN and FH; DEC does not touch FC. I counted the flags in Chapter 4's listing to see which one I had missed.
- **Smallest fix:** "The three flags DEC writes are gone".

### L2. The saturation statistics are attached to the wrong set, and "the limit" is not named
- **Location:** §5.2: "with 63 nodes on average and 1,055 at most".
- **Category:** number noise. **Severity:** low.
- **What I did not understand:** The sentence gives 63 and 1,055 for the 125 blocks that saturate. They are over all 129. The 125 average 35 nodes, at most 264, and 1,055 is a block that does not saturate. "The other four stop at the limit": there are two limits, 8 iterations and 4,000 nodes, and they stop at the first. Three of the four are the same code, the checkerboard block at 0x0170 that `still`, `wave` and `split` share.
- **Smallest fix:** "125 of the 129 blocks saturate within 8 iterations, with 35 nodes on average and 264 at most. The other four, three of them the same code in Chapter 2's programs, stop after 8 iterations with up to 1,055."

### L3. The cost model's description does not match its code, and the code does not match the tiles
- **Location:** §5.2: "a comparison with zero 1 and a comparison with another value 2".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - `RV32.node` charges `ltu` 1 against any value; only `eq` costs 2.
  - Its `free` rule for `eq` uses −k (an `addi`), while the `eqi` tile uses `xori` with k. They disagree at k = 2,048 and −2,048.
  - `sub(x, k)` pays for its constant, while the `subi` tile folds it into `addi`.

  These are small, but they feed H2.
- **Smallest fix:** "an equality with zero 1, with another value 2, and an unsigned comparison 1". Charge `sub` with a constant as the `subi` tile does.

### L4. The linear scan sentence describes the wrong case, and "no slot" holds for one configuration only
- **Location:** §5.5: "a value used in both arms of an `if` stays live".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - A value used in both arms is needed in the first arm. The conservative case is a value defined before the `if` and used only in the second arm, which stays live through the first.
  - `toBlock` copies values first used in the arms into each arm, so even that case is rarer than the sentence suggests.
  - "No block of the six programs needs a slot" is true after saturation. The red bar "dead flags removed, own selector" spills once in `sieve` (`spills: 1` in `tiers.json`).
- **Smallest fix:** "a value defined before an `if` and used only in its second arm stays live through the first", and "after saturation, no block needs a slot".

### L5. Figure 5.1: edges pass behind boxes, and constants are not drawn
- **Location:** Figure 5.1 caption: "an operand names a class by its box's letter".
- **Category:** unexplained figure. **Severity:** low.
- **What I did not understand:**
  - The line from FZ to A (for `eq(A, 255)`) runs behind box p and seems to leave p for A, but p's nodes do not use A. The line from FH to s runs behind r in the same way.
  - The constants 0, 1, 15 and 255 are operands but have no boxes.
  - FH's two members, `shr(r, 4)` and `eq(s, 15)`, cost 3 each under the model, so the red mark there is a tie, which the caption does not say.
- **Smallest fix:** Route edges around boxes, or draw each edge from the operand's position in its node. Caption: "Constants are written inline rather than as classes. At FH the two choices cost the same."

### L6. "Proved before use" is done by the check, not by the passes; and Chapter 4 called Z3 the only check that does not run in the page
- **Location:** §5.5: "Like the rules, every tile is proved before use."
- **Category:** cross-chapter; confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - `optimize`, `selectBlock` and the sketch use whatever rules and tiles they are given. The proofs run in `checks/05-rewriting.js`.
  - Chapter 4 says of its Z3 check: "it is the one check in the book that does not run in this page". Chapter 5 adds three more: the rules, the RV32 tiles and the WebAssembly tiles.
- **Smallest fix:** "Every rule (every tile) is proved by the chapter's check before the book uses it." In §4.5: "Z3 checks need Python's z3-solver and do not run in this page; Chapter 5 adds three."

### L7. The selector cites dynamic-programming tiling and does first-match tiling
- **Location:** §5.5: "lists 23 of them, in the order it tries them, larger before smaller".
- **Category:** missing motivation. **Severity:** low.
- **What I did not understand:** Aho, Ganapathi and Tjiang's tiling chooses an optimal cover by dynamic programming. `rv32sel.js` takes the first tile that matches, as its own comment says, "the way maximal munch covers a tree". Also, after extraction `w` is a DAG, and the text does not say that a shared value is tiled once into a register.
- **Smallest fix:** "The first tile that matches wins (maximal munch), not the optimal cover Aho, Ganapathi and Tjiang compute; a value used twice is computed once into a register."

### L8. Synthesis's "22 more rules" include two hand-written laws found again
- **Location:** §5.3: "It finds 22 rules". Key point 3: "it found 22 more rules".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - `syn-1` is `cp-zero` at k = 1. That is the chapter's own example of what synthesis finds ("synthesis replaces it with `eq(x, 1)`"), a paragraph before it says the law is now hand-written. `syn-2` is `snez` at width 8.
  - Synthesis finds them again because it harvests the blocks after extraction, where extraction declined them: the new counter is needed anyway. `syn-14` and `syn-19` are one law not yet generalized, at constants 32 and 46.
  - "Cut off at one, two and three operations deep" is a count of operations, not depth.
- **Smallest fix:** "It finds 22 rules, two of them instances of hand-written laws that extraction declined in these blocks …". Use `syn-0` (the 0xA000 test) as the first example, and write "up to one, two and three operations".

### L9. The opening explains Chapter 4's 3 percent differently from Chapter 4
- **Location:** Opening: "it writes what each guest statement says, in the order the guest says it".
- **Category:** cross-chapter. **Severity:** low.
- **What I did not understand:** §4.4 attributes the 3 percent to 13 blocks whose bus accesses clang inlines differently around run-time addresses, and says raising changes nothing. The opening implies the cost is redundancy that rewriting removes. Saturation does take `sieve` and `crc` below Chapter 3's C. But M2's finding (the bus is where clang's advantage lies) suggests Chapter 4's explanation, not the opening's.
- **Smallest fix:** "Chapter 4's stack costs up to 3 percent at run time (§4.4), and it writes what each guest statement says, in the order the guest says it."

### L10. Why the book needs its own selector is not said
- **Location:** §5.5: "chooses host instructions for each operation of the IR".
- **Category:** missing motivation. **Severity:** low.
- **What I did not understand:** §5.5 builds a selector and then shows clang doing better. Chapter 3 hinted at the reason: Chapter 6 translates blocks "without one". I had to remember that to see why the selector exists.
- **Smallest fix:** At the start of §5.5: "A JIT cannot call clang while the program runs; Chapter 6 uses this selector. Clang is the yardstick."

---

## Across the chapter boundary

- **Promises kept:**
  - Chapter 1's "Chapter 5 depends on exactly that" (four flag locations): liveness reads them directly.
  - Chapter 3's "which flags are dead is a question for a liveness analysis, which Chapter 5 asks": answered, with a table that adds up.
  - Chapter 4's "Chapter 5's e-graph (§5.2) merges the rest": hash-consing alone takes the corpus to 3,699.
  - Chapter 4's "Chapter 5 removes the difference on two of the three programs": saturation takes `sieve` and `crc` below Chapter 3's C, not `banks`.
- **Assumed but not established:**
  - That `RETI` sets IME, which §5.4's interrupt rule needs. Chapter 1 names RETI only in a figure caption.
  - LEB128, the offsets in `lbu t0, 1(a0)` and `sh t5, 20(a0)` (the `St` layout lives in `tiers.js`), and WebAssembly's sections. All are reasonable for this reader, but each costs a lookup.
  - What the e-graph does with effects and regions (M3).
- **Re-explained, consistently:**
  - the bound on significant bits (§4.4);
  - Z3 and "unsatisfiable" (§4.5);
  - class checks and their range tests (§3.3);
  - the bus calls that carry their M-cycle (§4.4);
  - Chapter 3's and Chapter 4's RV32 numbers, to two decimals.
- **Contradicted:**
  - Chapter 4's use for dialect `f` (H3).
  - Chapter 4's "folding adds no meaning of its own" and its revised block check (H1).
  - Chapter 4's cause of the 3 percent (L9).
  - Chapter 4's "the one check in the book that does not run in this page" (L6).
  - Chapter 1's "In Chapter 6, R … says that a flag nobody reads may hold anything", against "Chapter 8 takes up" (M5).
  - The Preface's "a new host costs a dialect … and a set of rules" (M6).
  - The Preface's "Chapter 5 uses it [8-bit width] to prove rewrite rules (§5.1) rather than test them". §5.1 proves with Z3 over 32-bit inputs; only §5.3's synthesis relies on narrow widths.
  - Chapter 3 compared final states; Chapter 5's RV32 run compares a result and a cycle total (M5, M7).
- **Difficulty jump:** downward for §5.1, §5.4 and §5.5, which are home ground for this reader and read quickly. §5.2 is the steep part. E-graphs, congruence, saturation, class facts and extraction arrive in four paragraphs. The pure part is clear, but nothing connects it to the effects and regions Chapter 4 built (M3). §5.3 is clear. The rigor also drops from Chapter 4's revision, which ended with a validated bound analysis and a Careful box. Chapter 5 has a new unvalidated bound analysis and no Careful box (H1).
- **Ideas in the wrong place** (one low item):
  - §5.2's saturation statistics use "every rule of §5.1 and §5.3" before §5.3 introduces synthesized rules.
  - "The cheapest under a cost model of the host" and Figure 5.1's "under the RV32 cost model" come before the paragraph that describes the cost model.
  - The tile is named in the opening as "a third kind of rule". I counted Chapter 4's lowering rules, Chapter 5's rules and tiles, or hand-written, synthesized and tiles, and could not tell which three.

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 5 | Where defined | Note |
|---|---|---|---|
| rewrite rule | opening | §5.1 (bold); Preface pointer | ok |
| e-graph | opening | §5.2 (bold); Ch. 4 §4.1 pointer | ok as a preview |
| tile | opening ("a third kind of rule") | §5.5 (inline) | **before def**; "third kind" unclear |
| term rewriting | §5.1 | §5.1 (bold) | ok |
| pattern, `?x`, `#c`, S-expression | §5.1 | §5.1 (inline) | ok |
| guard, `proof` field | §5.1 | §5.1 (inline) | said to be "in terms of" bounds; the `range` guard is on constants; guard and proof are separate statements (H1) |
| bound on significant bits | §5.1 | Ch. 4 §4.4; §5.1 | a second bound analysis, `bitsOf`, unvalidated (H1) |
| greedy rewriting | §5.1 | §5.1 (inline) | compared without sharing (M1) |
| e-class | §5.2 | §5.2 (bold) | ok |
| hash-consing, union-find, congruence, rebuilding | §5.2 | §5.2 (inline); union-find assumed | ok |
| equality saturation | §5.2 | §5.2 (bold) | ok |
| extraction | §5.2 | §5.2 (inline, not bold) | not in `glossary.js` |
| cost model | §5.2 ¶1, Figure 5.1 | §5.2 ¶5 | used before described; not derived from the tiles (H2) |
| class facts (bound, constant) | §5.2 ¶3 | §5.2 (inline) | egg calls them e-class analyses (Further reading only) |
| tree cost, "true total" | §5.2 | §5.2 (inline) | local search, not named as a heuristic |
| rule synthesis | §5.3 | §5.3 (bold) | ok |
| harvest | §5.3 | §5.3 (inline) | "deep" means size (L8) |
| observational equivalence | §5.3 | §5.3 (inline, cited) | ok |
| live, flag liveness | §5.4 | §5.4 (bold) | ok |
| use(B), def(e), in, out | §5.4 equation | after it | ok |
| EI, RETI, IME | §5.4 | Ch. 1 §1.1 (IME, EIP) | RETI's effect on IME never stated |
| simulation relation | §5.4 | Ch. 1 §1.5 | relation changed here, deferred to Ch. 8 (M5) |
| instruction selection | §5.5 | §5.5 (bold); assumed (§P.7) | ok |
| tiling | §5.5 | §5.5 (bold) | first-match, not DP (L7) |
| `['imm', 'k']`, d, x, y, t | §5.5 | §5.5 (inline) | ok |
| linear scan | §5.5 | §5.5 (bold) | ok |
| callee-saved, caller-saved, stack slot | §5.5 | assumed | ok |
| `1(a0)`, `20(a0)` | §5.5 listing | nowhere in prose | `St` offsets unexplained |
| retargeting | §5.6 | §5.6 (bold); Preface pointer | cost understated (M6) |
| stack machine, local, `select` | §5.6 | §5.6 (inline) | ok |
| LEB128 | §5.6 | nowhere | undefined (minor) |
| straight-line stretch | §5.6 | §5.6 (inline) | ok |
| WebAssembly instructions per M-cycle | §5.6 table | §5.6 | a count, not the cost unit of §P.5 (M6) |

---

## What worked

- **Rules as data with their proof beside them.** The `range` rule is the right first example: a class check's two comparisons become one, and the `proof` field says exactly what the guard promises. I could read and check every rule in `rewrite.js` in one sitting.
- **Counterexamples on demand.** `pair-high` without its condition on l, `andi` with k = 2,048, and `select` with swapped operands each fail at once. These are the demonstrations a skeptical compiler writer wants, and the check reproduces them.
- **Figure 5.1.** A whole e-graph small enough to read, with the self-loop `add(r, 0)` that makes "e-graphs have cycles" concrete. The caption's reason for `eq(p, 0)` over `eq(A, 255)` teaches extraction in one sentence.
- **"Search proposes, a person generalizes, and the prover checks the generalization."** The `cp-zero` story, with its six constants reproduced by the check, is the best paragraph in the chapter. It is honest about what synthesis is good for.
- **Flag liveness, stated as the textbook problem.** The equations are exact, and the conservative choices (computed PCs, unspecialized PCs, interrupts) are named. The observation that handlers push AF and pop it back unchanged is a genuine insight into what the conservative rule costs.
- **Why dead flags beat clang.** "Clang does not know that the next reader is another block that will overwrite the flag" is exactly the right explanation, and 7 to 10 percent supports it.
- **The DEC block, followed to two hosts.** The same block goes from Chapter 4's 16 operations to 9, to RV32 and to WebAssembly, and all listings are compared verbatim.
- **The WebAssembly backend runs inside Chapter 2's machine.** It is checked by timed traces, the full final state and the picture for all six programs. That is the strongest end-to-end check in the chapter, and the only one that checks each bus access's cycle.
- **Honest disclaimers.** "They are not comparable with Figure 5.2's"; "This chapter does not count clang's WebAssembly as it runs"; "The hand-written rules had already taken most of what there was"; and the clang-inline numbers are given in the body, not hidden.
- **`St`'s layout checked against clang's `offsetof`.** A small check, exactly where a hand-written selector would break silently.
- **The check script.** It asserts every number, every percentage range and every listing, and runs in 25 seconds with Z3 and clang.

---

## Top five issues, ranked by harm

1. **H1:** "Proved" covers each rule and tile under its own precondition. The guard the optimizer runs, the new bound analysis it reads, the e-graph's folding table, the synthesized rules (checked with their own evaluator) and the instruction definitions are unproved. Their safety net is 100 uniform states per block with an address-blind memory, the check Chapter 4 replaced. There is no Careful box.
2. **H2:** The cost model is the only judge in §5.2 and §5.3 and does not match the selectors. With the synthesized rules, RV32 code grows 1.8 percent and executed WebAssembly grows on five of six programs, so "costs nothing to get wrong" is false.
3. **M2:** "Within 2 to 4 percent of clang on the same code" holds only with clang forbidden to inline the bus. With it, the selector's code costs 11 to 16 percent more on `sieve` and `banks`, and 23 to 25 percent more outside the dispatch loop, which every engine shares and which dilutes the totals.
4. **H3:** Chapter 4 justified dialect `f` by Chapter 5. Chapter 5 never mentions it, and without raising the corpus saturates to within 6 model instructions of the same result.
5. **M4:** Flag liveness is a closed-world analysis over one run's blocks. Banks never mapped and `EI`s run only by the stepper are not covered, and the chapter states neither assumption, which Chapters 6 and 7 will need.
