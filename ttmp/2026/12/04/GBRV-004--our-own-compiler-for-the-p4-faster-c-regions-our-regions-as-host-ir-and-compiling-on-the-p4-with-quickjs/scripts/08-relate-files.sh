#!/bin/bash
# 08-relate-files.sh — relate the key files to GBRV-004's design doc (docmgr doc relate). Run once; reruns update notes.
set -euo pipefail
cd "$(dirname "$0")/../../../../../.."
T=ttmp/2026/12/04/GBRV-004--our-own-compiler-for-the-p4-faster-c-regions-our-regions-as-host-ir-and-compiling-on-the-p4-with-quickjs
DOC=$T/design-doc/01-intern-guide-faster-c-regions-our-regions-as-host-ir-and-a-compiler-on-the-p4.md
docmgr doc relate --doc "$DOC" \
  --file-note "runtime/gb_run.c:the dispatcher; Track A changes its resync handling, Stage 0 keeps it" \
  --file-note "runtime/gb.h:gb_t, resync/horizon contract, page tables; A1 resync bits, Stage 0 fixed-width prefix and rpage/wpage" \
  --file-note "runtime/gb_core.c:slow paths and resync sites (mbc_write, io_write, IE); A1/A2 change them" \
  --file-note "runtime/gb_interp.c:interpreter and OAM DMA wait-loop shortcut; A3 extends it" \
  --file-note "recomp/emit.js:emitRegion, L-check, post-write resync checks; A1/A2/A4 change the emitted checks" \
  --file-note "recomp/regions.js:groupsOf and successorsOf; A4 keeps zero-heat blocks out of hot regions" \
  --file-note "recomp/discover.js:discovery and blocks; A5 adds a leader after the instruction following EI" \
  --file-note "host/main.c:profiler (I/L/H/F lines, on_irq_prof); Stage 0 static ROM buffer" \
  --file-note "firmware/main/app_main.c:engine gcc|book|bookc and apply_mode; Track B adds oursc/ours" \
  --file-note "hir/module.js:Phase B module (the book's structure); Stage 0 replaces its structure with ours" \
  --file-note "hir/gbx.c:Phase B glue (per-slice copies, after()); the structure costs of section 4.1" \
  --file-note "hir/asm.js:Phase B RV32 printer; Stage 1 reuses it with a host-function map" \
  --file-note "imports/one-machine-many-targets/book/lib/sem/specialize.js:the specializer that gives Stage 0 its semantics" \
  --file-note "imports/one-machine-many-targets/book/lib/hir/sem.js:sem to Host IR lowering, forked as hir/ours/sem.js" \
  --file-note "imports/one-machine-many-targets/book/lib/hir/rv32/regalloc.js:the book's allocator (Stage 1/2; Stage 3 needs bit-set liveness)" \
  --file-note "$T/scripts/02-coverage-run.c:instrumented dispatcher copy: interpreted cycles per cause (section 5.1)" \
  --file-note "$T/scripts/04-coverage-cost.sh:host instructions per cause (callgrind)" \
  --file-note "$T/scripts/05-flags-at-interrupts.js:flags at interrupt handler entries (A7 verdict)" \
  --file-note "$T/scripts/06-region-heat-size.sh:RV32 region sizes against training heat (A4, A6)" \
  --file-note "$T/scripts/14-node-vs-qjs.sh:the compile path under host QuickJS against node (Stage 3 guard)"
