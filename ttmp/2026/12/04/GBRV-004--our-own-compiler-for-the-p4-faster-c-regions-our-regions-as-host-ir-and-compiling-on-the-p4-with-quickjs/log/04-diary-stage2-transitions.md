---
Title: 'Diary: stage2 transitions'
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
LastUpdated: 2026-12-04T12:26:54.343222298-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: stage2 transitions

This diary belongs to the measurement subagent that counts region-to-region transitions for Stage 2 of GBRV-004
(chaining regions without the dispatcher, inline caches for dynamic targets, pinned guest registers). It works in the
git worktree `.claude/worktrees/agent-a61935f39c93366fa`, host only (no board, no serial port), and does not commit.
Its scripts are the GBRV-004 `scripts/38-*` and `scripts/39-*`; its build output goes to `build/census/` only; its
result is `various/stage2-transitions.md`. Steps are in chronological order.

## Step 1: Assignment received; reading the dispatcher and the region emitter

The main agent asked for a census of what happens between two region calls, per game, over the board bench's input.
Before writing any code I read the dispatcher (`runtime/gb_run.c`), the region emitter (`recomp/emit.js`,
`recomp/regions.js`, `recomp/discover.js`, `recomp/sm83.js`), the host driver (`host/main.c`) and the precedent for an
instrumented dispatcher (`scripts/02-coverage-run.c`, `scripts/03-coverage.sh`).

### Prompt Context
**User prompt (verbatim):** "Context. The repo recompiles Game Boy games (SML, Metroid II, SML2; ROMs under roms/) to C
\"regions\" (groups of basic blocks compiled as one function) dispatched by runtime/gb_run.c gb_run_frame: lookup(bank,
PC) -> b->fn(g, b->entry) returns the next PC; between region calls the dispatcher services events, interrupts, HALT,
EI, and interprets what no region covers. I am designing \"Stage 2\" for ticket GBRV-004 (ttmp/2026/12/04/GBRV-004--*/):
chaining between regions without returning to the dispatcher, possibly inline caches for dynamic targets, pinned guest
registers across regions. I need a census of region-to-region transitions to size these.

Build an instrumented host binary of the gcc C path and measure, for each game, over the standard bench input (3,000
frames; keys: sml \"100:start:5\", metroid2 \"300:start:5,400:start:5\", sml2 \"200:start:5,300:a:5,400:start:5\";
--monkey 77:500; renderer none is fine), per frame:
 a) region calls;
 b) returns from a region, split by what happens before the next region call: (i) the next region call follows with
no guest cycles in between (g->cyc unchanged, nothing interpreted, no interrupt dispatched: \"chainable\"); (ii)
something else first (interpreter, interrupt, HALT/STOP, EI, horizon refusal...), with the main reasons counted;
 c) for chainable returns: whether the returned PC is a STATIC exit target of the returning region (a successor PC
known at generation time: JP/JR/CALL nn targets, fall-through, conditional branch targets, RST vectors; i.e.
successors of the region's blocks that lie outside the region), a target INSIDE the same region (the region left
early: horizon or resync), or DYNAMIC (RET/RETI/JP HL targets);
 d) for dynamic chainable returns: the hit rate of a one-entry cache per region exit (target equal to the last target
seen from the same region; also with the bank) — i.e. what a monomorphic inline cache would hit;
 e) blocks per region call (g->stats.region_blocks / calls).
Also give totals per frame of the dispatcher loop iterations.

Pointers: recomp/discover.js, recomp/regions.js (groupsOf, successorsOf, blockKey; region cap 32, block maxLen 48 as
recomp/gbrv-recomp.js uses), profiles build/games/GAME/prof/*.txt, the C path build/games/GAME/gen (bankNN.c tables of
gb_block_ent {pc, entry, maxcyc, fn}; regenerate with `node recomp/gbrv-recomp.js --rom ROM --name GAME --out
build/games/GAME/gen --region-cap 32 --profile ...` if you need it, it is deterministic), runtime/gb.h (gb_t,
g->on_block hook, stats), host/main.c (how it drives frames, input scripting via runtime/gb_script.c, hashes). A
precedent for instrumenting the dispatcher: ttmp/2026/12/04/GBRV-004--*/scripts/02-coverage-run.c and 03-coverage.sh
(a copy of gb_run_frame compiled with -Dgb_run_frame=cov_run_frame, the hash list checked against
build/hir/ref/GAME-compiled.txt so the instrumentation provably changes nothing). Build into build/census/ only. Check
that your binary's 8,000-frame hash list (--hash-every 1) equals build/hir/ref/GAME-compiled.txt.

Write the results to the GBRV-004 ticket's various/stage2-transitions.md (tables per game) and keep your diary:
create it with `docmgr doc add --ticket GBRV-004 --doc-type log --title \"Diary: stage2 transitions\"` and use the
step format of AGENTS.md. Your scripts go to the GBRV-004 scripts/ folder numbered 38 and 39 only (more files can be
38-*.c etc.). Do not edit runtime/, recomp/, hir/, firmware/, costmodel/; do not commit. Another agent is building
firmware in this worktree (build/fw*, build/games/sml/ours-fw): do not touch those. Keep host jobs modest (one heavy
job at a time).

Final report (at most 300 words) via your handback: the per-game table (calls, chainable share,
static/inside/dynamic split, inline-cache hit rate, blocks per call), the files you created, and caveats."

**Assistant interpretation:** Build a host binary whose dispatcher is an instrumented copy of `gb_run_frame`, prove
with the 8,000-frame hash list that it decides exactly as the real one, and count, per frame of the 3,000-frame bench
run, region calls, what follows each region return, the static/inside/dynamic split of chainable returns, a
monomorphic inline cache's hit rate on dynamic ones, blocks per call and dispatcher iterations.

**Inferred user intent:** Size Stage 2 (region chaining, inline caches, pinned registers) on measured numbers before
designing it: how many dispatcher round trips chaining could remove, and which kind of link (static patch, inline
cache, in-region retry) would remove them.

**Commit (code):** N/A (no commits by instruction)

### What I did
- Read `runtime/gb_run.c` (the loop: events, frame end, STOP, HALT, EI, interrupt, slice, lookup, horizon test,
  region call, interpreter), `runtime/gb.h` (stats, hooks), `runtime/gb_core.c` (`gb_service_events` does not move
  `g->cyc`; `gb_service_interrupt` does).
- Read `recomp/emit.js` `emitRegion`/`emitSingle`: a region leaves through `out` when (1) a direct jump's horizon test
  at an `L<i>` label fails (npc = a block of the region: "inside"), (2) a write sets resync (`goto out`, npc = the
  next instruction, possibly mid-block), (3) the `again` switch finds the target outside the group or the dispatcher's
  conditions (resync, HALT, STOP, EI, pending interrupt) hold, (4) HALT/STOP/EI/illegal end the block.
- Read `recomp/regions.js` (`targetsOf`, `resolve`, `successorsOf`, `groupsOf`) and `recomp/discover.js` (`blocks`).

### Why
The classification "static / inside / dynamic" depends on which block of the region ran last; the dispatcher only sees
the region and the returned PC. Knowing the emitter tells me what can be measured from outside and what needs a probe.

### What worked
N/A (reading only)

### What didn't work
N/A

### What I learned
- The `again` switch already chains dynamic targets that lie inside the same region (a RET to a block of the group
  stays inside), so a dynamic return seen by the dispatcher always leaves the region or was refused by the checks.
- Every region exit is attributable to one block of the region: the last one whose code ran. If I know that block, the
  exit kind is exact (its last instruction's kind), and an inline cache can be measured per exit site (per block), not
  only per region.

### What was tricky to build
N/A yet.

### What warrants a second pair of eyes
N/A yet.

### What should be done in the future
N/A yet.

### Code review instructions
N/A yet.

### Technical details
Plan: (1) regenerate the C path into `build/census/GAME/gen` with the same command as `tools/recompile-game.sh` and
check it equals `build/games/GAME/gen`; (2) copy it to `build/census/GAME/gen-instr` with one statement added after
each block's entry label (`census_last = i;`, the index of the block now running), a store to a global that changes no
guest state; (3) a metadata file per game from the recompiler's own modules (regions, blocks, last-instruction kind,
constant targets); (4) an instrumented copy of `gb_run_frame` (`38-census-run.c`) that classifies every region return;
(5) the 8,000-frame hash check, then the 3,000-frame bench run.

## Step 2: The census binary (38-census-meta.js, 38-census-run.c, 39-census.sh); SML measured

I wrote the three pieces and ran them on SML first. The regenerated C path is byte-identical to
`build/games/sml/gen`, every one of the 1,602 blocks got its probe, the 8,000-frame hash list equals
`build/hir/ref/sml-compiled.txt`, and the 3,000-frame bench run produced the first census: 56.7 region calls per frame,
90% of region returns are followed at once by the next region call, and none of those re-enter their own region.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Build and validate the instrumented binary, then measure.
**Inferred user intent:** Numbers that size Stage 2, from a binary proven to behave exactly like the real one.
**Commit (code):** N/A (no commits by instruction)

### What I did
- `scripts/38-census-meta.js ROM OUT PROFILE...`: requires `recomp/discover.js` and `recomp/regions.js`, reproduces
  `gbrv-recomp.js`'s `discover` / `blocks({maxLen: 48})` / `groupsOf(..., 32)` and writes `R gi n` and
  `B gi i bank pc kind next target` lines (kind and targets of each block's last instruction).
- `scripts/38-census-run.c`: a copy of `gb_run_frame` (as of 1b10167) with `resolve(T_*)` at each decision of the loop
  and `on_return()` after each region call. At start it checks every bank-table entry of the generated C against the
  metadata (pc, entry index, one function per region) and dies on a mismatch. The exit class (inside / static /
  static_banked / dynamic / mid) comes from the block that ran last (`census_last`, set to ~0 before each call and
  checked after); the region-level set rule the main agent described is computed alongside for comparison.
- `scripts/39-census.sh [GAMES] [FRAMES]`: regenerate into `build/census/GAME/gen` with the same command as
  `tools/recompile-game.sh`, compare with `build/games/GAME/gen` (`*.c`, `*.h`), write the metadata, copy the C to
  `gen-instr/` with sed (`E<i>:` -> `E<i>: census_last = <i>;`, `(void)entry;` -> `(void)entry; census_last = 0;`,
  `extern unsigned census_last;` after `#include "regions.h"`), count the probes against the metadata, build, run the
  8,000-frame hash check, then the 3,000-frame bench run (`--renderer none`).
- `bash scripts/39-census.sh sml`.

### Why
- Probing the last block instead of inferring the exit from the returned PC makes the static/dynamic split exact and
  lets the inline cache be measured per exit site (one RET), which is what a monomorphic inline cache is.
- "Chainable" is split in two: `chain` (nothing at all between the return and the next call) and `events_chain`
  (`gb_service_events` ran, `g->cyc` unchanged, no interrupt). The second matches the literal definition, but a region
  that returns with events due stopped at the horizon, and a direct link would have stopped there too.

### What worked
Output of the run (verbatim, first lines):
```
== sml
  regenerated C path identical to build/games/sml/gen
meta.txt: 265 regions, 1602 blocks
  instrumented: 1494 block labels + 108 one-block regions = 1602 of 1602 blocks
  8000-frame hash list identical to build/hir/ref/sml-compiled.txt
{"stats":{"frames":3000,"seconds":0.018,"fps":170678.3,"blocks_run":170107,"region_blocks":1228846,...
```
Census: `"calls":170107`, `"iterations":199103`, `"anomalies":0`, `"last_unset":0`, `"pending_at_exit":0`; chain
transitions: static 108,170, static_banked 1,692, dynamic 43,322, inside 0, mid 0.

### What didn't work
N/A

### What I learned
- SML: 153,184 of 170,107 returns (90.1%) are strictly chainable; 72% of those are static exits, 28% dynamic.
- No chainable return re-enters its own region (inside = 0): a region that stops at a direct jump's horizon test
  is refused by the dispatcher too (1,317 `horizon` transitions with an inside exit).
- The monomorphic cache would hit 98.2% of dynamic chainable returns, per region or per site; the bank adds nothing
  (SML's banked code is small).
- 1,757 RETI returns land inside a block (the interrupted address) and go to the interpreter (`no_block_rom`).

### What was tricky to build
- The probe must cover every path into a block: in a multi-block region every block is entered at its `E<i>:` label
  (from the entry switch or after its `L<i>:` horizon test); a one-block region has no labels, so its probe goes after
  `(void)entry;`, before the optional `top:` of a self-loop. 39-census.sh checks labels + one-block regions = blocks,
  and the C checks `census_last` was set on every call (`last_unset` = 0).
- A region that left at an `L<i>` horizon test still has `census_last` = its predecessor, which is right: the exit
  site is the block whose successor was refused.

### What warrants a second pair of eyes
- The exit class "static" includes the fall-through after HALT, STOP and EI (those exits never chain: the dispatcher
  handles them), and RET cc not taken.
- The inline cache is updated on every dynamic return, chainable or not, and counted on the chainable ones.

### What should be done in the future
Run Metroid II and SML2 (running now), then tabulate.

### Code review instructions
Start at `scripts/38-census-run.c` `census_run_frame` and diff it against `runtime/gb_run.c` `gb_run_frame`: the only
additions are `iters++`, `pend_ev = 1`, the `resolve(...)` calls, the region lookup `rid[...]`, `census_last = ~0u`
and `on_return(g, gi)`. Re-run with `bash scripts/39-census.sh sml`.

### Technical details
Per-game outputs: `build/census/GAME/{gen,gen-instr,obj,meta.txt,hashes-8000.txt,census-8000.json,bench.out,bench.err}`
and `build/census/GAME.json` (the bench census line).

## Step 3: Metroid II and SML2; per-kind and per-site cache detail; the tables and the result document

Metroid II and SML2 passed the same checks as SML (regenerated C identical, every block probed, 8,000-frame hash
lists identical to the references). Their first numbers showed per-region caches well below per-site ones, so I added
the dynamic returns' split by last instruction and the eight busiest dynamic exit sites to the report, made
39-census.sh skip recompiling unchanged region objects, re-ran all three games (same counts as before for everything
that existed already), and wrote `39-census-table.js` and `various/stage2-transitions.md`.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Finish the census for all games and write the tables per game to the ticket.
**Inferred user intent:** Numbers ready to drop into the Stage 2 guide's ⟨census⟩, ⟨P2⟩ and ⟨P3⟩ placeholders.
**Commit (code):** N/A (no commits by instruction)

### What I did
- `bash scripts/39-census.sh "metroid2 sml2"` (background), then extended `38-census-run.c` (`dyn_kind`, `site_dyn`,
  `top_sites` / `by_kind` in the JSON), added the "only replace a file whose text changed" logic to 39-census.sh, and
  re-ran `bash scripts/39-census.sh` for all three games.
- `scripts/39-census-table.js`: Tables 1-8 from `build/census/GAME.json`; checked that every row it prints is in the
  document (`grep '^|' tables.md | grep -v -x -F -f stage2-transitions.md` printed nothing).
- Read the coverage census output (`build/coverage/GAME.json`, scripts/03) to confirm that the one CALL into RAM per
  frame goes to HRAM (all RAM runs there are `ram_hram`, top addresses 0xFFxx).
- `docmgr doctor --ticket GBRV-004`: only warnings (topics vocabulary, as for every doc of the ticket; no numeric prefix
  on `various/stage2-transitions.md`, the name the main agent asked for).

### Why
The per-region versus per-site gap (89.6% vs 99.1% on Metroid II) decides where T3's cache lives; the busiest sites
explain SML2's 91.3%.

### What worked
Verbatim from the re-run log:
```
== metroid2
  regenerated C path identical to build/games/metroid2/gen
meta.txt: 521 regions, 2897 blocks
  instrumented: 2631 block labels + 266 one-block regions = 2897 of 2897 blocks
  8000-frame hash list identical to build/hir/ref/metroid2-compiled.txt
== sml2
  regenerated C path identical to build/games/sml2/gen
meta.txt: 942 regions, 3888 blocks
  instrumented: 3323 block labels + 565 one-block regions = 3888 of 3888 blocks
  8000-frame hash list identical to build/hir/ref/sml2-compiled.txt
```
Results (per frame, SML / Metroid II / SML2): region calls 56.7 / 72.7 / 94.3; strictly chainable 90.1% / 97.3% /
97.5%; of those static 72% / 75% / 83%, inside 0 / 0 / 0, dynamic 28% / 25% / 17%; per-site one-entry cache 98.2% /
99.1% / 91.3% (per region 98.2% / 89.6% / 88.7%; bank:PC = PC everywhere); blocks per call 7.22 / 7.11 / 6.80;
dispatcher iterations 66.4 / 76.7 / 98.6. `compiled_share` 0.9543 / 0.9713 / 0.9778, equal to the board's gcc bench in
`various/board-bench-gcc-tracka.txt`.

### What didn't work
N/A (no failures). Two of my first-draft statements in the document were wrong against the data and were corrected
before finishing: `events_chain` is not 0 on SML (7 in the run), and SML's ">16 targets" share is not only the two
RETI sites (they are 12.9 of its 16.6 points).

### What I learned
- SML2's busiest dynamic site (a bank-0 RET, 8.2% of its dynamic chain returns) has four targets that alternate: a
  one-entry cache hits 0% there. A return-address prediction or a small multi-entry cache at that site would close
  most of SML2's gap.
- SML has more RETI exits (4.0/frame) than interrupts dispatched (3.0/frame).
- Interrupts are dispatched after HALT or EI; only SML ever has one pending right after a region return (0.1/frame).

### What was tricky to build
Making a re-run cheap without risking stale objects: the instrumented C is written to a temporary file and moved over
the old one only if its text differs, so the object's timestamp test stays valid.

### What warrants a second pair of eyes
- The "for scale" sentence in the document's finding 1 combines GBRV-003's 25 µs (before Track A) with today's
  iteration counts; it is labelled as scale only and is not a prediction.
- The RET-prediction suggestion is not measured: calls inside regions and in the interpreter are invisible from region
  exits.

### What should be done in the future
- Measure a return-address prediction for RET (needs a probe at CALLs inside regions and in the interpreter).
- Measure the P4 cost of one dispatcher round trip and of a region's entry/exit to turn Table 7 into µs per frame.

### Code review instructions
`various/stage2-transitions.md` (Summary, then Tables), reproduced by `bash scripts/39-census.sh` and
`node scripts/39-census-table.js`. The measurement is `scripts/38-census-run.c` `on_return` (exit class, caches) and
`resolve` (transition, edges).

### Technical details
Files created: `scripts/38-census-meta.js`, `scripts/38-census-run.c`, `scripts/39-census.sh`,
`scripts/39-census-table.js`, `various/stage2-transitions.md`, this diary. Build output only under `build/census/`.
