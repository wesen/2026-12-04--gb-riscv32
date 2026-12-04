---
Title: Diary
Ticket: GBRV-007
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T15:44:47.235209213-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Ticket and design doc: the smaller leftovers

Short form. Created this ticket and its design doc (design-doc/01-design.md) at the user's request; no code yet.

### Prompt Context
**User prompt (verbatim):** "ok write two docmgr ticket with a short design doc about what to build forR:
- self contained (host and P4) compiler, without compromises
- smaller left over tasks.

Then  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a
textbook writing style (no analogies, see skill).
 Commit and push the bsidian vault when done (go-go-parc vault)."
Then, mid-turn, the user pasted an analysis of the cost of sound (in this ticket's GBRV-008 design doc §1-§4, as the
basis of that doc) and wrote: "Create a nother docmgr ticket for that too. then actually start working on the sound
one, since that's the most inreresting one."
Earlier decisions quoted in these docs: "sound works. ours default. yes write chip-compiled code to sd-card actually.
write up a detailed doc for the smaller leftovers."
**Assistant interpretation:** Write a docmgr ticket with a design doc that details each smaller open item (the user earlier asked for a detailed doc for them).
**Inferred user intent:** A planned, reviewable next phase; then the sound cost work.
**Commit (code):** see the commit after this entry ("GBRV-006/007/008: tickets and design docs ...")

### Evidence and commits
- docmgr ticket create-ticket / doc add; the design doc's facts were checked in the code (GBRV-008: GB_APU_STAGE
  defaults to 4; bench runs call sound_play(..., wait = 0); GBRV-007: ROM header bytes 0x147/0x149 give MBC1+RAM+BATTERY
  and 8 KB for Metroid II and SML2, MBC1 without RAM for SML).
- The vault report was delegated to a subagent (its diary in GBRV-004).

### Noteworthy decisions or failures
- The cost of sound was moved out of GBRV-007 into GBRV-008 when the user asked for its own ticket.

### Remaining requirements and next action
- GBRV-008 phase 1: attribution (host callgrind, cost model, board modes).

## Step 2: Three subagents launched: the encoder (GBRV-006), the cache measurement (item 3), ds-js-os apps (GBRV-009)

Short form. The user picked the encoder and the cache measurement from my list of next steps, and added a study of
running the games on ds-js-os. I created ticket GBRV-009 (307d65a) and launched three subagents in their own worktrees.
Each keeps its own diary: GBRV-006 log/02 "encoder", GBRV-007 log/02 "cache" and GBRV-009 "ds-js-os apps".

### Evidence and commits
- **User prompt (verbatim):** "ok do [3. Runs in parallel, PC only: the encoder for the self-contained compiler (GBRV-006
  phase 1) ... 4. One cheap measurement (half a day on the board): L2 instruction misses per frame for each game ...]
  and then a third subagent which examines how to run gameboy games on dj-js-os. showing them as apps on the main
  screen. I don't even know if you acn stop / start services when they are not open in the UI. Create a docmgr ticket
  and design doc and upload to remarkable when done"
- GBRV-009 created: 307d65a.

### Noteworthy decisions or failures
- The cache measurement agent was warned that converting misses into time needs the per-miss cost. Phase 1's
  counters (SML2: 811 L2 I-misses and 97,395 cycles a frame) make 100 cycles a miss impossible. It also got an
  upper-bound experiment: the L2 at 512 KB, if internal RAM allows.
- The ds-js-os study is read-only on that repository and does not use the board.

### Remaining requirements and next action
- Review and merge each branch when it reports.

## Step 3: Item 3 merged — L2 instruction misses matter only for SML2 on `ours`

Short form. The cache subagent (log/02-diary-cache.md; design doc §3.1) measured both engines, isolated and realistic,
at L2 sizes 128, 256 and 512 KB, and read the cost model's view. I merged its branch.

### Evidence and commits
- Subagent commits 92f8187, c15f658; merged without conflicts. After the merge: `make cpu-test` PASS; main's firmware
  builds (0x3bb630 bytes). Its firmware changes:
  - `cal_perf_clear()` before every `run` and calibration kernel;
  - two measurement-only variants behind `GBRV_G_PSRAM` (G and the LCD's buffers for the L2 512 KB build) and
    `GBRV_CAL_IRAM`.
  - The default LCD chunk is unchanged (16 rows, 20,480 bytes).
- Its findings:
  - The counters count stall cycles (one PSRAM line about 152 cycles) and saturate at 2^32.
  - Removing every L2 instruction miss would gain at most 1.0-2.6% isolated (SML2 on `ours`: 5.5%).
  - L2 at 512 KB: 1.5-3.7% faster isolated, 6.1% for SML2 on `ours`; it boots only with G in PSRAM and smaller LCD
    buffers, leaving 55 KB of internal heap instead of 161 KB.
  - L2 at 128 KB: 19-62% slower.
  - A6 (hot code in internal RAM): internal RAM serves an L1 miss no faster than the L2 (12.15 cycles); an estimated
    6-12 µs (2.4-4.8%) for SML2 on `ours`, at most 1.9% elsewhere.
  - A4 part 2: never-executed code is never fetched; little to gain.

### Noteworthy decisions or failures
- My GBRV-008 §8 had read the counters as miss counts; corrected there with an attributed note (the conclusion stands).

### Remaining requirements and next action
- The user's decision: L2 512 KB (6.1% for SML2 on `ours`, costs 106 KB of internal heap) and/or A6 for SML2 on `ours`.
