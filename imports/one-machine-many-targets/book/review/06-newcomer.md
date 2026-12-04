# Newcomer review: Chapter 6, Dynamic translation

Reader profile: has written compilers (SSA, lattice dataflow, liveness, dominance, register allocation, instruction selection, peepholes, interpreters). Knows nothing about emulation, the Game Boy, binary translation, JITs beyond the textbook idea, partial evaluation, e-graphs, copy-and-patch, deoptimization, trace compilation or tier economics beyond what the Preface and Chapters 1 to 5 teach. Cares about IR and translator design, and about whether every claim of proof or measurement says exactly what is and is not established.

Files read, in order: `review/05-newcomer.md` and `review/05-notes.md` (for depth, tone and triage). Then `chapters/00-preface.md` and `01` to `05`, skimmed for definitions and promises, with their Key points read closely, and §3.3 to §3.6, §4.6 and §5.4 read closely. Then `harness/glossary.js`, and `chapters/06-jit.md` from first line to last. I rendered the figures with `node harness/figpng.js 06` and viewed `06-economics.png`, `06-tiers.png` and `06-stencil.png` at their markers.

I opened code only to compare it with the prose: `tools/host/jit.js`, `tools/host/stencils.js`, `lib/sem/frames.js`, `lib/sem/specialize.js` (frame and cycles), `lib/gb/cold.js`, `lib/gb/smc.js`, `checks/06-jit.js`, `checks/out/jit.json`, `checks/out/tiers.json`, `sketches/06-jit/economics.js`, `figs/06-economics.js` and `lib/host/jit-data.js`. Two claims sent me further:
- `read` and `write` in `lib/gb/machine.js`: whether the JIT's bus is the machine's (it is not).
- `lib/gb/asm.js`: to write guest programs that test invalidation.

I ran `node checks/06-jit.js` (it passes, in 9.8 s) and `node harness/check.js chapters/06-jit.md` (0 errors, 0 warnings). I did not run `node tools/host/jit.js`. I wrote scripts in `/tmp/exp6` that `require` its exported `source`, `build` and `run` and build into temporary directories, so nothing in the repository was written. With them:
- `llvm-objdump` of the tier-1 handlers `p_op_78`, `p_op_C6` and `p_op_20`, to count what `NEXT` costs;
- `smc` at threshold 1 with 0, 1 and 2 kills, and at thresholds 2 and 256 with 0 kills;
- the RV32 profile of `cold`'s translation at threshold 1, with the stencil copy loop counted by address;
- five small self-modifying programs, assembled with `lib/gb/asm.js` and run on the machine and on the JIT at thresholds 0, 1, 2 and 4.

I also ran read-only `node -e` one-liners:
- the §6.1 model at every integer threshold, and at the sketch's five translation costs;
- `cold`'s instructions run, by how often their block runs;
- `frameCheck`'s sampled runs that leave a block early;
- which templates write PC or the control state;
- the tier-2 counts against `tiers.json`, split into dispatch and body.

I wrote no files except this report and the figure PNGs.

Counts: **3 high, 6 medium, 14 low** (the ten most useful low items are listed; the other four are in the term inventory and "Across the chapter boundary").

Numbers I checked and found consistent:
- `cold`:
  - routine 0 is called 4,096 times, routine 15 16 times, and the last 19 once each; 106,442 instructions in 199,591 M-cycles.
  - c₁ = 48.23, c₂ = 27.50, X = 765.8, so n* = 36.9.
  - 3.80M, 5.13M and 3.29M; +16 and +56 percent.
  - The clairvoyant policy's best is k = 32 at 3.17M, and 3.29/3.17 is +3.7 percent.
  - The model's largest error is 1.53 percent (clairvoyant, k = 256); online it is at most 1.05 percent.
  - Translation 875,308 of 3,802,907 leaves 2.93M, 11 percent under 3.29M.
- Chapter 3's programs: every threshold from 1 to 16 is within 2.13 percent of the best (`banks` at 16 is the worst).
- Tier 1:
  - saves 16, 23 and 10 percent over the predecoded engine;
  - its dispatcher costs 71.0, 71.0 and 76.9 host instructions per block end, which is 38.1, 41.3 and 38.4 percent of the total;
  - 55 of `sieve`'s 47,895 instructions are decoded.
- Stencils:
  - 512 = 511 templates + `s_exit`; 40,404 bytes, 19.7 words each on average (unweighted);
  - `ADD A, n8` is 92 bytes with 5 holes;
  - ROM bytes 0x0421 and 0x0422 of `cold` are `C6 ED`.
- Translation costs 820.6, 764.1, 1,040.4 and 765.8 host instructions per guest instruction. The bus is 21.1 percent of `sieve` and 14.7 percent of `banks` at threshold 1.
- Chaining:
  - `crc` goes from 69,635 returns to 18, and from 9.29M to 4.62M; `sieve` saves 40.8 percent and `banks` 41.1;
  - exit stencils cost 14.1, 14.9 and 14.6 per block end, which is 19.6, 23.0 and 21.1 percent of translated code.
- `smc`: 847,982; 2.96M with 382 blocks invalidated; 993,064 (+17.1 percent); 890,902 at 256 (+5.1 percent).
- Frames:
  - 129 blocks and 478 boundaries, with 14,486 checked cases + 4,634 unreached = 19,120 = 478 × 40;
  - 9,082 = 478 × 19 locations, of which 960 name temporaries; 58 are extra, and none of them is live;
  - the negative test (a frame naming the wrong temporary) fails as it should.
- The frame check exercises early exits: 540 of the 5,160 sampled runs, in the 18 blocks that have class checks, leave at a class check. They contribute 653 of the 14,486 checked boundaries, and the 4,634 unreached boundaries are all after such exits.
- Try it: at four times the translation cost, n* = 148 and the model's best power-of-two threshold moves from 16 to 128, as the text says.
- The three listings (NEXT, `LD A, B`'s handler, the exit stencil) are compared verbatim with the generated C.

The numbers and claims that disagree with the code or with measurements I could make are in H1, H2, M1 to M6, L4 and L6.

---

## High

### H1. The JIT has no devices and no interrupts, so the probe, `chain_limit` and the interrupt case are never run, and the interrupt argument does not hold for this JIT's blocks
- **Location:**
  - Opening: "counts everything in the cost unit: … and the bus".
  - §6.2: "it stops when the guest's time reaches the next event a device has scheduled"; "The dispatcher counts the block's run, checks for interrupts".
  - §6.4: "`chain_limit` is the probe again".
  - §6.6, third case: "an interrupt cannot stop a block in the middle, because a block runs only if it ends before the next device event".
- **Category:** confusing or contradictory; unexplained code; cross-chapter.
- **Severity:** high.
- **What I did not understand:** I read the probe, the chain limit and the interrupt case as working parts of the JIT, as they are in Chapter 3's JavaScript machine. In `tools/host/jit.js` they are not:
  - `horizon = 0xffffffffu` (line 52) is never assigned again, and `chain_limit` is set from it once (line 256). So `NEXT`'s probe, the exit stencil's `t < chain_limit` and the dispatcher's `T + b->maxc <= horizon` are constant in every measured run. The probe still costs 6 host instructions per guest instruction (L1).
  - The bus has no devices. `sync_at` only counts (`syncs += 1 + (cyc & 0)`). Chapter 3 said this of its C engines; Chapter 6 does not say it of the JIT.
  - A store to 0xFFFF or 0xFF0F writes `RAM[0x7FFF]` or `RAM[0x7F0F]` (lines 65 to 71), never `st.IE` or `st.IF`. The machine writes the locations: `if (a === 0xffff) { this.st.IE = v; …`.
  - No instruction template writes IE or IF as a location. The writers of control state are EI, DI, RETI, HALT, STOP and the illegal opcodes. So "(IME, EIP, MODE, the halt bug, IE or IF)" never ends a block because of IE or IF.
  - `run()` leaves its loop when an interrupt is pending (`if ((st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) break;`) or the CPU halts (`while (st.MODE == 0)`). It never dispatches an interrupt. That is why it runs only `sieve`, `crc`, `banks`, `smc` and `cold`. Chapter 2's three programs halt and wait for interrupts, and are not run.
  - What checks each run is `measure` (lines 357 and 358): the 16-bit result at 0xC000 and the total M-cycles. Chapters 2, 3 and 5 compared timed traces. In H2's five failing programs the total M-cycles were always right.

  This matters beyond disclosure. §6.6's third case borrows §3.5's argument, and §3.5 needs "writes to IME, IE and IF end blocks". Chapter 3's specializer also ends a block after any store to a device register. This JIT's translation blocks end only at writes to PC or the control state (`ends`, line 37, and `translate`, line 227). Inside a translation block, `LDH [$FF], A`, or a write to STAT or LYC that moves the PPU's next request, does not end the block. A JIT with devices would let such a block run past the interrupt the store just enabled. Here nothing can show it.
- **Smallest fix:**
  - At the end of the opening, or after "Here there are two" in §6.1: "Like Chapter 3's C engines, this JIT has no devices. Its bus counts sync points and does nothing else, the horizon never moves, and the dispatcher stops the run when the CPU halts or an interrupt is pending. So it runs the three programs of Chapter 3 and two of this chapter, all with interrupts off. Each run is checked by its 16-bit result and its total M-cycles against the JavaScript machine. The probes and the chain limit below are built, but they never fire."
  - §6.6, third case: "an interrupt: by §3.5, a block that starts early enough to finish before the horizon cannot be interrupted, provided every store that can move the horizon ends its block. Chapter 3's blocks end after any store to a device register; this JIT's translation blocks do not, so with devices they would need a guard on stores to IE and to the timer's and PPU's registers. This JIT has none, and its programs take no interrupt."
  - In the code, the cheapest repair is: in `wr`, write `st.IE` and `st.IF` at 0xFFFF and 0xFF0F, and set `jit_stop` on stores to 0xFF00–0xFF7F and 0xFFFF.

### H2. Invalidation misses code in high RAM, a second page written by one block or one instruction, and an instruction that crosses a page; the JIT's echo RAM is not the machine's
- **Location:** §6.5: "When it translates a block in work RAM, the translator marks the block's 256-byte pages. A store to a marked page … sets a flag". Key point 5: "Invalidation keeps the JIT correct on self-modifying code".
- **Category:** confusing or contradictory; unexplained code.
- **Severity:** high.
- **What I did not understand:** The Key point is general, and the check runs one program, `smc`. That program patches one byte, on one page, with one store per block. I wrote five small programs and ran each on the machine and on the JIT. The column is the 16-bit result:

  | Program | What it does | Machine | JIT, threshold 0 | 1 | 2 | 4 |
  |---|---|---|---|---|---|---|
  | `hram` | copies `LD A, 1; RET` to 0xFF80 and calls it, patches the operand with `LDH [$81], A`, calls again | 8 | 8 | **2** | 8 | 8 |
  | `twopage` | routines at 0xC0F0 and 0xC100, each called twice; then one block patches both | 14 | 14 | 14 | **10** | 14 |
  | `straddle` | `JP $C300` at 0xC1FF, whose low target byte is at 0xC200; that byte is patched to 0x10 | 3 | 3 | **2** | 3 | 3 |
  | `push` | `PUSH BC` with SP = 0xC101 writes 0xC100 (code) and then 0xC0FF (code on another page) | 1 | 1 | **2** | 1 | 1 |
  | `echo` | patches 0xC101 through its mirror at 0xE101 | 8 | **2** | **2** | **2** | **2** |

  The total M-cycles equal the machine's in every run. The causes, in `jit.js`:
  - **`hram`:** `translatable` admits 0xFF80–0xFFFD (line 161; `peek`'s comment says "work RAM and high RAM hold code too"). But `translate` marks pages only for `pc >= 0xc000u && pc < 0xe000u` (line 224), and `invalidate` looks only at blocks in work RAM (line 242). Copying a routine to high RAM is common on the Game Boy, because the OAM DMA routine must run from there.
  - **`twopage`:** tier-1 handlers never test `jit_stop`, so one tier-1 block can write several code pages. `dirty` holds one page (line 70: `dirty = p`), the last one written. The block at 0xC0F0 is never invalidated.
  - **`push`:** the same overwrite happens inside one instruction. The high byte goes to page 0xC1 and the low byte to 0xC0, so only page 0xC0 is invalidated.
  - **`straddle`:** `translate` marks the page of each instruction's first byte, not of every byte it read.
  - **`echo`:** `rd` and `wr` index `RAM[a & 0x7fffu]`, so 0xE101 is `RAM[0x6101]`, not work RAM's `RAM[0x4101]`. The machine mirrors echo RAM (`if (a < 0xfe00) { this.wram[a - 0xe000] = v; …`). This one fails in tier 1 too: the JIT's bus is not the machine's.
- **Smallest fix:** In the code:
  ```c
  static inline uint32_t ram(uint32_t a) { return (a >= 0xe000u && a < 0xfe00u ? a - 0x2000u : a) & 0x7fffu; } /* echo is work RAM */
  uint32_t dirty[4];                                   /* one bit per RAM page written since the dispatcher looked */
  /* rd/wr: RAM[ram(a)]; wr: p = ram(a) >> 8; if (code_page[p]) { dirty[p >> 5] |= 1u << (p & 31); jit_stop = 1; } */
  /* Blk: uint32_t pages[4]; translate: for every byte a of every instruction, in work RAM or high RAM,
     mark page ram(a) >> 8 in code_page and in b->pages */
  /* invalidate(p): test b->pages for every live block; the dispatcher invalidates every page set in dirty */
  ```
  Add the five programs to `lib/gb/smc.js` with their expected results, and run them in `jit.js` at thresholds 0, 1, 2 and 4. In §6.5, write "marks every 256-byte page that holds a byte of the block, in work RAM or high RAM", and "a store to a marked page records the page". Until the code is fixed, the Key point should read: "Invalidation keeps the JIT correct on `smc`, which patches one byte on one page."

### H3. The JIT is not Chapter 3's specializer run at first execution, and the chapter does not say so or measure what that would cost
- **Location:**
  - §6.1: "Here there are two."
  - §6.6: "They are what an optimizing tier above tier 2 would run".
  - Against Chapter 3:
    - §3.7: "The JIT runs it when execution first reaches a specialization point";
    - Figure 3.3: "The JIT, the machine's block engine";
    - §3.6: "Chapter 6 combines two of them", "Chapter 6 measures what translating during the run costs (§6.3)", "Deferring the writes matters … in Chapter 6, where blocks are translated without one";
    - its last Key point.
  - Against the Preface, §P.1.
- **Category:** cross-chapter; missing motivation.
- **Severity:** high.
- **What I did not understand:** Chapters 3 to 5 built one path: specialize a block, lift it, lower it, saturate, prune dead flags, select. Chapter 5 built a selector because "A translator that runs while the guest program runs cannot call clang". I expected Chapter 6 to run that path during the run and measure its X. Instead:
  - Tier 1 is Chapter 3's predecoded engine, threaded.
  - Tier 2 binds each template to its bytes and PC, which is the binding predecoding does, and lays the compiled templates end to end.
  - No value crosses an instruction boundary except through `st` in memory. Nothing is deferred, propagated or pruned. There is no class check.
  - Chapter 3's blocks appear only in §6.6, for a tier "above tier 2" that is not built.

  The c side of that tier exists: Chapter 5's selector code costs 10.74, 6.67 and 11.87 RV32 instructions per M-cycle (Figure 5.2). Tier 2, without translation, costs 13.14, 8.83 and 13.14. The X side is not measured, so the chapter cannot say when a third tier would pay. The book's thesis, "one specializer run never, at first execution, and before the program starts", is not exercised by the JIT it builds.
- **Smallest fix:**
  - In §6.1, after "Here there are two": "Neither is Chapter 3's specializer. Tier 1 is Chapter 3's predecoded engine, threaded. Tier 2 binds each template to its bytes and address, as predecoding does, and lays the compiled templates end to end, so no value crosses an instruction boundary except through the guest state in memory. Chapter 3's blocks, lowered and optimized by Chapters 4 and 5, would be a third tier. Their code costs 10.7, 6.7 and 11.9 RV32 instructions per M-cycle with Chapter 5's selector, against tier 2's 13.1, 8.8 and 13.1. This chapter does not measure what running the specializer, the dialect stack and the selector costs per guest instruction, so it cannot say when that tier would pay. §6.6 builds the one piece such a tier needs first."
  - In §3.7: "A JIT can run it when execution first reaches a specialization point; Chapter 6's JIT runs only its first step, binding each instruction's bytes."
  - In §3.6: drop "and in Chapter 6", or say that tier 2 does not defer.

---

## Medium

### M1. `smc`'s 17 percent is mostly not the price of learning that the page belongs in tier 1
- **Location:** §6.5: "With that limit, translating at the first run costs 993,064, 17 percent more than not translating at all, and at threshold 256 the loss is 5 percent. Tier 1 is the right tier for this code. The limit's job is to find that out cheaply."
- **Category:** confusing or contradictory; number noise.
- **Severity:** medium.
- **What I did not understand:** I read the 17 percent as what two translations and two invalidations of the routine cost. I measured `smc` at threshold 1 with different limits:

  | `smc`, threshold 1 | host instructions | vs tier 1 alone |
  |---|---|---|
  | tier 1 alone (threshold 0) | 847,982 | |
  | limit 0: work RAM never translated | 967,513 | +14.1% |
  | limit 1 | 981,060 | +15.7% |
  | limit 2, as built | 993,064 | +17.1% |
  | limit 4 | 1,017,072 | +19.9% |
  | no limit | 2,964,230 | +249.6% |

  Each kill costs about 12,000 instructions. At limit 2, the routine's two lives cost 25,551 of the 145,082 extra. The other 119,531 remain with the page never translated: it is tier 2 on `smc`'s ROM code.
  - Those blocks replace 137,735 instructions of tier-1 work with 99,478 of stencil code.
  - They add 90,382 in about 2,300 bus calls (the pushes of 1,024 CALLs and 256 patches), 39 instructions each.
  - Almost none of them chains (2 chains in all), because every successor is the routine in tier 1, or the return from it.

  At threshold 256 the loss is the dispatcher's bookkeeping and a few ROM blocks translated late (894,183 with limit 0). `smc`'s curve falls from threshold 1 to 256 and never reaches tier 1 alone: on this program, tier 2 never pays, in RAM or in ROM.
- **Smallest fix:** Replace the last three sentences of §6.5: "With that limit, translating at the first run costs 993,064, 17 percent more than not translating at all. The routine's two translations account for 26,000 of the difference, about 12,000 a kill. The rest is tier 2 on `smc`'s ROM code: short blocks of calls whose successors stay in tier 1, so none chains, and every push goes through the bus. With the page never translated, the loss is still 14 percent. The limit stops the JIT paying for code that keeps changing. Whether tier 2 pays for the rest is the threshold's question, and on `smc` the answer is never." Add the limit-0 run to `jit.js`.

### M2. Threading moves most of dispatch into the handlers, and Figure 6.2 counts it as running
- **Location:** §6.2: "Threaded code … removes them", "What remains of dispatch is the dispatcher's work at each block's end"; Figure 6.2's light part for tier 1.
- **Category:** confusing or contradictory; unexplained figure.
- **Severity:** medium.
- **What I did not understand:** The figure's light part falls from 23 to 26 instructions per M-cycle (predecoded) to 10 to 12 (tier 1), and its dark part doubles. The objdump of `p_op_78` (`LD A, B`, in the `cold` build) shows why:
  - The instruction's work is 6 RV32 instructions.
  - `NEXT` is 17 in bank 0: 6 for the probe, which loads `T` and `horizon` from memory and compares them; 9 for `pre_of`; then `lw` and `jr`.
  - In the switchable bank, `NEXT` is 23.

  §3.1 defined dispatch as "reading the next opcode, finding the code for it, and transferring control there", and `NEXT` is exactly that. `NEXT` runs once per guest instruction that does not end a block: 35,150, 220,568 and 34,548 times. At 17 each:

  | | `sieve` | `crc` | `banks` |
  |---|---|---|---|
  | Chapter 3's predecoded loop, share of total | 74% | 83% | 77% |
  | tier 1's dispatcher, share | 38% | 41% | 38% |
  | `NEXT`, share | 25% | 31% | ≥ 23% |
  | dispatcher + `NEXT` | 63% | 72% | ≥ 61% |

  Per guest instruction on `sieve`, dispatch falls from 44.0 to about 31: 18.9 for the dispatcher plus 12.5 for `NEXT`. Tier 1's handlers cost 15 to 19 instructions more per guest instruction than Chapter 3's predecoded templates (`tier1` in `jit.json` against `body` in `tiers.json`). The 10 to 23 percent saving stands. The explanation and the figure's split do not.
- **Smallest fix:** "Threading removes the loop's call and return and its per-instruction tests for interrupts and for EI's delay. It does not remove the lookup: `NEXT` costs 17 host instructions per guest instruction in bank 0, 6 of them the probe. Dispatch falls from 44 host instructions per guest instruction to about 31 on `sieve`, and the engine is 10 to 23 percent cheaper." In Figure 6.2, count `NEXT` in the light part, for example as 17 per execution, or add to the caption: "For tier 1, light is the dispatcher only; the lookup and jump that end each handler are in the dark part."

### M3. "The code it writes costs 1.18 to 1.36 times": that is the whole engine with translation; the stencils' code costs 1.7 to 2.2 times, and copying is a sixth of translation
- **Location:** §6.3: "The code it writes costs 1.18 to 1.36 times what Chapter 3's clang-compiled blocks cost (Figure 6.2)"; "Most of it is copying the stencil, 20 words on average, and finding each hole's value by its kind". Key point 3.
- **Category:** number noise; confusing or contradictory.
- **Severity:** medium.
- **What I did not understand:** `checks/06-jit.js` (line 96) divides `runs[1].hostInstructions` by the block engine's total, so the ratio includes translation and the dispatcher. I split it:

  | Tier 2 against Chapter 3's block engine | `sieve` | `crc` | `banks` |
  |---|---|---|---|
  | whole engine, with translation (the chapter's figure) | 1.36 | 1.18 | 1.21 |
  | whole engine, without translation | 1.29 | 1.17 | 1.12 |
  | stencil code and bus, against the blocks' bodies | 1.66 | 2.18 | 1.75 |
  | dispatcher and exit stencils, against the blocks' loop | 0.59 | 0.45 | 0.46 |

  So chaining halves the cost of choosing the next block, and the code the JIT writes costs 1.7 to 2.2 times Chapter 3's. On `crc`, the flag-heavy loop, it costs more than twice. The two effects nearly cancel.

  On translation, the RV32 profile of `cold` at threshold 1 (875,308 instructions) gives:
  - emit's copy loop: 5 instructions a word × 27,499 words = 137,495 (15.7 percent);
  - the rest of `emit`, mostly the hole loop: 325,349 (37.2 percent);
  - `patch`: 184,716 (21.1 percent);
  - `translate`'s own loop (decoding, `Fill`, page marks): 207,840 (23.7 percent);
  - `chain`: 19,908 (2.3 percent).

  Holes cost 58 percent and copying 16 percent. For a copy-and-patch translator that is the useful fact: it is the holes, not the copying, that cost.
- **Smallest fix:**
  - "Including translation, tier 2 costs 1.18 to 1.36 times Chapter 3's block engine, and 1.12 to 1.29 without it. Its parts compare differently. Chaining makes choosing the next block about half as dear as Chapter 3's loop. The stencils' own code costs 1.7 to 2.2 times the blocks' bodies: each stencil stores …"
  - "Copying the stencil, 5 host instructions a word, is 16 percent of translation. Finding and patching holes is 58 percent, and decoding the next instruction 24 percent."
  - Key point 3: "The code it writes costs 1.7 to 2.2 times Chapter 3's compiled blocks; with chaining, the engine costs 1.12 to 1.29 times Chapter 3's block engine."

### M4. The ski-rental argument is misstated, and the best threshold is not n*
- **Location:** §6.1: "One that runs more has paid at most X·s in tier 1 before translation, the same as the translation it then also pays." "The best threshold measured is 16".
- **Category:** confusing or contradictory; missing motivation.
- **Severity:** medium.
- **What I did not understand:**
  1. **The sentence is false as written.** With k = n* = 37, a block has paid (k − 1)·c₁·s = 36 × 48.2·s ≈ 1,735·s in tier 1, more than twice X·s = 766·s. What is at most X·s is the excess over tier 2, (k − 1)(c₁ − c₂)·s ≈ 745·s. The bound holds after subtracting n·c₂·s from both policies, so the rent is c₁ − c₂ a run and the price is X. That step is the whole argument, and the text skips it.
  2. **Why is the best 16, not 37?** The text gives the factor-of-two bound at k = n* and then reports 16 without comment. On every integer threshold, the model's best is k = 21 (3.247M), and k = 37 costs 0.8 percent more (3.272M). The reason is the profile:
     - 101,494 of the 106,442 instructions run are in blocks that run at least 37 times. Each step of k charges every one of them c₁ − c₂ per instruction.
     - Only 2,203 are in blocks that run 16 to 36 times, which lose by being translated.
     - The grid is powers of two, and the measured k = 32 is within 0.34 percent of k = 16 (3,298,460 against 3,287,247).
  3. **The model is fitted at the ends.** c₂ and X come from the threshold-1 run and c₁ from the run with translation off, so those two points are exact by construction. Between them the model under-predicts by up to 1.05 percent. That fits one cause I can see: a block translated early cannot chain to a successor still in tier 1.
- **Smallest fix:**
  - "One that runs more has paid, before translation, (k − 1)(c₁ − c₂)·s ≤ X·s more than tier 2 would have: the same as the translation it then also pays."
  - After "The best threshold measured is 16": "… and 32 is within 0.4 percent of it; the thresholds measured are powers of two. The bound is for the worst case. On this program, 101,494 of the 106,442 instructions run are in blocks that run more than n* times, and each step of k costs them all, so a threshold below n* pays: the model's best is 21."
  - "c₂ and X come from the run that translates everything, c₁ from the run that translates nothing; between them the model under-predicts by up to 1.1 percent."

### M5. §6.6 mixes the JIT it built with a tier it did not, and the check establishes less than the R it states
- **Location:** §6.6, the case list; "That is the simulation relation of §1.5 for a translated block … Under it, precise state at every boundary costs nothing beyond what the block computes anyway." Key point 6.
- **Category:** confusing or contradictory; cross-chapter.
- **Severity:** medium.
- **What I did not understand:** Two engines are in question, and the section does not say which sentence is about which.
  - **This chapter's tier 2.** Every stencil writes every location and every flag, so R is the identity at each boundary. It has no class check (H1), so its only early exit is the guard.
  - **Chapter 3's blocks.** A class check leaves through the residual program's own exit, which already writes the state (§3.3's listing: `if sync({H, L}) A := 1; H := r0; …`). So no frame is needed there. Only a guard would need one.
  - **What the check establishes.** `frameCheck` runs the residual `sem` programs in JavaScript, "with every temporary kept" (`frames.js`, line 141). It compares all 19 locations (line 153), which is the identity relation. The relaxed R, in which the 58 dead-flag temporaries may be dropped, is argued by `frameCost` and `deadFlags`, a static scan, and never run.
  - **Compiled code.** The check covers no compiled form. After Chapter 4's lowering, Chapter 5's saturation (which merges and replaces values) and register allocation, a frame entry still names a residual temporary. That temporary may no longer exist as a value or a register. So "costs nothing beyond what the block computes anyway" holds for residual programs before Chapter 5.
  - **Deoptimization.** Key point 6's "Deoptimizing there was checked at all 478 boundaries" refers to `deopt` in JavaScript. The JIT never deoptimizes.
- **Smallest fix:**
  - At the start of §6.6: "Two engines are in question. This chapter's tier 2 writes every location at every instruction, so R is the identity at each boundary and leaving early costs nothing. A tier compiling Chapter 3's blocks would not. This section builds what such a tier would need, and checks it on the residual programs in JavaScript, not on compiled code."
  - After the cases: "In this JIT, only the first arises. In Chapter 3's blocks, a class check leaves through the residual program's own exit, which writes the state."
  - After the check: "540 of the 5,160 runs leave early at a class check. The check keeps every temporary and compares all 19 locations. That the 58 dead-flag temporaries may be dropped is argued from the block's code, not run, and after Chapter 5's rewriting each frame entry would have to be mapped through the e-graph and the register allocator, which this book does not build."
  - In `frameCheck`, add a run that sets each extra temporary to its complement before recovering, and compares all locations but those flags at the boundary and all of them at the end.

### M6. The stencils count M-cycles at run time, against Chapter 2's "at no cost", and no access's cycle is checked
- **Location:** §6.3 and Figure 6.3 ("a1: the M-cycles so far"). Against Chapter 2 §2.5: "A JIT that compiles a block of instructions knows the M-cycle of every access in the block at compile time, so it can pass the exact time to each catch-up at no cost". Also Chapter 4 §4.4: "The C has no cycle counter to keep".
- **Category:** cross-chapter; unexplained code.
- **Severity:** medium.
- **What I did not understand:**
  - Each stencil takes `cyc` as an argument, adds its fetches at run time (`addi a1, a1, 0x2` in Figure 6.3, one instruction per guest instruction, plus a register), and passes it to every bus call.
  - The runtime discards it (`1 + (cyc & 0)`).
  - The check compares only each run's total M-cycles, and in H2's failing programs that total was always right.

  So Chapter 2's promise is not what this JIT does, and no bus access's cycle in tier 2 is checked. The block's cycle offset is known at translation, so a hole could hold it, as Chapter 4's C holds constant cycles.
- **Smallest fix:** "The stencils count M-cycles at run time, one addition per instruction, because a stencil is compiled before its place in a block is known. A hole for the offset would make the count a constant, as §2.5 expects. The runtime's bus ignores the cycle, so the check compares only each run's total." Better: add a `HOLE_CYC` and have `sync_at` record the cycles, so that `measure` can compare them with the machine's sync accesses.

---

## Low (the ten that would help most)

### L1. "The first line before `NEXT` is the probe": it is the first test inside `NEXT`, it is not folded, and in this JIT it cannot fire
- **Location:** §6.2. **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** The line before `NEXT(cyc);` in the listing is `st->A = t_v;`. §3.5's probe is folded into one per block, while tier 1 probes at every instruction. That costs 6 of `NEXT`'s 17 instructions, for a horizon that never moves (H1).
- **Smallest fix:** "The first test in `NEXT` is the probe of §3.5, made at every instruction rather than folded. It stops when the guest's time reaches the next device event."

### L2. Tier 1's blocks are not "in the sense of Chapter 3", and tier 2's are not "the same unit as tier 1's"
- **Location:** §6.2: "So tier 1 runs one block at a time in the sense of Chapter 3". §6.3: "the same unit as tier 1's: … at most 32 instructions, and never across the boundary between the map's regions". **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:**
  - Chapter 3's blocks follow a call or jump to a known address and end after a store to a device or remap region and at 32 instructions.
  - Tier 1 ends at every write to PC, `CALL n16` included, and goes on past device stores, past 32 instructions and across regions (`ends(t) ? 'return cyc;' : 'NEXT(cyc);'`, line 111). The limits are only in `translate` (line 228).
  - High RAM is a fourth region that tier 2 translates.
- **Smallest fix:** "So tier 1 runs from where the dispatcher starts it to the next instruction that writes PC or the control state; unlike Chapter 3's blocks, it does not follow a call to a known address, and does not stop after a store to a device register or after 32 instructions." And in §6.3: "tier 1's unit, cut at 32 instructions and at the boundaries between the map's regions (ROM bank 0, the switchable bank, work RAM, high RAM)."

### L3. Returns are chained too
- **Location:** §6.4: "two successors cover it, except for a return or `JP HL`". **Category:** confusing or contradictory. **Severity:** low.
- **What I did not understand:** `nochain` is set only after EI, DI, RETI, HALT, STOP and the illegal opcodes (`nochain = cb ? 0 : CTRL[op]`). A `RET` block's slots take the first two return addresses seen, and in `cold` each routine's `RET` chains to its one call site.
- **Smallest fix:** "A return or `JP HL` may go anywhere; its two slots hold the first two targets it is seen to take."

### L4. "Translated and thrown away 382 times": 255 invalidations, 382 blocks
- **Location:** §6.5. **Category:** number noise. **Severity:** low.
- **What I did not understand:** Rounds 1 to 255 each invalidate the page; round 0's patch comes before the first call. Each invalidation discards 1 or 2 of the routine's blocks: 0xC100, and 0xC106 or 0xC107. `invalidated` counts blocks.
- **Smallest fix:** "the routine's page is invalidated 255 times, and 382 translated blocks are thrown away".

### L5. Figure 6.1's axis is off by one, and the sketch's k is not the chapter's k
- **Location:** Figure 6.1 axis: "threshold k: runs before a block is translated"; Try it: `k=4`. **Category:** unexplained figure. **Severity:** low.
- **What I did not understand:** At k = 1 a block is translated at its first run, after 0 runs. The sketch's parameter `k` is log₂ of the threshold, so the link's `k=4` is threshold 16, while §6.1's k is the threshold.
- **Smallest fix:** Axis: "threshold k: the run at which a block is translated (log scale)". Rename the sketch's parameter `j`, labelled "threshold 2^j".

### L6. Figure 6.3: the operand byte costs three instructions, not two
- **Location:** Figure 6.3 caption: "each cost two instructions, as an address would". **Category:** unexplained figure. **Severity:** low.
- **What I did not understand:** The operand is `lui a2, 0x0`, `addi a2, a2, 0xed`, and then `andi a3, a2, 0xff`, because the stencil casts the hole to `uint8_t` and clang cannot know it fits. Both `lui …, 0x0` in the copy do nothing. A hole in one 12-bit immediate field would cost one instruction and need no mask, which matters for a design whose code costs 1.7 to 2.2 times compiled blocks (M3).
- **Smallest fix:** "The operand byte and PC + 2 are 32-bit holes of two instructions each, as an address would be, and the byte is masked again by a third. A value known to fit 12 bits could be one immediate field."

### L7. The bank guard does not invalidate, and the class check is not Chapter 3's promise
- **Location:** §6.5: "the blocks keyed by the old bank no longer describe the code at 0x4000"; "Chapter 3 made a promise of the same kind about addresses: a block assumes a store goes to private memory". **Category:** confusing or contradictory; cross-chapter. **Severity:** low.
- **What I did not understand:**
  - Blocks keyed by the old bank still describe that bank's code, and are found again when it is mapped. On a bank switch the dispatcher invalidates nothing; `dirty` is untouched (line 276). The guard only ends the running block, so that no chain carries on under the old bank. I checked the chaining rule of §6.4 against `run()`, and it is sound for this reason.
  - Chapter 3's memory promise (§3.4) is the bank mapping, which fits here and is not named. A class check is a test of a store's address, not a promise.
- **Smallest fix:** "The second is about banks: a store to 0x2000–0x3FFF maps a new bank. Blocks keyed by the old bank stay valid for it, as Chapter 3's memory promises are (§3.4), but the running block must stop, so that a chain does not carry on under a bank that is no longer mapped." And: "Chapter 3's blocks made a promise of the same kind, about the bank mapping (§3.4)."

### L8. "Millions of host instructions per block" is not measured, and the selector's cost is not given
- **Location:** §6.3: "would pay clang's cost while the program runs, millions of host instructions per block. Chapter 5's selector is cheaper but still selects, allocates and encodes." **Category:** number noise. **Severity:** low.
- **What I did not understand:** §P.6 says every number is asserted. Neither of these is, and the selector's cost is the number H3 needs.
- **Smallest fix:** Measure clang's instructions on the host for one block, or write "far more than the block will ever save". Give the selector's cost per guest instruction, even in JavaScript operations, or say it is not measured.

### L9. A dead flag stays dead only while the code is unchanged
- **Location:** §6.6: "lets a flag nobody reads hold anything". **Category:** missing motivation. **Severity:** low.
- **What I did not understand:** When a block leaves because a guard fired (case 1), the code after the boundary may be new. A flag that the old code wrote before reading may be read by the new code. This cannot happen in Chapter 3's blocks, whose code is in ROM, but it can in a tier that compiles RAM code, which is the case §6.5 is about.
- **Smallest fix:** "A flag dead by the block's code stays dead only while that code is there; a tier that compiles code in RAM must recover every flag when a guard stops it."

### L10. The code buffer is never reclaimed, and kills never decay
- **Location:** §6.4 and §6.5. **Category:** missing motivation. **Severity:** low.
- **What I did not understand:**
  - The buffer is 32,768 words.
  - `cold` at threshold 1 uses 27,499 of them (84 percent), and `smc` without the limit uses 28,719 (88 percent), all of it dead copies.
  - When the buffer is full, every new block stays in tier 1 (`if (code_top + 64 * 64 > CODE_WORDS) return;`).
  - A page rewritten twice while a program loads stays in tier 1 for the rest of the run.
- **Smallest fix:** "The code buffer is 128 KB and never reclaimed; when it fills, new blocks stay in tier 1. The limit on invalidations also protects it: without the limit, `smc` fills 88 percent of it with discarded copies."

---

## Across the chapter boundary

- **Promises kept:**
  - Chapter 3's "Threading proper would also remove the loop's call and return; Chapter 6 builds that": tier 1 with `musttail`. The accounting of what remains is M2.
  - Chapter 3's "Chapter 6 measures what translating during the run costs": X = 764 to 1,040 per guest instruction, and Figure 6.1. This holds for copy-and-patch, not for the specializer whose blocks Chapter 3 measured (H3).
  - Chapter 4's "Chapter 6 builds that [the guest state at every boundary] from the specializer's environment": the frames, checked at 478 boundaries, with early exits exercised. This is in JavaScript only, for a tier not built (M5).
  - Chapter 5's "A JIT … must keep a block's flags or recompute liveness when a block appears under a new bank": §6.6's last paragraph.
  - Chapter 5's "Chapter 6 finds another way around clang": copy-and-patch.
  - §P.5's "a translator also reports what translating costs, in the same unit".
- **Kept in part:**
  - Chapter 1's "In Chapter 6 (§6.6), R maps each guest location to the value that holds it inside a translated block, and says that a flag nobody reads may hold anything", and Chapter 5's "Chapter 6 (§6.6) states it for translated code". R is stated in one sentence, for a tier not built. The check tests the identity, and the JIT built has the identity (M5).
  - Chapter 5's "and returns to the byte on the stack": taken up, and declined with a reason (R would have to relate memories). That is acceptable.
  - Chapter 3's "Chapter 6 turns this check into a general mechanism" and Chapter 4's "Chapter 6 gives the cases": §6.5 generalizes class checks to run-time guards, and §6.6 lists three cases. Tier 2 has no class check, and the interrupt case is argued for blocks this JIT does not build (H1, M5).
  - Chapter 3's "the problem of self-modifying code (§6.5)": treated, with H2's holes.
- **Contradicted:**
  - Chapter 3 §3.7, Figure 3.3 and Key point 7, and the Preface §P.1: the JIT is the block specializer run at first execution (H3).
  - Chapter 3 §3.6: "Chapter 6 combines two of them [Chapter 3's four engines]". Tier 2 is a fifth engine. And "Deferring the writes matters … in Chapter 6": tier 2 does not defer (H3).
  - Chapter 3 §3.5: "writes to IME, IE and IF end blocks". In this JIT, stores to IE and IF end nothing and do not reach the CPU (H1).
  - Chapter 2 §2.5: "pass the exact time to each catch-up at no cost" (M6).
  - Chapter 2 §2.7: "Every horizon is a point at which it must check whether a device has requested an interrupt". There are no devices (H1).
- **Assumed but not established:**
  - RISC-V relocations (`HI20`, `LO12_I`, `%pcrel`, `auipc`/`jalr`) and `musttail`. Fine for this reader.
  - That MBC1's bank register keeps only the low five bits, which both the machine and the JIT model.
  - The units of c₁, c₂ and X, which are per guest instruction, while Figure 6.2 is per M-cycle; `cold` takes 1.875 M-cycles per instruction.
- **Difficulty jump:**
  - §6.1 is the best-paced section in the book so far. §6.2 to §6.4 are dense but concrete.
  - §6.6 changes its subject from the JIT to a tier that is not built, without saying so (M5). That is where a careful reader loses track of what was run.
- **Ideas in the wrong place:**
  - "512 functions" comes in §6.3, before the exit stencil that makes 511 into 512.
  - "costs nothing" (§6.6, tier 2) sits two sentences before "That is one reason the stencils run slower", which is the price.

---

## Term inventory

"Before def" marks a use that comes before the definition with no pointer to it.

| Term or notation | First use in Ch. 6 | Where defined | Note |
|---|---|---|---|
| dynamic translator, JIT | opening | §P.1 | ok |
| tiered translation | §6.1 | §6.1 (bold) | ok |
| tier | §6.1 | Ch. 3 §3.6 (bold) | ok |
| tier economics | §6.1 | §6.1 (bold) | ok |
| c₁, c₂, X, s, n, n*, k | §6.1 | §6.1 | per guest instruction, not per M-cycle like Figure 6.2 |
| break-even count | §6.1 | §6.1 (inline) | the best threshold is not n* (M4) |
| ski-rental problem | §6.1 | §6.1 (inline, cited) | the excess-cost step is misstated (M4) |
| clairvoyant policy | §6.1 ("clairvoyant choice") | Figure 6.1 caption | ok |
| threshold | §6.1 | §6.1 (inline) | Figure 6.1's axis is off by one; the sketch's `k` is log₂ (L5) |
| asynchronous tier-up | §6.1 | §6.1 (bold) | ok |
| threaded code | §6.2 | Ch. 3 §3.6 (bold) | `NEXT` counted as running (M2) |
| handler, entry, `Pre`, `predecode` | §6.2 | §6.2 (inline) | ok |
| `musttail` | §6.2 | §6.2 (inline) | ok |
| probe | §6.2 | Ch. 3 §3.5 | per instruction, not folded; never fires (L1, H1) |
| dispatcher | opening | nowhere | distinct from Ch. 3's dispatch loop; the loop in `run()` |
| tier-1 block | §6.2 | "in the sense of Chapter 3" | not Ch. 3's unit (L2) |
| copy-and-patch | §6.3 | §6.3 (bold) | ok |
| stencil | §6.3 | §6.3 (bold) | ok |
| hole, relocation | §6.3 | §6.3 (bold); assumed | the byte hole costs three instructions (L6) |
| `HI20`, `LO12_I`, `%pcrel` | Figure 6.3 | nowhere | assumed; fine for this reader |
| translation block | §6.3 | §6.3 (bold) | "the same unit as tier 1's" (L2) |
| exit stencil | §6.3 | §6.4 (pointer) | ok |
| block cache | §6.4 | §6.4 (bold) | ok |
| block chaining, slot | §6.4 | §6.4 (bold, inline) | returns are chained too (L3) |
| `chain_limit` | §6.4 | listing and inline | constant in every run (H1) |
| trace compilation | §6.4 | §6.4 (bold) | "what trace compilation removes" is not measured |
| run-time guard | §6.5 | §6.5 (bold) | ok |
| memory promise | not used | Ch. 3 §3.4 | fits the bank guard; the class check is called a promise instead (L7) |
| self-modifying code | §6.5 | §6.5 (bold) | ok |
| `jit_stop`, marked page | §6.5 | §6.5 (inline) | high RAM never marked (H2) |
| invalidation | §6.5 | §6.5 (bold) | incomplete (H2) |
| kill, limit on invalidations | §6.5 | §6.5 (inline) | never decays (L10) |
| precise state recovery | §6.6 | §6.6 (bold) | ok |
| frame state | §6.6 | §6.6 (bold) | ok |
| deoptimization | §6.6 | §6.6 (bold) | in JavaScript only (M5) |
| simulation relation R | §6.6 | Ch. 1 §1.5 | R of the JIT built (identity) not stated (M5) |
| "boundaries of each location's range" | §6.6 | nowhere | collides with instruction boundaries; "0, 1 or the maximum" |

---

## What worked

- **Tier economics from three measured numbers.** c₁, c₂ and X come from two runs, and the model tracks every measured total within 1.6 percent. The clairvoyant policy is measured, not assumed. This is the right way to teach a JIT's central trade-off, and `cold` is a well-chosen program for it.
- **Honest null results.** "The three programs of Chapter 3 do not test the choice … every threshold from 1 to 16 is within 2.1 percent." The asynchronous bound, "the most asynchrony can buy", is computed from the measurement rather than assumed.
- **Figure 6.3.** The real stencil, its relocations and the patched copy side by side, with the dropped jump. After it I could read `stencils.js` and `patch` in one sitting.
- **The exit stencil is the real code.** The chaining rule for banks is stated with its reason, and I checked it against `run()`: a chain into the switchable region only from a block in it, which runs only in its own bank. It is sound.
- **Counterfactuals measured, not argued.** Chaining off: 69,635 returns and 9.29M. No limit on invalidations: 2.96M.
- **Frame states taken from the specializer's environment.** The specializer already computes the map that deoptimization needs, and §6.6 says so in one sentence. The check covers every boundary, exercises early exits, and has a negative test. The 58-temporary accounting answers exactly the question an optimizing-JIT writer asks next.
- **Asking the price of precision.** The section on the stale flag byte on the stack declines with a reason, rather than pretending the question away.
- **The check script.** It asserts every number the chapter states, recompiles the stencils, reruns two RV32 runs, and compares all three listings verbatim, in 10 seconds.

---

## Top five issues, ranked by harm

1. **H2:** Invalidation misses code in high RAM (which `translatable` admits), a second code page written by one tier-1 block or by one `PUSH`, and an instruction whose bytes cross a page. The JIT's bus also does not mirror echo RAM. Four of five small programs give wrong results with translation on, and the fifth even with it off, while every M-cycle total matches. The Key point says invalidation keeps the JIT correct on self-modifying code, and the check runs one pattern.
2. **H1:** The JIT has no devices: the horizon is a constant, stores to IE and IF do not reach the CPU, and `run()` stops at a pending interrupt or HALT. The probe, `chain_limit` and the interrupt case are never exercised. The interrupt argument also fails for this JIT's blocks, which do not end at stores to device registers. Runs are checked by a 16-bit result and a total of M-cycles.
3. **H3:** The JIT is not Chapter 3's specializer run at first execution, as the Preface and Chapter 3 promise. Tier 2 binds each template to its bytes and concatenates; Chapters 3 to 5's blocks are relegated to an unbuilt tier, whose translation cost is never measured.
4. **M3:** "The code it writes costs 1.18 to 1.36 times" includes translation and the dispatcher. The stencils' code costs 1.7 to 2.2 times Chapter 3's block bodies, and chaining hides it. Copying is 16 percent of translation and holes 58 percent, not "most of it … copying".
5. **M1:** 14 of `smc`'s 17 percent remains with the RAM page never translated: tier 2 loses on `smc`'s ROM code. So "the limit's job is to find that out cheaply" explains about a sixth of the loss.
