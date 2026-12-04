---
Title: 'Diary: vault-report'
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "Diary of the subagent that wrote the GBRV deep-dive project report for the go-go-parc Obsidian vault."
LastUpdated: 2026-12-04T01:43:07.082817248-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: vault-report

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

# Diary: vault-report

## Step 1: Gather the facts and the vault's conventions

I am the subagent (a fork of the main agent, so I share its context) that writes the project report for the
Obsidian vault. Before writing I loaded the two skills the request names, looked at how earlier deep-dive reports in
the vault are named and structured, and re-checked every number I intend to use against files in this repository.

### Prompt Context
**User prompt (verbatim):** "send off a subagent (using this ontext window) to  write a detailed project report for the obsidian vault as a deep dive technical analysis blog post using a textbook writing style (no analogies, see skill).      
 Commit and push the bsidian vault when done (go-go-parc vault)."
**Assistant interpretation:** A fork writes one new `PROJECT REPORT - ... - A Technical Deep Dive` note in
`Projects/2026/12/04/` of the go-go-parc vault, in the textbook style (no analogies), then commits only that note and
pushes the vault.
**Inferred user intent:** A durable, readable record of what GBRV is and what it has shown so far, in the vault the
user keeps such reports in.
**Commit (code):** N/A (no code; the vault commit is recorded in Step 2).

### What I did
- Loaded `obsidian-vault-writing` and `textbook-authoring`.
- Read the frontmatter and section outline of
  `Projects/2026/11/30/PROJECT REPORT - IR Workbench - Consolidation Phase 3 - ... - A Technical Deep Dive.md`
  (frontmatter: title, aliases, tags, type: project, status, created, repo, ticket; numbered `## N.` sections,
  a `> [!summary]` callout after the introduction).
- Verified numbers: `build/games/{sml,metroid2,sml2}/gen/stats.json` (profiled 4,718 / 8,740 / 9,049 instructions,
  found 6,690 / 12,505 / 16,259, blocks 2,604 / 2,921 / 3,786, mean block length 2.57 / 4.28 / 4.29, unknown-bank
  stops 20 / 45 / 47); `log/03-diary-book-survey.md` Step 4 (book discovery 8-42%); the emitted `b00_05de` in
  `build/games/sml/gen/bank00.c` (identical to the listing in the intern guide); `wc -l` of runtime, recompiler and
  generated C (hand-written runtime 1,046 lines, vendored span renderers 670, recompiler 619, generated interpreter
  517, generated games 47,807 / 63,873 / 83,000); firmware C at `fdab5dc` (app_main.c 342, lcd.c 164, kbd.c 115,
  console.c 36).
- Took the bench table (renderer none / words / ref x compiled / interp, 3,000 frames per cell) from the main
  agent's background run in the shared context.

### Why
- The report must not contain numbers that exist only in conversation; each one is traceable to a file or to a
  command output in the shared context.

### What worked
- All counts in the stats files agree with the main diary's Step 4.

### What didn't work
- `grep ... ttmp/2026/12/04/GBRV-001--*/log/03-diary-book-survey.md` from the repository root failed with
  "ugrep: warning: ttmp/2026/12/04/GBRV-001--*/log/03-diary-book-survey.md: No such file or directory" because the
  glob was inside a variable assignment (`T=ttmp/.../GBRV-001--*`) and was never expanded. Running from inside the
  ticket directory worked.

### What I learned
- With `renderer none` every game reports the same frame hash (`ba80e5c5`): nothing is drawn, so the hash only
  describes an empty buffer. Those runs measure time; they do not check correctness.
- The first bench's `none` rows (884.1 vs 887.3 µs/frame for Metroid II) were not a measurement of the null
  renderer: `run` reloads the game, which re-applied `renderer_name`, a pointer into the reused command-line buffer,
  so the renderer silently fell back to `words`. The main agent fixed it (constant names) and re-ran.

### What was tricky to build
- N/A (research step).

### What warrants a second pair of eyes
- The bench measures the span renderer (pixels into the 160x144 shade buffer on core 1), not the SPI transfer to
  the panel (core 0). The report must keep those apart.

### What should be done in the future
- N/A

### Code review instructions
- Compare the report's tables with `build/games/*/gen/stats.json` and the diaries cited.

### Technical details
- Vault: `/home/manuel/code/wesen/go-go-golems/go-go-parc`, remote `ssh://git@github.com/go-go-golems/go-go-parc`;
  unrelated untracked files present before my work: `Research/2026/11/26/.mpl/`, `Research/2026/11/26/check.png`.

## Step 2: Write, fact-check, commit and push the report

I wrote the report as a `PROJECT REPORT - ... - A Technical Deep Dive` note in `Projects/2026/12/04/`, 592 lines in
13 numbered sections, then reread it against the sources and corrected every claim I could not trace to a file or a
command output. Only the new note was committed and pushed; the vault's unrelated untracked files were left alone.

### Prompt Context
**User prompt (verbatim):** see Step 1.
**Assistant interpretation:** Same as Step 1.
**Inferred user intent:** Same as Step 1.
**Commit (code):** vault `dc506f8` — "Add GBRV project report: three Game Boy games recompiled to RV32 on the PicoCalc ESP32-P4"

### What I did
- Wrote `/home/manuel/code/wesen/go-go-golems/go-go-parc/Projects/2026/12/04/PROJECT REPORT - GBRV - Three Game Boy
  Games Recompiled to RV32 on the PicoCalc ESP32-P4 - One Instruction Table, an Event Horizon and Bit-Identical
  Frames - A Technical Deep Dive.md` (frontmatter: title, aliases, tags, type project, created 2026-12-04, repo,
  ticket, revisions; two Mermaid diagrams; tables for discovery, verification, bench and sizes).
- Derived from the bench (all marked "derived" in the note): rendering cost = column minus `none`
  (`words` 479.2-605.5 µs, `ref` 1,780.3-2,028.4 µs), interpreted/compiled CPU ratio (1.50, 0.78, 1.10), and
  instructions per block call = (interpreted-run instructions − instructions interpreted in the compiled run) /
  block calls, from the 6,000-frame compare summaries: SML 1.19, Metroid II 5.60, SML2 4.55.
- `git add -- "<the note>"`, commit, `git push` → `b3f8d60..dc506f8  main -> main`.

### Why
- The per-call figure is exact because the compiled and interpreted runs have identical hashes and cycle counts,
  so they execute the same instruction stream; it explains the SML slowdown better than the static block length.

### What worked
- Push succeeded without a rebase; `git status -sb` shows `main...origin/main` with only the two pre-existing
  untracked paths.

### What didn't work
- My first draft contained claims I could not source; the fact-check removed or rewrote them: "those sites lead to
  most of the game" (removed), "SingleStepTests hardware data" (the suite is not hardware captures; now "suite"),
  "calls it once per frame" for the HRAM DMA routine (now: six distinct HRAM addresses executed), "an earlier project
  saw ghosting" (now: a note in the ds-js-os display driver), data+bss "mostly gb_t and the bounce buffers" (the
  bounce buffers are heap allocations; now: of which the static `gb_t` is 107,776 B), and ranges recomputed
  (`words` 479-606 µs, `ref` 3.3-3.7x `words`, board compiled share 94.5-95.4%).
- Mermaid: edge labels containing `#` and `,` were quoted, and a `;` in a sequence-diagram note was replaced, since
  Mermaid can treat `;` as a statement separator.

### What I learned
- SML executes 559.7 block calls per frame in its 6,000-frame run against 187 for Metroid II, with the fewest
  instructions per call.

### What was tricky to build
- Keeping "rendering" precise: the bench measures the span renderer on core 1, while the LCD's SPI transfer runs on
  core 0 and is not in those numbers.

### What warrants a second pair of eyes
- Section 9.3's statement that per-call fixed cost exceeds interpretation at ~1 instruction is labelled an inference;
  it has not been measured in isolation.
- Section 8.4's keyboard paragraph describes the wedge neutrally; the main diary attributes it to a reset during
  picocalc-os's polling.

### What should be done in the future
- A follow-up report when the LCD work (`lcd mhz`, changed-lines update) and the block-chaining work are measured.

### Code review instructions
- Read the note's sections 4.5, 9.2 and 9.3 against `log/01-diary.md` Steps 4-5 and the bench output.

### Technical details
- Vault commit `dc506f8` on `main` of `ssh://git@github.com/go-go-golems/go-go-parc`, parent `b3f8d60`.
