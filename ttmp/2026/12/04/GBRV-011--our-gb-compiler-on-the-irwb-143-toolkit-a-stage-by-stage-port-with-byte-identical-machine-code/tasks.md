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
- [ ] devirt, inline (book corpus only: they never change a game region)
- [ ] cases (sinkCases, mergeCompare): changes 715 game runs
- [ ] All 12 ported: full three-game check, --chain on all regions, and the book corpus

## Later phases
- [x] Profile the toolkit passes (proxies, values() copies); a fast mode if needed (checks are a mode, off by default)
- [ ] Phase 3: cleanup (hir/ours/bits.js)
- [ ] Phase 4: the frontend on the builder
- [ ] Phase 5: backend (select, regalloc, reuse, thread, layout, encode); machine-code CRCs for all games
- [ ] Phase 6: the P4 bundle under QuickJS; on-device CRCs and timings
