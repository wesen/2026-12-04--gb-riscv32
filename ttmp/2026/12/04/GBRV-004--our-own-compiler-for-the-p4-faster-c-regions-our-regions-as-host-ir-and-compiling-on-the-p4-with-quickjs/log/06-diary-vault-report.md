---
Title: 'Diary: vault-report'
Ticket: GBRV-004
Status: active
Topics:
    - gbrv
    - recompiler
    - riscv
    - esp32-p4
    - host-ir
    - compiler
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Diary of the subagent that wrote the second GBRV project report (GBRV-002 to GBRV-005) for the Obsidian vault."
LastUpdated: 2026-12-04T15:46:25.86305049-05:00
WhatFor: "Record how the second vault report was sourced, written and published."
WhenToUse: "When checking where a number in the vault report came from, or continuing the report series."
---

# Diary: vault-report

This diary belongs to the subagent that writes the second project report on GBRV for the Obsidian vault
(`go-go-parc`). It covers GBRV-002 to GBRV-005; the first report (GBRV-001) and its diary are in GBRV-001's
`log/06-diary-vault-report.md`.

## Step 1: Task received; sources read

The main agent passed on the user's request for a second deep-dive report and named the sources. I loaded the two
skills it named (`obsidian-vault-writing`, `textbook-authoring`), found the first report and its dated correction in
the vault, and read the design docs, results sections and diaries of GBRV-002 to GBRV-005, the board logs in
GBRV-004 `various/`, and the book's preface §P.5 and Chapters 13 and 14. GBRV-006 and GBRV-007 exist as
workspaces being written (GBRV-006 has a design draft, GBRV-007 a template).

### Prompt Context
**User prompt (verbatim):** "Then  write a detailed project report for the obsidian vault as a deep dive technical
analysis blog post using a textbook writing style (no analogies, see skill).
 Commit and push the bsidian vault when done (go-go-parc vault)."
**Assistant interpretation:** Write a new vault note, the second part of the GBRV report series (everything after
GBRV-001), in textbook style with pseudocode, tables and diagrams; link the first report without editing it; commit
and push the vault; keep this diary and commit only it in the gb-riscv32 repository.
**Inferred user intent:** A durable, self-contained account of what the project learned after its first day, readable
by an engineer who did not follow the work.
**Commit (code):** N/A

### What I did
- Vault: `Projects/2026/12/04/` holds one GBRV note, "PROJECT REPORT - GBRV - Three Game Boy Games ... A Technical
  Deep Dive.md" (9,143 words, with a dated correction appended). Its frontmatter shape (title, aliases, tags,
  type, status, created, repo, ticket, revisions, board) is the model for the new note.
- Read: GBRV-002 design-doc/01 (all), log/03 Steps 7-9, log/02 Steps 7 and 10; GBRV-003 design-doc/01 §1-§10 and
  §13, `various/validation-table.txt`, log/01 Step 7; GBRV-004 design-doc/01 §1, §4-§8, §13, design-doc/02 (all),
  design-doc/03 §1-§10 and §15, log/01 Steps 2-14, log/02 Steps 7-9 and 15; GBRV-005 design-doc/01 §1-§9 and §13,
  log/01 Step 2; book `00-preface.md` §P.5, `13-machine.md` §13.2, §13.4, §13.6, `14-sound.md` §14.2, §14.6.

### Why
- The brief asks for every number to come from these files, not from the brief.

### What worked
- Every result the brief lists has a source with exact numbers.

### What didn't work
- N/A

### What I learned
- The book's §13.2 region table in the v4 import (18.67 / 13.62 / 9.90 / 10.17 for `snake`) differs slightly from
  the v3 numbers quoted in GBRV-002's guide §3.5 (19.14 / 13.78 / 9.91 / 10.17); the report quotes the chapter as it
  is now and says so.
- The user's confirmation that the sound works by ear is not yet written in any ticket file; the report takes it
  from the main agent's brief and attributes it there.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- N/A

## Step 2: The report written, checked, committed and pushed to the vault

I wrote the note in four parts in the scratchpad (sections 1-2, 3-4, 5-6, 7-10), checked every number against its
source while writing, assembled it and copied it into the vault next to the first report. The first report is
unchanged; the new note links it from its frontmatter, its opening paragraph and its sources. The vault commit holds
only the new note and is pushed.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Write, publish and record the report.
**Inferred user intent:** see Step 1
**Commit (code):** vault 335040e — "GBRV report, part 2: regions, a calibrated P4 cycle model, our own compiler and
sound (GBRV-002 to GBRV-005)"

### What I did
- Note: `Projects/2026/12/04/PROJECT REPORT - GBRV - Part 2 - Regions, a Calibrated Cycle Model, Our Own Compiler and
  Sound on the ESP32-P4 - Structure Before Backend, Measured on the Target - A Technical Deep Dive.md`, 16,931 words
  by `wc -w` (tables and code blocks included). Ten sections: the state after part 1 and the engine vocabulary;
  regions and device fast paths; Phase B; the cycle model; Track A; Stages 0-3; sound; verification; lessons, the
  book's chapters used and departed from, next steps; sources.
- Checks on the assembled file: the wikilink resolves to the first report's file; 15 fenced blocks, balanced; every
  table row has its header's column count; the frontmatter parses as YAML.
- Vault: `git add` of the note only (the untracked `Research/2026/11/26/.mpl/` and `check.png` left alone),
  `git commit`, `git push`: `e279035..335040e  main -> main`.

### Why
- The vault skill's append-only rule: the first report and its correction stay as written.

### What worked
- Commit and push on the first attempt.

### What didn't work
- My first drafts had four numeric slips that the source check caught before publishing: "about 7%" for the cap-1
  to cap-32 host gain (the table gives 6-7%); "1.6-5.3 times" for flash against PSRAM (2.0-3.7 at the same 128 KB L2);
  the book's backend at "0.80-1.27x clang" (0.91-1.27 without a profile, 0.80-1.16 with one); "35 bank switches per
  frame" for SML2 (35 interpreted continuations per frame).

### What I learned
- GBRV-006, GBRV-007 and GBRV-008 gained design documents while I wrote (GBRV-007 was a template at first). The
  next-steps section was rewritten from their current drafts and says that they were in progress.

### What was tricky to build
- Keeping game code out of the note: the generated region listing in GBRV-002's guide contains a few SM83
  instructions of SML at their addresses, so the note shows the region's shape with placeholder addresses instead.
  The OAM DMA routine is described as the sequence the Pan Docs document, without addresses or bytes.
- Comparisons across firmware generations: the arc table in §9.1 says that each row is a different firmware, and the
  sections compare within one firmware wherever a claim depends on it (e.g. Stage 2 against gcc with the sound unit).

### What warrants a second pair of eyes
- The user's confirmation that sound works by ear is attributed to the user in §7.5; no ticket file records it yet.
- The note is long (about 1.85 times the first report). It covers four tickets; a reader who wants less can read the
  summary callout, §9 and the key-point lists at the end of each section.

### What should be done in the future
- A third report when GBRV-006 to GBRV-008 have results; it should link both earlier notes.

### Code review instructions
- Read the note's summary callout and §9.1, then spot-check numbers against the sources listed in its §10.

### Technical details
- Scratch parts: `/tmp/claude-1000/s/143966256292/scratchpad/report/part{1,2,3,4}.md` (not kept in any repository).
