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
- Track B Stage 0 on the host (hir/ours/, scripts 15-24): our regions as Host IR through the book's specializer and
  toC, following Track A's resync semantics. All six hash lists identical, lockstep clean, every instruction equal to
  emit.js on random states. Against Track A's C path: +2.5% to +3.1% host instructions per frame and +6.7% to +7.1%
  RV32 text with narrow register locals; +5.0% to +6.7% and +22% to +28% printed after O2 (8-bit masks gcc cannot
  see through). B0.5 (the board) is open.
- Track B Stage 1 on the host (hir/ours/asm.js, hir/ours/bits.js, hir/ours/rvmain.c, scripts 25-29): our regions
  through the book's RV32 backend. The whole emulator runs as RV32IM in the book's interpreter: 8,000 frames identical
  to our lists for SML, Metroid II and SML2. Region code runs +6.5% / +10.4% / +4.8% RV32 instructions against gcc's
  C path, after four Host IR clean-ups (threading, add folding, known bits, sinking) and split offsets; the masks were a
  small part. Text is +36% to +41% (saves around cold calls). Firmware engines `ours`/`oursc` for SML: built, not
  flashed (B0.5, B1.3 open).

## 2026-12-04

Stage 2: chaining (T2/T3), entry routine (T4a), shrinkWrap:false; ours beats gcc on the board by 4.6-7.7% on SML, Metroid II and SML2 (hash lists equal); three-game firmware 7.1 MB; guide design-doc/02 with predictions and results

### Related Files

- hir/ours/asm.js — tailCalls, stripSaves
- hir/ours/chain.js — helpers and entry routine
- hir/ours/module.js — chainExits

## 2026-12-04

Track B Stage 3 on the board (hir/p4/, firmware/main/p4jit.c, firmware/components/quickjs, scripts 50-59, guide 03 with results): our compiler runs on the ESP32-P4 under QuickJS. Executable memory is an esp_mmu_map alias of PSRAM at 0x4a000000, with memory protection kept. The 716 KB bundle loads in 2.4 s; a 32-block region compiles in 48-71 s (about 50x host QuickJS), to the bytes node makes at the same address. Regions 0-19 (79% of the heat) take 12.3 minutes. Every 8,000-frame hash list was identical: with interpreter fallback, with ours as the base, and with regions installed between frames while compiling in the background. Like for like, device code plus ours is 2.8% slower than ours (no RVC: instruction-cache misses). The whole game (about 65 minutes on the chip) was not compiled.
