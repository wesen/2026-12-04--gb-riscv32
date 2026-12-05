# Tasks

## TODO
- [x] Research: ds-js-os app model, lifecycle, resources; integration options compared; design doc and reMarkable upload <!-- t:pirc -->
- [ ] Phase 0 (our firmware): measure ds-js-os conditions (gb_t in PSRAM, L2 128 KB, runtime from flash, panel 40 MHz); runtime embedding API; relocatable GBRV-006 images <!-- t:6b1x -->
- [ ] Board questions: world count, free /files, internal heap with a game, displayed fps at 40/60 MHz, flash stalls, key latency (design doc section 9) <!-- t:3jne -->
- [ ] User decisions: implement in ds-js-os or a fork; machine code from /files/.gbrv; three tiles vs one; 60 MHz; option (c) only with a partition change (design doc section 10) <!-- t:a36i -->
- [ ] Phase 1 (ds-js-os): PICOCALC_GAMEBOY, one tile, interpreter only, compositor path, keys.raw; host simulator first <!-- t:qfz4 -->
- [ ] Phase 2: sound, pause/resume, save games, three tiles <!-- t:ldxs -->
- [ ] Phase 3: GBRV-006 images from /files/.gbrv (verified, relocated), ours engine, fast upload <!-- t:9kk4 -->
- [ ] Phase 4: direct presenter (REQ_SPI_GB in bus_p4.c), panel handoff on focus/blur, 60 MHz if decided <!-- t:qet4 -->
