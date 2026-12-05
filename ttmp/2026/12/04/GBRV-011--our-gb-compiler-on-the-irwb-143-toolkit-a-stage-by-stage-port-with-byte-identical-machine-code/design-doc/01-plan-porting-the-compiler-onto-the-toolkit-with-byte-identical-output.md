---
Title: 'Plan: porting the compiler onto the toolkit with byte-identical output'
Ticket: GBRV-011
Status: active
Topics:
    - compiler
    - hir
    - toolkit
DocType: design-doc
Intent: long-term
Owners: []
RelatedFiles:
    - Path: hir/tk/hir.js
      Note: the book's Host IR as a toolkit IR; fromBook / toBook
    - Path: hir/tk/passes.js
      Note: the ported passes
    - Path: hir/p4/compile.js
      Note: compileRegion, the pipeline being ported
    - Path: imports/irwb-toolkit/SOURCE
      Note: which toolkit commit is vendored
ExternalSources: []
Summary: "Can gb-riscv32's SM83-to-RV32 compiler run on the IRWB-143 toolkit and produce the same machine code? The plan, the oracle, and the status pass by pass."
LastUpdated: 2026-12-04T21:38:23.615529008-05:00
WhatFor: "Porting the compiler stage by stage, and knowing at each step that nothing changed"
WhenToUse: "Before porting a pass or a stage; to read where the port stands"
---

# Plan: porting the compiler onto the toolkit with byte-identical output

## 1. The question and the short answer

The user asked: "can we rewrite our GB compiler to use that framework and reach the exact same results?" The framework is
the IRWB-143 toolkit (compiler-workbench, PR #3). It provides:

- IRs defined with `tk.ir().op(...)`;
- values that change only through a few recorded mutations;
- passes and combinators;
- a standard library of graph and dataflow algorithms;
- provenance.

**Yes, and it can be proven rather than just hoped for.** The compiler is a pipeline of stages over one IR, the book's
Host IR ("HIR"). Each stage can be replaced by a toolkit version on its own while every other stage stays the book's. The
oracle is the compiler itself, run on every region of the three games:

- after each stage, the module must be the same;
- at the end, the RV32 machine code must be the same bytes: the GBRV-006 CRCs, with and without compressed (RVC)
  instructions.

Nothing needs to run on the board until the last phase.

What makes "the same" hard is not the algorithms but the bookkeeping they leave behind:

- **Value numbers.** Passes create values with `f.next++`, and the register allocator breaks ties by number. A port must
  create values in the same order and with the same numbers.
- **Dead code left for later.** The book's `substitute` redirects uses and leaves the old instruction for `dce`. A port
  that erases the instruction at once still produces the same final code, but the module after that pass differs from
  the book's, so the pass-by-pass check fails.
- **Iteration orders.** Each of the following must be reproduced or shown not to matter:
  - block order;
  - the order of a dominator tree's children;
  - the order of the edges into a block;
  - which name is chosen at a join (the lowest-numbered one).

## 2. The pipeline being ported

The pipeline is `compileRegion` in `hir/p4/compile.js`, run once per region:

| Stage | Code | Lines |
|---|---|---|
| decode | `recomp/sm83.js` (blocksOf) | not ported: it decodes SM83, it is not IR work |
| build | `hir/ours/module.js` regionsModule (FuncBuilder, lget/lset) | 543 |
| O2 | book `lib/hir/passes.js` (12 passes, 27 runs), `ssa.js`, `flow.js` | 1891 + 152 + 170 |
| cleanup | `hir/ours/bits.js` (thread, fold, bits, sink) | 349 |
| post | book cfg, gvn, dce | (counted under O2) |
| select | `hir/rv32/select.js` (HIR to RV32 machine IR) | 585 |
| allocate | book `lib/hir/rv32/`: dead, regalloc, reuse, thread, layout | about 900 |
| encode | `hir/p4/encode.js`, `rvc.js` | 618 |

The O2 list: ssa, devirt, inline, fold, gvn, dce, cfg, promote, ssa, fold, gvn, dce, cfg, fold, gvn, dce, cfg, cases,
fold, gvn, dce, cfg, dse, splitbr, licm, gvn, dce.

## 3. How the port is checked

Three scripts in this ticket's `scripts/` check the port. They run from the repository root on all 1,728 regions
(SML 265, Metroid II 521, SML2 942).

1. **`02-roundtrip.js` checks that the HIR-as-toolkit-IR is lossless.** It stops at 30 points: after build, after each
   O2 pass, after cleanup and after post. At each, `canon(toBook(fromBook(m)))` must equal `canon(m)`. The staged run
   must also equal compileRegion's module.
2. **`03-pass-check.js` checks that each ported pass decides as the book's does.** Wherever the pipeline runs a ported
   pass, the pass also runs on the toolkit copy, and the two results are compared. With `--chain`, the ported passes
   replace the book's through the whole pipeline instead, and only the final module is compared.
3. **`08-machine-code-check.js` checks the machine code.** It compiles each region with `hir/p4/compile.js`
   (the reference) and with `hir/tk/compile.js` (the toolkit, every ported stage), encodes both with and without RVC as
   GBRV-006's `03-encode-measure.js` does, and compares sizes and CRCs. Result: all 1,728 regions identical; SML's
   totals are GBRV-006's, 771,340 and 553,016 bytes.

`canon` is JSON with sorted keys. That is safe, because nothing in the book or in `hir/` depends on the order of an
object's keys. I checked: nothing hashes JSON, and the only `Object.entries` loops are over fixed tables.

## 4. The toolkit changes the port needed (upstream, IRWB-143)

All the changes are in compiler-workbench main (PRs #3 and #4, merged). `scripts/01-sync-toolkit.sh` copies the toolkit
into `imports/irwb-toolkit/`, where `SOURCE` names the commit it came from.

- `tk.frag.edges`: block parameters (`arg`), and the terminators jump, br, switch, ret and trap, with arguments per edge.
- Value numbering:
  - values without a result take no id (terminators, stores, void calls);
  - `b.id(n)` and `nextId` keep a foreign numbering.
- Optional attributes (`'int?'`), `fn.meta` and `module.meta`.
- Whole-module passes: `fn.eraseAll(values)` (erases a dead set at once), `.module(f)` passes and `module.remove(name)`.
- Rewriting control flow (PR #4): `fn.builder(at)` builds into an existing function; `fn.removeBlocks(blocks)` and
  `block.remove()`; `fn.addBlock(name, { before | after })` (a block put before the entry becomes the entry);
  `value.moveTo(block, { before })`; `block.params` reads only the leading values.
- `value.replaceUses(x)`: redirects every use and keeps the value for `dce`.
- `b.loc(null)`. The book's `o` (origin) is kept as the toolkit's source location.
- Checks (strict proxies, stale-analysis guards) are a mode, off by default: `TK_CHECKS=1` or `tk.checks(true)`.
- For the backend (branch `irwb-143/mir`, c50c9e9, not merged yet): `value.setAttr(name, v)` (checked, recorded in
  the value's history) and `fn.orderBlocks(blocks)`.

## 5. Phases

| Phase | What | Check | Status |
|---|---|---|---|
| 0 | harness: records, layout, reference sizes and CRCs | GBRV-006 numbers reproduce | done (SML: 771,340 / 553,016 bytes) |
| 1 | HIR as a toolkit IR; fromBook / toBook | 02-roundtrip, 51,840 stage checks | done, 0 differences |
| 2 | the O2 passes, one by one | 03-pass-check per pass, then --chain; 06-book-corpus | done: 12 of 12, 0 differences (§6) |
| 3 | cleanup (`hir/ours/bits.js`) | as phase 2 | done: `hir/tk/cleanup.js`, 1,728 runs, 0 differences; chained O2 + cleanup + post, 0 |
| 4 | the frontend on the builder (`hir/tk/build.js`) | build stage equal (07-build-check) | done: 1,728 regions, 0 differences; the whole HIR pipeline in the toolkit, 0 |
| 5 | backend: the machine IR, select, regalloc, dead, reuse, thread, layout, encode | 10, 11, 12, 13; machine-code CRCs (08) | done: every stage 0 differences on 1,728 regions and the book corpus; the whole compiler in the toolkit gives the reference's bytes (§6b) |
| 6 | the P4: the bundle under QuickJS, compile time and heap on the board | on-device CRCs, timings | |

## 6. Status by pass

| Pass | Lines (book, counted from each `function` to the next) | Ported | Runs checked | Differences |
|---|---|---|---|---|
| dce (+ unused) | 53 + 22 | yes | 10,368 (all games), and chained | 0 |
| gvn (+ modref, forwardLoads) | 52 + 53 + 119 | yes | 10,368 (all games) | 0 |
| fold (+ bitsOf, romAt, bounds, returnBounds) | 216 + 37 + 32 + 74 + 14 | yes | 6,912 (all games) | 0 |
| cfg | 98 | yes | 8,640 (all games) | 0 |
| ssa (toSSA, removeUnreachable) | 120 + 15 | yes | 3,456 (all games) | 0 |
| promote | 211 | yes | 1,728 (all games; it changes none) and the book corpus (changes all 15) | 0 |
| licm | 65 | yes | book corpus (changes all 15); games: changes 1 run | 0 |
| dse | 168 | yes | book corpus (changes 4) | 0 |
| splitbr | 93 | yes | book corpus (changes all 15) | 0 |
| devirt | 116 | yes | 1,728 (all games; it changes none) and the book corpus (changes all 15) | 0 |
| inline (+ inlineAt) | 54 + 62 | yes | 1,728 (all games; it changes none) and the book corpus (changes all 15) | 0 |
| cases (+ sinkCases, mergeCompare) | 9 + 125 + 50 | yes | 1,728 (all games; 715 changed) and the book corpus | 0 |
| all twelve, chained | | | all 1,728 regions with every O2 and post pass ported: final modules | 0 |

"Changes" counts the runs in which the book's pass changed the module; a run that changes nothing agrees trivially, so
a pass that never fires on the games is checked on the **book corpus** instead: `scripts/06-book-corpus.js` builds the
book's own modules (each engine of `tools/hir/measure.js`, templates, blocks and static, on each of its synthetic
programs, 15 modules, no ROM files) and checks every ported pass wherever O2 runs it.

## 6b. The backend (phase 5)

The backend's machine IR is a toolkit IR too (`hir/tk/mir.js`). It does not follow the HIR's pattern:

- **Registers are attributes, not values.** After selection a virtual register may be written more than once: the
  copies at a block's end, the allocator's spills. After allocation every register is physical.
- **Branches are ordinary instructions.** A block may end in `bcc L1; j L2`, or fall through after layout.
- **Fields stay on the side.** A function's and a block's other fields go in `fn.meta`.

`10-mir-roundtrip.js` shows that converting to the machine IR and back changes nothing after any backend stage: 36,288
round trips, 0 differences.

| Stage | Book code (lines) | Port | Check | Differences |
|---|---|---|---|---|
| select | `hir/rv32/select.js` (585) | `hir/tk/select.js` (403): toolkit HIR in, MIR built by hand | 12: 5,184 functions; corpus | 0 |
| dead, reuse, thread, layout | book `rv32/cleanup.js` (290) | `hir/tk/mclean.js` (245): four toolkit passes | 11: every run on all games | 0 |
| regalloc | book `rv32/regalloc.js` (733) | `hir/tk/regalloc.js` (771): steps 1–4 unchanged on views, step 5 edits in place | 11: 5,184 runs | 0 |
| driver | `hir/rv32/index.js` allocateModule | `hir/tk/backend.js` allocateModuleTk | 11 --full: 1,728 regions; 13: 30 corpus modules | 0 |
| encode | `hir/p4/encode.js`, `rvc.js` (618) | `hir/tk/encode.js`: the model unchanged, fed from the toolkit modules | 08: CRCs, all regions | 0 |

Three things the port does not change:

- **Selection does not use `tk.lower`.** `tk.lower` maps each op to values in the matching block and carries the blocks
  over. Selection makes blocks of its own, turns a value into several instructions or into none, and puts its
  registers in attributes.
- **The allocator's analysis is the book's code.** It computes with register numbers and positions only.
- **The encoder is a model of gas and ld over sized items.** Neither is IR work.

The book corpus (`13-backend-corpus.js`) reaches what the games never do: variables, gaddr, indirect calls, `leu`,
`select`, `trap`, shared %hi parts, %lo accesses, spills, rematerialization, shrink-wrapping. faddr, les, sign
extension, mul/div/rem and shrs occur in neither, so those cases of `selectFn` are checked only by reading.

The whole compiler in the toolkit (`compileRegionTk`, `hir/tk/encode.js`) gives the reference's bytes on every region
of all three games, norvc and rvc (`08-machine-code-check.js`, `build/gbrv011/20-machine-code-tk-backend.txt`). Its
compile time is 1.26 (SML), 1.32 (Metroid II) and 1.33 (SML2) times the reference's. With the book's backend, after
phase 4, it was 1.13 to 1.19 times.

## 7. Risks

- **Speed.** The toolkit's checks, not its design, make the ported passes slow. `scripts/04-wrapper-cost.sh` timed
  three copies of the toolkit on SML regions 0-29, one after another on an otherwise idle machine. Each figure is the
  mean of two runs, for 180 runs of each pass:

  | Toolkit variant | gvn: book / port | dce: book / port | Conversions |
  |---|---|---|---|
  | A: as vendored (strict proxies, history) | 0.72 s / 3.16 s (4.4x) | 0.14 s / 1.50 s (10.7x) | 5.9 s |
  | B: no proxies | 0.66 s / 0.86 s (1.3x) | 0.13 s / 0.36 s (2.8x) | 2.3 s |
  | C: no proxies, no history | 0.62 s / 0.78 s (1.25x) | 0.12 s / 0.32 s (2.7x) | 2.2 s |

  Without them, gvn runs at about the book's speed. dce is still 2.7 times slower, but it costs 2 ms per run.

  - The proxies are about three quarters of the time spent in the ported passes.
  - History recording is within the noise.
  - The results are identical in all three variants: the checks never change what a pass does.
  - These are node (JIT) numbers. On the P4, QuickJS interprets, and the proxies' share there is still to be measured.

  **Done:** checks are now a mode of the toolkit, off by default (IRWB-143, compiler-workbench 8eefd0a): `TK_CHECKS=1`
  or `tk.checks(true)` turns them on. A builder no longer needs a proxy either. With the default, on the same 30
  regions:

  | Pass | Book | Port |
  |---|---|---|
  | gvn | 0.83 s | 1.11 s |
  | dce | 0.15 s | 0.43 s |

  The conversions take 0.9 s. With `TK_CHECKS=1`: gvn 3.74 s, dce 1.65 s, conversions 3.7 s. Under QuickJS the checks
  cost 2 to 4 times (IRWB-143 `scripts/02-checks-cost.bench.mjs`).
- **Value numbering bites in phases 4 and 5.** select and regalloc create many values, and the allocator's choices
  depend on numbers and on iteration order.
- **The P4 bundle is CommonJS, but the toolkit is ESM.** Node 24 can `require()` it; the P4 bundler must inline it.
