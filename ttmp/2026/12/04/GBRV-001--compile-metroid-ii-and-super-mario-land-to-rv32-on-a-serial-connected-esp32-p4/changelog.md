# Changelog

## 2026-12-04

- Initial workspace created

## 2026-12-04

Runtime, generated interpreter, recompiler and P4 firmware working: all three games run on the PicoCalc at 59.73 fps, frame hashes equal to the host in compiled and interpreted mode; CPU/drawing split and SPI clock measured (72c06d9).

### Related Files

- /home/manuel/code/wesen/2026-12-04--gb-riscv32/firmware/main/lcd.c — dirty-line updates and clock switching
- /home/manuel/code/wesen/2026-12-04--gb-riscv32/tools/gbrv.py — board tool: flash, shot, compare, bench
