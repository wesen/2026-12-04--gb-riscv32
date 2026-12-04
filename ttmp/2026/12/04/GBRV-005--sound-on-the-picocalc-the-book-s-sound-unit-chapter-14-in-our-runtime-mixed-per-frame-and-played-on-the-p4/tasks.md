# Tasks

## TODO
- [x] Design doc (intern guide), uploaded to reMarkable /ai/2026/12/04/GBRV-005 <!-- t:rmcl -->
- [x] Fork lib/apu/apu.c into runtime/gb_apu.{c,h} with a provenance header <!-- t:jzo8 -->
- [x] V1: fork = book JS unit on FullMachine streams of the three ROMs (scripts 01-03) <!-- t:1ta7 -->
- [x] Runtime hooks (io_read/io_write/DIV/reset/frame end), host --sound/--wav/--sound-hash/--sound-trace <!-- t:b4c9 -->
- [x] V2: our runtime's streams through the JS unit (script 04) <!-- t:vy8n -->
- [x] Gate: cpu-test, recompile x3 (lockstep, equivalence), hash lists, ours Stage 0; frame hashes unchanged <!-- t:2jwr -->
- [x] V6: every host engine makes the same samples (script 05) <!-- t:l18r -->
- [x] Firmware: I2S0 PDM driver GPIO23/22 at 32768 Hz, audio pacing, sound/volume commands, F10, status bar <!-- t:bsob -->
- [x] Board: V7 board = host (frames and samples), V8 cost sound on/off (script 06), played rate 32768.0 Hz <!-- t:0jtj -->
- [ ] User listens on the PicoCalc speakers and headphones (after a power cycle: the keyboard is wedged) <!-- t:gv8e -->
- [ ] Book engines and ours/oursc on the board with sound (images not built in this branch) <!-- t:5o35 -->
