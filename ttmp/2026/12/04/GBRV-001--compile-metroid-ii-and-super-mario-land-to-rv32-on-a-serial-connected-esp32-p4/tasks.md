# Tasks

## TODO
- [x] Import the book workspace, ROMs (ignored) and reference repos; survey the book and the PicoCalc platform <!-- t:k7qf -->
- [x] Portable DMG runtime: memory map, MBC1, timer, PPU timing with the book's span renderers, interrupts, dispatcher <!-- t:30l0 -->
- [x] Interpreter generated from the SM83 table (recomp/sm83.js); CPU oracle test against the book's spec <!-- t:jsfx -->
- [x] Recompiler: profile-seeded discovery, block cutting, C emission; lockstep and equivalence on the host <!-- t:d4bg -->
- [x] ESP32-P4 firmware: LCD, keyboard, console, emulation task; flash only the app; board-vs-host hash equality <!-- t:ca96 -->
- [x] Measure CPU vs drawing on the board; SPI clock and dirty-line LCD updates <!-- t:u71b -->
- [ ] Intern design/implementation guide in the ticket; upload to reMarkable <!-- t:a5ve -->
- [ ] Project report in the Obsidian vault (go-go-parc), committed and pushed <!-- t:9pgu -->
- [ ] LCD: apply the prior-work recommendations (lcd-speed-survey); check 80 MHz picture quality by eye <!-- t:nouu -->
- [ ] PIE span renderer (port ppu_span_vec to real PIE), pixel-identical to words on the board <!-- t:widv -->
- [ ] Make compiled code faster than the interpreter for every game (block chaining, PSRAM XIP experiment) <!-- t:6g5d -->
- [ ] Close the hybrid loop: feed device misses back into discovery <!-- t:db0z -->
- [ ] Battery saves (cartridge RAM to flash); sound; HALT bug <!-- t:dbyx -->
