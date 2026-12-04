# Changelog

## 2026-12-04

- Initial workspace created
- Measured why compiled mode still interprets (scripts 01-04): by host instructions, interpretation is 5.6% (SML),
  6.8% (Metroid II), 15.2% (SML2) of CPU-only work; the main cause is the rest of a block after a ROM bank switch
  (SML2 14.0%), then the HRAM OAM DMA routine (1.0-1.9%); undiscovered ROM code and WRAM code: none.
- Verified: every interrupt handler the training ran pushes AF first, so cross-region flag liveness is not worth doing
  (script 05). RV32 region sizes against heat (script 06): the 90% hot set is 154-265 KB, more than the free internal heap.
- Stage 3 survey (scripts 10-14, log/03): our compile path runs under host QuickJS with shims and prints byte-identical
  `.S`; per-region compile on the P4 estimated at 1-4 minutes; our PMP settings forbid executing heap memory.
- Intern guide (design-doc/01) written: the whole system, Track A and Track B with pseudocode, acceptance tests and the
  task list; uploaded to reMarkable (/ai/2026/12/04/GBRV-004).
