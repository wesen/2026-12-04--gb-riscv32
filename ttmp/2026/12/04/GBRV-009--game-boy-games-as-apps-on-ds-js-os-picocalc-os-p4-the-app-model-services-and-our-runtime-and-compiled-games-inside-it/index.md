---
Title: 'Game Boy games as apps on ds-js-os (picocalc-os-p4): the app model, services, and our runtime and compiled games inside it'
Ticket: GBRV-009
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
DocType: index
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T17:10:10.925643358-05:00
WhatFor: ""
WhenToUse: ""
---

# Game Boy games as apps on ds-js-os (picocalc-os-p4): the app model, services, and our runtime and compiled games inside it

## Overview

Run our three Game Boy games on ds-js-os (`picocalc-os-p4`, the operating system the PicoCalc shipped with) as tiles
on its launcher. The research is done:

- **Design doc:** [design-doc/01](design-doc/01-game-boy-games-as-apps-on-ds-js-os-app-model-lifecycle-resources-options-and-a-phased-plan.md).
  It covers ds-js-os's app model, its lifecycle (system services cannot be stopped; apps keep running behind the
  launcher), its flash, RAM and core budget, five integration options compared with numbers, the recommendation and a
  phased plan.
- **Diary:** [log/01](log/01-diary-ds-js-os-apps.md).

The recommendation is option (b):
- our runtime (about 70 KB) as firmware C inside ds-js-os, as the Candela gallery is built in;
- the games' ROMs and compiled images as files in `/files`, loaded into PSRAM when a tile opens;
- interpreted first, which is already full speed.

**Next:** the user's decisions (design doc §10) and phase 0 on our own firmware.

## Key Links

- **Related Files**: See frontmatter RelatedFiles field
- **External Sources**: See frontmatter ExternalSources field

## Status

Current status: **active**

## Topics

- gameboy
- riscv
- esp32-p4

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
