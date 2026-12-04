# Newcomer review: Appendix A, The engines side by side

Reader profile: has written compilers (SSA, lattice dataflow to a fixpoint, liveness, dominance, register allocation, instruction selection, interpreters). Knows nothing about emulation, the Game Boy, binary translation, GPUs, hardware description or decompilation beyond what the Preface and Chapters 1 to 8 teach.

Files read, in order:
- `review/08-newcomer.md` and `review/08-notes.md`, for depth, tone and triage. `STYLE.md`, `harness/glossary.js`, and `PLAN-rest.md`'s line for the appendix ("One table of every engine x program cost, the API index across chapters, glossary").
- `chapters/00-preface.md` whole, and `01` to `08` skimmed for definitions and for every promise about the appendix. I grepped for "Appendix", "appendix", "A.1", "A.2", "A.3", "side by side", "same table" and "glossary": no chapter, and not the Preface, mentions the appendix.
  - I read every "Toward a reusable API" section and every Key points list closely.
  - I also read closely the sections that measured the table's numbers: §3.6, the end of §4.4, §5.5 and §5.6, §6.1 to §6.4, §7.5 to §7.7 and §8.5. For glossary terms I read §1.4, §1.5, §2.1 and §2.5.
- `chapters/09-appendix.md`, from first line to last. I viewed `figs/out/09-engines.png` at its marker.

I opened code only to compare it with the text:
- `tools/appendix.js`, `checks/09-appendix.js` and `figs/09-engines.js`: how each cell, list and glossary sentence is generated.
- `checks/out/tiers.json`, `jit.json`, `static.json` and `targets.json`: every A.1 cell.
- `tools/host/tiers.js`, for its header (which engine key is which row) and the checks at lines 56 to 57. `tools/host/jit.js` (`measure`): what is checked, and how a run splits into dispatch, translation, exits, tier 2 and bus. `tools/host/targets.js`: which emitted program the host function goes into. `tools/host/static.js`'s output.
- Every module A.2 names, for its exports and parameter lists. `lib/sem/fold.js`, `lib/sem/specialize.js` and `lib/sem/effects.js`, for `bindOperands`. `lib/gb/machine.js`, for the device interface and the `compile` hook.

What I ran:
- `node checks/09-appendix.js` passes.
- Two scratch scripts in `/tmp/rev9`:
  - `sig.js` loads the 36 modules A.2 names and prints the parameter list of each of the 116 names in it.
  - `bold.js` lists every bold term in the Preface and Chapters 1 to 8 that has no glossary entry, every term set in bold more than once, and A.3's "Where" against each term's first bold use.
- In a scratch copy of the repository (`/tmp/bookcopy`), so that nothing here was written, I reran:
  - `tools/host/tiers.js` (44 s);
  - `tools/host/static.js` (2 min 47 s);
  - `tools/host/jit.js` (36 s);
  - `tools/host/targets.js` (3 s).
- I did not run `harness/check.js`, because it renders `figs/out/*.png`. Nothing in the repository was written but this report.

Counts: **1 high, 4 medium, 13 low**. The ten most useful low items are listed; the other three are in the term inventory.

Numbers I checked and found consistent:
- **Rows 1 to 7** are `tiers.json`'s `eval`, `templates`, `predecoded`, `blocks`, `ir`, `ir-opt` and `ir-sel`. They agree with:
  - §3.6's table (421.4 … 11.7) and Chapter 3's key point (409 to 449, 33 to 38, 30 to 34, 7.6 to 11.7);
  - §4.4's "10.4, 7.6 and 12.0";
  - §5.5's table.
- **Rows 8 to 10** are `jit.json`'s threshold 0, threshold 1, and the cheapest of thresholds 1 to 256. That is threshold 2 for `sieve`, `crc` and `banks`, and 16 for `cold` (3,101,198 host instructions, §6.1's "3.10 million"). §6.3's "1.16 to 1.27 times Chapter 3's block engine" is 12.90 / 10.17, 8.83 / 7.56 and 13.62 / 11.73.
- **Rows 11 to 14** are `static.json`'s `first.table`, `first.goto`, `known.goto` and `known.opt`, the four bars Figure 7.3 draws. §7.5's "14 to 38 percent", "0.4 to 5 percent" and "6.46 to 3.09 … 3.02" hold.
- **Row 15** is 73,977 / 519,489 = 0.142, as in §8.5.
- **M-cycles.** Each program has the same total in every file: `sieve` 90,253, `crc` 519,489, `banks` 83,992, `cold` 199,591.
- **Empty cells.** Every empty cell is a run that was not made. `tiers.json` holds three programs, and Figure 7.3's caption says "`cold` was not run on Chapter 3's engine".
- **The prose's rounded numbers.** "400" is 409 to 449. "About 10" is 7.56 to 11.7. "Another tenth" is 8.5 to 9.1 percent, for row 6.
- **Reruns.** The four tools gave the same host-instruction count for every engine and program as `checks/out`; only `tiers.json`'s timings differ. Every number in A.1 holds for the current code.
- **A.3's "Where".** It matches each term's first bold use for all 117 terms.

The claims that disagree with the chapters or with the measurements are in H1, M1, M2 and L8. The rest are about what A.2 and A.3 say and leave out.

---

## High

### H1. The paragraph under the table says the JIT costs more because it pays for translation and dispatch. Chapter 6 measured that its code costs more, and the JIT rows run different code from the static rows.
- **Location:** A.1: "Read down the table, and the book's argument is in the order of its rows. … The IR and its rules (Chapters 4 and 5) take another tenth off. A JIT (Chapter 6) pays for translation during the run and for dispatch between its blocks. A static recompiler (Chapter 7) pays for neither, links its blocks directly, and knows more at each block's start."
- **Category:** the text is wrong; cross-chapter (contradicts §6.1 and §6.3); comparison not like-for-like.
- **Severity:** high.
- **What I did not understand:** §3.7 taught me that "an interpreter, a JIT and a static recompiler then differ only in when the block specializer runs". So I read rows 8 to 10 against rows 11 to 14 as the price of translating late. I split `jit.json`'s threshold-1 runs into the parts `tools/host/jit.js` records, per guest M-cycle:

  | | `sieve` | `crc` | `banks` | `cold` |
  |---|---|---|---|---|
  | translation | 0.71 | 0.06 | 1.03 | 4.48 |
  | dispatcher and exit stencils | 2.06 | 2.00 | 2.69 | 1.79 |
  | stencil code and bus | 10.14 | 6.77 | 9.90 | 11.96 |
  | row 9, the total | 12.90 | 8.83 | 13.62 | 18.22 |
  | row 12, Chapter 7's whole program with direct jumps | 7.85 | 4.73 | 9.28 | 6.46 |

  - **The code, not translation or dispatch.** With translation and dispatch both free, the JIT's code alone would cost more than Chapter 7's whole emitted program on all four programs.
  - **The JIT's dispatch is the cheaper one.** Chapter 3's dispatch loop costs 3.5 to 5.8 per M-cycle (§3.6), so the JIT dispatches more cheaply than row 4, which the paragraph presents as the first big gain. §6.3 says both things: "Choosing the next block … costs about half what Chapter 3's dispatch loop costs, because blocks chain (§6.4). The code the stencils make costs 1.5 to 2.2 times the bodies of Chapter 3's blocks".
  - **A different translator.** §6.1 gives the reason: "Neither is Chapter 3's block specializer … so no value crosses an instruction boundary except through the guest state in memory".
    - Rows 8 to 10 therefore come from a different translator, not from the same blocks made at a different time. §3.7's parenthesis says so too.
    - The JIT that §3.7 describes, the specializer run at first execution, is not measured on RV32 at all. Its code is rows 4 to 7, whose counts "leave out the cost of specializing" (§3.6).
  - **"Pays for neither"** is not true of row 11, which goes through Chapter 3's dispatcher after every block. With direct jumps, every return still does (§7.7: "with direct jumps it is the commonest exit to the dispatcher").
  - **"Another tenth off"** holds for row 6 alone: 8.5, 9.1 and 8.5 percent below row 4.
    - Row 5 (Chapter 4) is 0.4 to 2.6 percent above row 4.
    - Row 7, the book's own selector, is 5.6 percent above row 4 on `sieve` and 1.2 percent on `banks`, and 11.8 percent below it on `crc`.
    - Row 6 also has the bus inline and row 7 does not (M2).
- **Smallest fix:** Replace the middle of the paragraph:

  "Binding the template, the bytes, and then a whole block (Chapter 3) takes the evaluator's 409 to 449 host instructions per M-cycle down to 7.6 to 11.7; these rows leave out what specializing costs (§3.6). Compiled by clang with the bus inline, the IR and its rules (Chapters 4 and 5) take another 8 to 9 percent off; the book's own selector gains only on `crc`. Chapter 6's JIT is not Chapter 3's specializer run at first execution: its second tier copies one stencil per instruction and keeps no value in a register from one instruction to the next (§6.1). Its code alone costs more than Chapter 7's whole program, while chaining makes its dispatch cheaper than Chapter 3's; translation adds 0.06 to 1.0 host instructions per M-cycle on Chapter 3's programs and 4.5 on `cold`. Chapter 7 runs Chapter 3's blocks, made before the run from what discovery found, links them by direct jumps, and checks the registers it knows where control arrives from the dispatcher. The JIT of §3.7, which would run the same blocks as Chapter 7 and pay to make them, is not measured on RV32."

  `checks/09-appendix.js` could assert the code-only comparison from `jit.json` and `static.json`.

---

## Medium

### M1. A.1 is not "every engine, every program", and on `sieve` the red mark is not the cheapest measurement
- **Location:**
  - The heading "A.1 Every engine, every program".
  - The lead: "This appendix puts every engine's cost on the same programs in one table".
  - "An empty cell is an engine that was not run on that program."
  - The caption of Figure A.1: "red marks the cheapest engine for each program".
  - `checks/09-appendix.js` line 17, which asserts that the table's minima are `'6.27'` and `'7.71'`.
- **Category:** missing measurement; cross-chapter.
- **Severity:** medium.
- **What I did not understand:**
  - **Programs measured in the unit that have no column.** No empty cell can stand for these, because there is no column for them.
    - `smc`: Chapter 6 measured 35.35 with tier 1 alone, 43.68 translating at the first run and 38.12 at its best threshold, 256. Chapter 7 measured 37.47, 35.05, 32.29 and 32.29.
    - `disc`: Chapter 7 measured 10.25, 9.69, 5.46 and 5.44, and 8.38 in its second pass (§7.6).
    - `smc` is the case that "pays for neither" leaves out. It runs 5,630 of its 7,732 instructions in Chapter 7's fallback, and there the static recompiler and the JIT cost about the same (§7.6).
  - **A configuration measured in the unit that has no row: direct jumps with Chapters 4 and 5's code, without known registers** (`static.json`'s `first.opt`). It costs 6.16, 4.01, 8.20 and 6.93.
    - On `sieve`, 6.16 is below the red 6.27.
    - It is also the configuration §7.5's sentence describes: "Chapters 4 and 5's code, with direct jumps, saves another 12 to 22 percent on `sieve`, `crc` and `banks`, and costs 7 percent more on `cold`". `first.opt` against `first.goto` gives 21.5, 15.2 and 11.6 percent, and 7.3 percent more on `cold`.
    - Row 14 against row 13 gives 19.8, 14.0 and 12.3 percent, and 2.3 percent *less* on `cold` (3.09 to 3.02). A reader who checks the table against §7.5 finds the opposite sign.
    - §7.7's return linkage (7.85, 4.73, 9.82, 6.32) and Chapter 5's `ir-opt-call` (M2) are also left out.
  - **Engines with no cost in the unit.** Only Chapter 5's WebAssembly gets a sentence. Chapter 2's three accuracy-level engines are counted in catch-ups (§2.7). Chapter 8's structured program is counted in transitions (§8.2), its pixel function in pixels, and its register-transfer machines in states and adders.
- **Smallest fix:**
  - Add columns `smc` and `disc`.
  - Add a row "direct jumps and Chapters 4 and 5's code" (`s('first', 'opt')`) between rows 12 and 13.
  - Add a sentence: "Chapter 2's engines are counted in catch-ups (§2.7), and Chapter 8's other targets in transitions, states and lines (§8.2 to §8.4, §8.6), not in this unit."
  - If the columns are not added, retitle the section "The engines on four programs" and name what is left out.
  - Either way, compute the check's minima from `checks/out`, not from the table's own rows.

### M2. Rows that sit side by side were measured under different conditions, and the row names do not say so
- **Location:** A.1's lead, "The cost is host instructions retired per guest M-cycle"; rows 4, 6, 7, 9, 10 and 15.
- **Category:** a cell measured under different conditions than its row says; cross-chapter.
- **Severity:** medium.
- **What I did not understand:**
  - **Translation.** Rows 4 to 7 leave out specializing and compiling: "its counts leave out the cost of specializing" (§3.6). Rows 9 and 10 include translation. Rows 11 to 14 leave out discovery and compiling, which happen before the run by design.
    - Chapter 6's key point gives "1.07 to 1.20 times Chapter 3's block engine", without translation.
    - From rows 9 and 4, the reader computes 1.16 to 1.27, which is §6.3's figure with translation. Nothing in A.1 says which rows pay for translation.
  - **Bus.** Row 6 is `tiers.js`'s `ir-opt`, with the bus functions inline. Row 7, `ir-sel`, calls them (`tools/host/tiers.js`, header lines 16 to 18).
    - The comparison Chapter 5 makes is against `ir-opt-call` (10.39, 6.93, 11.59): "Against clang compiling the same `w` with the same calls into the runtime's bus, the selector is 2 to 3 percent slower".
    - That row is not in the table. From rows 6 and 7 the selector looks 15.6 percent dearer on `sieve`.
  - **Row 10** takes threshold 2 for three programs and 16 for `cold`, each chosen after the runs from the powers of two measured.
  - **Row 15.**
    - The emitted program it changes is row 13's: direct jumps and known registers, 4.65. Row 14's is 4.00. See `tools/host/targets.js` line 2, and §8.5's "against 4.65 for the emitted program alone with direct jumps and known registers".
    - Its C function takes no budget, which is right only because `crc` runs with interrupts off (§8.5).
    - 0.14 is the whole run per M-cycle, not the loop's cost alone. Chapter 8's key point 5 says "`crc`'s loop then costs 0.14 host instructions per M-cycle".
- **Smallest fix:**
  - Under the lead: "Rows 4 to 7 and 11 to 14 leave out the cost of making their blocks, which happens before the run; rows 9 and 10 include it."
  - Row names:
    - row 6: "`w` saturated and pruned, compiled by clang, bus inline";
    - a new row, "the same, calling the bus" (`t('ir-opt-call')`);
    - row 7: "… by the book's selector, calling the bus";
    - row 10: "JIT, the best threshold measured (2, 2, 2 and 16)";
    - row 15: "row 13, with `crc`'s loop as a host function".
  - Key point 5 of Chapter 8: "`crc` then costs 0.14 host instructions per M-cycle".

### M3. A.3 leaves out terms the book defines, among them the six effect classes that its own definitions rely on
- **Location:**
  - The lead: "lists every term the book defines"; A.3's lead: "Each term the book defines".
  - Rows that use the class names:
    - "sync point … an access whose region has the effect class shared, device or remap";
    - "class check … whether a store's address … lies in a shared, device or remap region";
    - "observable event … a bus access to a shared or device region, or a write to a remap region".
  - Rows that stop at a colon: "effect class … Each region declares an **effect class** for its reads and one for its writes:" and "accuracy level … the choice is the engine's **accuracy level**:".
- **Category:** missing definition; cross-chapter.
- **Severity:** medium.
- **What I did not understand:**
  - **Bold terms with no glossary entry, so absent from A.3:**
    - `static`, `private`, `shared`, `device`, `remap` and `none` (§1.4, `01-specifying.md` lines 141 to 146);
    - **timer** and **picture processing unit** (§2.1, `02-time.md` lines 13 and 15);
    - **Cycle-exact**, **Instruction-exact** and **Frame-exact** (§2.5, lines 167 to 169). Chapter 8 speaks of "the frame-exact engine" throughout. A.3's "accuracy level" row stops at its colon, so the levels are nowhere in A.3.
  - **Terms the appendix uses that the book defines in prose, without bold:**
    - "engine", "JIT" and "static recompiler" (§P.1: "A program that runs guest code on a host is an engine"), which every row of A.1 uses;
    - "probe" (§3.5: "Call that check a probe"), which A.2 uses in "one folded probe each" and `{ probe, cycles }`;
    - "leader" (§7.5), which A.2 uses in "the leaders" and "ends blocks at every leader".
  - **The probable cause.** Adding `static`, `device` or "picture processing unit" to `glossary.js` would trip the term-order rule, since the Preface uses "static recompiler" and "picture processing unit" before §1.4 and §2.1.
- **Smallest fix:**
  - Give `glossary.js` entries an optional third field, for example `['shared', 'shared', { order: false }]`. `tools/appendix.js` would list such entries and `harness/check.js` would skip them in the term-order rule.
  - Add the six classes, the PPU, the timer, the three levels, engine, JIT, static recompiler, probe and leader.
  - For the terms defined without bold, give the defining sentence in that field, for example "A probe is the check, before an instruction, for an interrupt that is pending and enabled and for a horizon the CPU has reached (§3.5)."

### M4. In 15 of A.3's 117 rows the sentence given does not define the term on its own, and in two of them the generator cut the wrong text
- **Location:** A.3's lead: "Each term the book defines, the section that defines it, and the sentence that does."
- **Category:** confusing; the generator is wrong in two rows.
- **Severity:** medium.
- **What I did not understand:**
  - **Two extraction errors** (the splitter at `tools/appendix.js` line 68):
    - **predecoding** (appendix line 186).
      - The spelling `[Pp]redecod(?:ing|ed|es)` matches the bullet label **predecoded** first.
      - Because the list is flattened into one string, the row holds the end of the bullet before it: "The template is bound: this is the compiled twin of §1.6, written in C for RV32. - **predecoded**: the same functions, …".
      - The definition, "**Predecoding** is this: decoding each instruction once and storing the result for later visits", comes two sentences later in the same block.
    - **content-addressed cache** (line 123). The splitter does not split after ".)", so the row begins with §8.1's aside, "(Chapter 6's second tier copies a stencil per instruction from the bytes (§6.3) and makes no residual program.)".
  - **Thirteen sentences** that point back to the sentence before them, or stop at a colon before the list or table that holds the definition:
    - accuracy level and effect class (both end at a colon);
    - Futamura projection ("are three equations:");
    - finite-state machine ("So each template is a small finite-state machine, one state per cycle:");
    - sem ("That language is sem.");
    - frame state ("That map is a frame state.");
    - residual program ("The program it produces");
    - copy-and-patch ("moves all of that before the run");
    - lazy flag evaluation ("save that work");
    - trace compilation ("removes that cost on hot paths");
    - exhaustive validation ("compares them on every input");
    - operand byte ("It names a template, and the body then fetches…");
    - interrupt dispatch ("some bit is set in both": it says when one happens, not what it is).
  - Opened at "frame state", A.3 tells a newcomer only that it is "that map".
- **Smallest fix:**
  - In `tools/appendix.js`:
    - split list items before flattening: `block.split(/\n(?=- )/)`;
    - let the splitter also split after `.)`;
    - prefer a match where the bold term starts the sentence (`**Predecoding** is`).
    - When the chosen sentence begins with "That", "This", "It", "So" or "The program it", or ends with ":", prepend the sentence before it or append the list or table after it. Or take an override sentence from `glossary.js`'s third field (M3).
  - In `checks/09-appendix.js`, assert that no sentence ends with ":" or starts with "That ", "It " or "(".

---

## Low (the ten that would help most)

### L1. `bindOperands` is not the first step of Chapter 3's specializer, and its file is not named
- **Location:** A.2, Chapter 1: "`bindOperands(tpl, bytes)` binds operand bytes and folds constants: the first step of Chapter 3's specializer." **Category:** stale name; the text is wrong. **Severity:** low.
- **What I did not understand:**
  - The function is in `lib/sem/fold.js`. The rest of Chapter 1's list is in `core.js` and `spec.js`, and the lead that called the list "the core's vocabulary" is dropped in A.2.
  - `specializeBlock` requires only `core.js`, and binds `imm(i)` in its own `pe` (`case 'imm'`).
  - The only callers of `bindOperands` are Chapter 2's `effectSet` and `tokenForm` (`lib/sem/effects.js` lines 30 and 102).
  - `review/03-newcomer.md` line 216 reported this. `review/03-notes.md` does not mention it.
- **Smallest fix:** "`bindOperands(tpl, bytes)` in `lib/sem/fold.js` binds operand bytes and folds constants; `effectSet` and `tokenForm` use it, and Chapter 3's specializer grows the same folding into its own partial evaluator."

### L2. The tool behind rows 1 to 7 is described as building four engines, and two interfaces later chapters use are in no list
- **Location:** A.2, Chapter 3: "`tools/host/tiers.js` builds the four engines for RV32 and counts their host instructions." **Category:** stale name; missing source. **Severity:** low.
- **What I did not understand:**
  - `tiers.js` builds 13 engines, rows 5 to 7 among them (header lines 6 to 20).
  - Unlike the bullets for `jit.js`, `static.js` and `targets.js`, this one does not say which file the tool writes (`checks/out/tiers.json`).
  - The machine's `opts.compile(block, key)` hook (`lib/gb/machine.js` line 289) is in no chapter's list. Chapter 5's "WebAssembly, run inside the machine" and `checks/05-rewriting.js` line 156 depend on it.
  - `tools/host/wasm-run.js`, which writes `checks/out/wasm.json` for §5.6's table, is also in no list.
- **Smallest fix:**
  - Chapter 3: "… builds the four engines, and Chapters 4 and 5's `ir`, `ir-opt`, `ir-opt-call` and `ir-sel`, for RV32; `node tools/host/tiers.js` writes `checks/out/tiers.json`."
  - Chapter 5: "`new Machine(rom, { engine: 'blocks', compile })` runs each block through `compile(block, key)`; `node tools/host/wasm-run.js` writes `checks/out/wasm.json`."

### L3. Some names in A.2 cannot be used as they are written
- **Location:**
  - A.2, Chapter 8: "the test programs `count` and `absload` in `lib/gb/typed.js`".
  - Chapter 8: "`blocksOf(rom, disc, { basic, stops })` ends blocks at every leader".
  - Chapter 2: "`advance(T)`, `nextEvent()`, `read(a, T)`".
  - Chapter 5: "`synthesize(expression)`".
- **Category:** stale name. **Severity:** low.
- **What I did not understand:**
  - **`count` and `absload`.** `lib/gb/typed.js` exports `{ typed, expected }`, so `require(…).count` is undefined. The programs are `typed.count` and `typed.absload`.
  - **`blocksOf`.**
    - It follows "in `lib/targets/wasm.js`" and names no file of its own. It is Chapter 7's `blocksOf` in `tools/host/static.js`.
    - Its options are `{ known, basic, stops }`, while Chapter 7 lists `{ known }` only.
  - **The devices.** Both devices take the IE mask, `nextEvent(enabled)` (`machine.js` lines 97 and 161). The PPU's `read(a)` takes no time.
  - **`synthesize`** takes `{ term, widths }` (`lib/ir/synth.js` line 109).
  - The other 112 of the 116 names are exported by the file their bullet names (Chapter 1's by `core.js` or `spec.js`), with the parameters given.
- **Smallest fix:**
  - Write `typed.count` and `typed.absload`.
  - "`blocksOf(rom, disc, { known, basic, stops })` in `tools/host/static.js` (§7.9) also ends blocks at every leader, or at given addresses".
  - Write `nextEvent(ie)` and `synthesize({ term, widths })`.

### L4. A.2 has no index, and seven names stand for more than one thing
- **Location:** A.2, ordered by chapter; `PLAN-rest.md` line 74: "the API index across chapters". **Category:** confusing. **Severity:** low.
- **What I did not understand:**
  - `lower` is in `lib/ir/passes.js` and in `lib/targets/rtl.js`.
  - `verify` is in `lib/ir/ir.js` and in `lib/targets/structure.js`.
  - `show` is in `ir.js`, `lib/host/wasm.js`, `structure.js` and `rtl.js`.
  - `run` is in `ir.js`, `tools/host/jit.js` and `lib/targets/wasm.js`.
  - `TILES` and `proveTiles` are in both selectors.
  - `blocksOf` appears twice, with different options (L3).
  - Looking up a name means scanning eight chapters' bullets.
- **Smallest fix:** After the lists, add a table generated from the same bullets: name, file, chapter, sorted by name.

### L5. The figure's caption says "every chapter ran" three programs, and the evaluator's marks fall on one another
- **Location:** Figure A.1: "The table's engines on the three programs every chapter ran (`sieve`, `crc`, `banks`)". **Category:** the text is wrong. **Severity:** low.
- **What I did not understand:**
  - Chapters 1 and 2 ran no engine in the unit, and Chapter 8 ran only `crc`.
  - Chapters 6 and 7 also ran `cold`, `smc` and `disc`.
  - In the PNG, the marks at 421, 409 and 449 overlap into one shape.
- **Smallest fix:** "… on the three programs Chapters 3 to 7 all ran …". Either offset the marks by program, or add "the evaluator's three marks overlap".

### L6. "Checked against the JavaScript machine" holds only up to flags that nothing reads, for the pruned rows
- **Location:** A.1: "Each engine was checked against the JavaScript machine on each run in its own chapter." **Category:** untested claim, in part. **Severity:** low.
- **What I did not understand:**
  - `tools/host/static.js` prints "opt 3.02/M-cycle same under R" for `cold`, which is row 14. §7.8 says the last linkage gives the machine's result "but for flags that nothing reads".
  - `tiers.js` compares one result word and the total M-cycles (lines 56 to 57), not the state.
- **Smallest fix:** "… in its own chapter, by its result and its M-cycles; the rows with Chapter 5's pruning agree but for flags nothing reads (§5.4, §7.8)."

### L7. The table's names lean on the chapters: the programs are not described, and `w` is not explained
- **Location:** A.1's column heads and rows 5 to 7 ("the same blocks lowered to `w`"). **Category:** assumed but not established. **Severity:** low.
- **What I did not understand:**
  - A reader who opens the appendix to compare engines meets four program names with no description. They are described in §3.1 (`03-binding.md` line 9) and §6.1.
  - A.3 has "dialect" but not `g`, `f` or `w`.
- **Smallest fix:**
  - A line under the table: "`sieve` counts primes below 2,048, `crc` checksums 4 KB of ROM a bit at a time, `banks` switches among three ROM banks and calls a routine in each (§3.1); `cold` calls 64 routines with a skewed profile (§6.1)."
  - Row 5: "Chapter 3's blocks, lowered to Chapter 4's word dialect `w`".

### L8. Rows 6 and 7 do not give §5.5's "11 and 16 percent"
- **Location:** §5.5: "With the bus functions inline, clang's code costs 9.29 and 10.73 on `sieve` and `banks`, 11 and 16 percent less than the selector's." Chapter 5's key point: "with the bus inline, clang's code costs 11 to 16 percent less". A.1's rows 6 and 7. **Category:** number noise; cross-chapter. **Severity:** low.
- **What I did not understand:**
  - 9.29 against 10.74, and 10.73 against 11.87, are 13.5 and 9.6 percent less.
  - Seen from the selector's side, it costs 15.6 and 10.6 percent more. The text's figures are those, taken against the other base and given in the other order.
- **Smallest fix:** "… 9.29 and 10.73 on `sieve` and `banks`; the selector's code costs 16 and 11 percent more." Make the key point say the same.

### L9. A.3 defines the dispatcher as the JIT's loop, but later chapters use the word for any block dispatcher
- **Location:** A.3, "dispatcher | §6.2 | … the JIT's loop in C that looks up the next block, runs it in one tier or the other, and keeps the counts between blocks". **Category:** confusing. **Severity:** low.
- **What I did not understand:** §7.5 says "Chapter 3's dispatcher finds the next one in a table". §8.2's dispatcher is a `loop` around a `br_table` in WebAssembly.
- **Smallest fix:** A glossary sentence (M3's field): "The dispatcher is the loop that finds the code for the next block and transfers control to it; Chapter 6's also counts runs and chooses a tier (§6.2)."

### L10. The Preface never mentions the appendix
- **Location:** §P.1's table ends at Chapter 8; §P.6: "Every number a reader reasons with is asserted by the chapter's check script". **Category:** cross-chapter. **Severity:** low.
- **What I did not understand:**
  - I found the appendix only through the reader's contents.
  - Its numbers are not rerun by its check: `checks/09-appendix.js` regenerates the text from `checks/out`, and only the tools in `tools/host` write those files. They do reproduce (see the header).
- **Smallest fix:**
  - §P.1, after the table: "Appendix A puts the engines' costs in one table, lists each chapter's interfaces, and gives the glossary, all generated from the chapters and their measurements."
  - The appendix's lead: "… from the measurements `tools/host/*.js` write to `checks/out`".

---

## Across the appendix boundary

- **Promises kept:**
  - **The plan.** `PLAN-rest.md` line 74 asked for "one table of every engine x program cost, the API index across chapters, glossary". All three are there, numbered A.1 to A.3, with Figure A.1.
  - **A.2.** It is the chapters' bullets, word for word: I compared the 44 bullets of §1.8 to §8.7 with A.2's, and they are identical. Of the 116 names, 112 exist as written (L1, L3).
  - **A.1's cells.**
    - Every cell traces to the chapter that measured it, with the right program, variant and unit, and to the `checks/out` key behind it.
    - Every cell reproduces from the current code.
    - No empty cell hides a measurement of a program that has a column.
  - **WebAssembly.** Leaving it out of the table, for its unit, agrees with §5.6: "They are not comparable with Figure 5.2's".
  - **A.3's "Where"** is right for all 117 terms.
  - **The check.** `checks/09-appendix.js` passes and keeps A.1 to A.3 in step with the chapters. A.2 cannot drift from the chapters' bullets.
- **Kept in part:**
  - "Every engine's cost on the same programs": four programs, with two measured programs and four measured variants left out (M1, M2).
  - "Lists every term the book defines": eleven bold terms, and five prose-defined terms the appendix uses, are missing (M3).
  - "The sentence that defines it": 15 of 117 rows (M4).
  - "The API index across chapters": a list by chapter, with no index (L4).
- **Contradicted:**
  - §6.1 and §6.3, against A.1's "A JIT … pays for translation during the run and for dispatch between its blocks" (H1).
  - §3.7: "The JIT and the static recompiler run the same residual programs". The JIT rows of A.1 do not (H1).
  - §1.8's `bindOperands`, "the first step of Chapter 3's specializer", against `specialize.js` (L1).
  - §5.5's "11 and 16 percent", against rows 6 and 7 (L8).
  - §7.5's "costs 7 percent more on `cold`", against row 14, where Chapters 4 and 5's code costs 2.3 percent less (M1).
- **Assumed but not established:**
  - Which rows pay for translation, and which have the bus inline (M2).
  - What the four programs are, and what `w` is (L7).
  - That the reader knows the appendix exists (L10).
- **Fine, and worth saying:**
  - The table keeps the book's unit throughout, and its denominators agree across files.
  - The figure's red marks are the table's minima.
  - The A.1 lead correctly says the WebAssembly counts are another unit.
  - Generating the appendix makes every number traceable. I could follow each cell to a JSON key and a tool in minutes.

---

## Term inventory

"Not in A.3" marks a term the appendix uses that its own glossary does not define.

| Term or notation | First use in App. A | Where defined | Note |
|---|---|---|---|
| engine | lead | §P.1, in prose | not in A.3 (M3) |
| host instructions retired per guest M-cycle | A.1 lead | §P.5 (cost unit) | ok |
| reference interpreter of §P.5 | A.1 lead | §P.5 calls it "the RV32 interpreter of ds-js-os" | ok |
| JavaScript machine | A.1 lead | Ch. 2 (`Machine`) | ok |
| `sieve`, `crc`, `banks`, `cold` | A.1 table | §3.1, §6.1 | not described in A (L7) |
| specification evaluated, templates compiled, predecoded, dispatch loop | rows 1 to 3 | §3.6 (evaluator and compiled templates bold, not in glossary) | A.3's "predecoding" row has the wrong sentence (M4) |
| blocks a run found, specialized | row 4 | §3.3, §3.6 | specializing not counted (M2) |
| `w` | row 5 | §4.2 | not in A.3 (L7) |
| saturated, pruned | row 6 | §5.2, §5.4 | bus inline (M2) |
| the book's selector | row 7 | §5.5 | calls the bus (M2) |
| JIT, tier 1, threaded predecoded handlers | row 8 | §P.1, §3.6, §6.2 | JIT not in A.3 (M3) |
| threshold, best threshold | row 10 | §6.1 | differs per program (M2) |
| discovery, a table, direct jumps | rows 11, 12 | §7.1, §7.5 | "linkage" (A.2) never defined |
| guarded known registers | row 13 | §7.5; run-time guard §6.5 | ok |
| host function, emitted program | row 15 | §8.5, §7.5 | which emitted program (M2) |
| static recompiler | A.1 prose | §P.1, in prose | not in A.3 (M3) |
| observer | A.1 prose | §8.5 | ok |
| probe | A.2, Ch. 3 and 8 | §3.5, in prose | not in A.3 (M3) |
| leader | A.2, Ch. 7 and 8 | §7.5, in prose | not in A.3 (M3) |
| shared, device, remap (and static, private, none) | A.3, sync point, class check, observable event | §1.4, bold | not in A.3 (M3) |
| cycle-exact, instruction-exact, frame-exact | absent | §2.5, bold | not in A.3; "accuracy level" stops at its colon (M3, M4) |
| PPU, timer | absent | §2.1, bold | not in A.3 (M3) |
| dispatcher | A.3 | §6.2 | defined for the JIT only (L9) |
| threaded code | A.3 | §3.6, and bold again in §6.2 | defined twice; A.3 takes §3.6, correctly (low 11) |
| predecoding | A.3 | §3.6, bold twice in one paragraph ("predecoded", "Predecoding") | the first bold is an engine's label, so the generator takes it (low 12, and M4) |
| `2^25` | A.3, exhaustive | §1.7 | plain text where the book writes math in `$…$` (low 13) |
| Chapter 1's and 2's list leads ("The core's vocabulary…") | A.2 | §1.8, §2.8 | dropped by the generator; the only hint of where Chapter 1's functions live (L1) |

---

## Top issues, ranked by harm

1. **H1:** The paragraph under the table explains the JIT's extra cost by translation and dispatch. Chapter 6 measured the opposite. The stencil code alone, 6.8 to 12.0 per M-cycle, costs more than Chapter 7's whole program, 4.7 to 9.3. Chaining makes its dispatch cheaper than Chapter 3's. And the JIT rows run a different translator, not §3.7's specializer run late.
2. **M1:** "Every engine, every program" leaves out `smc` and `disc` and four measured variants. One of them, `first.opt` at 6.16 on `sieve`, is cheaper than the mark the figure calls the cheapest, and it is the configuration §7.5's prose describes.
3. **M2:** Translation is counted in rows 9 and 10 only. Row 6 has the bus inline and row 7 calls it. Row 10 mixes thresholds, and row 15 changes row 13's program. None of this is in the row names.
4. **M3:** A.3 omits the effect classes that its own definitions of sync point, class check and observable event use. It also omits the PPU, the three accuracy levels, and the engine words every row uses.
5. **M4:** 15 glossary sentences are not definitions out of context. Two are cut wrongly ("predecoding" holds the previous bullet; "content-addressed cache" starts with an aside).
