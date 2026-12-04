# Tasks

## TODO
- [x] Phase A: training heat/flow in the profiler, groupsOf, region emission, dispatcher entry index <!-- t:kqpd -->
- [x] Phase A: verify regions (lockstep, equivalence, board vs host) and measure caps on host and board <!-- t:abbd -->
- [x] Firmware: execute from PSRAM, 256 KB L2 cache (regions on flash were slower than the interpreter) <!-- t:6z09 -->
- [x] Intern guide in the ticket; upload to reMarkable <!-- t:9tfy -->
- [ ] Phase A': port device fast paths (OAM DMA memcpy, cartridge mapping, PPU whole lines, DMA wait loop), each checked against saved hash lists <!-- t:stz4 -->
- [ ] Compact regions: no again-switch in one-block regions; leave never-reached blocks out of regions <!-- t:ijzi -->
- [ ] Phase B step 1-2: fork the book's selection so data addresses stay symbolic; production GNU-assembler printer <!-- t:egmv -->
- [ ] Phase B step 3: C glue for design (ii) (book CPU regions calling our devices), checked on x86 via toC() <!-- t:y52c -->
- [ ] Phase B step 4-5: link SML into the firmware, A/B against gcc on the chip; same IR through gcc <!-- t:qato -->
- [ ] Phase B step 6: shrink region tables so all three games fit the 8 MB app partition <!-- t:qxvk -->
- [ ] Decide the PPU timing convention (ours: change applies when time reaches it; book: once time is past it) <!-- t:dwcd -->
