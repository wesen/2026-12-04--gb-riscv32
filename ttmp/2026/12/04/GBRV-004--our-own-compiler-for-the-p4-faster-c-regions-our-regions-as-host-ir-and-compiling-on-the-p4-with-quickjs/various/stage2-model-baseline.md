# Stage 2 input: what GBRV-003's P4 cycle model says about Stage 1 (SML, CPU only)

Produced by the stage2-costmodel subagent (diary `log/05-diary-stage2-costmodel.md`). The model is GBRV-003's
(`costmodel/`, parameters `p4-v1.json`). It ran the firmware ELF built from this branch (main merged, HRAM aligned).
Settings were GBRV-003's validation settings: SML, 3,000 frames, keys 100:start:5, monkey 77:500, renderer none,
L2 256 KB. All runs match the host's guest clock on all 3,000 frames.

## 1. Baseline: model against the board

| engine | model µs/frame | board µs/frame | model vs board | instructions/frame | CPI | region calls/frame | region code µs/call | region text |
|---|---|---|---|---|---|---|---|---|
| gcc | 185.2 | 188.3 | −1.7 % | 45,759 | 1.457 | 56.7 | 1.674 | 353,678 B |
| oursc (Stage 0) | 185.1 | 190.2 | −2.7 % | 45,321 | 1.470 | 56.7 | 1.686 | 388,458 B (+9.8 %) |
| ours (Stage 1) | 191.8 | 195.2 | −1.7 % | 47,095 | 1.466 | 56.7 | 1.806 | 486,336 B (+37.5 %) |
| ours, callSaves:false | **196.0** (prediction) | – | – | 47,741 | 1.478 | 56.7 | 1.873 | 408,238 B (+15.4 %) |

- **ours − gcc:** the model gives +6.6 µs and the board +6.9 µs. The model reproduces the gap.
- **oursc − gcc:** the model gives −0.1 µs and the board +1.9 µs. The model does not see what costs oursc about 2 µs
  on the chip. Section 5 has the candidates.
- Region calls: 170,107 in 3,000 frames (`gb_stats.blocks_run`), the same for every engine. Slow-path calls:
  gb_read_slow 37 and gb_write_slow 44 per frame, the same for every engine, and the same cost per call (36-38 and
  88-89 cycles).

## 2. Where ours' 7 µs go (ours against gcc, µs and instructions per frame)

| group | gcc µs | ours µs | Δ µs | gcc instr | ours instr | Δ instr |
|---|---|---|---|---|---|---|
| region code | 94.9 | 102.4 | **+7.5** | 20,625 | 21,962 | +1,337 |
| dispatcher (gb_run_frame, lookups) | 21.5 | 21.2 | −0.2 | 5,555 | 5,555 | 0 |
| slow paths (gb_read_slow, gb_write_slow) | 17.0 | 16.7 | −0.2 | 4,330 | 4,330 | 0 |
| devices (PPU, timer, events, interrupts, DMA) | 45.0 | 44.6 | −0.4 | 12,802 | 12,802 | 0 |
| interpreter | 4.1 | 4.2 | +0.0 | 692 | 692 | 0 |
| other (driver, renderer stub, rest) | 2.6 | 2.7 | +0.1 | 179 | 179 | 0 |
| total | 185.1 | 191.8 | +6.7 | 44,183 | 45,520 | +1,337 |

Group cycles come from the per-function profile, and stub cycles are charged to their caller, as gbrun.js does. The
group instruction counts leave out the instructions modelled inside ROM stubs (offer_frame's memcpy, about
1,580 per frame), so they add up to less than the run totals in §1.

**Region code by event class** (cycles as µs/frame, events per frame; classes of GBRV-003 §8):

| class | gcc µs | ours µs | Δ µs | gcc events | ours events | Δ events |
|---|---|---|---|---|---|---|
| retire | 57.3 | 61.0 | +3.7 | 20,625 | 21,962 | +1,337 |
| i.l2 (I-fetch from L2) | 25.3 | 26.8 | +1.5 | 746 | 791 | +45 |
| hz.load (load-use stall) | 2.6 | 3.4 | +0.8 | 918 | 1,224 | +306 |
| br.mis | 4.5 | 3.8 | −0.8 | 447 | 371 | −76 |
| i.psram (I-fetch from PSRAM) | 0.7 | 1.4 | +0.7 | 2 | 3 | +1 |
| br.nobtb | 3.9 | 4.4 | +0.5 | 707 | 795 | +88 |
| jalr (unpredicted indirect jump) | 0.0 | 0.5 | +0.5 | 0 | 48 | +48 |
| ret.miss | 0.0 | 0.4 | +0.4 | 4 | 36 | +32 |
| d.xpsram, ret.hit, stub | 0.5 | 0.6 | +0.1 | | | |
| sum | 95.0 | 102.4 | +7.5 | | | |

**Region code, executed instruction mix** (per frame). The kinds are derived from the model's per-PC counts:
- "sp entry" means stack stores in a region's entry run (the prologue).
- "sp exit" means stack loads in a run that ends in `ret` (the epilogue).
- "sp call" means stack stores in a run that ends in a call, and stack loads in the run that follows the call: saves
  and restores around a slow-path call.
- A "run" is a straight-line run of instructions; runs are cut at control transfers, not at labels.

| kind | gcc | ours | Δ |
|---|---|---|---|
| store sp call | 137 | 706 | **+569** |
| load sp call | 137 | 706 | **+569** |
| alu reg | 2,344 | 3,021 | +676 |
| alu imm | 8,152 | 7,522 | −631 |
| lui (large gb_t offsets, constants) | 753 | 1,062 | +309 |
| branch | 2,539 | 2,280 | −259 |
| load (not sp) | 2,392 | 2,621 | +228 |
| load sp exit | 625 | 514 | −110 |
| store sp entry | 623 | 519 | −104 |
| jump | 513 | 571 | +58 |
| jump indirect (jump tables, `jr REG`) | 0 | 48 | +48 |
| call jal (near) | 77 | 54 | −24 |
| auipc + call jalr (far call) | 0 + 0 | 24 + 24 | +48 |
| move, sp adjust, store, other sp, ret | 2,333 | 2,291 | −42 |
| all | 20,625 | 21,962 | +1,337 |

Reading these tables together, in µs per frame:
1. **Saves and restores around slow-path calls: about +3.2 µs, plus part of the +0.8 of load-use stalls.** For each of
   the 78 slow-path calls per frame, ours stores and reloads about 9 registers; gcc stores and reloads about 1.8.
   That is +1,138 instructions per frame, 85 % of ours' extra instructions. ours saves fewer registers in its
   prologues than gcc (9.2 against 11.0 per region call), but that gains back only 214 instructions.
2. **I-fetch from 37.5 % more text: +2.2 µs.** That is +45 L2 fetches per frame (+1.5 µs) and about +1 PSRAM fetch
   per frame (+0.7 µs; a PSRAM fetch costs 164 cycles).
3. **Jump tables: +0.5 µs.** These are 48 `jr REG` per frame at 3.45 cycles each, never predicted. gcc runs those
   switches as compare chains (259 more branches, 76 more mispredicts, so −0.8 µs of br.mis in ours' favour).
4. **Far calls: +0.4 µs ret.miss, plus 24 extra `auipc` per frame.** ours' text starts after gcc's, more than 1 MiB
   from gb_read_slow/gb_write_slow. Section 4 has the details.
5. **Larger offsets and constants:** lui +309 per frame.

**The ten regions with the largest cycle difference** (µs/frame; instructions, I-fetch events (L2 + PSRAM) per
frame; text bytes). Names map 1:1: `gbrv_sml_rN` / `gbrv_sml_ours_rN`.

| region | calls/frame | gcc µs | ours µs | Δ µs | gcc instr | ours instr | gcc i-fetch | ours i-fetch | gcc bytes | ours bytes |
|---|---|---|---|---|---|---|---|---|---|---|
| r1 | 0.7 | 4.3 | 5.8 | +1.42 | 1,068 | 1,516 | 26 | 28 | 7,148 | 10,014 |
| r8 | 2.9 | 6.5 | 7.6 | +1.13 | 1,607 | 1,804 | 38 | 48 | 5,948 | 7,882 |
| r27 | 0.0 | 1.0 | 1.5 | +0.52 | 339 | 485 | 0 | 0 | 2,024 | 2,806 |
| r10 | 3.1 | 6.2 | 6.7 | +0.49 | 1,438 | 1,463 | 35 | 42 | 8,340 | 11,290 |
| r16 | 1.8 | 3.2 | 3.7 | +0.48 | 618 | 671 | 28 | 36 | 7,376 | 10,522 |
| r22 | 1.0 | 3.9 | 4.4 | +0.47 | 686 | 726 | 39 | 43 | 7,906 | 11,498 |
| r7 | 0.0 | 1.2 | 1.6 | +0.41 | 408 | 540 | 0 | 0 | 5,052 | 7,650 |
| r12 | 0.6 | 3.8 | 4.2 | +0.38 | 760 | 778 | 30 | 40 | 8,260 | 11,836 |
| r35 | 0.7 | 1.1 | 1.5 | +0.38 | 203 | 251 | 12 | 17 | 2,406 | 3,598 |
| r9 | 2.2 | 5.0 | 5.4 | +0.37 | 906 | 1,084 | 49 | 47 | 6,386 | 8,996 |

The ten account for +6.1 of the +7.5 µs. Of the 162 regions that ran, 125 are slower in ours and 37 faster.
r27 and r7 run long loops (calls/frame 0.0 means under 0.05).

## 3. Prediction: Stage 1 with the book allocator's `callSaves: false`

Built with `OURS_ARGS="--ra '{\"callSaves\":false}'" FW_DIR=build/fw-cs bash scripts/28-ours-firmware-prep.sh sml
--build`. The inner single quotes are needed: script 28's `eval` strips unprotected double quotes.

**The model predicts 196.0 µs/frame, +4.1 µs (+2.2 %) slower than the default ours (191.8).** The text is 16 % smaller
(408,238 B) but runs 645 more instructions per frame (+2.9 % of the region code, as the host said). Nothing outside
the region code changes (slow paths +0.3, the rest 0).

| region code | ours (default) | ours callSaves:false | Δ |
|---|---|---|---|
| µs/frame | 102.4 | 106.2 | +3.8 |
| hz.load µs (events) | 3.4 (1,224) | 5.3 (1,897) | +1.9 (+674) |
| retire µs (instructions) | 61.0 (21,962) | 62.8 (22,607) | +1.8 (+645) |
| ret.miss µs (events) | 0.4 (36) | 1.2 (104) | +0.8 (+68) |
| i.l2 µs (events) | 26.8 (791) | 27.5 (812) | +0.7 (+21) |
| br.nobtb µs | 4.4 | 3.9 | −0.5 |
| jalr µs (events) | 0.5 (48) | 0.0 (1) | −0.4 (−47) |
| i.psram µs | 1.4 | 1.2 | −0.2 |
| stack stores per frame: entry / call / other | 519 / 706 / 0 | 856 / 7 / 849 | +336 / −699 / +848 |
| stack loads per frame: exit / call / other | 514 / 706 / 6 | 846 / 1 / 1,080 | +331 / −705 / +1,074 |
| moves per frame | 1,099 | 584 | −515 |

Why the variant is slower:
1. The saves around calls disappear, but the values move into callee-saved registers, so the prologues and
   epilogues grow (+336/+331 per frame).
2. Values that find no free register are spilled in the body, on the hot paths (+848 stores and +1,074 loads per
   frame). Spill reloads are what add the +674 load-use stalls.
3. The allocator now puts jump-table targets in `t0` (124 `jr t0` in the .S files, none in the default). x5 is the
   alternate link register, so `jalr x0, 0(x5)` is a return hint. The model, following the RISC-V hint table, pops the
   return-address stack and mispredicts (+68 ret.miss per frame).

Smaller text did not reduce I-fetch misses (+21 per frame). The variant is not a step towards Stage 2's goal.

## 4. Code placement: near and far calls (static, from `objdump -d` of the ELF)

| family | text range | slow-path calls `jal` (near) | `auipc ra` + `jalr ra, N(ra)` (far) |
|---|---|---|---|
| gcc | 0x481252b8-0x4817b7ee | 2,766 | 0 |
| ours | 0x4817b848-0x481f26bc | 557 | 2,295 |
| ours, callSaves:false | (smaller, same start) | 711 | 2,139 |
| oursc | 0x481f2722-0x48251430 | 0 | 2,772 |

gb_read_slow is at 0x480946fa and gb_write_slow at 0x48094968. `jal` reaches ±1 MiB. gcc's regions are linked first
and are all in range; ours' only partly are; oursc's are not at all.

The model charges a far call a RAS pop: 4.14 cycles of ret.miss plus one `auipc`. This was fitted to the board kernel
`callfar8` (board 66.01 cycles, model 63.51; "auipc+jalr ra: +5 per call+return", GBRV-003 diary). The pop can also
drop the region's own return address from the 4-entry return-address stack.

Executed per frame: ours 24 far calls, oursc 77 (oursc: +77 `auipc`, +94 ret.miss, about +1.1 µs). Placing our region
text within 1 MiB of the slow paths, or giving each region file a near veneer, removes this. That is a link-order
change and does not touch the backend.

## 5. What this means for Stage 2 (model view)

- **Slow-path calling convention: the largest single item.** It is about 1,140 instructions per frame, roughly 3-4 µs
  of the 6.6 µs gap. ours saves and restores about 9 registers around each slow-path call; gcc saves about 1.8 and
  keeps live values in callee-saved registers saved once per region call. With 78 slow-path calls per 57 region calls,
  the slow path is not rare in SML's hot regions. The cause is the book's allocator, not our Host IR: oursc, the same
  IR compiled by gcc, does 155 saves around calls per frame (gcc's C: 137). Whatever Stage 2 does should reduce
  "store/load sp call" without growing the prologues by more than it saves, and without spilling in the body.
  callSaves:false does the opposite (§3).
- **Code size: +2.2 µs of I-fetch.** Shrinking the text matters only if it does not add executed instructions (§3).
- **Jump tables: +0.5 µs.** A compare chain for small switches is cheaper here. Keep x1 and x5 out of indirect-jump
  base registers.
- **Far calls: +0.4 µs on ours** (+1.1 on oursc). Link order or veneers fix it.
- **Chaining.** The dispatcher (gb_run_frame plus lookups) is 21.5 µs per frame for 56.7 region calls, about 136
  cycles per region call, the same for every engine. That figure includes the loop's event and interrupt service, so
  not all of it can be removed by chaining. It is the largest pool outside the region code that Stage 2 can attack.

## 6. Caveats

- **Heap addresses.** No `#CALINFO` exists for this firmware, so the heap addresses (ROM copy, miss bitmap, picture
  buffers, stack) come from GBRV-003's hram4 board run (`various/bench-hram4.jsonl` there). The gb_t offsets come
  from this ELF (`10-gb-offsets.sh`) and are identical to hram4's. The ROM copy's cache-set placement may differ from
  the chip's now.
- **Model errors.** The model is low for all three engines (−1.7 to −2.7 %), and does not reproduce oursc's
  +1.9 µs board gap. Candidates the model does not capture: I-fetch of the larger, far-placed text through L2 (its
  weakest part, GBRV-003 §13), or the RAS behaviour of far calls beyond what `callfar8` measured.
- **Unmeasured RAS assumptions.** Two return-stack effects are unmeasured on the chip: losing the caller's entry on
  `jalr ra, N(ra)`, and popping on `jr t0`.
- **Heuristic mix categories.** The categories are heuristics on straight-line runs, which are not cut at labels.
  The per-class sums for the region code agree with the profile's cycles (102.4 / 102.4 µs). Over a whole run the
  model's class cycles add up to 0.2-0.3 % more than its total cycles.

## 7. Reproduce (host only, one run at a time; outputs in build/costmodel-stage2/, not committed)

```
cp build/fw/gbrv-p4.elf build/costmodel-stage2/base.elf
bash ttmp/.../GBRV-004--*/scripts/36-stage2-model-runs.sh base build/costmodel-stage2/base.elf      # gcc oursc ours
OURS_ARGS="--ra '{\"callSaves\":false}'" FW_DIR=build/fw-cs bash ttmp/.../scripts/28-ours-firmware-prep.sh sml --build
cp build/fw-cs/gbrv-p4.elf build/costmodel-stage2/cs.elf
bash ttmp/.../scripts/36-stage2-model-runs.sh cs build/costmodel-stage2/cs.elf ours
node ttmp/.../scripts/37-stage2-model-report.js base:gcc base:oursc base:ours cs:ours \
     --diff base:gcc/base:ours --diff base:ours/cs:ours --diff base:gcc/base:oursc
```

Scripts:
- `scripts/35-model-attrib.js` runs gbrun.js unchanged. `--attrib` adds event classes per function (Proxy on the
  model's counters) and `--mix` adds the region code's instruction mix.
- `scripts/36-stage2-model-runs.sh` runs the engines one after another.
- `scripts/37-stage2-model-report.js` writes these tables.

`costmodel/gbrun.js` learnt the engines ours/oursc (GBRV-004).
