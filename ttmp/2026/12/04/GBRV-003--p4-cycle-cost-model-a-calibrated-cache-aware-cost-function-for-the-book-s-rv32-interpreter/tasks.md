# Tasks

## TODO
- [x] Design doc: why the count misled, P4 microarchitecture, model structure and API, calibration and validation plans, limits; commit; upload to reMarkable <!-- t:6r9n -->
- [x] Executor: fork of the book's rv32-interp.js with RVC, ELF loader, ROM stubs; firmware ELF runs SML with host-identical hashes for all four engines <!-- t:zak4 -->
- [x] Timing: hazards, branch predictor (BHT/BTB/RAS), L1 I/L1 D/L2 caches with backing memories, accounting by category and function <!-- t:56fz -->
- [x] Firmware cal command: kernels in assembler, mcycle/minstret/HPM and cache access counters, cal info; perf counters on run <!-- t:4s7v -->
- [x] Calibration: board run of all kernels, parameter derivation with provenance, model vs board per kernel <!-- t:2cev -->
- [x] Validation V0: today's engines (SML gcc/book/bookc/interp, Metroid II and SML2 gcc/interp) measured with counters and modelled <!-- t:ton4 -->
- [ ] Validation V1-V7: flash vs PSRAM, L2 128 vs 256, caps 1/8/32/128, before/after device fast paths <!-- t:scuj -->
- [x] Glue vs structure: attribution of the 128 us gap; prediction then on-chip confirmation (V8) <!-- t:b1nb -->
- [x] Limits measured: LCD on/off, interrupts; board restored to current firmware, SML, compiled, gcc, pie <!-- t:peqv -->
- [x] Design doc results section; re-upload under a new name <!-- t:vxna -->
- [ ] Not done: V4-V7 (caps 1/8/32/128, before/after device fast paths); flash-XIP and L2 128 KB done (scuj covers them) <!-- t:2qru -->
- [ ] Next: L2 set-conflict kernel and core 0's L2 traffic; p4-v2; rerun L2 128 KB and flash validation <!-- t:qhxx -->
