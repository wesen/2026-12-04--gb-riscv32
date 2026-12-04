# Newcomer review: Chapter 8, New targets

Reader profile: has written compilers (SSA, lattice dataflow to a fixpoint, liveness, dominance, register allocation, instruction selection, interpreters). Knows nothing about emulation, the Game Boy, binary translation, GPUs, hardware description or high-level synthesis, decompilation, or WebAssembly's control flow beyond what a compiler writer knows and what the Preface and Chapters 1 to 7 teach.

Files read, in order:
- `review/07-newcomer.md` and `review/07-notes.md`, for depth, tone and triage.
- `chapters/00-preface.md` whole, and `01` to `07` skimmed for definitions and for every promise about Chapter 8 (grep for "Chapter 8", "§8.", "hosts that are not CPUs", "hardware description", "makes that pass fast", "PPU as a target", "GPU", "structur"), with their Key points read closely. Read closely: §1.3 to §1.5, §2.1 to §2.5, §3.3 to §3.5, §5.6, §6.4 to §6.6, §7.3 to §7.8.
- `harness/glossary.js` and `STYLE.md`.
- `chapters/08-targets.md`, from first line to last. I viewed `figs/out/08-structure.png` and `08-pixels.png` at their markers.

I opened code only to compare it with the prose:
- `lib/targets/cas.js`, `structure.js`, `pixels.js`, `rtl.js`, `hle.js`, `recover.js`; `lib/gb/crcirq.js`;
- `tools/host/targets.js`, `tools/host/static.js` (`blocksOf` with `basic` and `stops`), `checks/08-targets.js`, `checks/out/targets.json`;
- `figs/08-structure.js`, `figs/08-pixels.js`, `sketches/08-targets/pixels.js`.

Five claims sent me further:
- `lib/gb/machine.js` (the PPU's `draw`, LCDC handling): what the pixel function must agree with.
- `lib/gb/bench.js`: `crc`'s source, which the chapter names by its labels but never shows.
- `lib/gb/smc.js` and `lib/sem/specialize.js`: whether code in RAM has a residual program (§8.1's invalidation case).
- `lib/gb/disc.js`: the variants behind §8.1's counts.
- GHC's implementation of Ramsey's translation ([`GHC.Wasm.ControlFlow.FromCmm`](https://hackage.haskell.org/package/ghc-9.10.3/src/GHC/Wasm/ControlFlow/FromCmm.hs)), to compare `structure` with it. I could not fetch the paper itself.

I ran `node checks/08-targets.js` (it passes, in 87 s) and `node harness/check.js chapters/08-targets.md` (0 errors, 0 warnings). I did not run `node tools/host/static.js` or `node tools/host/targets.js`. Scratch scripts in `/tmp/exp8` require the book's modules. Nothing in the repository was written but this report. With them:
- `share` on `disc` and its five variants, keyed by residual text, by residual text with temporaries renumbered, and by bank, address and instruction bytes. I also looked for equal keys with different guards (known registers) or banks.
- `walk` on all five programs with both kinds of block, counting fallbacks, branches never taken, and nodes whose arms need an extra WebAssembly label. I also mutated `br` depths in `crc`'s structured program and ran `walk` again.
- `pixel` on three variants of `split` that write LCDC (map select, tile data select), SCY and video RAM in mid-frame. I timed `frame`, `pixel` with the log built once, and the machine's frame-exact draw.
- `lower` and `resources` on every template, counting additions per state by width and with and without the fetch address. I also lowered `INC [HL]` with its flag statements moved before its store.
- Every single-latch deletion (1,279) against 20 random cases, and the surviving ones against 200, five times.
- `crcirq` with three other handlers: one that reads D, E, L and B; one that changes HL, D and B; one that maps another bank and reads the interrupted PC from the stack. Each ran with the probe and without it.
- `typeFacts` and `disassemble` on two small guests: a loop count equal to a loaded ROM address, and a load from a constant ROM address.

Counts: **2 high, 3 medium, 14 low** (the ten most useful low items are listed; the other four are in the term inventory and "Across the chapter boundary").

Numbers I checked and found consistent:
- §8.1: 212 translations by address, 68 by content; new per program 35, 11, 11, 7, 3, 1; Chapter 2's programs 98 and 63. Renumbering temporaries after dead-code removal changes neither count.
- §8.2:
  - `crc`: 4 irreducible edges, 32,831 of 69,630 transitions through the dispatcher; 90,012 basic blocks (+29 percent), none through it. Its block at `byte` contains `bit` and exits to `nox` and 0x0165.
  - `cold`: 6,648 through the dispatcher with either kind of block.
  - `sieve` and `banks` have 3 and 6 irreducible edges.
  - Every basic-block graph is reducible.
- §8.3:
  - For `still`, `wave` and `split`, frame 3 from the trace equals the cycle-exact picture, and read at VBlank it equals the frame-exact picture.
  - The two engines' traces are equal.
  - `wave` writes SCX 144 times in the frame; `split` writes BGP twice inside mode 3.
- §8.4: 511 × 200 = 102,200 cases; 1,032 states, one per M-cycle of each longest path; 16 templates fork; at most 16 pipeline bits (21 templates reach it); at most five additions (`ADC A, n8`, `SBC A, n8`). The listing is `INC [HL]`'s.
- §8.5:
  - `crc`: 290,203 steps against 12 (11 instructions and one host call).
  - The `crcirq` table, row by row; 520,372 − 68 = 520,304.
  - RV32: 73,977 / 519,489 = 0.142, against 4.65 from `static.json`.
  - The tables give every pass's M-cycles.
- §8.6: 113, 121 and 125 lines; never halts, 22,240, 24,256; `L_01AA + 1` appears; one table of four words at 0x0177; one data fact; one dynamic fact.

The claims that disagree with the code or with measurements I could make are in H1, H2, M1 to M3, L1, L5, L6 and L7.

---

## High

### H1. `structure` is not WebAssembly: its `br` indices ignore the label every `if` and `br_table` arm adds, and `walk` cannot tell
- **Location:**
  - §8.2: "`br n`, which leaves the n-th enclosing `block` or starts the n-th enclosing `loop` again"; "`structure(g)` in `lib/targets/structure.js` follows Ramsey's translation".
  - §8.2: "`walk(prog, g, m)` runs the structured program beside the machine. At each block it checks that the machine is at that block, runs the block, and takes the branch the machine's PC selects. Each program ends with the machine's state and M-cycles."
  - §8.2: "So the choice of block is a choice about the host."
  - §8.7: "`show(prog)`"; the code's comment on `show` says "in WebAssembly's terms".
- **Category:** the text is wrong in a detail that decides whether the output is valid; untested claim; missing measurement.
- **Severity:** high.
- **What I did not understand:** I read §8.2 as "here is Ramsey's algorithm, validated by running it". Three things do not hold.
  - **Indices.** In Ramsey's translation each arm of a conditional is translated in a context with one more frame, and a `br`'s index counts it. GHC's implementation, which follows the paper, pushes `IfThenElse` for both arms. Its `index` is `1 + index label context` past every frame. `structure` translates a node's branches and the dispatcher's entries in the unchanged context (`doBranch(x, t, ctx)`). Example, `sieve` with basic blocks:
    - Node 0:363 has two arms placed inline, `PC = 0x0192` and `PC = 0x0170`.
    - Inside the first arm is `br 3 ;; the dispatcher`.
    - However WebAssembly encodes two inline arms (`if … else`, or a `block` with `br_if`), the first arm is inside one more label, so the index must be 4.
    - A node whose other arms are all `br` can be emitted with `br_if` and is unaffected. Nodes with two or more inline arms: 64 in `cold`'s graph of Chapter 7 blocks, and 1 to 3 in each other graph.
    - Every dispatcher entry placed inline (`crc`: 0:256 and 0:336) needs a `block` of its own under `br_table`, which shifts every index inside it.
  - **`walk` checks what the program says, not WebAssembly.** It interprets `br n` by the same label-free rule, so it cannot see the above. The final state is the machine's by construction: the machine runs every block, and the dispatcher interprets until it reaches an entry. A branch sent to the dispatcher by mistake therefore passes:
    - I redirected each of the four `br`s of `crc`'s basic-block program that do not go through the dispatcher to the dispatcher's loop. All four runs end in the machine's state and M-cycles. One of five off-by-one mutations also passed.
    - The check catches the first kind only for `crc`, because it asserts `crc`'s dispatcher count is 0. For `sieve`, `banks`, `cold` and `disc` it asserts only the state.
    - `walk` checks only the branches a run takes. Never taken: 18 of `sieve`'s 40 structured branches (Chapter 7 blocks), 231 of `cold`'s 450, 42 of `disc`'s 65.
  - **No WebAssembly.** No module is built, run or counted. The conclusion "long blocks … pay for them at the dispatcher" rests on transition counts with no cost. `crc` makes 69,630 transitions with 32,831 through the dispatcher, against 90,012 with none, and the chapter does not say which costs less.
- **Smallest fix:**
  - Code:
    - In `structure`, translate the arms of a node with two or more inline arms, and every dispatcher entry, inside a frame that `depth` counts, as Ramsey's `IfThenElse` does. Or give each inline arm a `block`, with `br_if` for the arms that branch. Make `walk` count the same frames.
    - Add a static check: resolve every `br` to the node it reaches and compare that node with the graph's edge, for every edge, taken or not.
    - Assert the dispatcher and fallback counts for all five programs.
  - Text, §8.2: "`structure(g)` follows Ramsey's translation: each `loop`, each `block`, and each arm of a choice is a frame, and `br n` counts frames. `walk` runs the program on the machine's blocks and checks that each block it enters is the machine's; `check(prog, g)` resolves every `br`, taken or not, to the block it reaches."
  - Add, unless a module is built and counted: "This section does not build the WebAssembly module, so it counts transitions, not host instructions."

### H2. The chapter does not reach the hosts the Preface and Chapter 2 promise, and its one cost claim for them is unmeasured
- **Location:**
  - §P.1: "Chapter 8 takes the same stack to hosts that are not CPUs"; table row 8, "What changes when the host is a GPU, a structured target or hardware? | four more lowerings".
  - §P.1: "The hosts are, in order of appearance: … a GPU, for the Game Boy's picture processing unit; and register-transfer-level hardware as the last target."
  - §P.3: "a new host costs a selector, a set of rules and a cost model (§5.6) rather than a new compiler".
  - §2.5: "Chapter 8 makes that pass fast."
  - §8.3: "Drawing that trace's frame in parallel gives the cycle-exact picture at the frame-exact engine's cost: one pass per frame, as §2.5 promised"; Key point 3, "Drawing … in parallel".
- **Category:** cross-chapter (promises contradicted); missing measurement.
- **Severity:** high.
- **What I did not understand:** I came to the chapter expecting the dialect stack of Chapter 4 taken to a GPU, a structured target and hardware, each measured. What it builds:
  - **Not the stack.** No module in `lib/targets` requires anything from `lib/ir`: `g`, `f` and `w` go nowhere new.
    - `cas` and `structure` use Chapter 3's residual blocks; `rtl` lowers `sem` templates directly.
    - `pixel` is a second, hand-written copy of `PPU.draw` in `machine.js`, not lowered from anything.
    - None of the targets costs "a selector, a set of rules and a cost model"; each is a new program.
  - **No GPU.** `frame` is a JavaScript loop over 23,040 pixels. "In parallel" describes what a GPU could do; nothing runs on one, and no shader or vector code is written.
  - **No cost.** "At the frame-exact engine's cost" and §2.5's "fast" are not measured in the cost unit or any other. I timed plain JavaScript on this machine (not the book's unit, and sequential).
    - One frame of `wave` through `pixel`, with the video log built once, took 0.85 ms. The machine's frame-exact draw of 144 lines took 0.09 ms, about 9 times less. Each pixel makes four binary searches.
    - `frame(trace, k)` also rebuilds the log from the whole trace on every call (28,741 entries after 60 frames) and took 3 to 5 ms.
    - "One pass per frame" is true of passes, not of cost.
  - **Not the last target.** Register-transfer level is §8.4 of six; §8.6 says "The last target is source code". Nothing is written in a hardware description language, synthesized or costed.
  - **Not four lowerings.** The chapter has six sections. Content-addressed caching and high-level emulation are not lowerings, and §8.6 goes the other way.

  The chapter's body is careful ("which a GPU or a vector unit can compute together"). But a reader who trusts §P.1 and §2.5 leaves believing the book's IR was carried to three non-CPU hosts and measured there.
- **Smallest fix:**
  - §P.1: "Chapter 8 takes the specification and the specializer's blocks to targets that are not CPUs: structured control flow for whole-program WebAssembly, the PPU as a data-parallel function, and the templates as register-transfer machines. It also shares translations by content, replaces a routine with a host function, and recovers source from a ROM." Drop "a GPU" and "as the last target" from the list of hosts, or add a GPU (a compute shader of `pixel`) and measure it. Table row 8: "structured, data-parallel and register-transfer targets".
  - §2.5: "…and Chapter 8 makes that pass a function of the trace, which a data-parallel host can compute at once."
  - §8.3: "…gives the cycle-exact picture in one pass per frame, whose 23,040 pixels a data-parallel host can compute at once. Computed one pixel at a time, as here, each pixel makes four binary searches, and the pass costs more than the frame-exact engine's draw." Key point 3: "computed pixel by pixel from the frame-exact engine's trace".

---

## Medium

### M1. "A translation depends only on its residual program": only its code does; its guard and its links depend on where it runs, and the invalidation case cannot arise here
- **Location:**
  - §8.1: "The JIT of Chapter 6 and the recompiler of Chapter 7 key a translation by bank and address. A translation depends only on its residual program, however, and two blocks with the same residual program can share one translation."
  - §8.1: "A page rewritten to code it held before finds its old translation again, under the old key, instead of translating it again. `smc` gains nothing from this…"
  - Key point 1.
- **Category:** the text is wrong in part; missing motivation; cross-chapter.
- **Severity:** medium.
- **What I did not understand:**
  - **What is saved.** The key is a hash of the specializer's output, so the specializer has already run on the block before the cache can be asked. What sharing saves is what follows: C compilation, or a selector. Finding a translation from PC still needs a table keyed by bank and address. Neither point is stated.
  - **Guards.** With known registers (§7.5), `sieve`'s block at 0x015D and `cold`'s block at 0x015D have the same key. `sieve`'s guards test A, D, E and SP; `cold`'s test only SP. A shared translation that carried its guard would test the wrong registers.
  - **Links.** In `banks`, the blocks at 0x4005, 0x400B and 0x400C have the same key in banks 1, 2 and 3. Their exits go to 0x4005, 0x400B, 0x400C and 0x400F, and each must reach its own bank's block, which is why §7.5's direct jumps test the bank. Chapter 6's translations hold chain slots patched per block (§6.4), so they cannot be shared as they are.
  - **Chapter 6 has no residual programs.** Its tier 2 copies a stencil per instruction from the bytes (§6.3; §3.7's parenthesis), so "depends only on its residual program" describes Chapter 3's and Chapter 7's blocks, not Chapter 6's.
  - **Invalidation.** Code in RAM gets no residual program: §3.4 says "Code in RAM gets no blocks", and `specializeBlock` at `smc`'s 0xC100 returns none. So the case in the second paragraph cannot arise with this book's specializer, and that, before the new values, is why `smc` gains nothing.
  - **Why the residual and not the bytes.** Keyed by bank, address and instruction bytes, the six programs make 74 translations; by residual text, 68. Seven times, a block's residual program equals one already made at another address (for example `disc`'s 0x01DF and the one-argument variant's 0x01DE). That comparison is the reason to hash the residual, and the text does not give it.
- **Smallest fix:** "A translation's code depends only on its residual program. Its entry guard (§7.5) and its links to other blocks (§6.4, §7.5) depend on where it runs, so a content-addressed cache keeps them under bank and address and shares only the code. The key exists only after the specializer has run, so the cache saves the lowering and compiling that follow. Keyed by instruction bytes instead, the six programs would make 74 translations, because some residual programs recur at other addresses." For invalidation: "This book's specializer makes no residual program for code in RAM (§3.4), so the case does not arise here. A JIT that specialized code in RAM would find a page rewritten to code it held before under its old key."

### M2. The schedule was not "done" by Chapter 1, and five adders are not an allocation
- **Location:**
  - §8.4: "The loaded byte and its increment cross from cycle 1 to cycle 2 in 16 bits of pipeline register."
  - §8.4: "No template needs more than 16 bits of pipeline register. No state computes more than five additions, which `ADC` and `SBC` reach with their 9-bit sum and 5-bit half-carry sum. A datapath shared by all 511 machines therefore needs at most five adders."
  - §8.4: "This is the allocation step, done by counting, and binding each addition to one of them would finish it. The scheduling step, usually the hard part of high-level synthesis, was done when Chapter 1 wrote down the M-cycle of each access, for a different reason."
  - Key point 4.
- **Category:** the text is wrong in part; overstated claim.
- **Severity:** medium.
- **What I did not understand:**
  - **The schedule of what?** Chapter 1 fixed the cycle of each bus access. The cycle of every other operation is fixed in `lower` by where its statement stands: "a statement after event k computes in cycle k".
    - `spec.js` writes `INC [HL]`'s flags after its store, so FZ and FH are computed in cycle 2 from the loaded byte, which must be kept. That gives the 16 bits.
    - I moved the three flag statements before the store: same results on 500 random states. FZ and FH are then latched at the end of cycle 1, only the incremented byte crosses, and the total is 8 bits.
    - So 16 bits, and "no template needs more than 16", are properties of the order the specification's author chose. Choosing that order against a cost is the scheduling step, and it is not done here.
    - Nor is the clock period a constraint: `ADC` chains two 9-bit and two 5-bit additions in one cycle, which an HLS scheduler would weigh against adding cycles. Here the cycle is the M-cycle, fixed by the bus.
  - **The fifth addition.** The sums of `ADC` and `SBC` are four additions. The fifth is the 16-bit operand-fetch address, `add(pc0, 0x1)`, which `lower` itself adds in `ADC A, n8` and `SBC A, n8`; `ADC A, B` has four.
  - **Widths.** The additions run from 5 to 17 bits wide (`ADD HL, rr`). Five shared adders must each be 17 bits, or the count must be per width (at most 2, 2, 2, 1, 2 and 1 of widths 5, 8, 9, 13, 16 and 17).
  - **What the count leaves out.** PC's advance: the step sets PC past the instruction before the body runs (§1.3), and `simulate` starts from that. The decoder that picks one of the 511 machines. The multiplexers in front of shared adders, which binding adds. The comparators, logic and registers that allocation also counts.
- **Smallest fix:** "…16 bits of pipeline register, because the template computes its flags after the store; computed before it, they would be latched in cycle 1, and 8 bits would cross. Chapter 1 fixed the cycle of each bus access; the cycle of every other operation here is where its statement stands, which a scheduler would choose. No state computes more than four additions, which `ADC` and `SBC` reach with their 9-bit sum and 5-bit half-carry sum; when an operand is fetched in the same cycle, its address is a fifth. Five adders of 17 bits would serve every state. That bounds the adders only: binding, its multiplexers, PC's increment and the decoder that chooses among the 511 machines are not built here." Key point 4: "…which need at most five adders, if each is 17 bits wide."

### M3. `typeFacts` names a number when its value coincides with an address, not when it flows to a load, and leaves constant ROM addresses as numbers
- **Location:**
  - §8.6: "`LD HL, $0177` loads a value that a load then reads through, so it is the address of data."
  - §8.6: "the immediate equal to that target becomes a name"; "Each fact came from a place: the instruction set, the analysis, or a run."
  - Key point 6.
- **Category:** the text is wrong (about the rule); untested claim.
- **Severity:** medium.
- **What I did not understand:** I read "a load then reads through" as dataflow: the register's value reaches a load's address. The code names an `LD BC/DE/HL/SP, n16` immediate if its value is any address any load of the program may read (`loads.has(…)`). It names a `dynamic` immediate if its value is any place a run's `JP HL` went. Two small guests, each with `table` at 0x0200 holding 0x42:

  | Program | What it does | matching | result | shifted result |
  |---|---|---|---|---|
  | `count` | `ld hl, table` then `ld a, [hl]`; separately `ld bc, $0200` as a loop count | yes | 512 | **513**: `LD BC, L_0200` was renamed |
  | `absload` | `ld a, [table]`, a load from a constant ROM address | yes | 66 | **0**: no fact covers `LD A, [n16]`, so it stays `$0200` |

  The chapter's own test, inserting a byte and running, catches both, which speaks well for the test. But the text describes the rule as evidence that the value is an address. It is a guess from equal values, and one kind of address, a constant operand of a load or store, has no rule. `disc` has neither case.
- **Smallest fix:**
  - Text: "`LD HL, $0177` loads a value equal to an address some load reads, so it is taken for the address of data. That is a guess from equal values: `typeFacts` does not follow the register to the load, and would also name a count equal to such an address. A load or store at a constant ROM address, `LD A, [n16]`, has no rule here; `disc` has none."
  - Code: name `[n16]` operands below 0x8000. For `data`, require that the analysis's value set for the register at the load is the immediate.

---

## Low (the ten that would help most)

### L1. The 102,200 cases rarely carry into a high byte, and "catches … a latch left out" holds for most latches, not all
- **Location:** §8.4: "For each of the 511 templates, on 200 random states and memories, … 102,200 cases in all. The comparison catches a multiplexer with its arms swapped, and a latch left out." **Category:** untested claim. **Severity:** low.
- **What I did not understand:**
  - States are uniformly random, so a 16-bit increment carries from its low byte into its high byte once in 256 cases, fewer than once in a template's 200.
  - Of 1,279 single-latch deletions, 20 pass 20 random cases:
    - seven copy a register to itself (`LD B, B`), and three more can never be seen (`AND A, A`'s and `OR A, A`'s A, `SBC A, A`'s carry);
    - the other ten are `DAA`'s carry and nine high bytes of 16-bit increments and decrements: B in `INC BC` and `DEC BC`, D in `INC DE` and `DEC DE`, H in `INC HL`, `DEC HL` and the `[HL+]` and `[HL-]` loads and stores.
  - Rerun five times with 200 cases each, as the main comparison runs, the high-byte deletions were caught in 1 to 5 of the 5 trials. The check asserts only that more than 95 percent of first-latch deletions are caught at 20 cases (463 of 480).
- **Smallest fix:** Make half the states put each location at 0, 1 or its largest value, as Chapter 6's check does (§6.6). Then: "…catches a multiplexer with its arms swapped, and every latch left out but those that write a location's own value."

### L2. `crc`'s loop is never shown, and two sections reason about its labels
- **Location:** §8.2: "the block that starts at `crc`'s `byte` runs on through the first pass of the bit loop, up to its `JR NC`, and leaves at the XOR or at `nox`"; §8.5: "`crc`'s loop, from `byte` to the `JR NZ` that closes it". **Category:** assumed but not established. **Severity:** low.
- **What I did not understand:** `byte`, `bit` and `nox` appear nowhere before Chapter 8; Chapter 3 shows only the residual program of `SLA E; RL D; JR NC`. Without the source I could not see why the block "enters the bit loop at two places", or where §8.5's passes begin and end.
- **Smallest fix:** In §8.2, print the 19 lines from `byte:` to `jr nz, byte` from `lib/gb/bench.js`, and refer to that listing in §8.5.

### L3. §8.1's breakdown of the 68 accounts for 58
- **Location:** §8.1: "`disc` needs 35 translations; the variant with 255 rounds and one argument needs one more than the variants before it, its round count's compare. The variants whose argument list has another length make more, 11 each". **Category:** number noise. **Severity:** low.
- **What I did not understand:**
  - The variants add 11 (1 round, one argument), 11 (7 rounds, three), 7 (33 rounds, `FF FF`), 3 (100 rounds, `18 FE`) and 1 (255 rounds, `C9`). The text gives 35 + 11 + 11 + 1.
  - The 7 and 3 come from the compare and the blocks discovery decodes from other argument bytes (§7.8).
  - The 255-round variant also has "another length"; it needs one only because the one-argument variant came first.
- **Smallest fix:** "The five variants add 11, 11, 7, 3 and 1. The two with one argument byte or three add 11 each, because every address after the arguments moves… The two with two other argument bytes add 7 and 3, for the round count's compare and the blocks discovery decodes from those bytes (§7.8). The last, with 255 rounds and one argument, finds all but its compare already made by the first."

### L4. "All five programs" are never named, Figure 8.1 draws four, and two of Chapter 7's graphs are reducible
- **Location:** §8.2: "The blocks of Chapter 7 make irreducible graphs"; "make reducible graphs for all five programs"; Key point 2; Figure 8.1. **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - The check walks `sieve`, `crc`, `banks`, `cold` and `disc`, and the figure omits `disc`.
  - With Chapter 7's blocks, `sieve`, `crc` and `banks` have 3, 4 and 6 irreducible edges; `cold` and `disc` have none.
  - `disc`'s walk also interprets 192 instructions in the fallback, which no count reports.
  - Separately, 69,630 is the blocks `crc` runs; its transitions are one fewer.
- **Smallest fix:** "The blocks of Chapter 7 make irreducible graphs for `sieve`, `crc` and `banks` (3, 4 and 6 edges); `cold`'s and `disc`'s are reducible." And "…for `sieve`, `crc`, `banks`, `cold` and `disc`". In the caption: "`disc` is not drawn."

### L5. The host function's guards are in the code, not the text, and Key point 5 states too little
- **Location:** §8.5: "`crcHost` … computes the same final registers and flags"; "The routine must make no access a device can see, no interrupt may fall inside it, and it must take the guest's time"; Key point 5: "A host function can replace a routine when it takes the routine's M-cycles and stops before the next device event." **Category:** unexplained code. **Severity:** low.
- **What I did not understand:**
  - `crcHost` refuses HL ≥ 0x2000, which is how "no access a device can see" is enforced: every byte then comes from ROM bank 0.
  - `withHLE` calls it only with MODE 0, no EI pending, no HALT bug armed and no enabled interrupt pending.
  - The C version in `hleProgram` has no budget: it is the second row's function, right for `crc` because `crc` runs with interrupts off.
- **Smallest fix:** "`crcHost` runs only if HL is below 0x2000, so that every byte it reads is in ROM bank 0, and `withHLE` calls it only at an instruction boundary where no interrupt is due and EI's delay is not pending." Key point 5: "…when its inputs are checked, it makes no access a device can see, it takes the routine's M-cycles, and it stops before the next device event." After the C sentence: "The C function takes no budget: `crc` runs with interrupts off."

### L6. The table's second row loses 812 M-cycles without a reason, and "pass" and "inside it" mean two things each
- **Location:** §8.5 table, row "exact M-cycles, ignoring the probe": 519,560. "Each pass's M-cycles depend only on whether the bit shifted out was 1" against "the pass's M-cycles, since within one pass every bit shifted out comes from that byte". "No interrupt may fall inside it." **Category:** number noise; confusing. **Severity:** low.
- **What I did not understand:**
  - Row 2 is the function with exact M-cycles, yet the total differs. It is 812 = 28 × 29 M-cycles: the handler runs 2 times instead of 30.
  - "Pass" is a pass of the bit loop in the first sentence and of the byte loop in the second.
  - In row 1, 30 interrupts fall inside the routine; none falls inside a host call.
- **Smallest fix:** In the paragraph after the table: "…the handler counts 2 frames instead of 30, and the run is 812 M-cycles shorter, the 28 runs of the handler it skipped." Use "bit" and "byte" for the two loops. "…no interrupt may fall inside a host call…"

### L7. On the hardware, the second limit reaches the CPU's trace, not only the pixels; and "Neither is needed" is unclear
- **Location:** §8.3: "Neither is needed."; "It also assumes the model's fixed timing … A data-parallel renderer for the hardware would need that dot as a function of the line, computed before the pixels." **Category:** confusing; the text is incomplete. **Severity:** low.
- **What I did not understand:**
  - I could not tell what neither is needed for. Read on, it means "for the right picture".
  - §2.1 says sprites and scrolling lengthen mode 3. A longer mode 3 starts HBlank later, and HBlank's STAT interrupt is what `wave` waits for. So on the hardware the CPU's timed trace depends on each line's contents.
  - The frame-exact engine would then not "produce the same timed trace" unless it computed each line's mode-3 length while the CPU runs.
  - In the model all of §8.3 holds. It also held for my variants of `split` that write LCDC's map and tile-data bits and SCY in mid-line (0 pixels differ), and it refuses a frame in which video RAM is written.
- **Smallest fix:** "Neither engine is needed to get the picture right." And "On the hardware, mode 3's length also moves the start of HBlank and its STAT interrupt (§2.1), so the CPU's trace depends on each line's contents: an engine must compute each line's length as the CPU runs, and only the pixels can wait."

### L8. §8.4 uses hardware words and a listing notation the reader has not met
- **Location:** §8.4: "latched", "multiplexers", "datapath", "finite-state machine", "functional units"; the listing's `w4:16`, `slice[0+4](rd5)`, `FZ <= w10`; "A **schedule IR** is…". **Category:** term used before definition; notation. **Severity:** low.
- **What I did not understand:**
  - In hardware usage a latch is level-sensitive; a value written at the end of a clock cycle is held in a flip-flop. A reader who goes on to an HDL text will meet "latch" as a different thing (and an inferred latch as a bug).
  - `slice[0+4]` is §P.4's `rd5[3:0]`; `:16` is a width; `<=` is a write at the cycle's end. None is said.
  - "Schedule IR" is defined in bold and never used again.
- **Smallest fix:** After the listing: "`w4:16` is a 16-bit wire, a value computed within the cycle; `x <= w` writes register x at the cycle's end; `slice[0+4](v)` is `v[3:0]`; a multiplexer chooses between two wires by a third." Say "registered" or "written at the end of the cycle" for "latched", or define "latch" for this chapter. Either use "schedule IR" (the RTL is one) or drop the definition.

### L9. Four methods are named without a source
- **Location:** §8.1 "64-bit FNV-1a" and "content-addressed cache"; §8.5 "high-level emulation" and "observational refinement". **Category:** sources (STYLE: "the first time a chapter names a method … it links the original source"). **Severity:** low.
- **What I did not understand:** Where each comes from. The chapter cites Ramsey, Coussy et al., Lee et al., pret and n64decomp, but none of these four.
- **Smallest fix:** Link the FNV hash's definition (Fowler, Noll and Vo), a content-addressed system or cache, an emulator known for high-level emulation, and a definition of refinement by observation, each at first use.

### L10. The opening and the Preface count the targets differently, and the opening's "two of its targets" are unnamed
- **Location:** Opening: "two of its targets change what an engine does inside and are judged by what stays visible outside"; §P.1: "four more lowerings". **Category:** confusing. **Severity:** low.
- **What I did not understand:** Which two (I take them to be §8.3 and §8.5), and which four of the six sections the Preface counts as lowerings.
- **Smallest fix:** "…and observation, since two of its targets, the picture from the trace (§8.3) and the host function (§8.5), change what an engine does inside and are judged by what stays visible outside." Fix §P.1 as in H2.

---

## Across the chapter boundary

- **Promises kept:**
  - §1.4: "Time needs no construct of its own: it is position in the body." §8.4 reads each template's events as its bus schedule, one state per M-cycle of the longest path, checked on every template.
  - §1.5's accuracy levels reappear as observers in §8.5, and the `crcirq` table separates what each observer sees.
  - §2.3's timed trace, with every write to video registers and video RAM at its T-cycle, is enough to draw the cycle-exact picture (§8.3), as claimed.
  - §3.5's horizon bounds the host function, and that is what keeps it exact. That held for every handler I tried.
  - §7.5's leaders and §7.6's hybrid pass are reused in §8.2 and §8.6.
- **Kept in part:**
  - §2.1: "Chapter 8 returns to the PPU as a target in its own right." The PPU becomes a function of the trace, but no host runs it (H2).
  - §5.6 to §8.2: a whole program arranged for WebAssembly's constructs, but no module, and indices that WebAssembly would read differently (H1).
  - §P.7: "hardware description (Chapter 8) … defined where first needed." High-level synthesis and register-transfer level are defined; the words the section then uses are not (L8).
- **Contradicted:**
  - §P.1: "the same stack", "a GPU", "register-transfer-level hardware as the last target" (§8.6: "The last target is source code"). And §P.3's "a new host costs a selector, a set of rules and a cost model" (H2).
  - §2.5: "Chapter 8 makes that pass fast" (H2).
  - §3.4: "Code in RAM gets no blocks", against §8.1's rewritten page that "finds its old translation again" (M1).
  - §6.3 and §3.7's parenthesis: Chapter 6's tier 2 binds bytes into stencils and makes no residual program, against §8.1's "The JIT of Chapter 6 … A translation depends only on its residual program" (M1).
- **Assumed but not established:**
  - That WebAssembly's `if` and `br_table` arms are labels a `br` counts (H1).
  - `crc`'s source and labels (L2).
  - The relation between §8.5's observational refinement and §1.5's simulation relation R. A host call breaks R at every instruction boundary inside it. Observational refinement is the end-to-end notion that replaces it, and the text could say so in one sentence.
  - What a GPU or vector unit computes "together", for a reader who knows neither.
- **Difficulty jump:** §8.4 introduces high-level synthesis, register-transfer level, schedule IR, pipeline registers, multiplexers, a finite-state machine, allocation and binding in three paragraphs, for a reader the Preface promised nothing about hardware. §8.1, §8.3 and §8.5 are well paced.
- **Ideas in the wrong place:** The `walk` paragraph comes before the example that shows what it counts. And Figure 8.1's "dispatcher" share mixes returns, which every kind of block sends there, with irreducible edges, which only long blocks do. `cold` shows the first; the text discusses only the second.

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 8 | Where defined | Note |
|---|---|---|---|
| content-addressed cache | §8.1 | §8.1 (bold) | no source (L9); what it saves and what it must not share (M1) |
| FNV-1a | §8.1 | nowhere | named without source (L9) |
| residual program, dead code | §8.1 | Ch. 3 §3.2, §3.3 | ok |
| translation | opening | Ch. 6, Ch. 7 | Chapter 6's are stencils, not residual programs (M1) |
| `block`, `loop`, `br n`, `br_table` | §8.2 | §8.2 | that `if` and `br_table` arms are labels is not said (H1) |
| structured control flow | §8.2 | §8.2 (bold) | ok |
| reducible, header | §8.2 | §8.2 (inline) | ok for this reader |
| irreducible control flow | §8.2 | §8.2 (bold) | ok |
| control-flow structuring | §8.2 | §8.2 (bold) | ok |
| merge node | §8.2 | §8.2 ("a node that two forward edges enter") | ok; a loop header with one forward edge is not "placed in the code of its only predecessor" literally |
| dispatcher, fallback | §8.2 | Ch. 6, §7.5, §7.6 | ok |
| leader | §8.2 | §7.5 | ok |
| `byte`, `bit`, `nox` | §8.2 | nowhere | `crc`'s source is never shown (L2) |
| "WebAssembly needs reducible control flow" | Key point 2 | — | it does not: §8.2 routes irreducible edges through a dispatcher; "expresses only reducible flow directly" |
| dot, VBlank, mode 3 | §8.3 | Ch. 2 §2.1 | ok |
| timed trace | §8.3 | Ch. 2 §2.3 | ok |
| the frame's first dot | §8.3 | nowhere | found from the VBlank request in the trace, 144 × 456 dots earlier; worth one clause |
| data-parallel lowering | §8.3 | §8.3 (bold) | nothing is lowered; `pixel` is written by hand (H2) |
| GPU, vector unit | §8.3 | nowhere | assumed |
| high-level synthesis | §8.4 | §8.4 (bold, cited) | ok |
| register-transfer level | §8.4 | §8.4 (bold) | ok |
| schedule IR | §8.4 | §8.4 (bold) | never used again (L8) |
| pipeline register | §8.4 | §8.4 (inline) | the count is a sum of crossing wires, not the most live at once; and depends on statement order (M2) |
| multiplexer, latch, datapath, finite-state machine, functional unit | §8.4 | nowhere | "latch" has another meaning in hardware (L8) |
| `w4:16`, `slice[0+4]`, `<=` | §8.4 listing | nowhere | differs from §P.4's `v[3:0]` (L8) |
| allocation, binding | §8.4 | §8.4 (by Coussy et al.) | overstated (M2) |
| high-level emulation | §8.5 | §8.5 (bold) | no source (L9) |
| observational refinement, observer | §8.5 | §8.5 (bold) | no source; relation to §1.5's R not stated |
| probe | §8.5 | Ch. 3 §3.5 | there a test (t + 4 × max ≤ horizon); here the M-cycles left before the horizon, a budget |
| machine step | §8.5 | §8.5; Ch. 2 §2.8 | §8.5 adds the host call and leaves out the halted M-cycle |
| pass | §8.5 | nowhere | means the bit loop, then the byte loop (L6) |
| matching disassembly, matching decompilation | §8.6 | §8.6 (bold, cited) | ok |
| type recovery | §8.6 | §8.6 (bold, cited) | the rules are coincidences of value (M3) |
| `res`, the fact sets | §8.6 | nowhere | `res` is discovery's result; the table's rows are the code's `control`, `tables` + `data`, `dynamic` + `entries` |
| "inserted at 0x0150" | §8.6 | nowhere | only bank 0 moves; its last run of zeros is one byte shorter, so the ROM stays 65,536 bytes |

---

## What worked

- **The probe makes high-level emulation exact, and the table teaches observation.**
  - The host function runs only whole passes that end before the horizon, and the machine steps through the event. So every interrupt is taken at the instruction where the machine takes it.
  - I wrote three handlers that read D, E, L and B; change HL, D and B; and map another bank and read the interrupted PC from the stack. With the probe, all three ended with the machine's state, RAM, M-cycles and trace, in about 30 host calls. Without it, all three differed.
  - The four-row `crcirq` table is the clearest statement in the book of what an observer can and cannot see.
- **The picture as a function of the trace.** The observation that the frame-exact engine already records the cycle-exact trace, so the picture can be drawn afterwards, is new to this reader and well argued. It held beyond the three programs for mid-line writes of LCDC and SCY, and `frame` refuses a frame whose video RAM changes instead of drawing it wrong.
- **Templates as register-transfer machines.**
  - The lowering is short and readable. Its simulator evaluates operations with its own code, not the `sem` evaluator, so the comparison is independent.
  - The listing is printed from code and asserted equal to the chapter's text.
  - Swapping the first multiplexer's arms is caught in every template.
- **Ramsey's translation, mostly faithful.**
  - Merge children are ordered by descending reverse postorder, and the code after each `block` is in the outer context. Back edges are tested by dominance, and dominators are computed by Cooper, Harvey and Kennedy's iteration.
  - The irreducible edges are rerouted through the dispatcher until none remain.
  - Apart from the `if` frames (H1), it reads as the paper does.
- **The source-recovery test.** "Insert one byte and run" is a sharp, honest test. It separates the three kinds of fact in a three-row table, and it caught both of my counterexamples to `typeFacts`.
- **The check script** asserts nearly every number, the listing, the mutation results and the RV32 run, and rebuilds the RV32 program.

---

## Top five issues, ranked by harm

1. **H1:** `structure`'s `br` indices leave out the label every `if` and `br_table` arm adds in WebAssembly (Ramsey's and GHC's `IfThenElse` frame). `walk` uses the same rule, reaches the machine's state by construction, passes a branch wrongly sent to the dispatcher, and checks only the branches the run takes. No WebAssembly is built or measured.
2. **H2:** No section uses the dialect stack, no GPU runs anything, no hardware description is emitted, and RTL is not the last target. "At the frame-exact engine's cost" is unmeasured: in plain JavaScript, `pixel` takes about 9 times the frame-exact draw. So §P.1's hosts, §P.3's "a selector, a set of rules and a cost model", and §2.5's "makes that pass fast" are not delivered.
3. **M1:** A translation's code depends only on its residual program, but its guard and links do not: `sieve`'s and `cold`'s 0x015D share a key with different guards. Chapter 6's JIT has no residual programs, and code in RAM has none, so §8.1's invalidation case cannot arise.
4. **M2:** Chapter 1 scheduled the bus accesses, not the computation. `INC [HL]`'s 16 pipeline bits become 8 with its flags computed before the store. The fifth adder is the fetch address `pc0 + 1`. Five adders also leave out widths, binding, PC's advance and the decoder.
5. **M3:** `typeFacts` names an immediate whose value equals any loaded address or any `JP HL` target. A count of 0x0200 became `L_0200` and the shifted program looped 513 times; `LD A, [$0200]` stayed a number and read 0. The text describes dataflow.
