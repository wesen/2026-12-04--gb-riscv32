# Chapter 3 newcomer read: triage

Report: `review/03-newcomer.md` (2 high, 9 medium, 10 low). Every item was acted on.

| Item | Decision | Change |
|---|---|---|
| H1 Futamura roles | fixed | §3.7: the *results* (the function `compileStmts` returns, each residual block) are first-projection outputs; `compileStmts` and the block specializer are generating extensions, written by hand. "Generating extension" bolded and added to the glossary. |
| H2 predecoding explanation | fixed, checked | The loop costs more (23–26 vs 20–24); the saving is in the templates (42–55% cheaper, no operand reads); the loop takes back 30–57%. All asserted from `tiers.json`. |
| M1 what the counts leave out | fixed | Paragraph after the engine list: blocks are built before the run (specializing not counted, Chapter 6 measures it); predecoding is counted; no devices simulated. "Reference RV32 interpreter" became "the RV32 interpreter of §P.5" (L7). |
| M2 probe vs class check | fixed | "Class check" defined in bold in §3.3; §3.5 distinguishes it from a probe; candidates are unknown-address stores less those made constant; loads get no check. Key point fixed. |
| M3 block end rules | fixed, checked | Known branches followed, loops unrolled, 32-instruction limit, HBUG in the list; `opts.maxInstrs` in §3.8. The 0x0151 block (32 instructions, five constant stores, no check) asserted. |
| M4 statement counts | fixed, checked | 24 vs 25 whole; 16/17 per path vs 23/25. "Try it" now says to compare one path. |
| M5 deferred writes | fixed | What matters is that a block is one function; clang deletes overwritten flag stores in a block, eager or not. Flag-write counts labelled as the JavaScript machine's. |
| M6 "threaded" | fixed book-wide | Engine renamed "predecoded" (tiers.js, tiers.json, figure, check, text). The text says this measures predecoding alone; Chapter 6 builds threading proper. |
| M7 four engines vs three | fixed | §3.7 names which engines are the interpreter; the JIT and static recompiler share residuals; predecoding is the JIT idea at one-instruction grain. Preface: "one program, a specializer … (one of them never)". |
| M8 horizon | fixed in both chapters | §2.4 now says the horizon counts interrupts IE enables, and why that is safe; §3.5 refers back instead of claiming a change. |
| M9 unknown addresses | fixed, checked | §3.5 paragraph: 9 of 10 unknowns in `wave`'s handler remain (stack, computed low byte); §2.6 softened to "some". Asserted. |
| L1 class check in §3.2 | fixed | The "Try it" talks about a plain memory read instead. |
| L2 RL D reads FC | fixed | |
| L3 missing r2 | fixed | Parenthesis about the dead-code pass. |
| L4 first block / link | fixed, checked | Names 0x015A and contrasts 0x0151; link opens block 4. |
| L5 figure greys | fixed | Caption explains fetches, ticks and assignments under a dynamic `if`. |
| L6 two "static"s | fixed | One sentence linking the effect class to the binding time. |
| L8 slice of concat | fixed | Direction corrected, `PUSH BC` example. |
| L9 dispatch cost | fixed, checked | Loop contents listed; about 37 per guest instruction asserted; caption warns about the log scale. |
| L10 staging | fixed | States what the analysis and the specializer each recover. |
| Small: 9,612 probes | fixed, checked | Text and assertion. |
| Small: memory vs picture | fixed | "the same memory or the same picture". |
