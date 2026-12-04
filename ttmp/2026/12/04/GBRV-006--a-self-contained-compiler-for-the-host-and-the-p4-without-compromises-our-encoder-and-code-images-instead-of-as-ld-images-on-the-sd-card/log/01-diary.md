---
Title: Diary
Ticket: GBRV-006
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
LastUpdated: 2026-12-04T15:44:47.012623202-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Ticket and design doc: a self-contained compiler for the host and the P4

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
**Assistant interpretation:** Write a docmgr ticket with a short design doc for a compiler that needs no outside assembler or linker on the host or the P4, without performance compromises.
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
