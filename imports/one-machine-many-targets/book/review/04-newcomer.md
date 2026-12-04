# Newcomer review: Chapter 4, Designing the IR

Reader profile: has written compilers (SSA, lattice dataflow, liveness, dominance, register allocation, instruction selection, peepholes, interpreters). Knows nothing about emulation, the Game Boy, binary translation, partial evaluation, abstract interpretation, e-graphs, MLIR or hardware description beyond what the Preface and Chapters 1 to 3 teach. Cares about IR design, so the design claims are judged as claims.

Files read, in order: `review/03-newcomer.md` (for depth and tone) and `STYLE.md`. Then `chapters/00-preface.md`, `01-specifying.md`, `02-time.md` and `03-binding.md`, with their Key points read closely, and `review/01-notes.md`, `02-notes.md` and `03-notes.md`. Then `harness/glossary.js`, and `chapters/04-ir.md` from first line to last. I rendered the figures once with `node harness/figpng.js 04` and viewed `04-stack.png` and `04-rules.png` at their markers.

I opened code only to compare it with the prose: `lib/ir/ir.js`, `passes.js`, `validate.js`, `emitc.js` and `corpus.js`, and `checks/04-ir.js`. Five claims sent me further:
- `sketches/04-ir/levels.js`: the Try it's block index and its list of levels.
- `figs/04-stack.js` and `figs/04-rules.js`: the figures' labels.
- `lib/sem/specialize.js`: where origins come from, and how class checks are built.
- `tools/host/tiers.js` and `lib/host/c.js`: how the RV32 `ir` engine is built and checked.
- A grep of `lib/`, `tools/`, `checks/` and `figs/` for any reader of the effect tokens.

I ran `node checks/04-ir.js` (it passes, in 8.5 s including Z3) and `node harness/check.js chapters/04-ir.md` (0 errors, 0 warnings). I also ran read-only `node -e` one-liners:
- blocks per program;
- duplicate operations in `g` and `w`;
- rule instances in the blocks against the 73 validated;
- access classes before and after lowering;
- which flag patterns `raiseFlags` actually rewrites;
- the planted bug under the chapter's own block check;
- the C of the 49 blocks of `sieve`, `crc` and `banks`, compiled by clang `-O2` for RV32IM with and without flag raising, through stdin with assembly to stdout (no files written);
- the origins of `banks`'s banked blocks.

I wrote no files except this report and the figure PNGs.

Counts: **2 high, 8 medium, 10 low.**

Numbers I checked and found consistent:
- The DEC block (§4.2): `DEC B` takes 1 M-cycle and `JR NZ` 2 or 3, so 3 not taken and 4 taken. 0x016E + 2 = 0x0170, and the taken target 0x015F = 0x0170 − 17.
- The origins in that listing match the `DEC B` template counted from 0, as in §1.7: `body/1` is `let r = (v - 1)`, `body/3` is the FZ write and `body/5` the FH write. `016E:body/1` is JR's `if`.
- `(B & 15) < 1` is `B[3:0] == 0`.
- The sketch link opens 0x016D. `crc`'s blocks by address are 0x0100, 0x0101, 0x0151, 0x015A, 0x015F, 0x0165, 0x016D, …, so `block=6` is the DEC block.
- 129 blocks = 17 (`sieve`) + 9 (`crc`) + 23 (`banks`) + 23 (`still`) + 26 (`wave`) + 31 (`split`).
- "Half of `crc`'s flag writes": 262,024 / 523,456 = 50.1%, from §3.6.
- 81 flags into 70 records. Raising takes 3,073 operations to 3,090, which is +17.
- 4,279 = 3,263 + 1,016, and 1,016 = 823 + 193.
- Figure 4.2's bars sum to 68 + 5 = 73. Their cases:
  - 4×2^1 + 4×2^2 + 2×2^3 + 2×2^4 + 6×2^5 = 264
  - 22×2^8 + 2×2^9 + 5×2^10 = 11,776
  - 2^12 + 2^13 = 12,288
  - 13×2^16 + 4×2^17 + 2×2^18 = 1,900,544
  - In all 1,924,872, as stated.
- The five Z3 instances are `add(13,13)` (26 bits, the half carry of `ADD HL`), `add(16,16)` and `sub(16,16)` (32), `ite(1,16,16)` (33) and `add(17,17)` (34). That gives "26 to 34 bits" and "up to 2^34", and matches the caption.
- 131,072 = 2^8 × 2^8 × 2 = 2^17, as Figure 4.1 says.
- 0 − 1 is 255 at 8 bits and 4,294,967,295 = 2^32 − 1 unmasked.
- The blame lands at `DEC B` from block 0x0165 because that block is `LD A, D; XOR A, n8; LD D, A; LD A, E; XOR A, n8; LD E, A; DEC B; JR NZ`.
- RV32 (`checks/out/tiers.json`): 10.38 / 10.17 = +2.1%, 7.61 / 7.56 = +0.7%, 12.03 / 11.73 = +2.6%, so "at most 3 percent". Figure 4.1's "7.61 to 12.03" matches, and Chapter 3's 10.2, 7.6 and 11.7 match its table.
- Every number the chapter introduces is asserted by `checks/04-ir.js`, and all four listings are compared verbatim.

The numbers and claims that disagree with the code are in H1, H2, M1, M2, M4 and M5.

---

## High

### H1. The rule-by-rule validation covers fewer rules than the passes apply, and the chapter says it covers them all
- **Location:** §4.5: "each rule can be validated once, on its own, for every input". The opening says the same ("each pass is checked, rule by rule"), and so does the fifth Key point.
- **Category:** confusing or contradictory; unexplained figure or code.
- **Severity:** high.
- **What I did not understand:** I came away from §4.5 believing three things:
  - every operation the lowering produces in the 129 blocks is covered by an exhaustive check or a Z3 proof;
  - every raised flag is covered by an exhaustive shape check;
  - so what remains unproved is `lift` and the specializer, as the Careful box says.

  The code does not bear this out, in four places.
  1. **Instances are collected from the templates, not from the blocks.** The specializer builds each class check from `ult` on the 16-bit address (`inRange` in `specialize.js`). `ult(16,16)` occurs 282 times in the 18 blocks that have a class check, and it is not among the 73.
  2. **Each instance is checked in a one-operation block whose operands are `g.in` at their full width.** In the blocks, 819 of the 1,829 non-constant pure operations in `g` have a constant operand. `lower` then takes two paths the one-operation block never reaches:
     - It folds operations on constants with its own table, `FOLD`. That is a third written copy of `w`'s meaning, beside `run` and `z3Terms`.
     - It leaves out a mask whenever its bound analysis finds a tighter bound. A constant's bound is its actual bit length, and an `and`'s is its smaller operand's.

     A missing or wrongly omitted mask is exactly the bug the planted example shows. The bound analysis that decides it is checked by no rule.
  3. **`raiseFlags` rewrites twelve patterns; `validateRaising` tests ten.** The two untested patterns are the 8-bit result of a + b without carry in, and the half borrow of a − b without borrow in. They produce 23 of the 81 raised flags (7 and 16). Another constant path is untested too: 41 of the 81 have a constant operand, which goes through `zx`'s `k:` keys and `materialize`, and the shape check, whose operands are all `g.in`, never runs it. The five validated shapes with a carry in fire nowhere in the corpus. §4.3's own list ("with and without carry in … its 8-bit result … with and without borrow in … INC and DEC") counts eleven shapes, and the sentence says ten.
  4. **`lift`, `dce` and the C emitter have no rules to check.** Figure 4.1 says so in red ("differential", "results and cycles equal on RV32"), but the opening's "each pass is checked, rule by rule" is true of two passes out of five.

  Everything in this list is covered only by the block check, which is weaker than the text suggests (M4). Chapter 1 trained me to expect a precise statement of what is exhaustive and what is sampled. Here I had to reconstruct it from `validate.js`.
- **Smallest fix:**
  - In the code: collect instances from the lifted blocks as well as the templates, by running `instances` over the operations of every `g` block (this adds `ult(16,16)`). Add the two missing patterns to `flagShapes`, and a variant with a constant operand for each.
  - In §4.3: correct the count and the list.
  - In the opening: "the lowering and the flag raising are checked rule by rule".
  - Add to the Careful box: "The rule check runs each rule on operands at their full width. Two decisions of the lowering are checked only by the block runs: folding operations on constants, and leaving out a mask where its bound analysis shows the value already fits. So are `lift`, `dce` and the C emitter."

### H2. The effect tokens are printed, and nothing reads them
- **Location:** §4.2: "kept by the two tokens of §2.6, now made real". The third Key point says "effects are ordered by two tokens".
- **Category:** confusing or contradictory; unexplained figure or code.
- **Severity:** high.
- **What I did not understand:** As a compiler writer, I read "made real" as §2.6 defined effect tokens. They are values that each effectful operation takes and returns. A pass that respects data dependences then cannot reorder effects, and `verify`'s dominance check covers the chains. The listing prints them exactly that way: `%4:8, m1, t2 = g.load unknown @1 m0, t0, %3`.

  In the code, the tokens are numbers in `attrs.tin` and `attrs.tout`. `lift` sets them and `show` prints them, and nothing else touches them:
  - They are not in `args`, so `verify`'s def-before-use check never sees them. `verify` does not check that each token is used once, or that cycles increase along `t`.
  - `run` ignores them.
  - `dce` keeps every access, whatever its chain.
  - `lower` copies them into `w`, and `emitC` drops them.
  - No module of Chapter 5 reads them. A grep for `tin` and `tout` finds only `lift` and `show`.

  The order of effects is the order of the operation list, which no pass changes. In C it holds because `rd` and `wr` are calls clang will not reorder. I finished the chapter believing the IR enforces something it only records.

  There is also a design question the chapter does not answer. At most one bus access happens per M-cycle, so the `@n` stamps alone order the `t` chain totally. Which is authoritative, the token or the stamp, and why have both?
- **Smallest fix:**
  - After the line from 0x015A, add: "In this chapter no pass moves an access, so the tokens are recorded and printed but not yet consumed. The order of the list is the order of the effects, `verify` does not check the chains, and `dce` keeps every access. A pass that reorders must read them." Also say which of token and stamp orders the `t` chain.
  - In the Key point, write "effects carry two tokens".
  - Alternatively, make `verify` check that each token is consumed once and that `@n` increases along `t`, and keep the text.

---

## Medium

### M1. SSA here does not make equal computations visible, though §4.1 names that as the problem it solves
- **Location:** §4.1: "whether two subtrees compute the same value is not visible in the representation".
- **Category:** missing motivation; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** §4.1 lists sharing as the second thing `sem` leaves unsaid, and the answer is "Values are in SSA form". SSA names each value once, but it does not merge equal computations; that takes value numbering. `lift` merges constants of the same width and reads of the same location, and nothing else.
  - Over the 129 blocks, 328 of the 1,829 non-constant pure operations in `g` repeat an earlier operation in the same block: same operation, operands and attributes. `sieve`'s block at 0x015A, the one Chapter 3 printed, computes `{H, L}` twice (`%3` and `%6`).
  - Raising adds more. The chapter's own `f` listing has `%17:8 = g.const 1` beside `%2:8`, and `%18:1 = g.const 0` beside `%9:1`.
  - In `w`, 663 constants repeat others. The chapter's C has `0x1u` three times (`v22`, `v26`, `v38`) and `0x0u` twice.

  So the gap is still open at the end of the chapter. The Key point "shares nothing" implies the IR now shares.
- **Smallest fix:** "Values are in SSA form, so each is named once. This chapter does not yet merge equal computations (`sieve`'s block at 0x015A still computes `{H, L}` twice); Chapter 5's e-graph does." Alternatively, give `lift` a map keyed by operation, operands and attributes, like the one `cnst` already keeps for constants.

### M2. The explanation of the 3 percent is contradicted by the code
- **Location:** §4.4: "The difference comes from flags whose raised forms lower to slightly longer code".
- **Category:** confusing or contradictory; number noise.
- **Severity:** medium.
- **What I did not understand:** I tested the claim. I compiled the C that `emitC` writes for the 49 blocks of `sieve`, `crc` and `banks` with clang `-O2` for RV32IM, using the `St` struct from `tiers.js`, once after `raiseFlags` and once without it. Both come to 1,568 instructions with the same count of each opcode; the assembly differs only in the order of 12 lines. On RV32, raising changes no instruction.

  So where is the 2.1%, 0.7% and 2.6%? `tiers.json` puts all of it in the block bodies, since the loop counts are identical. Wherever the C from the stack differs from Chapter 3's C at all, the block accesses memory at an address known only at run time: `sieve` at 0x015A, 0x018A and 0x0198; `crc` at 0x015A; and `banks`'s three CALL blocks and its blocks at 0x4005 and 0x400F. The 40 other blocks, many of them full of flags, compile to the same number of instructions either way, and none of the difference comes from raising.

  The sentence also sends me to Chapter 5 expecting flags to be the fix. Together with §4.3's motivation, I could not tell what raising buys on RV32 at all. §4.3 motivates raising with a host that has a carry flag, x86, which is not among the book's hosts. "Chapter 5 uses that statement twice" is the real answer, and it is given only in passing.
- **Smallest fix:** "The difference is in blocks that access memory at addresses known only at run time, whose lowered form compiles to a few more instructions than Chapter 3's C. Raising the flags changes no instruction on RV32." In §4.3, after the x86 sentence: "RV32 has no flags register, and on it raising changes no instruction; what it buys there is what Chapter 5 does with it."

### M3. Rule-by-rule validation is called "a stronger form" of translation validation, and the step from rules to blocks is left out
- **Location:** §4.5: "This stack's passes are small enough for a stronger form."
- **Category:** confusing or contradictory; missing motivation.
- **Severity:** medium.
- **What I did not understand:** The paragraph sets up two ways to check a translator: prove it once, as CompCert does, or check each run, which is translation validation. It then calls rule-by-rule validation a stronger form of the second. But checking each rule once, for all inputs, is a check of the translator, the first way. That is what Alive does for LLVM's peephole rules (Lopes, Menendez, Nagarakatte and Regehr, PLDI 2015), and the chapter does not cite it.

  It is also "stronger" than checking each run only if a block's correctness follows from its rules' correctness. That needs an argument the chapter never states:
  - (a) Every rule assumes its operands are zero above their width, and promises the same of its result. The check compares all 32 bits, so the promise is checked; the assumption is the inputs' zero extension.
  - (b) Each operation is lowered independently, given its operands. This fails for the bound analysis and for folding (H1).
  - (c) Sharing one record among projections preserves meaning.

  With (a) to (c), induction over a block gives the result. I reconstructed all of this from `validate.js`.
- **Smallest fix:** "This stack's lowering is small enough to check the translator itself, rule by rule, as Alive does for LLVM's peephole rules ([Lopes et al., 2015](https://doi.org/10.1145/2737924.2737965)). Every rule assumes its operands are zero above their width and is checked to leave its result so. By induction over a block, if every rule holds, the lowered block computes what the `g` block computes."

### M4. The block check is weaker than described, and §4.6's blame comes from a different check
- **Location:** §4.5: "The block check fails too, and §4.6 shows how it names".
- **Category:** confusing or contradictory; unexplained figure or code.
- **Severity:** medium.
- **What I did not understand:** The block check (`checks/04-ir.js`, lines 36 to 48) is weaker than "200 random states at every level" made me think:
  - Its 200 states per block are uniformly random. Chapter 1 sampled boundary values "where carries happen", and this check does not.
  - The test bus answers each read with the next of eight random bytes, whatever the address, so a load never sees an earlier store.
  - `run` without a RAM sends `ram.ld8` and `ram.st8` through the same bus. So the split into RAM and bus accesses, and the C's `RAM[a & 0x7fff]`, are never tested in JavaScript.

  I ran this check with the planted bug. Of the 39 blocks that contain an 8-bit subtraction, it catches 12, with 16 failing cases out of 7,800, and `crc`'s block at 0x0165 is not among the 12. The blame in §4.6 comes from another loop (lines 80 to 101). That loop runs 1,000 states per block, half of them at 0, 1 or the maximum, over `crc`'s blocks only.

  So "the block check fails too" is true only barely, and "It finds the first block of `crc` whose exit disagrees" describes a check the chapter never introduces. This matters because H1's gaps are covered by this check alone. I also could not tell why the blame lands in block 0x0165 and not in the DEC block I had just read, until I listed 0x0165's instructions and found that it runs on into `DEC B` at 0x016D.
- **Smallest fix:**
  - In the check, draw half of each block's states from boundary values, as the blame loop does, and use one procedure for both.
  - In §4.5: "Each of the 129 blocks runs from 200 states, half of them with locations at 0, 1 or their maximum, …".
  - In §4.6: "It finds the first block of `crc`, by address, whose exit disagrees with the residual program: 0x0165, which runs on through `DEC B` at 0x016D."

### M5. Origins: their format is credited to Chapter 1 and their tagging to Chapter 3, neither chapter mentions them, and the bank is missing
- **Location:** §4.6: "The design note fixed the identifiers in Chapter 1: an instance id". Also §4.1: "Chapter 3 tagged each statement with the guest statement it implements".
- **Category:** cross-chapter; undefined term.
- **Severity:** medium.
- **What I did not understand:**
  - "The design note" appears nowhere in Chapters 0 to 3. Chapter 1 defines no identifiers. "Instance id" is new, and it collides with §4.5's "rule instance", introduced a page earlier.
  - §4.6 says an id is "the instruction's bank and address followed by the statement's path". The printed origins (`016D:body/1`) have no bank, and neither does the code (`${hex4(pc)}:${path}/${i}` in `specialize.js`). The three `banks` blocks at 0x4005, one per bank, all carry `4005:body/0`, so the lookup §4.6 describes cannot tell them apart. In a book whose cartridge switches banks, that is a gap in the design, not only in the prose.
  - The path syntax is never defined. From Chapter 1's DAA ("numbered from 0") I worked out that `body/1` is the second statement of `DEC B`, `let r = (v - 1)`; §4.6 calls it "the first statement of its body". Some origins are not template paths at all: `fetch/0` and `check`.
  - Chapter 3's prose never says it tagged statements. The same sentence says `sem` "has nowhere to keep the tag", yet the residual statements carry an `origin` field. `sem` keeps one tag per statement; what it lacks is one per operation.
- **Smallest fix:**
  - In §4.6: "An origin is the address of the guest instruction and the path of the statement in its template, counted from 0 as in §1.7: `016D:body/1` is statement 1 of `DEC B`, `let r = (v - 1)`. An opcode fetch has the path `fetch/i`, and a class check `check`."
  - Either add the bank to the origin (`2:4005:body/0`), or drop "bank" from the text and say that the block's key supplies it.
  - Change "the first statement" to "statement 1, the subtraction".
  - In §4.1: "Chapter 3's specializer records on each residual statement the guest statement it came from. `sem` has room for one such tag per statement, not per operation, so a pass that splits a statement into operations has nowhere to put theirs."

### M6. §4.6's mid-block interrupt contradicts §3.5's probe folding
- **Location:** §4.6: "When an interrupt arrives in the middle of a JIT's host code".
- **Category:** cross-chapter; missing motivation.
- **Severity:** medium.
- **What I did not understand:** Chapter 3 had just taught me three things:
  - the probe at a block's entry guarantees that no enabled interrupt can be requested before the block ends;
  - writes to IME, IE and IF end blocks;
  - when the probe fails, the machine steps one instruction instead.

  So in the book's machine, no interrupt ever arrives in the middle of a block's host code. §4.6 motivates half of correspondence with exactly that case. Its last paragraph says a JIT "that must stop at a guest instruction boundary in the middle of a block needs more", without saying when that happens. I went back to §3.5 to check whether I had misread probe folding.
- **Smallest fix:** "When a JIT must leave a block before its exit (Chapter 6 gives the cases; with the folded probes of §3.5 an interrupt is never one of them), the question is the reverse: …".

### M7. "No phi nodes" rests on a property of Chapter 3's blocks, and joins in later chapters are not addressed
- **Location:** §4.2: "A residual block never joins two paths".
- **Category:** missing motivation.
- **Severity:** medium.
- **What I did not understand:** For Chapter 3's blocks the decision is right, and dominance in a tree is a neat way to state it. But the opening says this IR carries the rest of the book, and the Preface says Chapter 7 translates the whole program before it runs. Whole programs have loops and joins. I could not tell which of these later chapters will do:
  - add phis, or block arguments as MLIR does;
  - keep one tree per block and join only through guest locations at exits;
  - duplicate code at a join.

  The tree's cost shows in this chapter already. Every exit repeats every write: the DEC block writes B, FZ, FN and FH in both arms, and Chapter 3 measured residual programs longer than their templates for the same reason. An IR designer weighs that cost against phis, and the chapter does not.
- **Smallest fix:** After "So SSA needs no phi nodes here", add one sentence saying what happens at a join. For example: "Blocks join only through guest state: one block's exit writes locations and the next block reads them with `in`. Chapter 7 keeps that structure." Or name the alternative the book will take.

### M8. The chapter does not say that its dialects are not MLIR's, or why MLIR's or LLVM's would not do
- **Location:** §4.2: "The term and the design come from MLIR".
- **Category:** missing motivation.
- **Severity:** medium.
- **What I did not understand:** After this sentence I could not tell three things:
  - whether the book's IR is built in MLIR;
  - whether I would need MLIR for later chapters;
  - why it defines `g`, `f` and `w` instead of using an existing IR.

  `ir.js` answered the first two. The IR is about 200 lines of JavaScript that borrows MLIR's vocabulary: dialects, regions, terminators and progressive lowering.

  The third question is the one an IR designer asks next, and the chapter does not answer it. A designer would ask why not use:
  - MLIR's general dialects. Its arithmetic dialect has an addition that returns its carry, close to an `f` record, and structured `if` operations that yield values, which would replace the repeated exits.
  - LLVM IR, whose volatile loads and stores cover much of the `t` chain. An opaque call that takes the cycle as an argument covers the rest, and that is what `emitC` produces anyway.

  The likely reasons are good ones: the code must run in this page (§P.7), every pass must be small enough to check rule by rule, and every access carries an M-cycle and every operation an origin. None of them is stated.
- **Smallest fix:** After the sentence, add: "The dialects here are not MLIR's: they are about 200 lines of JavaScript (`lib/ir/ir.js`) that borrow its structure. Every pass must run in this page and be small enough to check rule by rule, and each access must carry its M-cycle and each operation its origin, which MLIR's general dialects or LLVM's volatile accesses would carry only as attributes."

---

## Low (the ten that would help most)

### L1. "Five levels" against three dialects, seven boxes in Figure 4.1 and four levels in the block check
- **Location:** §4.4: "The stack here has five levels."
- **Category:** number noise. **Severity:** low.
- **What I did not understand:** I counted three dialects in §4.2. Figure 4.1, directly below, has seven boxes. §4.5's block check names four levels. Only the sketch's level menu enumerates five: residual `sem`, `g`, `g + f`, `w` and C.
- **Smallest fix:** "The stack here has five levels: the residual program in `sem`, `g`, `g` with `f`, `w`, and C."

### L2. "The block at 0x015A, which loads through HL" is not the 0x015A block Chapter 3 printed
- **Location:** §4.2: "One line from the block at 0x015A, which loads through HL".
- **Category:** confusing or contradictory; cross-chapter. **Severity:** low.
- **What I did not understand:** Chapter 3 printed `sieve`'s block at 0x015A, which stores through HL. This line is from `crc`'s block at the same address (`bench.crc.labels.byte` in the check), which loads.
- **Smallest fix:** "One line from `crc`'s block at 0x015A, which loads through HL:".

### L3. Value and token numbers in the listings run out of order, and nothing says why
- **Location:** §4.2's listings: `%1`, `%2`, `%4`, `%7`, … and `m0, t0` → `m1, t2`.
- **Category:** unexplained figure or code. **Severity:** low.
- **What I did not understand:**
  - In the DEC block, the constants and `g.in` come first, numbered `%1`, `%2`, `%4`, `%7`, …, and the operations between them come later.
  - `%11` and `%14` never appear. I suspected dead code until I read `lift`: constants and location reads are hoisted, ids are given at first use, and the terminators take ids too (`%11` is the `if`, `%14` the first exit).
  - In `m1, t2 = … m0, t0`, I looked for `t1`. Both chains share one counter.
- **Smallest fix:** After the first listing, add: "Constants and reads of locations are hoisted to the top. Numbers are given in order of first use, and the `if` and the exits take numbers too." Number each chain separately, or say that one counter numbers both.

### L4. Z3 appears in Figure 4.2's caption before the text says what it is; Figure 4.1's grey boxes are not explained
- **Location:** Figure 4.2 caption: "right of it, Z3 proves the instance for all inputs".
- **Category:** order; unexplained figure or code. **Severity:** low.
- **What I did not understand:** The caption comes before the paragraph that defines SMT solvers and names Z3. Separately, in Figure 4.1 the boxes for `g`, `g + f` and `w` are grey and the others white, and the caption does not say what grey marks.
- **Smallest fix:** In Figure 4.2's caption: "right of it, the SMT solver Z3 (below) proves …". In Figure 4.1's caption: "the grey levels are the three dialects".

### L5. "Chapter 5's extraction" is an undefined term
- **Location:** §4.4: "the choice Chapter 5's extraction makes better".
- **Category:** undefined term. **Severity:** low.
- **What I did not understand:** I do not know e-graphs, so "extraction" means nothing to me yet, and the glossary does not have it. Given M2, the clause also points at the wrong cause.
- **Smallest fix:** Drop the clause, or write "a choice Chapter 5 makes better".

### L6. The Z3 proofs need Python and the z3 package, and §P.7 promised plain JavaScript
- **Location:** §4.5: "The solver is Z3 …, driven from Python."
- **Category:** cross-chapter. **Severity:** low.
- **What I did not understand:** §P.7 says the code "runs unchanged in Node 22 and in this page". This check needs `python3` with the z3 package, and it cannot run in the page, as a comment in `rewrite.js` says. A reader rerunning the check needs to know that.
- **Smallest fix:** "This is the one check that does not run in this page: it needs Python with the z3-solver package."

### L7. "Every pass's output is verified before the next pass runs" is not what the code does
- **Location:** §4.2: "Every pass's output is verified before the next pass runs."
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** `pipeline` calls no `verify`. The check verifies the three levels it returns after the whole pipeline has run, and for `g + f` and `w` only after `dce`. `tiers.js`, which builds the C that is measured, verifies nothing.
- **Smallest fix:** "The chapter's check verifies every level of every block."

### L8. The Z3 encoding is a separate copy of `g` and `w`, and nothing checks it against `run`
- **Location:** §4.5: "`z3Terms` writes both sides as Z3 bit-vector terms".
- **Category:** missing motivation. **Severity:** low.
- **What I did not understand:** The exhaustive check runs `run`; the five proofs run `z3Terms`, a second, separately written meaning of every `g` and `w` operation. Chapter 1's Careful box taught me that two implementations agreeing proves only that they agree. Nothing checks `z3Terms` against `run`, so the five proofs rest on it alone. I also wondered why the check enumerates at all if Z3 can prove every instance.
- **Smallest fix:** Run Z3 on all 73 instances as well (it is cheap), and say: "On the 68 that are also enumerated, the two methods agree, which checks the encoding." Add one sentence on why enumeration is kept: it runs the same `run` the block check uses.

### L9. "Results and cycles equal on RV32" covers 49 of the 129 blocks, and the cycle each bus call passes is never compared
- **Location:** Figure 4.1: "emit: results and cycles equal on RV32". Also §4.4: "a bus call would pass its own cycle".
- **Category:** unexplained figure or code. **Severity:** low.
- **What I did not understand:** The RV32 run covers only Chapter 3's three programs, so the C of Chapter 2's 80 blocks is never compiled. It compares the final result and the total M-cycles. In the C runtime, `sync_at` ignores its cycle argument (`1 + (cyc & 0)`). So the per-access cycle that §4.4 and Chapter 2 depend on is never checked in the C.
- **Smallest fix:** In the caption: "emit: for the 49 blocks of `sieve`, `crc` and `banks`, final results and total M-cycles equal on RV32".

### L10. Two Key points say more than the chapter shows
- **Location:** Key points: "at no gain in size"; "Every operation keeps the guest statement it came from".
- **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** "At no gain in size" can mean either "it does not grow" or "it does not shrink". Raising grows the blocks, from 3,073 to 3,090 operations. Of the 4,279 operations in `w`, 1,016 have no origin, as §4.6 itself says.
- **Smallest fix:** "…states what the specification's bit layouts mean; it makes blocks slightly larger, not smaller." "Every operation that computes something keeps the guest statement it came from."

---

## Across the chapter boundary

- **Assumed but not established:**
  - Origins and their format. §4.1 says Chapter 3 tagged statements, and §4.6 says "the design note" fixed the identifiers in Chapter 1. Neither chapter says either thing, and the reader has never met the design note (M5).
  - Statement paths (`body/1`, `fetch/0`, `check`). Chapter 1 numbered DAA's statements from 0 but never introduced paths.
  - MLIR. It is cited, and the reader learns only "dialects and the passes between them" (M8).
  - Python and Z3 as a dependency, against §P.7 (L6).
  - The Preface's promise that "a new host costs a dialect (Chapter 4)". The code comment calls `w` "host-neutral 32-bit words"; the text never says whether `w` is the RV32 dialect or a common one beneath all hosts. Whether a new host costs a dialect is not shown, which is fine if Chapter 8 shows it, but the chapter could say so.
- **Re-explained, consistently:**
  - the two tokens and which classes go on which (§2.6);
  - `@n`;
  - the class checks (§3.3);
  - the bus handler;
  - the carry as a bit of a 9-bit sum (§1.2);
  - exits that write each changed location once (§3.3);
  - CompCert (§1.5);
  - p-code and SLEIGH (§1.2);
  - Chapter 3's 10.2, 7.6 and 11.7.

  Chapter 2's argument that cycle-exactness costs nothing pays off visibly: the C has no cycle counter, where Chapter 3's C had `cyc += …`.
- **Contradicted:**
  - §2.6 defines an effect token as a value each effectful operation takes and returns. Here tokens are attributes nothing reads (H2).
  - §2.6 says private accesses need ordering "only when they may touch the same address", and that the rest of SSA may be deleted "under the usual rules". `dce` never removes an access, even an unused private load. This is conservative and harmless, but unstated.
  - §3.5's probe folding against §4.6's mid-block interrupt (M6).
  - Chapter 1's statement numbering from 0 against "the first statement" (M5).
  - Chapter 3's 0x015A listing (`sieve`, a store) against Chapter 4's (`crc`, a load) (L2).
  - Chapter 1's sampling with boundary values against the uniform block check (M4).
- **Difficulty jump:** downward for most of the chapter, for this reader. SSA, dominance in a tree, masks driven by a bound on significant bits, and constant folding are home ground, and §4.1 to §4.4 read quickly. The steep places are two:
  - §4.5 introduces SMT and per-rule validation in two paragraphs and frames them oddly (M3). It also claims a coverage the code does not have (H1).
  - §4.6 rests on identifiers from a document the reader has never seen (M5).

  The rigor expected also drops. Chapters 1 and 3 were exact about what is exhaustive, sampled or unchecked. Chapter 4 says "every rule instance" and "every block" where the coverage has holes.
- **Ideas in the wrong place:**
  - "Records" appear in §4.2's table before §4.3 says what a record is.
  - Z3 is named in Figure 4.2's caption before the text defines it (L4).
  - "Five levels" comes before anything lists them (L1).
  - "Extraction" is a Chapter 5 term used in §4.4 (L5).
  - The blame loop of §4.6 is introduced nowhere (M4).
  - The x86 motivation for flag values belongs with the hosts that have flags, or with Chapter 5's selection (M2).

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 4 | Where defined | Note |
|---|---|---|---|
| residual language | §4.1 ¶1 | §4.1 ¶1 (bold) | ok |
| closed under partial evaluation | §4.1 ¶1 | §4.1 ¶1 (inline) | ok |
| dialect | opening ("a stack of dialects, each a small language") | §4.2 (bold); Preface P.1 | glossed in the opening; ok |
| origin | opening ("remembers the guest statement"); §4.1 | §4.2, before the first listing (inline) | format never defined; bank missing (M5) |
| SSA, phi, dominance | §4.1, §4.2 | assumed (§P.7) | SSA said to answer sharing; it does not here (M1) |
| tokens `m`, `t` | §4.1 ("explicit tokens") | Ch. 2 §2.6 (effect token, bold) | pointer in §4.2; read by nothing (H2) |
| projection | §4.1 | §4.3 (flag value, bold) | ordinary sense first; ok |
| lifting, `lift` | §4.1, last ¶ | §4.1 (bold) | "two steps already built" though `lift` is new here |
| p-code, SLEIGH, remill | §4.1 | Ch. 1 §1.2; §4.1 (link) | ok |
| MLIR | §4.2 | citation only | not said that the book does not use it (M8) |
| `g`, `f`, `w` | §4.2 table | §4.2 table | ok; `w.const` not listed |
| record | §4.2 table | §4.3 ("a record, not a number") | **before def** (minor) |
| region, terminator, `exit`, `if` | §4.2 | §4.2 (inline) | ok |
| `%n:w` | §4.2 listing | after the listing | ok; numbering order unexplained (L3) |
| `016D:body/1` | §4.2 listing | §4.2 ("the path of the statement in its template") | path syntax and counting from 0 never stated (M5) |
| `@n` | §4.2 | Ch. 2 §2.6; §4.2 | text says only accesses on `t` carry it; the code stamps every access |
| `unknown` (class) | §4.2 listing | Ch. 2 §2.6 (effect bitset) | ok |
| `m1, t2` token numbers | §4.2 listing | nowhere | undefined (L3) |
| volatile effect | §4.2 | §4.2 (bold, same ¶) | ok |
| C's `volatile` | §4.2 | assumed | ok; LLVM's not discussed (M8) |
| flag value | §4.3 | §4.3 (bold) | ok |
| `add8`, `sub8`, `res`, `c`, `h`, `:rec` | §4.2 table | §4.3 | ok |
| flag shapes ("ten") | §4.3 | §4.3 list | the list counts eleven; the code has twelve (H1) |
| progressive lowering | §4.4 | §4.4 (bold) | ok |
| levels ("five") | §4.4 | never listed | (L1) |
| bound on significant bits, mask | §4.4 | §4.4 (inline) | ok; decisions not rule-checked (H1) |
| `ram.ld8`, `bus.rd` | §4.2 table | §4.4 | ok |
| extraction | §4.4 | Chapter 5 | **undefined** (L5) |
| translation validation | §4.5 | §4.5 (bold) | then applied to rule checking (M3) |
| rule, rule instance | opening ("rule by rule"); §4.5 | §4.5 ¶2 (inline) | not in `glossary.js`; collides with "instance id" |
| exhaustive validation | §4.5 | §4.5 (bold); "exhaustive" Ch. 1 §1.7 | ok |
| Z3 | Figure 4.2 caption | §4.5 ¶3 | **before def** (L4) |
| SMT solver, unsatisfiable, bit-vector | §4.5 ¶3 | §4.5 ¶3 (bold; inline) | ok |
| block check | §4.5 ¶4 | §4.5 ¶4 (inline) | §4.6's blame uses another procedure (M4) |
| planted bug | §4.5 | §4.5 | ok |
| cross-ISA correspondence | §4.6 | §4.6 (bold) | ok |
| the design note | §4.6 | not in any chapter | **undefined** (M5) |
| instance id | §4.6 | §4.6 (inline) | collides with "rule instance"; no bank in the code (M5) |
| JIT, guest instruction boundary | §4.6 | Preface; Ch. 1–2 | ok |

---

## What worked

- **§4.1's four gaps.** "One order serves two purposes", data dependence and time, is the clearest statement I have read of why an emulator's IR cannot be a plain sequence. Each gap gets one decision, which is the right shape for a design chapter.
- **The DEC block, followed from `g` to C.** The same seven lines go through every level, the half borrow of `B − 1` ends as `(B & 15) < 1`, and the check compares all four listings verbatim. I could verify every origin against the template by hand.
- **Masks driven by a bound on significant bits.** The 9-bit against 8-bit example says exactly when a mask is needed, and it is the right amount of analysis for a lowering this size.
- **Dominance in a tree.** Stating the no-phi rule as "visible in the region that defines it and in the regions nested after it" is precise and short, and it is true of the blocks Chapter 3 makes (M7 is about later chapters, not this one).
- **The definition of a volatile effect.** "Exactly once, in order, at its time", with "even when its result is unused", and C's `volatile` described as "the same promise without the time", tells a compiler writer exactly what may not be done.
- **Narrow widths turned into proof.** 68 of 73 instances enumerated, 1,924,872 cases that reproduce from the figure's bars, and Z3 for the five that are too wide: this is Chapter 1's exhaustive habit carried into compiler validation, and Figure 4.2 shows it at a glance.
- **The planted bug.** A concrete counterexample, 0 − 1 giving 255 against 4,294,967,295, then a blame that names one rule and one guest statement. That is the demonstration a skeptical reader wants, even if the check behind it needs to be the same one (M4).
- **The Careful box.** It names what the rule check does not prove, which is the right habit. It needs extending (H1), not removing.
- **The origin accounting.** 3,263 + 823 + 193 = 4,279, with a reason why the 1,016 carry no origin, and an assertion in the check that no other operation lacks one.
- **The honest cost paragraph.** "What the stack buys is not speed" is the right conclusion, and 2.1%, 0.7% and 2.6% support it, even though the stated cause is wrong (M2).
- **Figure 4.1 as a map.** One arrow per pass, with the check that holds it in red, is the most useful figure in the chapter. It already shows honestly that `lift` is checked differentially and the C emitter only on RV32, which the prose should match (H1).
- **The check script.** It asserts every number, compares the listings verbatim, reproduces the planted bug and its blame, and runs in 8.5 seconds with Z3.

---

## Top five issues, ranked by harm

1. **H1:** The rule check validates the 73 instances found in templates, with operands at full width, and ten flag patterns. The blocks also contain `ult(16,16)` (282 operations from class checks), the lowering's folding and mask-omission paths, and two raising patterns that produce 23 of the 81 raised flags. None of these is rule-checked, yet the chapter says every rule is.
2. **H2:** The effect tokens are attributes that only the printer reads. `verify`, `run`, `dce`, `lower` and Chapter 5 ignore them, and the order of effects is the order of the list. "Made real" and "effects are ordered by two tokens" give the reader the wrong model.
3. **M4:** The block check is 200 uniformly random states with an address-blind bus. With the planted bug it catches 12 of the 39 blocks with an 8-bit subtraction, and not 0x0165. The blame in §4.6 comes from a different, boundary-biased loop that the chapter never introduces, and H1's gaps rest on this check alone.
4. **M5:** Origins are credited to "the design note", to Chapter 1 and to Chapter 3, none of which mentions them. They are said to include the bank, but the code leaves it out, so `banks`'s three blocks at 0x4005 share their origins. And `body/1` is called "the first statement".
5. **M2:** The 3 percent is attributed to raised flags, but raising changes no instruction on RV32. The difference is in blocks that access memory at addresses known only at run time.
