# Chapter 5 newcomer read: triage

Report: `review/05-newcomer.md` (3 high, 7 medium, 14 low). Every item was acted on. H1 was fixed in code as well as text. H2 and H3 were confirmed by measurement and the text now says what the measurements show.

| Item | Decision | Change |
|---|---|---|
| H1 what "proved" covers | fixed in code, checked | `testGuards` in `rewrite.js` tests each guard against the rule's meaning: it samples constants (half the time from a proof instance) and bounds, and compares both sides by `IR.run` on values within the bounds. It runs 37,576 admitted samples over 34 guarded rules. It found two real gaps: `pair-low` and `low-of-sum` admitted shift amounts ≥ 32, which no instance proves; both now require k ≤ 31. The check confirms that a one-bit-loose `and-mask` and the old `pair-low` guard both fail. `proveBits` proves every case of `bitsOf` with Z3 over symbolic bounds (7 queries). The e-graph folds with `IR.evalOp`, which runs `IR.run`, as do `lower` and `constOf`, so no separate folding table is left. The synthesized rules carry a Z3 proof (22 queries). §5.2's check uses Chapter 4's `blockCheck` against the residual program. A Careful box in §5.5 lists what is proved, what is tested and what only runs, and that the instruction definitions are not compared with the interpreter. |
| H2 the model is not the code | confirmed, text | Measured: with the synthesized rules, static selector code grows from 6,069 to 6,179 instructions (+1.8%); RV32 executed grows up to 1.1% (new `tiers.js` engine `ir-sel-hand`); WebAssembly executed grows up to 1.6% (`wasm-run.js` variant `wasm-hand`). In `banks`'s three CALL blocks, 7 callee-saved registers are used instead of 4. §5.3 now says all this, and why the figures keep the rules (they measure the pipeline described; the fix is the model, not fewer rules). The cost-model paragraph says the model is static and written beside the tiles. All asserted. |
| H3 dialect `f` unused | retracted, checked | §5.4 says liveness and the e-graph need nothing from `f`: without raising, the corpus saturates to 3,077 operations instead of 3,073 (asserted). Chapter 4 §4.3 no longer promises two uses in Chapter 5; it says records would pay on a host whose flags keep the carries, which this book does not build. |
| M1 sharing | fixed, checked | §5.2: no rules → 3,699; greedy with sharing, twice → 3,186; saturation with hand rules → 3,090; about 3% gained over the loop. The commutativity clause and Key point 2 are fixed. |
| M2 clang comparison | fixed, checked | The Key point names the baseline. The text gives the shared dispatch loop (3.5 to 5.8 per M-cycle), the selector outside it (+5.1%, −10.5%, +4.8%), clang inline (11% and 16% cheaper), and why (a class check repeats the handler's range tests). Saturation is given with liveness for both (0.4 to 4% vs 4 to 21%). "Two tiles" is now "changes to the block's control flow". |
| M3 effects in the e-graph | fixed | New paragraph in §5.2: pure nodes only, loads as leaves, skeleton of effects, `toBlock` placement, copies in both arms, why `w` and not `g`, Cranelift's shape. |
| M4 closed-world liveness | fixed | Stated in §5.4, with the `banks` example and what a JIT or static translator must do. The search for EI/RETI is stated, along with its blind spot. |
| M5 simulation relation | fixed | §5.4 says pruning already changes R (equal except on dead flags) and points to Chapter 6 (§6.6), not Chapter 8. It also says what the checks compare. Chapter 6 must state R for translated code and take up the stale byte on the stack. |
| M6 retargeting cost; Wasm unit | fixed, checked | "a selector of its own: 13 tiles, a cost model, stack code, an encoder", made consistent in §P.3 and Key point 6. Local traffic is 33 to 40% (sieve 381 of 1,007), asserted. "Most of the difference" replaced. |
| M7 RV32 runs three programs | fixed (text) | Stated in §5.5. Running Chapter 2's programs on RV32 is not done. |
| L1 four flags | fixed | "The three flags DEC writes". |
| L2 saturation stats | fixed, checked | 35 nodes average, 264 max, over the 125 that saturate. The other four stop at 8 iterations, at 563 and 1,055 nodes; three are 0x0170 in `still`/`wave`/`split`. |
| L3 cost model description | fixed (text) | Equality vs unsigned comparison stated correctly. The model's disagreements with the tiles are acknowledged; the model is not changed (that would move every number). |
| L4 linear scan sentence | fixed, checked | The correct conservative case is stated. "After saturation no block needs a slot; without it one block of `sieve` spills once" (asserted). |
| L5 Figure 5.1 | caption | Constants inline stated. Edge routing not changed. |
| L6 "proved before use" | fixed | "proved by the chapter's check before the book uses it". §4.5 no longer calls Z3 the only check outside the page. |
| L7 maximal munch | fixed | First match, not the dynamic-programming cover; DAG values computed once. |
| L8 synthesized laws found again | fixed | Two instances of hand-written laws are explained; "up to one, two and three operations". |
| L9 opening and 3% | fixed | Points to §4.4. |
| L10 why a selector | fixed | §5.5 opens with it. Note: Chapter 6 uses copy-and-patch, not this selector, and says so. |
| Preface §5.1 | fixed | The Preface's 8-bit argument now points to §5.3's synthesis checks, not to §5.1. |
