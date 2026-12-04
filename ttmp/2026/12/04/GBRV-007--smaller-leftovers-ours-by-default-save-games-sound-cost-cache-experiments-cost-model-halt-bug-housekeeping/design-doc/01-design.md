---
Title: Design
Ticket: GBRV-007
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The smaller open items after GBRV-002..005, each with evidence, a plan, an acceptance test and an estimate: ours as the default engine, save games on the SD card, cache experiments, pinned guest registers, the interpreter slowdown, cost model v2, the HALT bug, the miss loop, interrupt-return entries, the PPU timing convention, housekeeping. Sound cost has its own ticket, GBRV-008."
LastUpdated: 2026-12-04T15:44:47.113507159-05:00
WhatFor: "Picking up any of the smaller open items"
WhenToUse: "Before working on one of the items; to see what is still open"
---

# Design: the smaller leftovers

Each item below says what it is, the evidence, the plan, how to accept it and a rough estimate. They are independent;
the order is a suggestion (value against effort). The cost of sound has its own ticket, **GBRV-008**, and the
self-contained compiler is **GBRV-006**. Both are referenced, not repeated, here.

Every change to the runtime or the compilers passes the usual gate: `make cpu-test`; `tools/recompile-game.sh GAME`
(lockstep 0, compiled = interpreted over 8,000 frames); GBRV-002 `scripts/19-hash-lists.sh check build/hir/ref`; and,
for engines on the board, GBRV-002 `scripts/24-board-hash-list.py` against the host lists.

## 1. `ours` as the default engine (decided by the user)

- **Evidence.** Stage 2 (GBRV-004 design-doc/02) beats gcc on the board by 4.6-7.7% on all three games, with identical
  hash lists: SML 187.9 against 202.6 µs per frame with sound off.
- **Plan.**
  - Make Stage 2's options (`--chain --enter --ra '{"shrinkWrap":false}'`) the defaults of `hir/ours/build.js`.
  - Build the three-game firmware with `ours` for every game (Stage 2's `fw-3g` script: 7.1 MB of 8).
  - Start `app_main.c` on `engine ours`, falling back to gcc for a game without an `ours` program.
  - Show the engine in the status bar as today.
  - GBRV-006 later replaces the linked engine with images from the SD card.
- **Acceptance.** Gate; board hash lists for all three games on `ours`; bench shows the Stage 2 numbers.
- **Estimate.** Half a day.

## 2. Save games on the SD card

- **Evidence.** Metroid II and SML2 are MBC1+RAM+BATTERY cartridges with 8 KB of save RAM each (ROM header bytes 0x147
  and 0x149); SML has none. The runtime keeps cartridge RAM in memory only, so every power cycle loses the saves.
  `gb_t.eram_dirty` today means "enabled" (GBRV-002's MBC fast path maps enabled cartridge RAM for writes), so it cannot
  tell us that the RAM changed.
- **Plan.**
  - Path `/gbrv/<rom-crc>/save.sav` on the SD card: the same card and directory as GBRV-006's code images. The user
    chose the SD card for compiled code; the same is proposed for saves.
  - Load at game start; if the file is missing, keep RAM as it is now.
  - Writes bypass the slow path, so detect changes by content, not per write. When a game disables cartridge RAM (the
    MBC1 RAM-enable register, which games write after saving), and at most every few seconds otherwise, compute a CRC of
    the 8 KB; if it differs from the last saved one, hand a copy to core 0.
  - Core 0 writes a temporary file and renames it over the old one, so a power cut leaves either the old or the new
    save.
  - Console commands `save`, `save status`.
- **Acceptance.**
  - A host test: a scripted save in each game, then a restart that loads it, with frames identical to an uninterrupted
    run from that point.
  - On the board: save, power-cycle, the save is there.
  - The CRC check costs less than 1 µs per frame on average.
- **Estimate.** 1-1.5 days (needs the SD card driver, shared with GBRV-006).

## 3. The cache experiments (GBRV-004 A4 part 2 and A6)

- **Evidence.**
  - Hot code covering 99% of training executions: SML 201 KB, Metroid II 282 KB, SML2 362 KB, against a 256 KB L2
    (GBRV-004 design-doc/01 §13.1).
  - With the L2 at 128 KB, SML ran 25% slower (208.1 to 261.4 µs, GBRV-003 §13).
  - The region sizes overstate what is cached: only executed 64-byte lines occupy the cache.
  - Internal RAM: about 96 KB usable, at half the CPU clock.
- **Plan.**
  1. Measure first: L2 instruction misses per frame for each game from the `#PERF` line (`l2i_m`) over the bench's
     3,000 frames, and the cost model's I-miss attribution.
  2. Only if SML2's L2 instruction misses are a real share: put never-executed blocks in a separate cold section, and
     order regions hottest first. This is cheap with GBRV-006's own image layout.
  3. Hot code in internal RAM only if (2) leaves misses.
- **Estimates of the gain** (not measured): SML 0-2%, Metroid II 2-5%, SML2 5-15%.
- **Acceptance.** The measurement, then the board bench before and after.
- **Estimate.** Half a day for the measurement; 1 day per experiment.

## 4. Guest registers pinned across regions (Stage 2 leftover)

- **Evidence.** GBRV-004 design-doc/02: the remaining region entry and exit loads and stores, up to about 7 µs per SML
  frame by the cost model. Not built because it needs a fork of the book's register allocator (pre-coloured registers
  across calls into chained regions).
- **Plan.** Fork `lib/hir/rv32/regalloc.js` into `hir/rv32/`. Reserve s-registers for A, the flags and HL across the
  chained-region calling convention. Predict with the cost model first.
- **Acceptance.** Gate, opcode differential test, board bench against Stage 2.
- **Estimate.** 2-3 days.

## 5. The interpreter after Track A

- **Evidence.** Interpreter-only runs are 1% dearer on the host (SML 126,125 to 127,444 host instructions per frame)
  and about 2% on the board (630.8 to 643.4 µs), after moving A3's DMA step out of line (GBRV-004 log/01 Steps 9-10).
  The interpreter still runs 3-5% of compiled mode's cycles.
- **Plan.** Cost model attribution of `gb_interp_run` before and after Track A. Candidates: the HRAM check at every
  entry, code layout, `gb_resync_all`'s extra store.
- **Acceptance.** Back within 0.5% of the pre-Track A cost, or the reason recorded.
- **Estimate.** Half a day.

## 6. Cost model p4-v2 (GBRV-003 leftovers)

- **Evidence.**
  - The model reads 8-9% low since sound: new code it was not calibrated with.
  - It is 8-29% optimistic for the L2 128 KB and flash-XIP builds.
  - Its validation runs V4-V7 (region caps, device fast paths) were never run.
- **Plan.**
  - Add the sound unit's kernels to the calibration.
  - Add a set-conflict L2 kernel and core 0's L2 traffic (the LCD task).
  - Refit as p4-v2; rerun the L2 128 KB and flash validation; run V4-V7.
- **Acceptance.** Within 8% on all builds, or the remaining misfit explained.
- **Estimate.** 2 days.

## 7. The HALT bug

- **Evidence.** On the DMG, `HALT` with IME = 0 while an interrupt is already pending does not halt, and the byte after
  `HALT` is read twice: the PC fails to increment once. The runtime has no such case (no match for it in `runtime/`);
  the book's machine has one (its state's `HBUG` field).
- **Plan.**
  - Implement it in the instruction table (`recomp/sm83.js`), so the interpreter and the compiled blocks both get it.
    `HALT` already ends blocks, and the next instruction runs in the interpreter.
  - Check against the book's spec (`make cpu-test` covers the opcode) and a public HALT-bug test ROM run on the host
    (untrusted input: run it in our emulator only).
- **Acceptance.** The test ROM's result; gate; hash lists unchanged for our three games, or the change explained.
- **Estimate.** Half a day.

## 8. Dispatcher misses fed back into the profiles (GBRV-004 A8)

- **Evidence.** The firmware keeps miss bits (`misses [clear]`), and `recomp/discover.js` reads `M` lines as leaders,
  but nothing collects them. In recorded runs discovery missed nothing (`rom_not_in_any_block` = 0), so this is a
  safety net for play the training never saw.
- **Plan.** `tools/gbrv.py misses GAME` writes the board's misses to `build/games/GAME/prof/board-misses.txt`;
  `recompile-game.sh` already reads every profile there.
- **Acceptance.** A board session with a miss, recompiled, the miss gone.
- **Estimate.** Half a day.

## 9. Entries at interrupt returns (GBRV-004 A5 part 2)

- **Evidence.** SML spends 0.31% of host instructions interpreting the rest of a block after `RETI` returns into its
  middle (GBRV-004 design-doc/01 §5.1).
- **Plan.**
  - The profiler records return points (`R bank pc n`).
  - The recompiler gives the hottest a secondary entry in the region switch, with a table entry for the rest of the
    block's `maxcyc`.
- **Acceptance.** The coverage script (GBRV-004 scripts 03-04) shows the cause near zero; gate.
- **Estimate.** 1 day. Lowest value here.

## 10. The PPU timing convention

- **Evidence.** Our PPU applies a mode change when time reaches the change point; the book's applies it once time is
  past it (one M-cycle later). The book also ticks TIMA once more on a DIV write. Our three games do not care (hash
  lists match the book's FullMachine where compared). The user has not decided which is right.
- **Plan.**
  - Run public PPU and timer timing test ROMs on the host in both conventions (a build switch).
  - Keep the one the tests confirm.
  - Report to the user before changing the default, because it changes the hash lists.
- **Acceptance.** The tests' results, recorded; the user's decision.
- **Estimate.** 1 day.

## 11. Housekeeping

- **Worktrees.** Remove the four merged worktrees under `.claude/worktrees/` (track-a and three agent worktrees). Their
  branches stay, and all their commits are in main.
- **Diary numbering.** GBRV-004 has two `log/04-*` files (Stage 2's helper and Stage 3, written in separate
  worktrees). Renumber one in a commit that updates the references.
- **docmgr.** Add the topics `gbrv`, `recompiler`, `host-ir`, `compiler` and `sound` to the vocabulary, so that
  `docmgr doctor` is quiet.
- **Estimate.** An hour.
