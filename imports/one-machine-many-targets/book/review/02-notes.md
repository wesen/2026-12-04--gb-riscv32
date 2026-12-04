# Chapter 2 newcomer read: triage

Report: `review/02-newcomer.md` (1 high, 8 medium, 10 low). Every item was acted on.

| Item | Decision | Change |
|---|---|---|
| H1 levels: what must match vs strategies | fixed, in both chapters | Ch1 §1.5 table now "What the engine keeps / What it may change"; frame-exact row says writes may reach the picture late within the frame. New paragraph: an engine is correct at its level for every program, and runs a given program as the hardware does only if the allowed changes leave its picture the same. §2.5 retitled "An engine for each accuracy level" and opens with that distinction. The machine now stamps trace accesses at the time they act (`at(cyc)`), so an instruction-exact trace shows its moved accesses. |
| M1 what is `sem`, what is JS | fixed | §2.2 names the three templates up front; `cpu:boundary` explained before the listing; HALT bug stated as the one JS-only piece, with the block engine's fallback. |
| M2 fetch overlap | fixed | Boundary paragraph rewritten: Chapter 1 drew the boundary before the fetch; the choice fixes where instruction-exact moves accesses. |
| M3 pixels in the trace | fixed | §2.3: pixels are kept as the picture, the recorded trace holds accesses and requests, runs agree when both are equal. Key point matches. |
| M4 3,139 events | fixed, checked | First frame: 2,052 LY reads; second: 1,072 video RAM writes; then 3 / 434 / 9 per frame. Asserted in `checks/02-time.js`. |
| M5 "schedule" | fixed | Defined in bold in §2.4 (glossary term added); §2.5 no longer calls levels schedules; opening's informal use removed. |
| M6 "exactly when" | fixed | Rewritten as a sufficient condition with LY/STAT reads; decidability stated per run. |
| M7 cost of levels | fixed, checked | §2.5 says it overturns §1.5's expectation; all three levels catch up 3 / 434 / 9 times (asserted); frame-exact saves drawing, Chapter 8 pointer. Ch1 now promises "which of its programs need which". |
| M8 calls vs work | fixed | Paragraph after the table: devices do the same work; lookahead removes per-call cost and halted steps (12 vs 17,535). |
| L1 70,224 before derivation | fixed | Forward pointer. |
| L2 STAT, LY | fixed | Named with their addresses in §2.1. |
| L3 vector | fixed | Defined after the dispatch listing. |
| L4 truncated listing | fixed | Whole block shown; infinite-horizon fallback stated. |
| L5 after-every-step count | fixed | Caption and text say "plus one per sync access"; Key point gives 3 to 434 vs 13,000 or more. |
| L6 2,464 vs 2,754 | fixed, checked | Breakdown given for all three programs; asserted steps = instructions + 2 × requests. |
| L7 46 M-cycles | fixed, checked | Sum printed term by term; template cycles asserted; figure labels say "counted from 0". |
| L8 opening overstated | fixed | "which accesses", "counted from the start of its instruction"; Key point says "known before the run". |
| L9 "exact" | fixed, checked | Exact for this machine; the hardware's mid-dispatch case named; minimum gap between requests (204 T-cycles) asserted. |
| L10 test ROMs | fixed | Further reading says the machine has not been run against them and how `ie_push` is reproduced. |
| Threads (P.3 promise) | fixed book-wide | Chapters 1–4 now say which thread they advance. |
| Wait states, sprite, mode 1, change points, "start of the run" | fixed | Glossed or reworded. |
