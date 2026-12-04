# Chapter 6 newcomer read: triage

Report: `review/06-newcomer.md` (3 high, 6 medium, 10 low). Every item was acted on.

- H2 was a real correctness bug. It was fixed in the JIT, and five new test programs check the fix.
- H1 and H3 are limits of what was built. The text now states them, in the opening, §6.1 and §6.6, and in Chapter 3 where Chapter 3 promised more.
- Every number in the chapter was measured again on the fixed JIT, and `checks/06-jit.js` asserts the new values.

| Item | Decision | Change |
|---|---|---|
| H2 invalidation holes; echo RAM | fixed in code, checked | **Bus (`jit.js`):** `ram(a)` maps echo RAM onto work RAM. `dirty` is now a bit set of pages, not one page. `translate` marks the page of every byte of every instruction in work RAM or high RAM, and records up to four pages in `Blk.pages`. `invalidate(p)` tests `b->pages`. The dispatcher invalidates every page in the set.<br>**Tests:** `lib/gb/smc.js` exports the reviewer's five programs (`hram`, `twopage`, `straddle`, `push`, `echo`) with their expected results. `jit.js` runs each at thresholds 0, 1, 2 and 4 and fails if any result differs from the machine's; all 20 runs pass.<br>**Text:** §6.5 describes the five patterns. Key point 5 says what is shown: five patterns, not all self-modifying code. |
| H1 no devices, no interrupts | stated, not built | **Opening:** like Chapter 3's C engines, the JIT has no devices. The next device event never comes, a run stops at HALT or at a pending interrupt, and each run is checked by its result and its total M-cycles.<br>**§6.6, interrupt case:** the case now carries its proviso (every store that can move the next event ends its block). Chapter 3's blocks satisfy it; this JIT's do not, and with devices they would need guards on IE and on the timer's and PPU's registers.<br>**Not done:** devices and interrupt dispatch were not added to the JIT. That would mean porting Chapter 2's timer and PPU to C, and every number in the chapter would move. |
| H3 the JIT is not the specializer | stated, promises fixed | **§6.1:** a new paragraph says neither tier is Chapter 3's specializer, and that Chapter 3's machine is already that kind of JIT, in JavaScript. It says what each tier binds, and that the specializer's blocks would be a third tier at 10.7, 6.7 and 11.9 per M-cycle (asserted from `tiers.json`), whose translation cost is not measured.<br>**Chapter 3:** §3.6 and §3.7 now say Chapter 6's JIT runs only the specializer's first step and does not defer writes. The "combines two of them" sentence is gone.<br>**Not done:** the specializer, dialects and selector were not ported to C, so X for that tier is not measured. |
| M1 `smc`'s loss | fixed, checked | Measured with kill limits 0, 1, 2, 4 and none. The text now splits the loss: about 27,000 for the two kills (some 14,000 each), the rest tier 2 on ROM code. With the page never translated the loss is still 20 percent, and 8 percent at threshold 256. The closing sentence says tier 2 never pays on `smc`. |
| M2 `NEXT` is dispatch | fixed, checked | Figure 6.2 now counts `NEXT` as dispatch (light). The text gives the dispatcher at 74, 74 and 80 instructions per tier-1 run, and dispatch at 40 to 42 percent. It says threading removes the loop's call and return, not the lookup. |
| M3 what 1.18 to 1.36 times measured | fixed, checked | Tier 2 costs 1.16 to 1.27 times Chapter 3's block engine with translation and 1.07 to 1.20 without it. The stencils' code and bus cost 1.5 to 2.2 times the blocks' bodies; choosing the next block costs about half. Translation's parts on `cold`: copy 16%, holes 56%, the translator's loop 26%, with the other programs within two points. Key point 3 rewritten. |
| M4 ski rental; best threshold | fixed, checked | The bound is stated on the excess over tier 2, with rent c₁ − c₂ and price X. The model's best integer threshold is 21 (asserted). 101,494 of 106,442 instructions are in blocks that run at least n* times, and 2,203 in blocks that run 16 to 35 times. The text notes the grid is powers of two and 32 is within 0.5 percent. It says the model was fitted at the two ends and under-predicts between them by up to 1.1 percent. |
| M5 two engines in §6.6 | fixed, checked | §6.6 opens by naming both engines: tier 2 (R is the identity) and a tier compiling Chapter 3's blocks. The case list says which cases arise where. The check now tries the relaxed R: at each of the 7,873 boundary cases with a dead flag, it complements every dead flag before deoptimizing, and every run ends the same. The text says the check runs in JavaScript on residual programs, and that after Chapter 5's rewriting a frame would have to be mapped through the e-graph and the allocator, which the book does not build. 540 early exits are stated. |
| M6 cycles at run time | fixed (text) | §6.3 says the stencils add each instruction's fetches at run time, why, that a hole for the offset would make it a constant as §2.5 expects, and that the bus ignores the cycle. Not done: `HOLE_CYC` and per-access cycle checking. |
| L1 the probe | fixed | Described as the first test in `NEXT`, made at every instruction, not folded. |
| L2 tier units | fixed | §6.2 says how tier 1's run differs from Chapter 3's blocks. §6.3 says the translation block is tier 1's unit, cut at 32 instructions and at region boundaries. |
| L3 returns chained | fixed | "Its slots hold the first two targets it is seen to take." |
| L4 382 | fixed, checked | After the fix: 139 page invalidations and 382 blocks thrown away, both asserted. |
| L5 Figure 6.1 axis; sketch k | fixed | Axis: "the run at which a block is translated". The sketch's parameter is `j`, threshold 2^j, and the Try it link uses `j=4`. |
| L6 Figure 6.3 | fixed, checked | The caption says the operand byte and PC + 2 are two-instruction holes and the byte is masked by a third. The check asserts the `andi … 0xff` in the listing. |
| L7 bank guard | fixed | The guard ends the running block and invalidates nothing; blocks keyed by the old bank stay valid. "A promise of the same kind about the bank mapping (§3.4)". |
| L8 unmeasured costs | fixed | "Far more than a block will ever save". The selector's cost is now stated as not measured (§6.1, H3). |
| L9 dead flags and new code | fixed | Last sentence of the R paragraph. |
| L10 buffer and kills | fixed, checked | §6.3: a 128 KB buffer, never reclaimed; `cold` fills 84 percent (asserted). §6.5: a page stays in tier 1 "even if the program later stops changing it". |
| Units of c₁, c₂, X | fixed | §6.1 says they are per guest instruction and Figure 6.2 is per M-cycle. |
| Term inventory | fixed | "Dispatcher" is defined in §6.2. "The boundaries of each location's range" is now "0, 1 or its largest value". |

## Cross-chapter consequences

- **Chapter 3:** §3.6 and §3.7 are corrected as described under H3. The deferral sentence says Chapter 6's tier 2 does not defer.
- **Chapter 2's §2.5 promise:** it stands as a statement about JITs in general. §6.3 says this one does not keep it.
- **Chapter 1's R sentence:** it now points to §6.6, where R is stated and the relaxed form is tested.
- **Open:**
  - Devices and interrupts in the JIT, and the cycle hole.
  - The third tier: the specializer in C, and its X.
  - Per-access timing checks in the JIT. This is the timed-trace comparison Chapters 2 to 5 used.
