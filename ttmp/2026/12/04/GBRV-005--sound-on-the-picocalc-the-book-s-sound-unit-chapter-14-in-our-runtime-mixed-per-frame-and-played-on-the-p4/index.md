---
Title: 'Sound on the PicoCalc: the book''s sound unit (Chapter 14) in our runtime, mixed per frame and played on the P4'
Ticket: GBRV-005
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - sound
DocType: index
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The book's DMG sound unit (Chapter 14) in our runtime for every engine, and played on the PicoCalc from the P4 (I2S0 PDM on GPIO23/22, 32,768 Hz)."
LastUpdated: 2026-12-04T12:19:16.053913476-05:00
WhatFor: ""
WhenToUse: ""
---

# Sound on the PicoCalc: the book's sound unit (Chapter 14) in our runtime, mixed per frame and played on the P4

## Overview

Our runtime made no sound. This ticket forks the book's C sound unit (`lib/apu/apu.c`) into `runtime/gb_apu.c`,
calls it from `io_read`/`io_write` (so every engine has it), and plays its 32,768 samples a second on the PicoCalc
through I2S0 in PDM mode on GPIO23 (left) and GPIO22 (right), paced by the audio clock.

- Design and results: `design-doc/01-intern-guide-the-book-s-sound-unit-in-our-runtime-and-on-the-picocalc-s-speakers.md`
  (reMarkable `/ai/2026/12/04/GBRV-005`).
- Diaries: `log/01-diary.md` (main agent), `log/02-diary-sound.md` (the sound subagent).
- Status: implemented and verified on the host and the board (samples identical to the book's JS unit, frame hashes
  unchanged, board = host); waiting for the user to listen.

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active**

## Topics

- gameboy
- riscv
- esp32-p4
- sound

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
