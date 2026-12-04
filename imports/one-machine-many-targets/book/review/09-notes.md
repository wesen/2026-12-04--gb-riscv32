# Appendix A newcomer read: triage

Report: `review/09-newcomer.md` (1 high, 4 medium, 10 low listed, three more in the term inventory). Every item was acted on but one low, which was declined with a reason.

- **The high item was a wrong argument.** The paragraph under the table explained the JIT's cost by translation and dispatch; Chapter 6's own split shows it is the stencil code. The paragraph is now generated from the measurement files, so each of its numbers comes from them, and the check asserts each comparison it makes.
- **The table now holds every program and configuration measured in the cost unit.** Its rows say under which conditions each was measured.
- **The glossary gained 16 terms**, and every row's sentence now stands on its own.

| Item | Decision | Change |
|---|---|---|
| H1 the JIT "pays for translation and dispatch" | fixed, checked | **The paragraph** is generated in `tools/appendix.js` (`argument()`) from `jit.json`, `tiers.json` and `static.json`. It now says that the JIT is not Chapter 3's specializer run during the run, and that its stencil code with its bus calls costs 10.1, 6.77, 9.90 and 12.0 per M-cycle, more than Chapter 7's whole program with direct jumps. Its dispatch with chaining (2.00 to 2.69) is cheaper than Chapter 3's dispatch loop (3.52 to 5.75), and translation adds 0.06 to 1.03, and 4.48 on `cold`. The JIT that §3.7 describes is not measured on RV32.<br>**The paragraph's other claims:** "another tenth off" became "8 to 9 percent" with the bus inline, and the book's selector gains on `crc` alone. Both are asserted.<br>**§3.7:** now says that Chapter 6's JIT does not run the same residual programs. |
| M1 not every engine and program | fixed, checked | **Columns:** `smc` and `disc` added.<br>**Rows added:** Chapter 5's clang calling the bus, Chapter 7's predicted returns, and direct jumps with Chapters 4 and 5's code without known registers. The last makes `sieve`'s cheapest engine 6.16, and agrees with §7.5's "7 percent more on `cold`".<br>**Check:** the figure's red marks are asserted against `static.json`, not against the table itself.<br>**Lead:** says which engines are measured in other units: Chapter 2's catch-ups, and Chapter 8's transitions, states and lines. |
| M2 rows measured under different conditions | fixed | **Rows:** names now say "with the bus inline" or "calling the bus", and the JIT's best thresholds are in its row's name.<br>**Lead:** says which engines include the cost of making their code, and how each was checked (by result and M-cycles; pruned engines but for unread flags).<br>**Chapter 8's row** names its emitted program (direct jumps, known registers). Chapter 8's key point 5 now says "`crc` then costs 0.14 … in all". |
| M3 missing terms | fixed, checked | **`glossary.js`:** an entry may take a third field. `{ order: false }` leaves the term out of the term-order rule; `{ def, section }` gives the glossary's own sentence.<br>**Added (16):** the six effect classes, the timer, the picture processing unit, the three accuracy levels, engine, JIT, static recompiler, probe and leader.<br>**`harness/check.js`:** honours the field.<br>**Lead:** A.3 says when a sentence is written for the glossary. |
| M4 sentences that do not stand alone | fixed in code, checked | **`tools/appendix.js`:**<br>- splits list items into units of their own;<br>- splits after ".)";<br>- prefers "**term** is …" and then a sentence that starts with the term;<br>- brings the previous sentence when the chosen one points back.<br>**Own sentences (ten):** accuracy level, effect class, Futamura projection, sem, copy-and-patch, lazy flag evaluation, trace compilation, interrupt dispatch, exhaustive validation and the dispatcher (L9).<br>**§8.4's finite-state machine sentence** was rewritten in the chapter.<br>**Check:** no glossary sentence ends at a colon or begins with "That", "It" or "(". |
| L1 `bindOperands` | fixed | §1.8 names `lib/sem/fold.js` and who uses it. |
| L2 `tiers.js`; the compile hook; `wasm-run.js` | fixed | §3.8 says what `tiers.js` builds and writes. §5.7 lists `new Machine(rom, { engine: 'blocks', compile })` and `tools/host/wasm-run.js`. |
| L3 names that cannot be used as written | fixed, checked | `typed.count` and `typed.absload`; `blocksOf(rom, disc, { known, basic, stops })` in `tools/host/static.js`; `nextEvent(ie)`; `synthesize({ term, widths })`. The appendix's check now finds every one of A.2's names in the file its bullet names. |
| L4 an index of names | declined | A.2 is the chapters' own lists, and the new check keeps every name in them real. Of the names that occur twice, each bullet names its file. An index would add a long table for lookups the reader's search already does. |
| L5 the caption; overlapping marks | fixed | "the three programs Chapters 3 to 7 all ran". Each program's mark sits at its own height within a row. |
| L6 "checked against the machine" | fixed | The lead says "by its result and its M-cycles", and that pruned engines agree but for flags that nothing reads. |
| L7 the programs and `w` undescribed | fixed | A paragraph describes all six programs with their sections. The row reads "lowered to Chapter 4's word dialect `w`". |
| L8 §5.5's percentages | fixed | "the selector's costs 16 and 11 percent more", as `checks/05-rewriting.js` computes. Chapter 5's key point now reads the same way. |
| L9 the dispatcher's definition | fixed | Its glossary sentence covers Chapters 3, 6 and 8. |
| L10 the Preface never mentions the appendix | fixed | §P.1 now has a sentence after the table. The appendix's lead names `tools/host/*.js` and `checks/out`. |
| Term inventory (three more lows) | fixed | `w`, the six programs and "probe" are now described or defined (L7, M3). |

## Cross-chapter consequences

- §1.8, §2.8, §3.7, §3.8, §5.5, §5.7, §8.4, §8.7 and Chapter 8's key point 5 changed, as listed above. §P.1 gained a sentence about the appendix. All checks pass.
