# Triage of review/01-newcomer.md (preface and Chapter 1)

Fixed:
- F14: the independent interpreter is now `lib/sm83/independent.js` (and `independent-machine.js`); prose never calls it
  "reference"; the RV32 interpreter is "the RV32 interpreter of ds-js-os" (P.5).
- F12: §1.5 says how a block engine reads the diagram (R at block entry and exit, events along the way), that events
  carry guest M-cycles, and the caption says "one or more steps"; Key points follow.
- F13: the column is "What must match"; frame defined; sound removed; a sentence on where R must hold per level.
- F1: P.2 and the chapter lead say 472 exhaustive, the rest sampled.
- F2: ds-js-os and the compiler workbench each get a clause.
- F3, F4: Figure 1.1's caption names every region and corrects the device claim; `ie` is labelled in the figure.
- F5: a sentence on IE and IF being on the bus.
- F6, F7: machine state and transition function redefined: the CPU's locations and the answers to its reads, to new
  locations and timed accesses; Chapter 2 adds the rest. Observable trace stamps explained.
- F8, F9: §1.3 explains HALT, the HALT bug and the machine step; HBUG points to §1.3 and Chapter 2.
- F10: the INC/DEC listing's names are explained before it; "eight" is "sixteen" (L4).
- F11: `ifetch i` and `imm(i)` related in §1.2.
- F15: §1.6 and §1.7 say the long checks run the compiled twin.
- F16: DAA defined; its listing printed before the Try it, with statement numbers.
- L1, L2, L3 (explorer link in §1.3), L5 (printed forms), L6, L7, L9, L10.

Not changed: L8 (red has a per-figure meaning; each caption says what red marks).
