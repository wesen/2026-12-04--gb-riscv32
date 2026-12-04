---
Title: 'P4 cycle cost model: a calibrated, cache-aware cost function for the book''s RV32 interpreter'
Ticket: GBRV-003
Status: active
Topics:
    - esp32-p4
    - riscv
    - performance-model
    - gameboy
DocType: index
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://costmodel/params/p4-v1.json
      Note: calibrated parameters with provenance
    - Path: repo://costmodel/rv32p4.js
      Note: the P4 cycle model's executor
    - Path: repo://firmware/main/calibrate_k.S
      Note: calibration kernels
ExternalSources: []
Summary: A deterministic, calibrated cycle model of the ESP32-P4 HP core (pipeline, branch prediction, L1/L2 caches, backing memories) that runs the firmware's own RV32 object code, as a second cost unit next to the book's instruction count.
LastUpdated: 2026-12-04T05:47:14.173285158-05:00
WhatFor: ""
WhenToUse: ""
---

# P4 cycle cost model: a calibrated, cache-aware cost function for the book's RV32 interpreter

## Overview

The book's cost unit (RV32 instructions retired, counted by its interpreter) misjudged speed on the ESP32-P4 several
times (GBRV-002: backend vs gcc, program structure, flash vs PSRAM, region caps). This ticket designs, builds,
calibrates and validates a cycle model of the P4 that runs the firmware's own ELF: modelled cycles instead of
retired instructions, calibrated on the chip with micro-benchmarks only and validated against board measurements
without refitting.

- Design doc: [design-doc/01-design-a-calibrated-p4-cycle-model-for-rv32-code-intern-guide.md](./design-doc/01-design-a-calibrated-p4-cycle-model-for-rv32-code-intern-guide.md)
- Diary: [log/01-diary-cost-model.md](./log/01-diary-cost-model.md)
- Code: `costmodel/` (the model), `firmware/main/calibrate.c` (the `cal` console command)

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active**

## Topics

- esp32-p4
- riscv
- performance-model
- gameboy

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
