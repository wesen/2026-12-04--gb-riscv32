# Changelog

## 2026-12-04

- Initial workspace created

## 2026-12-04

Phase 1 done on the host: hir/p4/encode.js (+ rvc.js) gives the same bytes as GNU as + ld with RVC and relaxation for every region of SML, Metroid II, SML2 (and norvc; runtime near and far; whole-game links); node = host QuickJS. SML 771,340 -> 553,016 bytes (-28%). Encoding +0.4% of compile time under QuickJS. Results: design-doc/01 §8; diary log/02.

### Related Files

- hir/p4/encode.js — RVC and relaxation as as/ld
- hir/p4/rvc.js — RV32C forms
