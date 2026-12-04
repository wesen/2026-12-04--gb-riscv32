# Changelog

## 2026-12-04

- Initial workspace created

## 2026-12-04

Runtime, generated interpreter, recompiler and P4 firmware working: all three games run on the PicoCalc at 59.73 fps, frame hashes equal to the host in compiled and interpreted mode; CPU/drawing split and SPI clock measured (72c06d9).

### Related Files

- /home/manuel/code/wesen/2026-12-04--gb-riscv32/firmware/main/lcd.c — dirty-line updates and clock switching
- /home/manuel/code/wesen/2026-12-04--gb-riscv32/tools/gbrv.py — board tool: flash, shot, compare, bench

## 2026-12-04

Fixed the half-speed frame loop (8fbf1b0) and the profiler's interrupt-return leaders (269b431): games at 4.1935 M cycles/s, compiled faster than interpreted for all three games. Status bars, help page, newest-frame LCD hand-off. Intern guide corrected and uploaded to reMarkable (/ai/2026/12/04/GBRV-001); vault report corrected (go-go-parc e279035).

### Related Files

- /home/manuel/code/wesen/2026-12-04--gb-riscv32/host/main.c — profiler skips interrupt-return leaders; --block-stats
- /home/manuel/code/wesen/2026-12-04--gb-riscv32/runtime/gb_run.c — frame loop services due events before the limit
