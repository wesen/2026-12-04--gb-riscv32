# Tasks

## Phase 0 and 1
- [x] Worktree, ticket, diary; the toolkit vendored (`scripts/01-sync-toolkit.sh`)
- [x] Toolkit extensions upstream (IRWB-143): edges fragment, ids, optional attrs, meta, eraseAll, module passes, replaceUses
- [x] `hir/tk/hir.js`: the HIR as a toolkit IR, fromBook / toBook
- [x] `scripts/02-roundtrip.js`: 1,728 regions x 30 stages, 0 differences

## Phase 2: the O2 passes (`scripts/03-pass-check.js`, per pass and --chain)
- [x] dce (+ unused): 10,368 runs, 0 differences
- [x] gvn (+ modref, forwardLoads): 10,368 runs, 0 differences
- [ ] cfg
- [ ] fold
- [ ] ssa (lib/hir/ssa.js)
- [ ] promote
- [ ] devirt, inline
- [ ] cases, dse, splitbr, licm

## Later phases
- [ ] Profile the toolkit passes (proxies, values() copies); a fast mode if needed
- [ ] Phase 3: cleanup (hir/ours/bits.js)
- [ ] Phase 4: the frontend on the builder
- [ ] Phase 5: backend (select, regalloc, reuse, thread, layout, encode); machine-code CRCs for all games
- [ ] Phase 6: the P4 bundle under QuickJS; on-device CRCs and timings
