# Newcomer review: Chapter 7, Static recompilation

Reader profile: has written compilers (SSA, lattice dataflow to a fixpoint, liveness, dominance, register allocation, instruction selection, interpreters). Knows nothing about emulation, the Game Boy, binary translation, static recompilation, disassembly, abstract interpretation or value-set analysis beyond what a compiler writer knows and what the Preface and Chapters 1 to 6 teach.

Files read, in order:
- `review/06-newcomer.md` and `review/06-notes.md`, for depth, tone and triage.
- `chapters/00-preface.md` and `01` to `06`, skimmed for definitions and for every promise about Chapter 7 (grep for "Chapter 7", "§7.", "code discovery", "static recompil"), with their Key points read closely. §3.2 to §3.7, §5.4, §6.4 and §6.5 read closely.
- `harness/glossary.js` and `STYLE.md`.
- `chapters/07-static.md`, from first line to last. I viewed `figs/out/07-bytes.png`, `07-values.png` and `07-cost.png` at their markers.

I opened code only to compare it with the prose:
- `lib/static/discover.js`, `lib/gb/disc.js`, `tools/host/static.js`, `checks/07-static.js`, `checks/out/static.json`;
- `figs/07-bytes.js`, `figs/07-values.js`, `figs/07-cost.js`, `sketches/07-static/discovery.js`;
- `lib/sem/specialize.js` (`opts.known`, `unchanged`, class checks).

Four claims sent me further:
- `lib/gb/machine.js`: what the MBC1 model does with writes to ROM addresses.
- `tools/host/tiers.js` and `lib/host/rv32sel.js`: what `compare` reads (`RV.OFF`), the probe, and the profile's loop/body split.
- `figs/03-when.js`: which figure of Chapter 3 the opening means.
- `lib/gb/asm.js`: to write guest programs.

I ran `node checks/07-static.js` (it passes, in 13.5 s) and `node harness/check.js chapters/07-static.md` (0 errors, 0 warnings). I did not run `node tools/host/static.js`. Scratch scripts in `/tmp/exp7` require the book's modules and build into temporary directories there, so nothing in the repository was written. With them:
- seven small guest programs, assembled with `lib/gb/asm.js`, each run through `discover`, `executed`, `discipline` and `recompile` (all three linkages, with and without known registers): `retpast`, `retpast2`, `spdrift`, `getpc`, `getpc2`, `rsbank`, `selfswap`;
- `controlOf` on all 511 templates;
- `discover` on `disc` with K = 16, 100 and 1,000, reading B's set at `round`;
- `cold`, `banks` and `sieve` rebuilt with direct jumps and the known registers restricted to SP, to everything but SP, and to all;
- the five `disc` variants with all three linkages;
- `discover` on Chapter 6's five self-modifying tests (`hram`, `twopage`, `straddle`, `push`, `echo`);
- the machine's timed trace for the six recompiled programs;
- the shadow-stack C for `cold` and its RV32 profile against the direct-jump build;
- an illegal opcode reached after a store to IE.

I wrote no files except this report.

Counts: **2 high, 3 medium, 14 low** (the ten most useful low items are listed; the other four are in the term inventory and "Across the chapter boundary").

Numbers I checked and found consistent:
- `disc`: 6,558 instructions in 17,681 M-cycles, 85 instructions run; 640 calls and 640 returns, 64 of them broken, each expected at 0x01CE and landing at 0x01D1.
- Linear sweep: 65,453 instructions from 65,536 bytes; it misses 0x01AB and 0x01D1; the bytes at 0x01CE are `02 C3 21 C9`.
- Recursive descent: 24 instructions, all run; it stops at `JP HL` at 0x0176.
- Value sets: 83 found, 81 of the 85, the two others at 0x01CE and 0x01CF; four missed (0x01D1 and `hidden`'s three); two unresolved (0x01E0, 0xC921). BANK is {1, 2} at 0x0197. K = 4 finds all 83, K = 3 loses the table and keeps case 0, K = 1 also loses the bank.
- Exact discovery on `sieve`, `crc`, `banks`, `cold`, `still`, `wave` and `split`; `smc`'s 27 ROM instructions and none of its 6 in RAM. Chapter 6's five tests are exact too: 22, 30, 30, 28 and 20 ROM instructions found, none missed, none extra.
- `discipline`: 192, 1,024 and 6,648 returns, none broken; 445 interrupts in `still`, `wave` and `split`, all giving back the registers and the bank.
- `wave`: SP 0xFFFE in the main loop and 0xFFFC at the handler; all 14 accesses of the STAT handler in one region; the load through HL in 0x0400–0x04FF; 84 of 93 accesses in one region, the other nine in the copy loops at the same three addresses in each program.
- Emitted blocks: `cold` 259 blocks, 636 unknown addresses and 127 class checks, all gone with known registers; `banks` 15 to 3 and 3 to 0; `sieve` 4 and `crc` 1 unchanged.
- Costs:
  - With a table, −0.8 to +2.8 percent against Chapter 3's block engine.
  - Direct jumps save 14.0, 24.9, 25.9 and 38.5 percent.
  - Known registers: `cold` 6.46 to 2.98 (3.02 with SP alone), `banks` 8.63 to 8.48, `sieve` 7.85 to 7.67, `crc` 4.73 to 4.72.
- `smc`: 5,630 of 7,732 instructions in the fallback; 35.05 against Chapter 6's tier 1 alone at 35.35.
- `disc`: 256 fallbacks, 4 a round; 35 to 39 blocks; 9.69 to 8.37 with direct jumps.
- Shadow stack: 192 of 192, 6,648 of 6,648, 576 of 640 predicted; 8.98, 7.17 and 3.84 per M-cycle.
- The five variants give the machine's result with all three linkages, the shadow stack included (static.json does not record that one; I ran it).
- `compare` reads the 19 locations of `RV.OFF` less IF. For these six programs the machine's timed trace is the bank-register writes alone (192 in `banks`, 64 in `disc`, none elsewhere) plus VBlank requests that IE = 0 hides. So the bank-write trace is the CPU's whole observable trace here, and `compare` covers it.
- `controlOf` gives the expected class for every one of the 511 templates: 2 jumps, 8 conditional jumps, 13 calls (with the RSTs), RET and RETI, 4 conditional returns, `JP HL`, HALT and STOP, 11 illegal opcodes, and 468 that fall through.

The claims that disagree with the code or with measurements I could make are in H1, H2, M1 to M3, L2, L3 and L5.

---

## High

### H1. Known registers can be wrong on a path discovery saw, with every transfer resolved. The guard in §7.5 is not enough, `discipline` does not check what §7.4 defines, and no test exercises the case
- **Location:**
  - §7.5: "At each block's start, the static recompiler passes the registers whose value set holds one value, but only if discovery resolved every transfer: a path it did not see could reach the block with other values."
  - §7.4: "every return goes to the instruction after the call that pushed its address, with the stack as the call left it. `discipline(rom, run)` checks it on a run".
  - §7.8: "Every program, with every linkage, with and without known registers, and both passes of `disc`, gives the same result as the machine."
  - Key point 4.
- **Category:** confusing or contradictory; unexplained code; untested claim.
- **Severity:** high.
- **What I did not understand:** I read the guard as what makes known registers safe: if every jump target is resolved, every path into a block was seen. But two facts the analysis carries across a call never pass through a transfer it could leave unresolved. It assumes SP after a call is what it was before, and that a return lands after its call. A return is never counted as unresolved. I wrote three programs with no computed jump, so `knownAt` passes registers, and ran each through `recompile`:

  | Program | What it does | `discipline` broken | unresolved | without known registers | with known registers (table, direct, shadow stack) |
  |---|---|---|---|---|---|
  | `retpast2` | a callee returns one byte past its call; that byte decodes as `XOR A`, so the analysis believes A = 0 at the block the real return reaches through a `JR` | 1 | 0 | same | **differs**: 0xC000 gets 0, the machine 5 |
  | `spdrift` | a callee pushes an extra word and returns to the right address, with SP two lower than the call left it | **0** | 0 | same | **differs**: L and 0xC000 |
  | `getpc2` | `CALL NZ` to the next instruction, which pops its own return address (the get-PC idiom) | 0 (no return) | 0 | same | **differs**: A, L, SP and 0xC000 |

  The fallback design is safe: every program gives the machine's result without known registers. The known registers are not:
  - `spdrift` breaks the "with the stack as the call left it" half of the definition, and `discipline` reports nothing. It compares only where each return goes (`if (m.st.PC !== want.word)`), never SP.
  - `getpc2` breaks no assumption of §7.4. `controlOf` drops every target equal to the next instruction (`filter((p) => p !== next)`), so a call to the next instruction has no target. `discover1` then analyses that address only as the call's continuation, with SP as before the call. The callee, the same address with SP two lower, is never analysed. (`getpc`, the unconditional form, passes only because Chapter 3's specializer runs through the call in one block, so the wrong block is never entered.)
  - Nothing in the check meets this. Known registers are passed only where `disc.unresolved.size === 0`: in the book, `sieve`, `crc`, `banks` and `cold`, the four programs that keep every assumption. `disc` and `smc` leave transfers unresolved, so `S.disc.known` and `S.smc.known` are undefined (the check asserts it), and the variants are built without known registers. So "with and without known registers" covers four well-behaved programs, and differential testing never runs a guess that the emitted code bakes in.
- **Smallest fix:**
  - Code:
    - In `controlOf`, keep a call's target even when it equals the next instruction, so the callee is analysed with SP − 2.
    - In `discipline`, record SP at each call, and count a return as broken if SP after it differs (and the bank: see H2).
    - Make the assumption a run-time guard, as Chapter 6 does (§6.5): give each block with a known SP an entry test, `if (sp->SP != 0x…u) goto fallback;`. On `cold` that is one compare per block entry against the 3.5 host instructions per M-cycle it saves.
    - Add `retpast2`, `spdrift` and `getpc2` to the check, with known registers.
  - Text, §7.5: "…but only if discovery resolved every transfer. That is necessary, not sufficient. After a call the analysis assumes that the callee returns to the instruction after it, with SP as the call left it (§7.4), and a program that breaks either reaches a block with values the analysis never saw. The emitted program checks neither. In this book known registers are given to `sieve`, `crc`, `banks` and `cold`, which keep every assumption on the runs made; `disc` and `smc` leave transfers unresolved and get none."
  - §7.4, after the code fix: "`discipline(rom, run)` checks it on a run: where each return goes, and SP after it."
  - §7.8: "…with and without known registers (for the four programs that get them)…".

### H2. A bank switch breaks the direct-jump and shadow-stack linkages, and discovery assumes that a callee leaves the bank as its caller had it
- **Location:**
  - §7.5: "A block whose successor is known jumps straight to its label." "…as chaining does in Chapter 6 (§6.4)."
  - §7.7: "a block that ends in a return pops one entry and jumps to its label if PC matches."
  - §7.4: "with SP as it was before the call, every other register unknown, and the bank as it was or as any known store may have set it."
  - Key points 5 and 6: "A shadow return stack predicts every disciplined return".
- **Category:** confusing or contradictory; unexplained code.
- **Severity:** high.
- **What I did not understand:** Chapter 6's chaining rule holds because the bank guard returns to the dispatcher after every store to the bank register (§6.4, §6.5). I looked for the equivalent in `gotoProgram` and found none. A direct jump tests `sp->PC` only, and a shadow-stack entry holds a PC and a label, not a bank. Two programs, with four banks:

  | Program | What it does | discovery | table | direct jumps | shadow stack |
  |---|---|---|---|---|---|
  | `selfswap` | code at 0x4000 in bank 1 maps bank 2; the next instruction, at 0x4005, comes from bank 2. 0x4005 in bank 1 is also a block, because `main` calls it first | exact: 19 of 19, nothing extra, nothing unresolved | same | **differs**: A and 0xC000 (11, from bank 1's code; the machine has 22) | **differs** |
  | `rsbank` | code in bank 1 calls a bank-0 routine that maps bank 2 and returns; the return lands at 0x4003 in bank 2 | misses 3 instructions at 2:0x4003; decodes 3 at 1:0x4003 that never run | same (3 fallbacks) | same (3 fallbacks) | **differs**: A and 0xC000 |

  - **`selfswap`:** the block at 1:0x4000 ends after its store to 0x2000 with PC the constant 0x4005. Because the block's key says bank 1, `gotoProgram` emits `if (sp->PC == 0x4005u) goto L_1_16389;`, and bank 1's code runs under bank 2. The table linkage looks the bank up at the dispatcher and is right.
  - **`rsbank`:** `discipline` reports no broken return: the return goes to the instruction after its call, by address. The entry pushed by the block at 1:0x4000 names `L_1_16387`, PC matches, and bank 1's block runs under bank 2.
  - **Discovery:** for a continuation in 0x4000–0x7FFF, `discover1` calls `go(next, after, true, undefined, true)`. `sameBank` pins the context to the caller's bank, and the enqueued state's BANK is set to that bank. "The bank as it was or as any known store may have set it" holds only for continuations below 0x4000. Above it, the analysis assumes a fifth thing §7.4 does not list.
- **Smallest fix:**
  - Code:
    - In `gotoProgram`, emit a direct jump into 0x4000–0x7FFF as `if (sp->PC == t && bank == b) goto …;`, or emit none when `blk.end === 'store to remap'`.
    - Give each shadow-stack entry the block's bank b for a continuation in the switchable region, and pop only if `RS[…].pc == sp->PC && (sp->PC < 0x4000u || RS[…].b == bank)`.
    - Add `selfswap` and `rsbank` to the check.
  - Text:
    - §7.5, after "jumps straight to its label": "A jump into 0x4000–0x7FFF also tests the bank, since a block can end at a store that maps another (§3.3)."
    - §7.7: "pops one entry and jumps to its label if PC and the bank match."
    - §7.4, unless `discover1` enqueues a switchable continuation under every bank in `continuation(st).BANK` (more contexts, more spurious code): "A call made from 0x4000–0x7FFF is assumed to return with the same bank mapped."
    - Key point 6: "predicts every return in `banks` and `cold`, and every return in `disc` but those past the arguments".

---

## Medium

### M1. Figure 7.2 and the Try it give the wrong reason why the round counter is unknown: every call forgets every register but SP
- **Location:**
  - Figure 7.2: "The round counter B takes 64 values, so after `LD A, B` the analysis knows nothing of A."
  - Try it: "Only case 0 is found, because the analysis follows the first round before the counter's set grows."
  - `checks/07-static.js` line 88 asserts only that 64 > 16.
- **Category:** confusing or contradictory (the text is wrong); idea in the wrong place.
- **Severity:** medium.
- **What I did not understand:** I read the caption as "with K = 64, B would be known". It would not be:
  - With K = 100, B at `round` is still "any".
  - With K = 1,000 it is {0, …, 255}, 256 values, never the 64 the run takes.

  The analysis never accumulates B's values. `call add_a` at 0x018D, `cased`, is the first call of each round, and a call's continuation gives every register but SP the value "any" (§7.4). `INC B` of "any" is all 256 values. So B goes from {0} to "any" in one step, at the first call. That is also why K = 3 finds only case 0: the first pass reaches the table with B = 0, before any call.

  This matters beyond the figure. Nothing but SP and the bank survives a call, so the analysis is intraprocedural in effect, and the known registers are almost all SP:
  - in `cold`, SP is known at 258 of 260 leaders, and A to L at 2;
  - with only SP known, `cold` costs 3.02 host instructions per M-cycle, against 2.98 with everything known.

  §7.3 never says this. The reader meets it in §7.4, after the figure that depends on it.
- **Smallest fix:**
  - Caption: "B is 0 on the first pass, but `call add_a` at 0x018D, like every call, leaves every register but SP unknown (§7.4). From the second pass on, B may hold any value, and after `LD A, B` so may A; no K would keep it. `AND A, $03` brings A back to four values…"
  - Try it: "Only case 0 is found: the first pass reaches the table with B = 0, before the first call forgets it."
  - §7.3, after the transfer function: "Across a call the analysis keeps only SP and the bank (§7.4)."

### M2. "What is known when they start count[s] for more than how each block's code is optimized": not on these programs, and the emitted program uses nothing of Chapters 4 and 5
- **Location:**
  - §7.5, last paragraph: "Chapter 5's selector, with Chapter 3's table, costs 10.74, 6.67 and 11.87 on the three programs (§5.5). On these programs, how blocks are linked and what is known when they start count for more than how each block's code is optimized."
  - §7.3: "This is the set that Chapter 5's liveness needed in advance".
- **Category:** number noise; cross-chapter; the text is wrong in part.
- **Severity:** medium.
- **What I did not understand:** The comparator is Chapter 5's selector. That is a different code generator, not an optimization of Chapter 3's code, and it costs more than clang on `sieve` and `banks` (10.74 against 10.17, 11.87 against 11.73). The sentence needs Chapter 4 and 5's optimizations compiled by clang (`ir-opt` in `tiers.json`: 9.29, 6.87, 10.73). From `tiers.json` and `static.json`:

  | Saving | `sieve` | `crc` | `banks` |
  |---|---|---|---|
  | Chapters 4 and 5's optimizations, with clang, against Chapter 3's blocks (10.17, 7.56, 11.73) | 8.7% | 9.1% | 8.5% |
  | direct jumps against the table, in the emitted program | 24.9% | 38.5% | 25.9% |
  | known registers, with direct jumps | 2.3% | 0.2% | 1.7% |

  Linkage counts for more. What is known counts for less, on all three. Known registers dominate only on `cold` (54 percent), which has no optimized-code measurement.

  Separately, §5.4 promised that a static translator finds the whole set of blocks by discovery, and §7.3 says it now has it. But the emitted program runs no liveness, prunes no flag and uses no dialect. So the combination a reader expects, direct jumps with dead flags removed, is not measured.
- **Smallest fix:** "Chapters 4 and 5's optimizations, compiled by clang, make Chapter 3's blocks 8.5 to 9.1 percent cheaper (§5.5). On these programs, how blocks are linked counts for more than how each block's code is optimized. What is known at a block's start counts for less, 0.2 to 2.3 percent, except in `cold`, where a known SP more than halves the cost." In §7.3: "…the set Chapter 5's liveness needed in advance. This chapter's emitted program does not use it: its blocks are Chapter 3's residual programs as C." Better: build the direct-jump linkage from `w` with dead flags removed, and report it.

### M3. The shadow stack's cost, and what it would save, are explained by things the code does not do
- **Location:** §7.7: "The dispatcher's lookup is a probe, a range test and a table load, and checking the shadow stack costs about as much, after the call already paid three stores to push. What a return stack saves on a real host is an indirect jump the branch predictor gets wrong".
- **Category:** confusing or contradictory; missing motivation.
- **Severity:** medium.
- **What I did not understand:** I read this as "the stack costs three stores per call more than the dispatcher, and would pay on a real host". Four things do not fit:
  - **The cost.** On `cold` without known registers, the dispatcher costs 99,821 host instructions for 6,648 returns, about 15 each. The shadow stack removes that and adds 142,656 overall, 21.5 more per return. So a call and its return cost about 36 instructions through the stack, against 15 through the dispatcher. Three stores do not account for the difference.
  - **Push and pop in one block.** 128 of `cold`'s 192 blocks that end in a return also contain the call whose entry they pop: Chapter 3's specializer followed the call into a short callee and stopped at its `RET`. Such a block pushes an entry and pops it a few statements later. In the emitted C for `cold`, with or without known registers, one such block ends with `RS[nrs & 63u].pc = 0x412u; RS[nrs & 63u].l = &&L_0_1042; nrs++;` and, on the next line, the pop. A test `if (sp->PC == 0x412u) goto L_0_1042;` would do there, with no stack.
  - **Still indirect.** The pop ends in `goto *RS[nrs & 63u].l`, itself an indirect jump. The host's return-address predictor never sees it, because nothing executes a host `ret`. On a real host the design trades one shared indirect jump for one per returning block, not a mispredicted jump for a predicted one. Host calls and returns, as N64Recomp emits them, are what reach the predictor; the text already says so for N64Recomp.
  - **Instrumentation.** `predicted++` is in the measured code: about 3 instructions per hit, some 20,000 on `cold`.
- **Smallest fix:** "Through the stack, a call and its return cost about 36 host instructions on `cold`, against 15 for the dispatcher's lookup. The push and the pop each load and mask the stack index before their stores and compares, and the count includes the `predicted` counter. 128 of `cold`'s 192 returning blocks also made the call, and could test PC against its continuation with no stack. The pop still ends in an indirect jump. Only host calls and returns, as N64Recomp emits, reach the host's return predictor, and the cost unit could not show that either."

---

## Low (the ten that would help most)

### L1. Two cross-references in the opening point to the wrong place
- **Location:** Opening: "each run is compared with the JavaScript machine's (§7.7)"; "Chapter 3's figure of four engines gave its static recompiler the blocks that a run had found (§3.7)". **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - Differential testing is §7.8; §7.7 is the shadow stack.
  - The figure that gave the static recompiler a run's blocks is Figure 3.3 (`figs/03-when.js`), whose rows are the interpreter, the JIT and the static recompiler. The four engines are Figure 3.2.
- **Smallest fix:** "(§7.8)"; "Chapter 3's Figure 3.3 gave its static recompiler the blocks that a run had found (§3.7)."

### L2. Linear sweep's 65,453 instructions are 65,351 NOPs, and the list of what is not code leaves out half of them
- **Location:** §7.2: "Of everything else it decodes, most is not code: the jump table's eight bytes, bank 3's data, and the zeros after the routines in banks 1 and 2." **Category:** number noise. **Severity:** low.
- **What I did not understand:** 65,351 of the 65,453 instructions are NOPs decoded from zero bytes: 16,214 in bank 0, 16,381 and 16,380 in banks 1 and 2, and 16,376 in bank 3. The list reads as complete and names a quarter of the bulk only by implication.
- **Smallest fix:** "Of the rest, 65,351 are NOPs decoded from the zero bytes that fill all four banks; the others are the jump table's eight bytes and bank 3's data."

### L3. What is counted: instructions or addresses, instructions or bytes
- **Location:** §7.1: "at 85 different addresses"; §7.3: "Two of the 83 are data"; §7.4: "the two data bytes of §7.3". **Category:** number noise. **Severity:** low.
- **What I did not understand:**
  - The run executes 85 instructions at 84 addresses: 0x4000 runs in banks 1 and 2. Coverage counts these bank-and-address keys, which §7.1's definition does not say.
  - The "two data" are two instructions (`LD [BC], A` and `JP $C921`), decoded from the three argument bytes `02 C3 21` and the `RET`'s byte.
- **Smallest fix:** "85 instructions, at 84 addresses: 0x4000 runs in banks 1 and 2. Coverage counts each instruction once for each bank it runs under." And "the two instructions decoded from the arguments, of §7.3".

### L4. An illegal opcode is followed when IE may be nonzero
- **Location:** §7.1: "an illegal opcode locks the CPU, so nothing follows it." **Category:** unexplained code. **Severity:** low.
- **What I did not understand:** `controlOf` marks an illegal opcode `halt` (it writes MODE) as well as `lock`. `discover1` continues after any `halt` unless IE is surely 0 (line 276). After `ld a, 1; ldh [$FF], a`, an illegal `D3` is followed by `LD A, n8`, `HALT` and every zero byte to the end of bank 0. That is sound, but it decodes data as code.
- **Smallest fix:** In `discover1`, `else if (c.halt && !c.lock && …)`. Or, in the text: "…nothing follows it. (The analysis treats it as a HALT and goes on past it when IE may be nonzero.)"

### L5. `wave`'s handler: the pushes and pops use 0xFFF8 to 0xFFFB
- **Location:** §7.4: "The pushes and pops use 0xFFF8 to 0xFFFD in high RAM, … and `RETI`'s two loads read 0xFFFC and 0xFFFD." **Category:** number noise. **Severity:** low.
- **What I did not understand:** `PUSH AF` and `PUSH HL` write 0xFFF8 to 0xFFFB, and the pops read them back. 0xFFFC–0xFFFD hold the return address the interrupt dispatch pushed, which `RETI` pops. The check asserts the minimum and maximum over ten stack accesses that include `RETI`'s two.
- **Smallest fix:** "The handler's pushes and pops use 0xFFF8 to 0xFFFB in high RAM, the load through HL reads 0x0400 to 0x04FF in ROM, and `RETI` reads the return address the dispatch pushed, at 0xFFFC and 0xFFFD."

### L6. Two known-register results come without their reason
- **Location:** §7.5: "In `banks`, 15 become 3, and its 3 class checks go." "They take `banks` from 8.63 to 8.48 and `sieve` from 7.85 to 7.67". **Category:** missing motivation. **Severity:** low.
- **What I did not understand:**
  - Why do all the checks go while 3 unknown addresses remain? The 3 are loads, one in each bank's routine at 0x4005, and a load never gets a class check (§3.5).
  - Why does `sieve` gain, right after "In `sieve` and `crc` the unknown addresses remain"? Its gain comes entirely from registers other than SP: 7.85 with SP alone, 7.67 with all but SP.
- **Smallest fix:** "…its 3 class checks go; the 3 that remain are loads, which need none (§3.5)." And "`sieve` gains from known registers other than SP, which fold some of its arithmetic."

### L7. Why a block ends before the next leader, and that blocks overlap
- **Location:** §7.5: "A block that ends before the next leader, at 32 instructions or at a class check, adds a block where it ends." **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - `blocksOf` adds a block at every constant exit. That includes exits after a store to a device or remap region and after a write to IME: `disc`'s `DI` at 0x0150, and its stores to 0x2000.
  - Chapter 3's specializer follows calls and jumps, so a leader inside a block also starts its own block, and an instruction can be in several. A compiler writer assumes "block" partitions the code.
- **Smallest fix:** "A block also ends where Chapter 3's specializer ends it (§3.3): at 32 instructions, after a class check, after a store to a device or remap region, or after a write to the interrupt state. A block starts there too. Because the specializer follows calls and jumps, blocks overlap, and an instruction can be in several."

### L8. Hybrid recompilation: which linkage, and what state the new entry points start with
- **Location:** §7.6: "the cost falls from 9.69 to 8.37 host instructions per M-cycle." **Category:** number noise; unexplained code. **Severity:** low.
- **What I did not understand:**
  - The figures are for direct jumps (with the table, 10.25 to 9.13).
  - The new entry points are analysed with every location unknown (`topState()`).
  - Every interpreted address becomes a leader, so the three instructions of `hidden` give three blocks.
- **Smallest fix:** "…from 9.69 to 8.37 with direct jumps. Each recorded address is a new entry point, analysed with nothing known, and starts a block."

### L9. "A JIT is the tool for it" is not what Chapter 6 found for `smc`
- **Location:** §7.6: "A static recompiler gives up on code that is written while the program runs; a JIT is the tool for it." **Category:** cross-chapter. **Severity:** low.
- **What I did not understand:** §6.5 ends: "Whether tier 2 pays for the rest is the threshold's question, and on `smc` the answer is never." The emitted program's 35.05 matches Chapter 6's tier 1 alone (35.35), which is that JIT's best result on `smc`.
- **Smallest fix:** "A static recompiler gives up on code that is written while the program runs. A JIT can translate such code once it stops changing. `smc`'s never does, and Chapter 6's JIT does best on it by not translating (§6.5)."

### L10. The Game Boy recompiler the Preface names is never compared
- **Location:** §P.2: "so later chapters can compare their designs with ones that ship: gb-recompiled for the Game Boy". **Category:** cross-chapter. **Severity:** low.
- **What I did not understand:** Chapter 7 compares only with N64Recomp. The reader is left without the one comparison on the same guest: how a shipping Game Boy recompiler finds code, handles banks and links returns.
- **Smallest fix:** One paragraph in §7.7 or §7.8 on gb-recompiled's discovery, bank handling and fallback, or drop it from §P.2's promise.

---

## Across the chapter boundary

- **Promises kept:**
  - §3.5: "Chapter 7 returns to them: a static recompiler that analyses the whole program can often bound SP." §7.4 (every access of `wave`'s handler in one region) and §7.5 (`cold`'s 636 unknown addresses to 0). The `wave` result is in the analysis only; no emitted program runs a handler.
  - §3.7: "It must find every specialization point, and every bank each one can run under, from the ROM alone. That is code discovery (Chapter 7)." Kept, with banks as contexts, except continuations in the switchable region (H2).
  - §3.7: "A static recompiler runs it on every specialization point before the program starts": `blocksOf`.
  - §P.7: abstract interpretation is defined where first needed (§7.3, in bold, cited).
  - §P.1's table: "a static recompiler and its runtime".
- **Kept in part:**
  - §5.4: "A static translator must find the whole set first, by code discovery (§7.3)." The set is found and the text says so, but no liveness is run on it (M2).
  - §3.7: "The JIT and the static recompiler run the same residual programs." True without known registers. With them, the static recompiler's are cheaper and rest on assumptions nothing checks (H1).
  - §P.2: the comparison with gb-recompiled (L10).
  - §6.5 introduced run-time guards for a translation's assumptions. Chapter 7 makes assumptions of the same kind and guards none (H1's fix).
- **Contradicted:**
  - §6.4: "a bank switch ends a block (§6.5), so a chain from it to another address in the region finds the same bank". §7.5 likens direct jumps to that chaining, but the JIT's bank guard returns to the dispatcher, and the emitted program jumps on (H2).
  - §6.5's conclusion on `smc` (L9).
- **Assumed but not established:**
  - GNU C's labels as values (`&&label`, `goto *`). Fine for this reader, but unnamed.
  - That `controlOf`'s 128 random states classify every template. True (I checked all 511), but not stated.
  - The interrupt part of the analysis (vectors, EI's delay, the handler's entry state, HALT) is checked only by coverage on `still`, `wave` and `split`. The opening says no emitted program takes an interrupt; the text could add that this part is untested by emitted code.
  - The outer iteration of `discover1`: the analysis is rerun until the set of banks and IE values written is stable, because a call's continuation takes "any known store". That is a flow-insensitive summary feeding a flow-sensitive analysis, which this reader would want named.
- **Difficulty jump:**
  - §7.1 to §7.3 are well paced, and Figure 7.1 carries §7.2 by itself.
  - §7.3 packs the transfer function, its two caps, VSA and context sensitivity into four paragraphs. That is manageable, but the rule that makes Figure 7.2 true comes only in §7.4 (M1).
  - §7.5 carries emission, two linkages, known registers and the cost figure in one section.
- **Ideas in the wrong place:**
  - The continuation rule (§7.4) is needed to read Figure 7.2 (§7.3).
  - `discipline`'s "shadow stack" (§7.4) and the linkage's "shadow return stack" (§7.7) are different things with nearly the same name.

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 7 | Where defined | Note |
|---|---|---|---|
| static recompiler | opening | §P.1 | ok |
| code discovery | §7.1 | §7.1 (bold) | ok |
| coverage | §7.1 | §7.1 (bold) | counts bank-and-address keys: 85 instructions at 84 addresses (L3) |
| entry point | §7.1 | §7.1, by example | ok |
| interrupt vector | §7.1 | Ch. 2 §2.2 | ok |
| `controlOf`: return, computed jump, call | §7.1 | §7.1 | right for all 511 templates; a call to the next instruction loses its callee (H1) |
| linear sweep, recursive descent | §7.2 | §7.2 (bold) | ok |
| overlapping instructions | §7.2 | §7.2 (bold) | ok |
| abstract interpretation | §7.3 | §7.3 (bold, cited) | ok |
| value set, K, "any" | Figure 7.1 caption, with "(§7.3)" | §7.3 | ok |
| worklist, fixpoint | §7.3 | assumed | fine for this reader; the outer iteration over banks written is not described |
| transfer function, `depsOf`, the cap of 4,096 | §7.3 | §7.3 | ok |
| value-set analysis | §7.3 | §7.3 (bold, cited) | this one tracks no memory, and nothing but SP and the bank across a call (M1) |
| context sensitivity, context | §7.3 | §7.3 (bold, cited) | ok |
| bank register | §7.3 | Ch. 1 §1.1 ("the cartridge's bank register") | ok |
| memory model | §7.4 | §7.4 (bold) | ok |
| return-address discipline | §7.4 | §7.4 (bold) | `discipline` checks the address, not SP or the bank (H1, H2) |
| shadow stack (in `discipline`) | §7.4 | §7.4 (inline) | not the shadow return stack of §7.7 |
| leader | §7.5 | §7.5 (inline) | standard; ok |
| emitted program | §7.5 | §7.5 (bold) | ok |
| the runtime of Chapter 3 | §7.5 | nowhere | Chapter 3 says "the C engines" and "the bus"; say what it is: the state struct, the bus and the one-instruction step of `tiers.js` |
| Chapter 3's dispatcher | §7.5 | Ch. 3 "dispatch loop"; Ch. 6 "dispatcher" | ok |
| fallback dispatcher | §7.5 | §7.5 (bold) | ok |
| label, `goto *` | §7.5 | nowhere | GNU C labels as values; name them |
| resumable function | §7.5 | §7.5 (bold) | ok |
| known registers | §7.5 | §7.5 (inline) | include the flags, which the book calls locations; rest on more than resolved transfers (H1) |
| class check | §7.5 | Ch. 3 §3.3 | why 3 unknown loads need none (L6) |
| hybrid recompilation | §7.6 | §7.6 (bold) | the state of the new entries is not given (L8) |
| continuation | §7.7 | nowhere | the instruction after a call; name it in §7.4 |
| shadow return stack | §7.7 | §7.7 (inline) | no bank in its entries (H2) |
| probe | §7.7 | Ch. 3 §3.5 | ok |
| differential testing | §7.8 | §7.8 (bold, cited) | ok |
| `variant(rounds, args)` | §7.8 | §7.8 | the check records the table and direct-jump runs, not the shadow stack's (they pass) |

---

## What worked

- **Control flow from the templates.** `controlOf` reads how an instruction moves PC by running its template, so there is no second table of jumps to keep in step. I checked all 511 templates and every class is right.
- **`disc` and Figure 7.1.** Five hard cases in one 64-round program, each with a single known cause, and a byte map that shows at a glance what each method decodes and misses. I read the figure against `byteMap` and it is exact. It is the best figure in the book for its purpose.
- **Exact coverage claims, checked.** "Discovery is exact" holds on every program listed, and also on Chapter 6's five self-modifying tests, which the chapter does not mention.
- **The fallback.** Every program I wrote that fooled discovery still gave the machine's result without known registers, in all three linkages. Missing code costs speed, never correctness. That is the right design, and §7.6 measures its cost.
- **Known registers measured, not argued.** The 636 unknown addresses and 127 class checks of `cold` go to 0, and the effect is all SP: 3.02 with SP alone against 2.98 with every register.
- **`compare` is honest about what it reads,** and for these six programs it covers the CPU's whole observable trace: the bank-register writes are the only CPU events in the machine's timed trace.
- **The closing caution of §7.8,** "A recompiler that guessed wrong on a path no run takes would pass," says exactly what differential testing does not establish.
- **The check script.** It asserts every number the chapter states, recomputes discovery and the analysis, rebuilds one emitted program, and runs in 13.5 s.

---

## Top five issues, ranked by harm

1. **H1:** Known registers can be wrong with every transfer resolved. A broken return (`retpast2`), a callee that leaves SP moved (`spdrift`, which `discipline` does not detect), and a call to the next instruction (`getpc2`, which breaks no stated assumption) all give wrong results with known registers and right ones without. The check enables known registers only on four programs that keep every assumption.
2. **H2:** The direct-jump linkage jumps to the old bank's block after a block maps a new bank (`selfswap`, where discovery is exact), and the shadow stack returns into the caller's bank after the callee switched (`rsbank`, which keeps discipline). Discovery also pins a switchable continuation to the caller's bank, contrary to §7.4.
3. **M1:** Figure 7.2 and the Try it say B is unknown because it takes 64 values. It is unknown because every call forgets every register but SP; no K would help, and that is why the known registers are almost all SP.
4. **M2:** "What is known when they start count[s] for more than how each block's code is optimized" is false on `sieve`, `crc` and `banks` (0.2 to 2.3 percent against 8.5 to 9.1). The comparator chosen is the selector, which is slower than clang, and the emitted program uses none of Chapters 4 and 5.
5. **M3:** The shadow stack costs about 36 host instructions per call and return against the dispatcher's 15, not "about as much". Two thirds of `cold`'s returning blocks push and pop their own continuation. Its pop is still an indirect jump, so it would not reach a host's return predictor either.
