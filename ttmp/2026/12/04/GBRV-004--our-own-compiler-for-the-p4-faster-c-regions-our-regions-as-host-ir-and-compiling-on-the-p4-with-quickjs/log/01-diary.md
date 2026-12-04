---
Title: Diary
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
Summary: ""
LastUpdated: 2026-12-04T05:59:21.885868877-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

<!-- Log entries in reverse chronological order (newest first) -->

## 2026-12-04 - Entry Title

<!-- Log entry content -->

## 2026-12-04 - Entry Title

<!-- Previous log entry -->

## Step 1: Ticket created; design doc delegated, then two implementation tracks

After Phase B step 5 (GBRV-002 diary Step 8: our C regions through gcc 207.2 µs, the book's Host IR through gcc 335.0,
through the book's backend 414.6, interpreter 611.3 per SML frame on the board), the user asked what it would take to
emit our regions into an IR and compile them with our own compiler, and whether that would beat our C path. My answer:
not automatically, because Stage 0 should equal 207 µs and the book's backend lost 24% to gcc. The possible gains are a
custom calling convention between regions and guaranteed chaining, plus cheaper C-side items (coverage, per-block
checks, hot code in internal RAM). The user chose to do the recommendations and to build a compiler that runs on the
P4 regardless. I created this ticket and delegated the intern guide (both tracks) to a subagent working in a git
worktree, so that the GBRV-003 cost-model agent's builds in the main tree are not disturbed.

### Prompt Context
**User prompt (verbatim):**
- "what would it take for our C regions + gcc to target a different IR than C, and then use our own compiler (reusing
  or not stuff from the book or from @../2026-11-24--compiler-workbench/ )"
- "wouold the result be more performant than even our current regions -> C part? What is inefficient in the book
  version that woud be tackled by this version?"
- "for compiing on the P4, it has quickjs on the p4, it's worth a try (ultimately) / so yes, do the recommendations. I
  do want a P4 compiler just for the sake of it anyway."
- "Create a new docmgr ticket with design doc, Create  a detailed analysis / design / implementation guide that is for
  a new intern, explaining all the parts of the system needed to understand what it is, with prose paragraphs and
  bullet point sand pseudocode and diagrams and api references and file references. It should be very clear and
  technical. Store in the ticket and the nupload to remarkable.
   then implement"
**Assistant interpretation:** One ticket, two tracks: (A) faster C regions (coverage, per-block checks, hot regions
in internal RAM, compact regions); (B) our region structure emitted as Host IR, compiled by the book's backend, then a
compiler running on the P4 under QuickJS. Design doc first, uploaded to reMarkable, then implementation.
**Inferred user intent:** Speed where it is cheap, and an own on-device compiler as a research goal.
**Commit (code):** see the commit after this entry ("GBRV-004: ticket ...")

### What I did
- `docmgr ticket create-ticket --ticket GBRV-004 ...`; `docmgr doc add --ticket GBRV-004 --doc-type log --title Diary`.
- Read the compiler workbench (`../2026-11-24--compiler-workbench`): a checked-compilation framework in TypeScript;
  its Typed -> RV32 backend (`src/typed/backend/`: select, coalesce, regalloc, frequency, layout, encode) produces
  images for its own emulator and loader (`run.ts`: `{ image, entries, relocations: [], imports: [] }`); the value
  operations in `src/typed/model.ts` include `load`, `load16u`, `call`; I found no indirect call and no RVC.
- Found ds-js-os (QuickJS on the P4) at `/home/manuel/code/wesen/2026-10-20--ds-js-os` (`firmware/port/esp32p4/`).

### Why
- Isolation: GBRV-003's agent compiles `runtime/` and the generated SML code from the main tree and owns the board.

### What worked
- N/A (setup)

### What didn't work
- N/A

### What I learned
- Of the book version's costs, the glue's (copies, `after()`, empty calls) and the `st` array go away with our
  structure; the backend's 24% does not.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Two claims to verify in the design work: cross-region flag liveness is limited because interrupt handlers can
  `PUSH AF`; the ~30 µs (15%) cost of the 5.6% interpreted M-cycles is my estimate, not a measurement.

### What should be done in the future
- After the design doc: track A by me, track B by the subagent; board time after GBRV-003 releases the board.

### Code review instructions
- N/A

### Technical details
- N/A
