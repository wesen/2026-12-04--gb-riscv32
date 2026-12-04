# Chapter 4 newcomer read: triage

Report: `review/04-newcomer.md` (2 high, 8 medium, 10 low). Every item was acted on; the two high ones by changing the code, not only the text.

| Item | Decision | Change |
|---|---|---|
| H1 validation coverage | fixed in code, checked | `lower` records every instance it meets, with its operands' bounds (`g.in` takes a `bound`); `validateLowering(..., { blocks })` adds those (27 more, including `ult(16,16)`), and checks each result against the bound `lower` claims. Constant folding now evaluates with `IR.run`, so it adds no meaning of its own. `flagShapes` has the two missing shapes (12) and each two-operand shape again with each operand constant (32 variants, 4,194,304 cases), and every variant must be recognized. Text: opening, §4.3 count, §4.5 rewritten, Careful box extended, Figures 4.1 and 4.2 regenerated (100 instances, 93 exhaustive, 7 Z3 only). |
| H2 tokens read by nothing | fixed in code, checked | `verify` now checks the chains: each access takes its chain's last token, returns a fresh one, and its M-cycle follows the previous one on the chain. The check moves a store past the next access and `verify` rejects it. Tokens are numbered per chain (`m1, t1`). Text says what the stamp and the token each mean. |
| M1 SSA does not merge | fixed (text) | §4.1 says what `lift` merges and that Chapter 5's e-graph merges the rest; Key point reworded. |
| M2 cause of the 3% | fixed, checked | Verified: raising changes no RV32 instruction (2,169 either way); 13 blocks differ from Chapter 3's C, all with run-time-address accesses. Asserted with clang in the check. §4.3 says what raising buys on RV32. |
| M3 Alive, induction | fixed | Framed as checking the translator rule by rule, as Alive does (cited); the induction from rules to blocks stated. |
| M4 block check | fixed in code, checked | `blockCheck` in `validate.js`: half the states at boundaries, a memory that remembers stores, RAM and bus the same memory, trace of non-private accesses. Used for every block and for the blame. Planted bug: 18 of 39 blocks with an 8-bit subtraction at 200 states, 6 more at 5,000, the 15 others all CP's (difference only compared with zero); 6 blocks with 16-bit subtractions. All asserted. |
| M5 origins | fixed in code and text | Origins in the switchable bank carry the bank (`2:4005:body/0`), asserted. Path format defined in §4.2; "design note" and "instance id" removed; "statement 1". |
| M6 mid-block interrupt | fixed | §4.6 motivates with leaving a block early, and says interrupts are never a case under probe folding. |
| M7 joins | fixed | One sentence: blocks join through guest state; the cost (repeated writes) named; Chapter 7 keeps it. |
| M8 not MLIR | fixed | §4.2 says the dialects are 200 lines of JavaScript and why MLIR's or LLVM's would not carry M-cycles and origins through their passes. |
| L1 five levels | fixed | Listed. |
| L2 which 0x015A | fixed | "`crc`'s block at 0x015A". |
| L3 numbering | fixed, checked | Hoisting and numbering explained; `%11`/`%14` asserted to be the `if` and an exit; per-chain token numbers. |
| L4 Z3 before definition; grey boxes | fixed | Captions. |
| L5 "extraction" | fixed | Clause replaced. |
| L6 Python | fixed | Stated in §4.5. |
| L7 verified between passes | fixed | "The chapter's check verifies every level of every block." |
| L8 Z3 encoding unchecked | fixed in code, checked | Z3 now proves all 100 instances, agreeing with enumeration on the 93. |
| L9 RV32 coverage | fixed | Caption and figure: 49 blocks, results and total cycles. |
| L10 key points | fixed | Size and origins reworded. |
