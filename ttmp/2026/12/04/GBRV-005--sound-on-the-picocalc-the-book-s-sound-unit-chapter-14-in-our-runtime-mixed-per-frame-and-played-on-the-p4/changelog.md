# Changelog

## 2026-12-04

- Initial workspace created

## 2026-12-04

Sound: the book's C sound unit forked into runtime/gb_apu.c (sample-identical to lib/gb/apu.js on FullMachine's and our runtime's streams of the three ROMs), hooked into every engine with frame hashes unchanged; PicoCalc driver (I2S0 PDM, GPIO23 L / GPIO22 R, 32,768 Hz from the APLL, audio-clock pacing), sound/volume/F10/status bar; board = host for frames and samples; 58-121 us a frame

### Related Files

- firmware/main/sound.c — the P4 driver
- runtime/gb_apu.c — the fork

## 2026-12-04

Board: the keyboard controller wedged after a gbrv.py reset during polling; the PicoCalc needs a power cycle before the user listens
