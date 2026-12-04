# Changelog

## 2026-12-04

- Initial workspace created

## 2026-12-04

Ticket created; design doc (intern guide) written: why the count misled, the P4 as documented (TRM v1.0, IDF 5.4.2), the model (firmware ELF, RVC executor, hazards, BHT/BTB/RAS, L1/L2 caches with backing memories), calibration and validation plans, limits

## 2026-12-04

Cycle model implemented (costmodel/), calibrated on 283 chip kernels (fit rms 2.0 %), V0 validated (8 runs, mean |error| 2.1 %, 27/28 pairs in order); the book glue's misaligned HRAM memcpy found by the model and removed on the chip (bookc -46.5 µs, predicted -45.8)

### Related Files

- /home/manuel/code/wesen/2026-12-04--gb-riscv32/costmodel/gbrun.js — firmware frame driver, breakdown by group
- /home/manuel/code/wesen/2026-12-04--gb-riscv32/costmodel/params/p4-v1.json — frozen calibrated parameters used for validation
- /home/manuel/code/wesen/2026-12-04--gb-riscv32/costmodel/rv32p4.js — executor with per-class cycle accounting
- /home/manuel/code/wesen/2026-12-04--gb-riscv32/firmware/main/calibrate.c — cal console command and kernels

## 2026-12-04

Validation complete for V0, hram4 (on-chip confirmation), L2 128 KB and flash-XIP; design doc §13 written and uploaded as 'GBRV-003 Results - P4 cycle cost model' to /ai/2026/12/04/GBRV-003; board restored (current firmware, SML, compiled, gcc, pie)

### Related Files

- /home/manuel/code/wesen/2026-12-04--gb-riscv32/ttmp/2026/12/04/GBRV-003--p4-cycle-cost-model-a-calibrated-cache-aware-cost-function-for-the-book-s-rv32-interpreter/various/validation-table.txt — the validation table, board vs model
