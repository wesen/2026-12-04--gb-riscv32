---
Title: 'Our own compiler for the P4: faster C regions, our regions as Host IR, and compiling on the P4 with QuickJS'
Ticket: GBRV-004
Status: active
Topics:
    - gbrv
    - recompiler
    - riscv
    - esp32-p4
    - host-ir
    - compiler
DocType: index
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T05:59:21.787085761-05:00
WhatFor: ""
WhenToUse: ""
---

# Our own compiler for the P4: faster C regions, our regions as Host IR, and compiling on the P4 with QuickJS

## Overview

Two tracks after GBRV-002 Phase B (SML on the board, CPU only, µs per frame: our C regions + gcc 207.2; the book's
Host IR + toC + gcc 335.0; + the book's backend 414.6; interpreter 611.3):

- **Track A — faster C regions**: the measured causes of interpretation (bank switches stop bank-0 blocks: SML2 14% of
  host CPU-only instructions), a one-load per-block check, the OAM DMA routine in one step, compact regions, more
  block entries, hot code in internal RAM (board experiment). Cross-region flag liveness: verified not worth doing.
- **Track B — our own compiler**: Stage 0 our region structure as Host IR through toC/gcc (expect = C), Stage 1 through
  the book's backend, Stage 2 pinned registers and chaining (tested first in C), Stage 3 compiling on the P4 under
  QuickJS (works per region on the host, byte-identical to node; 1-4 min per region estimated on the P4; our PMP
  settings forbid executing heap memory).

Status: design doc written and uploaded; implementation next (Track A by the main agent). Board steps wait for GBRV-003.

- Design doc (intern guide): [design-doc/01-intern-guide-faster-c-regions-our-regions-as-host-ir-and-a-compiler-on-the-p4.md](./design-doc/01-intern-guide-faster-c-regions-our-regions-as-host-ir-and-a-compiler-on-the-p4.md)
- Diaries: [log/01-diary.md](./log/01-diary.md) (main), [log/02-diary-design.md](./log/02-diary-design.md),
  [log/03-diary-quickjs-feasibility.md](./log/03-diary-quickjs-feasibility.md)

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active**

## Topics

- gbrv
- recompiler
- riscv
- esp32-p4
- host-ir
- compiler

## Tasks

See [tasks.md](./tasks.md) for the current task list.

## Changelog

See [changelog.md](./changelog.md) for recent changes and decisions.

## Structure

- design/ - Architecture and design documents
- reference/ - Prompt packs, API contracts, context summaries
- playbooks/ - Command sequences and test procedures
- scripts/ - Temporary code and tooling
- various/ - Working notes and research
- archive/ - Deprecated or reference-only artifacts
