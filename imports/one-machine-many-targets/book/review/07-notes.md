# Chapter 7 newcomer read: triage

Report: `review/07-newcomer.md` (2 high, 3 medium, 14 low). Every item was acted on.

- H1 and H2 were real correctness bugs. Both were fixed in code. The reviewer's five adversarial programs are now `lib/gb/hard.js` and run in the check.
- M1 to M3 corrected claims in the text. M2 led to a fourth linkage that uses Chapters 4 and 5.
- Every number in §7.5 to §7.8 was measured again.

| Item | Decision | Change |
|---|---|---|
| H1 known registers wrong with every transfer resolved | fixed in code, checked | **`controlOf`:** a call's targets are where its pushing runs went, including the next instruction, so `getpc`'s callee is analysed.<br>**`discipline`:** checks SP after each return, and the bank for a return into 0x4000–0x7FFF, besides the address. It reports `retpast` (address), `spdrift` (SP) and `rsbank` (bank).<br>**Known registers become run-time guards** (§6.5): a block entered from the dispatcher, or by a predicted return, compares the registers it was specialized for and falls back if one differs. Direct jumps skip the guard; §7.5 argues why that is sound. The flags were dropped from the known set, because Chapter 5's pruning leaves dead flags stale and a guard would read them. The "only if every transfer was resolved" rule is gone, so `disc` and `smc` now get known registers too.<br>**Tests:** the five hard programs give the machine's result with every linkage, with and without known registers. The guards send 2 and 6 block entries to the fallback. |
| H2 bank switches break direct jumps and the shadow stack | fixed in code, checked | **Direct jumps** into 0x4000–0x7FFF test the bank.<br>**Shadow stack:** each entry holds the bank, and a pop into the switchable region checks it.<br>**Discovery:** a continuation in 0x4000–0x7FFF is analysed under every bank the callee may leave, so discovery is exact on `rsbank`.<br>**Cost:** the bank test makes `banks` 9.28 per M-cycle with direct jumps (8.63 before, when the linkage was wrong). |
| M1 why B is "any" | fixed, checked | The caption, the Try it and §7.3 now say that a call keeps only SP, the bank and IE. The check asserts that B is "any" at `round` with K = 16 and with K = 100. |
| M2 "what is known counts for more than optimization" | fixed in code, checked | **New linkage `opt`:** direct jumps with each block's code from Chapters 4 and 5 (`optimizeProgram`, `emitC`), on the set discovery found, so §5.4's promise is now used.<br>**Measured:** linkage saves 14–38%; Chapters 4–5's code saves another 12–22% on `sieve`, `crc` and `banks`, and costs 7% more on `cold`; known registers save 0.4–5% on those three and halve `cold`. All of `cold`'s gain is from SP: 3.09 with SP alone, 6.46 with every register but SP.<br>**Comparison:** `compare` reports `sameR` (equal but for flags), and `opt` is judged by it, since pruning leaves flags stale at the halt (§6.6's R).<br>**Text:** the claim is replaced by "linking counts for more than optimizing, and knowing counts where it removes unknown addresses". Figure 7.3 gains the row. |
| M3 the shadow stack's cost | fixed in code, checked | **Code:** a block that made the call its return answers now tests PC against the continuation, with no stack. 128 of `cold`'s 192 returning blocks do (asserted).<br>**Measured:** `cold` 6.32 against 6.46, `disc`'s second pass 8.27 against 8.38, `cold` with known registers 3.25 against 3.09, `banks` 9.82 against 9.28, which is 237 host instructions per return.<br>**Experiment (in the check):** `banks` with its three indirect jumps replaced by jumps to the dispatcher, pushes and pops kept, costs 9.39. So most of the cost is in compiling a function with more indirect-jump targets, not in the stack.<br>**Text:** says that a host's return predictor sees none of this. |
| L1 references | fixed | §7.8; Figure 3.3. |
| L2 NOPs | fixed, checked | 65,351 NOPs from the zero bytes of all four banks. |
| L3 counts | fixed, checked | 85 instructions at 84 addresses; coverage counts each bank; "two instructions decoded from data". |
| L4 illegal opcode followed | fixed in code | `discover1` does not continue after a locking opcode. The text says so. |
| L5 the handler's addresses | fixed, checked | Pushes and pops at 0xFFF8–0xFFFB; `RETI` at 0xFFFC–0xFFFD. |
| L6 reasons | fixed | `banks`'s 3 remaining unknown accesses are loads, which need no class check. The `sieve` sentence is replaced by the measured 0.4–5% range. |
| L7 block ends and overlap | fixed | §7.5 lists where the specializer ends a block and says that blocks overlap. |
| L8 hybrid details | fixed, checked | Direct-jump figures; entries analysed with nothing known; each starts a block. 8.38 is the new figure (it was 8.37 before the bank tests). |
| L9 "a JIT is the tool" | fixed | Rephrased against §6.5's result. |
| L10 gb-recompiled | fixed | §7.6 compares: an interpreter fallback, a differential mode, and a port that seeds its analysis with an execution trace (cited). |
| Term inventory | fixed | The runtime is described; GNU C labels as values are named; "continuation" is defined in §7.4; `discipline`'s list is no longer called a shadow stack. The outer iteration over banks written is described. |
| Untested interrupt handling | stated | §7.8: no emitted program takes an interrupt. |

## Cross-chapter consequences

- **Chapter 3 §3.7:** "the same residual programs" now carries a parenthesis pointing to §7.5's known registers.
- **Chapter 5 §5.4:** its promise is kept. The `opt` linkage runs liveness over the discovered set.
- **Chapter 6 §6.4 and §6.5:** the emitted program now has a bank test on direct jumps, like the JIT's bank guard, and guards for its assumptions.
- **Chapter 8:** blocks are built by `blocksOf`, which now supports `stopAt`. The structuring measurements in §8.2 use the same blocks.
