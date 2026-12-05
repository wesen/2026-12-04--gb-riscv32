# Tasks

## Phase 0 and 1
- [x] Worktree, ticket, diary; the toolkit vendored (`scripts/01-sync-toolkit.sh`)
- [x] Toolkit extensions upstream (IRWB-143): edges fragment, ids, optional attrs, meta, eraseAll, module passes, replaceUses
- [x] `hir/tk/hir.js`: the HIR as a toolkit IR, fromBook / toBook
- [x] `scripts/02-roundtrip.js`: 1,728 regions x 30 stages, 0 differences

## Phase 2: the O2 passes (`scripts/03-pass-check.js`, per pass and --chain)
- [x] dce (+ unused): 10,368 runs, 0 differences
- [x] gvn (+ modref, forwardLoads): 10,368 runs, 0 differences
- [x] fold (+ bounds, returnBounds from flow.js): 6,912 runs, 0 differences
- [x] cfg: 8,640 runs, 0 differences
- [x] ssa (lib/hir/ssa.js): 3,456 runs, 0 differences
- [x] promote: 1,728 runs, 0 differences; never changes a game region, so also checked on the book corpus (15 modules)
- [x] licm, dse, splitbr: book corpus (`scripts/06-book-corpus.js`), 0 differences; on the games licm changes 1 run, the
      others none
- [x] Census: which passes change anything on the games (03-pass-check counts it): cases does; devirt, inline, dse,
      splitbr never; licm once
- [x] devirt, inline: book corpus (they never change a game region), 0 differences
- [x] cases (sinkCases, mergeCompare): 1,728 runs (715 changed something), 0 differences
- [x] All 12 ported: 51,840 runs on the games and the 15-module book corpus, 0 differences; --chain on all 1,728 regions,
      0 final modules differ

## Later phases
- [x] Profile the toolkit passes (proxies, values() copies); a fast mode if needed (checks are a mode, off by default)
- [x] Phase 3: cleanup (hir/ours/bits.js) as `hir/tk/cleanup.js`; checked as the pass 'cleanup' in 03-pass-check
      (toolkit gains `moveTo(block, { before })`, compiler-workbench 48a102a): 1,728 runs (1,605 changed something),
      0 differences; chained O2 + cleanup + post on all regions, 0 final modules differ
- [x] Phase 4: the frontend on the builder (`hir/tk/build.js`, the book builder's interface over the toolkit):
      1,728 regions, 0 differences (`07-build-check.js`); the whole HIR pipeline in the toolkit (`--chain`), 0 final
      modules differ, 1.4x the book's time
- [x] Machine code: `hir/tk/compile.js` compileRegionTk (toolkit HIR half, existing backend); `08-machine-code-check.js`:
      1,728 regions, norvc and rvc, byte-identical (SML 771,340 / 553,016 bytes, GBRV-006's totals)
- [x] Phase 5a: the machine IR as a toolkit IR (`hir/tk/mir.js`), lossless after every backend stage
      (`10-mir-roundtrip.js`: 36,288 stage round-trips, 0 differences)
- [x] Phase 5b: dead, reuse, thread, layout (book `rv32/cleanup.js`) as MIR passes (`hir/tk/mclean.js`;
      `11-backend-check.js`, all games, 0 differences)
- [x] Phase 5c: select (`hir/rv32/select.js`) from the toolkit HIR into MIR (`hir/tk/select.js`; `12-select-check.js`:
      5,184 functions, 0 differences)
- [x] Phase 5d: the allocator (book `rv32/regalloc.js`; `hir/tk/regalloc.js`, rewrite in place) and the driver
      (`hir/tk/backend.js`); 11 stages / --chain / --full, 0 differences; book corpus (`13-backend-corpus.js`): 30
      modules equal
- [x] Phase 5e: the encoder on the toolkit's modules (`hir/tk/encode.js`); compileRegionTk runs the whole compiler in
      the toolkit; 08's machine-code CRCs (see diary Step 12)
- [ ] Phase 6: the P4 bundle under QuickJS; on-device CRCs and timings
