---
Title: 'Stage 2 census: region-to-region transitions of the gcc C path'
Ticket: GBRV-004
Status: active
Topics:
    - gbrv
    - recompiler
    - riscv
    - esp32-p4
    - host-ir
    - compiler
DocType: analysis
Intent: long-term
Owners: []
RelatedFiles:
    - Path: ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/38-census-meta.js
      Note: region metadata from the recompiler's own modules
    - Path: ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/38-census-run.c
      Note: the instrumented copy of gb_run_frame
    - Path: ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/39-census.sh
      Note: build, hash check, bench run
    - Path: ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs/scripts/39-census-table.js
      Note: the tables below, from build/census/GAME.json
ExternalSources: []
Summary: "Per frame of the board bench input: 57-94 region calls; 90-97.5% of region returns are followed at once by the next region call; of those 72-83% go to a static exit target, 17-28% to a dynamic one, none back into the same region; a one-entry inline cache per exit site hits 91-99% of the dynamic ones."
LastUpdated: 2026-12-04T12:37:53-05:00
WhatFor: "Sizing Stage 2 of the design (T2 chaining, T3 inline caches, T4 pinned registers): how many dispatcher round trips each would remove."
WhenToUse: "Before designing or predicting region chaining, inline caches or a register convention across regions."
---

# Stage 2 census: region-to-region transitions of the gcc C path

This is the measurement behind ⟨census⟩ in `design-doc/02-stage-2-intern-guide-...md` §3.4 and the predictions
⟨P2⟩/⟨P3⟩ of §4.2-4.3. It counts, per game and per frame, what the dispatcher does between one region call and the
next, and what kind of exit each region return is. Counts only: no costs were measured here.

## Summary

| per frame (3,000-frame bench run) | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| (a) region calls | 56.7 | 72.7 | 94.3 |
| dispatcher loop iterations | 66.4 | 76.7 | 98.6 |
| (b) strictly chainable returns (share of returns) | 51.1 (90.1%) | 70.7 (97.3%) | 91.9 (97.5%) |
| (c) of those: static / inside / dynamic | 72% / 0% / 28% | 75% / 0% / 25% | 83% / 0% / 17% |
| (c) static ones that need a bank test (bank-0 code into 0x4000-0x7FFF) | 1.1% | 2.2% | 1.8% |
| (d) one-entry cache hit, per exit site (bank:PC) | 98.2% | 99.1% | 91.3% |
| (d) one-entry cache hit, per region (bank:PC) | 98.2% | 89.6% | 88.7% |
| (e) blocks per region call | 7.22 | 7.11 | 6.80 |
| region calls a static link + per-site cache would reach without the dispatcher | 50.8 (89.6%) | 70.6 (97.0%) | 90.6 (96.1%) |

What it means for Stage 2:

1. **Chaining has a large share but a small count.** Almost every region return goes straight to another region
   (90-97.5%), but there are only 57-94 region calls per frame: compiled code already runs about 7 blocks per call.
   T2 + T3 together would leave 2-6 region entries from C per frame. Whatever one dispatcher round trip costs on the
   P4 (plus the region's entry and exit, §3.3 of the guide, which T4 would also remove on a chain), Stage 2's gain is
   that cost times about 51 (SML), 71 (Metroid II) or 91 (SML2) per frame. For scale only: GBRV-003's model put SML's
   dispatcher at 25 µs of 205 µs per frame before Track A; 51 of SML's 66 iterations per frame are chainable.
2. **Static links are the bulk (T2): 65-81% of all region calls.** Few links are used: 260-420 (exit site, target)
   pairs over the run, and 61-108 of them carry 90% of the static chain returns. Only 1-2% of chainable returns go from
   bank-0 code to a banked PC and need the bank test.
3. **No chainable return re-enters its own region (INSIDE = 0).** A region that stops at a direct jump's horizon test
   (`L<i>`) is always refused by the dispatcher too (it goes to the interpreter: 0.4 per frame on SML), and the region's
   own `again` switch already chains every dynamic target inside the group. So chaining needs no "re-enter myself"
   case; every chain is to another region.
4. **Inline caches belong at the exit site, not the region (T3).** Per site, a monomorphic cache hits 98.2% / 99.1% /
   91.3%; per region it drops to 89.6% on Metroid II and 88.7% on SML2 (regions with several RET exits). The bank adds
   nothing: the hit rates on PC and on bank:PC are identical. SML2's lower rate is one site: a RET in bank 0 (8.2% of
   SML2's dynamic chain returns) whose four callers alternate, so a one-entry cache never hits there (Table 5b). A
   return-address prediction, or a 4-entry cache at that one site, would recover most of the missing 8.7 points.
5. **What is not chainable is HALT, RAM code and EI**, about 1-2 times per frame each (Table 2): the HALT that waits
   for VBlank, one CALL into RAM per frame (the OAM-DMA routine: scripts/03's coverage census finds all RAM code these
   games run in HRAM), the instruction after EI, and on SML 0.6 per frame of RETIs that return into the middle of a
   block (the interrupted address). Interrupts are dispatched after HALT or EI, almost never right after a region
   return (0.1 per frame on SML, none on the others). Event service between a region return and the next region call
   happened 7 times in SML's whole run and never in the others (`events_chain`): a region that runs into the horizon is
   in practice refused by the dispatcher's next horizon test, so a link would stop there too.

## Method

- **Binary.** `scripts/39-census.sh` regenerates each game's C path with `node recomp/gbrv-recomp.js --region-cap 32`
  and the profiles `build/games/GAME/prof/*.txt` (as `tools/recompile-game.sh` does) into `build/census/GAME/gen`; the
  C is byte-identical to `build/games/GAME/gen` for all three games. A copy, `gen-instr/`, gets one statement per block,
  `census_last = i;` after the block's entry label (`E<i>:`; at the top of a one-block region): a store to a global
  that touches no guest state. host/main.c is compiled with `-Dgb_run_frame=census_run_frame` and linked with
  `scripts/38-census-run.c`, a copy of `runtime/gb_run.c`'s `gb_run_frame` (as of 1b10167) with the measurement added.
- **Proof that it changes nothing.** 8,000 frames of the reference input (`--monkey 77:500 --hash-every 1`): the hash
  list (hash, cyc, pc, bank, lcd of every frame) equals `build/hir/ref/GAME-compiled.txt` for all three games. The
  bench run's `compiled_share` (0.954 / 0.971 / 0.978) equals the board's gcc bench (`board-bench-gcc-tracka.txt`).
- **Metadata.** `scripts/38-census-meta.js` reproduces the recompiler's discovery, blocks (maxLen 48) and groups (cap
  32) with its own modules and lists each region's blocks with the kind, fall-through and constant target of their last
  instruction. At start the census checks every entry of the generated bank tables against it (pc, entry index, one
  function per region).
- **Run.** 3,000 frames of the board bench input (keys sml `100:start:5`, metroid2 `300:start:5,400:start:5`, sml2
  `200:start:5,300:a:5,400:start:5`; `--monkey 77:500`; `--renderer none`). Numbers per frame are run totals / 3,000.

### Definitions

- **Transition** (what follows a region return, decided at the dispatcher's next decisive step):
  `chain` = the next region call follows with nothing in between (no event serviced, nothing interpreted, no interrupt;
  checked: `g->cyc` and `g->pc` unchanged in every case); `events_chain` = the same after `gb_service_events` (cyc
  unchanged, no interrupt); otherwise the first thing the dispatcher did: frame end, STOP, HALT, EI, interrupt, horizon
  refusal, no block at PC (RAM / ROM). "Chainable" in this document means `chain`.
- **Exit class**, exact, from the block that ran last (`census_last`) and the returned PC P:
  INSIDE = P starts a block of the same region (looked up in the bank P is mapped from); DYNAMIC = the block ends in
  RET, RETI, JP HL, or RET cc taken; STATIC = P is a constant successor of the block's last instruction (JP/JR/CALL nn,
  conditional branch target or fall-through, RST vector, fall-through of a block cut by a leader or by length, RET cc
  not taken, the instruction after HALT/STOP/EI); "static, needs a bank test" = a bank-0 block whose static P is in
  0x4000-0x7FFF; other = none of these (a resync stop after a non-final instruction).
  The region-level rule of the request (P in the union of the region's blocks' constant successors = static, else
  dynamic) disagrees with the exact class in 22 / 47 / 16 chainable returns over the whole run.
- **Inline caches**: a one-entry cache updated on every dynamic return (chainable or not), counted on the chainable
  ones: per region or per exit site (block), compared on P or on (bank, P). A first visit is a miss.

## Tables

### Table 1: overview (per frame, 3,000-frame bench run)

| per frame | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| dispatcher loop iterations | 66.4 | 76.7 | 98.6 |
| region calls (a) | 56.7 | 72.7 | 94.3 |
| blocks run inside regions | 409.6 | 517.1 | 640.9 |
| blocks per region call (e) | 7.22 | 7.11 | 6.80 |
| interrupts dispatched | 3.0 | 1.0 | 1.0 |
| instructions interpreted | 90.0 | 83.3 | 81.2 |
| strictly chainable returns | 51.1 (90.1%) | 70.7 (97.3%) | 91.9 (97.5%) |
| chainable incl. events serviced | 51.1 (90.1%) | 70.7 (97.3%) | 91.9 (97.5%) |
| region calls not preceded by a region return | 5.6 (9.9%) | 2.0 (2.7%) | 2.4 (2.5%) |

### Table 2: what follows a region return (b), per frame (share of region returns)

| transition | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| (i) next region call at once ("chain") | 51.1 (90.1%) | 70.7 (97.3%) | 91.9 (97.5%) |
| (i') events serviced, then a region call (cyc unchanged) | 0.0 (0.0%) | 0.0 (0.0%) | 0.0 (0.0%) |
| (ii) frame ends (VBlank / time budget) | 0.0 (0.0%) | 0.0 (0.0%) | 0.0 (0.0%) |
| (ii) STOP | 0.0 (0.0%) | 0.0 (0.0%) | 0.0 (0.0%) |
| (ii) HALT | 2.2 (3.9%) | 1.0 (1.4%) | 0.9 (1.0%) |
| (ii) EI: next instruction interpreted | 1.0 (1.8%) | 0.0 (0.0%) | 0.4 (0.4%) |
| (ii) interrupt dispatched | 0.1 (0.1%) | 0.0 (0.0%) | 0.0 (0.0%) |
| (ii) horizon refusal: block does not fit, interpreted | 0.8 (1.3%) | 0.0 (0.0%) | 0.1 (0.1%) |
| (ii) no block: PC in RAM, interpreted | 1.0 (1.7%) | 1.0 (1.4%) | 1.0 (1.0%) |
| (ii) no block: PC in ROM mid-block, interpreted | 0.6 (1.0%) | 0.0 (0.0%) | 0.0 (0.0%) |

### Table 3: chainable returns (c) by exit class, per frame (share of strictly chainable returns)

| exit class | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| STATIC: constant successor (same bank or bank 0) | 36.1 (70.6%) | 51.5 (72.8%) | 74.9 (81.4%) |
| STATIC, bank-0 code into 0x4000-0x7FFF (link needs a bank test) | 0.6 (1.1%) | 1.5 (2.2%) | 1.7 (1.8%) |
| INSIDE: a block of the same region | 0.0 (0.0%) | 0.0 (0.0%) | 0.0 (0.0%) |
| DYNAMIC: RET / RETI / JP HL / RET cc taken | 14.4 (28.3%) | 17.7 (25.1%) | 15.4 (16.7%) |
| other (resync after a non-final instruction) | 0.0 (0.0%) | 0.0 (0.0%) | 0.0 (0.0%) |
| chainable with a resync flag set at return (ROMX / ALL) | 0.9 / 0.0 | 1.1 / 0.0 | 0.1 / 0.0 |
| region-level rule disagrees with the exact class | 22 returns in total | 47 returns in total | 16 returns in total |
| events_chain returns: inside / static / dynamic | 0.0 / 0.0 / 0.0 | 0.0 / 0.0 / 0.0 | 0.0 / 0.0 / 0.0 |

(SML2 has 8 INSIDE chainable returns over the whole run, all with GB_RESYNC_ALL set: 0.0 per frame.)

### Table 4: last instruction of the exit block, strictly chainable returns (per frame)

`retcc` counts both outcomes (taken = dynamic, not taken = static); Table 5 has the taken ones.

| kind | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| seq | 10.5 | 8.9 | 9.4 |
| jp | 3.1 | 3.1 | 2.6 |
| jr | 0.9 | 1.7 | 9.7 |
| jpcc | 1.3 | 5.1 | 3.1 |
| jrcc | 10.8 | 19.5 | 29.9 |
| call | 6.5 | 12.2 | 18.2 |
| callcc | 1.1 | 0.2 | 0.6 |
| rst | 0.7 | 2.3 | 1.1 |
| ret | 7.1 | 11.0 | 8.8 |
| retcc | 5.6 | 5.6 | 7.7 |
| reti | 3.4 | 1.0 | 0.9 |
| jphl | 0.0 | 0.1 | 0.0 |

### Table 5: one-entry inline cache on dynamic chainable returns (d): hit rate

| cache | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| dynamic chainable returns per frame | 14.4 | 17.7 | 15.4 |
| per region, PC | 98.2% | 89.6% | 88.7% |
| per region, bank:PC | 98.2% | 89.6% | 88.7% |
| per exit site (block), PC | 98.2% | 99.1% | 91.3% |
| per exit site (block), bank:PC | 98.2% | 99.1% | 91.3% |
| all dynamic returns (chainable or not), per site bank:PC | 95.8% | 99.1% | 91.2% |
| ret: returns per frame, per-site bank:PC hit rate | 7.1, 99.7% | 11.0, 98.8% | 8.8, 85.3% |
| retcc: returns per frame, per-site bank:PC hit rate | 3.9, 99.8% | 5.6, 99.8% | 5.6, 99.8% |
| reti: returns per frame, per-site bank:PC hit rate | 3.4, 93.1% | 1.0, 99.9% | 0.9, 98.2% |
| jphl: returns per frame, per-site bank:PC hit rate | 0.0, -% | 0.1, 90.8% | 0.0, 19.5% |

### Table 5b: the busiest dynamic exit sites (strictly chainable returns, whole run)

Site = the exit block (bank:start PC); targets = distinct (bank, PC) targets; hit = per-site one-entry cache, bank:PC.

| SML: site | last insn | targets | returns | share of dynamic | hit |
|---|---:|---:|---:|---:|---:|
| 3:6dfc | ret | 1 | 5289 | 12.2% | 100.0% |
| 3:669a | reti | 1 | 3072 | 7.1% | 100.0% |
| 0:1c37 | retcc | 1 | 2878 | 6.6% | 100.0% |
| 0:0088 | reti | 28 | 2855 | 6.6% | 95.1% |
| 0:0059 | reti | 88 | 2730 | 6.3% | 88.8% |
| 3:6704 | ret | 1 | 2272 | 5.2% | 100.0% |
| 3:6a8d | ret | 1 | 2003 | 4.6% | 100.0% |
| 3:6b1a | retcc | 1 | 1779 | 4.1% | 99.9% |

| Metroid II: site | last insn | targets | returns | share of dynamic | hit |
|---|---:|---:|---:|---:|---:|
| 0:01ca | reti | 2 | 2971 | 5.6% | 99.9% |
| 0:0365 | ret | 1 | 2970 | 5.6% | 100.0% |
| 4:4309 | ret | 1 | 2218 | 4.2% | 100.0% |
| 4:44ba | retcc | 1 | 2218 | 4.2% | 100.0% |
| 4:452f | retcc | 1 | 2218 | 4.2% | 100.0% |
| 4:44fd | retcc | 1 | 2218 | 4.2% | 100.0% |
| 4:46bd | ret | 1 | 1997 | 3.8% | 99.9% |
| 1:56e8 | ret | 1 | 1924 | 3.6% | 99.9% |

| SML2: site | last insn | targets | returns | share of dynamic | hit |
|---|---:|---:|---:|---:|---:|
| 0:1eed | ret | 4 | 3765 | 8.2% | 0.0% |
| 4:58ca | retcc | 1 | 3471 | 7.5% | 100.0% |
| 4:4067 | ret | 2 | 2857 | 6.2% | 99.5% |
| 0:01d6 | reti | 5 | 2766 | 6.0% | 98.2% |
| 0:2099 | ret | 2 | 2707 | 5.9% | 99.8% |
| 0:0305 | ret | 1 | 2707 | 5.9% | 100.0% |
| 4:4ea2 | retcc | 1 | 2417 | 5.2% | 100.0% |
| 4:58c5 | retcc | 1 | 2325 | 5.0% | 100.0% |

### Table 6: links the chainable returns use (whole run)

| links | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| static (exit site, target) pairs taken | 260 | 388 | 420 |
| ... of which carry 90% / 99% of static chain returns | 61 / 119 | 108 / 208 | 89 / 200 |
| dynamic exit sites seen | 84 | 122 | 96 |
| dynamic (exit site, target) pairs taken | 275 | 154 | 123 |
| ... of which carry 90% / 99% of dynamic chain returns | 21 / 58 | 31 / 68 | 35 / 66 |
| dynamic chain returns from sites with 1 / 2 / 3-4 / 5-8 / 9-16 / >16 targets | 83.3% / 0.1% / 0.0% / 0.0% / 0.0% / 16.6% | 90.3% / 7.4% / 2.2% / 0.1% / 0.0% / 0.0% | 72.3% / 13.3% / 8.3% / 6.1% / 0.0% / 0.0% |

Of SML's 16.6% from sites with more than 16 targets, 12.9 points are two RETI sites (0:0059 with 88 targets, 0:0088
with 28; Table 5b) that return wherever the interrupt struck, yet hit 89-95% because the main code mostly waits in
one place.

### Table 7: round trips that links would remove (upper bound: counts only, no cost), per frame (share of region calls)

| links | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| T2: static links (incl. bank-tested) | 36.6 (64.6%) | 53.0 (72.9%) | 76.6 (81.2%) |
| T3: per-site one-entry inline cache hits | 14.2 (25.0%) | 17.6 (24.2%) | 14.0 (14.9%) |
| T2 + T3 | 50.8 (89.6%) | 70.6 (97.0%) | 90.6 (96.1%) |
| region calls still entered from the dispatcher | 5.9 (10.4%) | 2.1 (3.0%) | 3.7 (3.9%) |
| dispatcher loop iterations left | 15.6 | 6.1 | 8.0 |

### Table 8: checks

| check | SML | Metroid II | SML2 |
|---|---:|---:|---:|
| frames | 3000 | 3000 | 3000 |
| region calls = blocks_run | yes | yes | yes |
| chain transitions with cyc or PC changed (must be 0) | 0 | 0 | 0 |
| calls whose region set no probe (must be 0) | 0 | 0 | 0 |

Also checked by 39-census.sh: regenerated C identical to `build/games/GAME/gen`; probes placed = blocks (1,602 /
2,897 / 3,888); 8,000-frame hash lists identical to `build/hir/ref/GAME-compiled.txt`.

## Caveats

- **Counts, not costs.** The census runs on the host (x86, gcc -O2). The dispatcher's decisions depend only on guest
  time and state, which the hash lists prove identical to the reference, so the counts carry over to the P4; the cost
  of a round trip and of a link does not, and is not measured here.
- **One input.** The board bench input: title screen, START, then seeded random keys (`--monkey 77:500`) up to frame
  3,000. Other play (later levels, menus) may shift the shares; the 8,000-frame reference run was used only for the
  hash check.
- **The links assume the dispatcher's checks.** A `chain` transition is one where the dispatcher found nothing to do;
  a link must make the same checks (resync ALL, HALT, STOP, EI pending, IME and IE & IF, horizon of the target) and
  return when one fails, as the guide's T2 pseudocode does. After RETI (IME = 1) the interrupt test matters.
- **Inline-cache model.** One entry, filled on every dynamic return (a first visit and every change of target miss).
  "Per site" is per exit block (the last block that ran), which for a RET/RETI/JP HL/RET cc exit is one instruction.
  A return-address prediction for RET (a shadow stack pushed by CALL) was not measured: the calls inside regions and
  in the interpreter are not visible from region exits.
- **SML executes more RETI exits than interrupts.** RETI exits from regions total 4.0 per frame against 3.0 interrupts
  dispatched per frame, so not every RETI ends an interrupt dispatch; the classification (dynamic) is unaffected.
- **Static includes exits that never chain**: the fall-through after HALT, STOP and EI is a static successor, but those
  exits always go through the dispatcher (they appear under HALT/EI in Table 2, not in Table 3).

## Reproduce

```
bash ttmp/2026/12/04/GBRV-004--*/scripts/39-census.sh            # all three games; or: 39-census.sh "sml" 3000
node ttmp/2026/12/04/GBRV-004--*/scripts/39-census-table.js      # the tables above, from build/census/GAME.json
```
Output: `build/census/GAME.json` (the census line of the bench run), `build/census/GAME/` (regenerated and
instrumented C, objects, binary, metadata, hash list, logs). Diary: `log/04-diary-stage2-transitions.md`.
