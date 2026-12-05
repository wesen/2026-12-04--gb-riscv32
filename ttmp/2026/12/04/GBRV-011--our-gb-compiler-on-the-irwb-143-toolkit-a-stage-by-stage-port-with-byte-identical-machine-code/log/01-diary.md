---
Title: Diary
Ticket: GBRV-011
Status: active
Topics:
    - compiler
    - hir
    - toolkit
DocType: log
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "The main agent's diary for GBRV-011: porting the compiler onto the IRWB-143 toolkit with byte-identical output."
LastUpdated: 2026-12-04T21:38:23.729774341-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary

## Step 1: The question, the ticket, and what the toolkit lacked

I opened a PR for the IRWB-143 toolkit, then took up the user's question: can the Game Boy compiler be rewritten on that
toolkit with exactly the same results? Answering means checking it, so I created this ticket, a worktree, and a copy of
the toolkit under `imports/irwb-toolkit/`. Before any of the compiler's IR could live in the toolkit, the toolkit needed
block parameters, values without ids, explicit ids and a few more extensions. I made those upstream, in
compiler-workbench. Their diary is IRWB-143's Step 5.

### Prompt Context
**User prompt (verbatim):** "make a PR. Now, can we rewrite our GB compiler to use that framework and reach the exact same results?"
**Assistant interpretation:** Open the toolkit's PR. Then port gb-riscv32's SM83-to-RV32 compiler onto the toolkit,
showing at every stage that the output is unchanged: the same modules, and in the end the same machine-code bytes.
**Inferred user intent:** Test the toolkit on a real compiler, and get the compiler onto a cleaner framework, without
risking what it produces.
**Commit (code):** compiler-workbench 7b4d747, d12edd6, 0b9790f (the toolkit); the gb-riscv32 commit is in Step 3.

### What I did
- PR: https://github.com/wesen/2026-11-24--compiler-workbench/pull/3.
- Worktree `.claude/worktrees/gbrv-011-toolkit`, branch `gbrv-011/toolkit-port`. `roms` and `build` are symlinks to the
  main checkout's, so the records and layout generated there are reused. `/build` was added to `.git/info/exclude`, so
  the link stays untracked.
- `docmgr ticket create-ticket --ticket GBRV-011 ...`, plus the plan doc and this diary.
- `scripts/01-sync-toolkit.sh` copies the toolkit's `src/`, `package.json` and `README.md` into `imports/irwb-toolkit/`.
  It writes the source commit to `SOURCE`.
- From CommonJS, `require('./imports/irwb-toolkit/src/index.js')` works under node 24 (the toolkit is ESM).
- Toolkit extensions:
  - `tk.frag.edges` (block parameters; jump, br, switch, ret and trap with arguments per edge);
  - values without a result take no id;
  - `b.id(n)`, optional attributes, `fn.meta` and `module.meta`;
  - `b.loc(null)`;
  - `fn.eraseAll`, `.module(f)` passes and `module.remove`.

### Why
- The book's HIR has block parameters. It numbers only values that have results, and every pass after it depends on
  those numbers. An import that renumbers can never give the same machine code.

### What worked
- The toolkit tests: `pass 20, fail 0` under node; `passed 13`, `passed 7` under QuickJS.

### What didn't work
- `structuredClone` (used to copy `meta`) does not exist in QuickJS. Four QuickJS tests failed until it was replaced by a
  plain-data copy.

### What I learned
- N/A

### What was tricky to build
- Keeping edge arguments as ordinary operands of the terminator, after its own operands. Use lists, `replaceWith` and
  `dce` need nothing special for them.

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- compiler-workbench `toolkit/src/frag.js` (`edges`), `toolkit/src/ir.js` (`_create`'s ids, `eraseAll`, `remove`), and
  `toolkit/src/pass.js` (`.module`).

### Technical details
- N/A

## Step 2: The HIR as a toolkit IR, losslessly (phase 1)

`hir/tk/hir.js` defines the book's Host IR as a toolkit IR. It holds:

- every op of the book's `OPS` table;
- the attributes the book's printer shows;
- `result: false` for the ops that define no value;
- the book's `fold` as the evaluator of the pure ops.

`fromBook(m)` builds a toolkit module that keeps everything: value numbers, block labels and order, attributes, origins,
function flags, `next` and globals. `toBook(tm)` gives the plain objects back. `scripts/02-roundtrip.js` converts every
module of the pipeline both ways, at each of 30 stages, for all 1,728 regions. Nothing differs.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** First, show that the compiler's IR fits in the toolkit without loss.
**Inferred user intent:** A sound base for porting passes.
**Commit (code):** see Step 3

### What I did
- `hir/tk/hir.js`:
  - `HIR`, `fromBook`, `toBook`, and `canon` (JSON with sorted keys);
  - the import throws on any op, attribute or field it does not know, so nothing can be dropped silently.
- `scripts/02-roundtrip.js [GAMES] [SEL]`. It also checks that the staged run (build, each O2 pass, cleanup, post)
  equals `compileRegion`'s module, so the stages it checks really are the pipeline.

### Why
- Every later check compares book modules. They must survive the trip into the toolkit and back unchanged.

### What worked
- `node .../02-roundtrip.js sml 0-9`: `sml: 10 regions, 300 stage checks, 748420 values through the toolkit, 0 differ`.
- All three games, in parallel:
  - `sml: 265 regions, 7950 stage checks, 4929650 values through the toolkit, 0 differ (96.0 s, toolkit round trips 56.9 s)`
  - `metroid2: 521 regions, 15630 stage checks, 8056254 values through the toolkit, 0 differ (149.9 s, toolkit round trips 89.4 s)`
  - `sml2: 942 regions, 28260 stage checks, 11824650 values through the toolkit, 0 differ (213.2 s, toolkit round trips 128.8 s)`

### What didn't work
- N/A

### What I learned
- The book's instructions keep a value's number in `v`, and an instruction that defines nothing has no `v` key at all.
  The toolkit side checks `hasResult` against `'v' in x` on import.

### What was tricky to build
- **Import order.** The book's blocks may use values defined in later blocks: the list order is not a dominance order.
  The import first creates every block's parameters. Then it imports a block's instructions only once their operands
  exist, repeating until all blocks are done.

### What warrants a second pair of eyes
- **The assumption behind `canon`:** key order is irrelevant. I grepped the book's passes and `hir/` for
  `JSON.stringify`, `Object.keys` and `for…in` over instructions and found none. The machine-code check (phase 5) will
  settle it.

### What should be done in the future
- N/A

### Code review instructions
- `hir/tk/hir.js` top to bottom; run `node ttmp/.../scripts/02-roundtrip.js sml 0-9` from the repository root.

### Technical details
- Inputs (ignored build outputs):
  - `build/games/{sml,metroid2,sml2}/p4/regions.json`, from `node hir/p4/records.js --rom ROM --name GAME`;
  - `build/layout-rv32.json`.
- The results are in `build/gbrv011/02-roundtrip-*.txt`.

## Step 3: dce and gvn as toolkit passes, checked against the book's

`hir/tk/passes.js` holds the first two ported passes:

- `dce`: liveness through operands and block parameters, then `eraseAll`. The book's `unused` becomes a module pass.
- `gvn`: the scoped table over the dominator tree, modref, and load forwarding by dataflow.

`scripts/03-pass-check.js` runs the pipeline and, wherever a ported pass runs, runs the port on a toolkit copy and
compares the two results. Both are identical to the book's on every region of all games (10,368 runs each), and
so is every final module.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Port the passes one by one, each proven against the book's.
**Inferred user intent:** As in Step 1.
**Commit (code):** (this step's commit; its hash is in Step 4)

### What I did
- `hir/tk/passes.js`. Its helpers are `edgesInto`, `graphOf` (successors deduplicated, as the book's `digraph` does),
  `substitute`, `baseOf`, `takenOf` and `modref`. The passes are `dce` (`tk.seq` of `dceFunctions` and `unused`) and
  `gvn`.
- Toolkit: `value.replaceUses(x)` (compiler-workbench 6bf0780, 7ed5bf1).
- `scripts/03-pass-check.js [GAMES] [SEL] [--chain]` times the conversions apart from the pass.

### Why
- **Why `replaceUses`:** the book's gvn leaves the duplicates for dce. The toolkit's `replaceWith` erases them, so the
  ported pass's module would differ from the book's after gvn, even though the final module after dce is the same.
  `replaceUses` keeps the pass-by-pass check exact.

### What worked
- `dce`, all games:
  - `sml: 265 regions, 0 final modules differ (49.8 s); dce: 1590 runs, 0 differ`
  - `metroid2: 521 regions, 0 final modules differ (71.6 s); dce: 3126 runs, 0 differ`
  - `sml2: 942 regions, 0 final modules differ (94.3 s); dce: 5652 runs, 0 differ`
- `dce` chained: `sml --chain: 10 regions, 0 final modules differ`.
- `gvn`:
  - `sml: 10 regions, 0 final modules differ (7.5 s); gvn: 60 runs, 0 differ`;
  - on 30 regions, `gvn: 180 runs, 0 differ (book 1.19 s, toolkit 5.64 s, conversions 5.7 s); dce: 180 runs, 0 differ (book 0.23 s, toolkit 2.56 s, conversions 5.2 s)`;
  - all games:
    - `sml: 265 regions, 0 final modules differ (80.9 s); gvn: 1590 runs, 0 differ ...; dce: 1590 runs, 0 differ ...`
    - `metroid2: 521 regions, 0 final modules differ (118.6 s); gvn: 3126 runs, 0 differ ...; dce: 3126 runs, 0 differ ...`
    - `sml2: 942 regions, 0 final modules differ (154.8 s); gvn: 5652 runs, 0 differ ...; dce: 5652 runs, 0 differ ...`

### What didn't work
- **First run of the dce check:** `TypeError: Cannot read properties of null (reading 'forEach')` at `edgesInto`.
  `ret` and `trap` have `targets === null`. Fixed by iterating `t.edges`, which is `[]` for them.
- **I pushed compiler-workbench 6bf0780 while its QuickJS check was failing.** My `&&` chain tested only that `grep`
  matched lines of output, not that the check passed. The failure was `not a function` at
  `assert.match(k.history().at(-1), ...)`. The QuickJS harness's assert shim has no `match`, and this QuickJS has no
  `Array.prototype.at`. Fixed in 7ed5bf1: `match` added to the shim, `.pop()` in the test. Since then a commit runs only
  if the check's output contains no `FAIL`.
- **Writing the plan doc through `python3 - <<EOF` (an unquoted heredoc)** made zsh run every backticked word of the doc
  as a command substitution: `command not found: f.next++`, `permission denied: hir/p4/compile.js`, ending in
  `parse error in command substitution`. Nothing ran: the `.js` files are not executable, and the rest were not
  commands. The file was unchanged. I wrote it with the Write tool instead.

### What I learned
- **The ported passes are slow:** 5 to 11 times the book's (see "What worked"). This matters for compiling on the P4
  (GBRV-004), not on the host.

### What was tricky to build
- **Exactness hinges on small orders.**
  - The lowest-numbered name at a join is now `sort((x, y) => x.id - y.id)`.
  - The edges into a block are listed in block order, one entry per edge, as the book lists them.
  - The dominator tree's child order does not matter: siblings never see each other's table entries.

### What warrants a second pair of eyes
- **`reaches(v, b)` in `forwardLoads`** treats a value without a block (a function parameter) as reaching everywhere, as
  the book's `home.get(v) === undefined` does.

### What should be done in the future
- Profile the ported passes (proxies, `values()` copies, getters) before phase 6.

### Code review instructions
- `hir/tk/passes.js`, then run `node ttmp/.../scripts/03-pass-check.js sml 0-9` and the same with `--chain`.

### Technical details
- The results are in `build/gbrv011/03-dce-*.txt` and `build/gbrv011/03-gvn-*.txt`.

## Step 4: What the toolkit's checks cost

The user asked what the "checking wrappers" do. My answer:

- Every value, block, function and module is a `Proxy`. Its `get` hook throws, with a "did you mean", on any property
  that does not exist.
- Every mutation records history.
- Cached analyses throw when they are stale.

I had guessed that the proxies made the ported passes slow, and the user asked me to test it. I built three copies of
the toolkit, with and without proxies and history, and timed the same 30 regions in each, one after another. The
proxies account for about three quarters of the ported passes' time. Without them gvn runs at about the book's speed,
and the results stay identical.

### Prompt Context
**User prompt (verbatim):** "wht do the checking wrappers do?", then "yes, test and measure"
**Assistant interpretation:** Explain the toolkit's runtime checks, then measure how much of the slowdown they cause.
**Inferred user intent:** Know whether the toolkit's slowness is inherent, before relying on it on the P4.
**Commit (code):** see Step 5

### What I did
- `scripts/04-wrapper-cost.sh [SEL] [OUT] [REPEATS]` makes three trees under `build/gbrv011/wrapper-cost/`, each with
  its own `hir/` and `imports/irwb-toolkit/`; the rest are links.
  - A: the toolkit as vendored.
  - B: `strict()` returns its target. This is a perl patch, and the script checks that it applied.
  - C: B, with `0 && ` before every `_history.push` and module `log.push`.
- The script runs `03-pass-check.js sml 0-29` in each tree, A B C A B C, then takes a `node --cpu-prof` profile of C.
- `scripts/05-cpuprofile-top.js PROFILE [N] [RE]` gives the functions with the most self time, optionally filtered.

### Why
- The P4 compiles regions itself (GBRV-004), so a toolkit that is several times slower there would be a regression. The
  cause decides the remedy: a switch if it is the checks, a redesign if it is the data structures.

### What worked
- The timings, verbatim from `build/gbrv011/04-wrapper-cost.txt`:
  - `A run 1: ... gvn: 180 runs, 0 differ (book 0.75 s, toolkit 3.31 s, conversions 3.0 s); dce: 180 runs, 0 differ (book 0.15 s, toolkit 1.65 s, conversions 2.9 s)`
  - `B run 1: ... gvn: ... (book 0.65 s, toolkit 0.89 s, conversions 1.2 s); dce: ... (book 0.13 s, toolkit 0.39 s, conversions 1.1 s)`
  - `C run 1: ... gvn: ... (book 0.57 s, toolkit 0.72 s, conversions 1.0 s); dce: ... (book 0.11 s, toolkit 0.29 s, conversions 1.0 s)`
  - `A run 2: ... gvn: ... (book 0.69 s, toolkit 3.00 s, conversions 3.0 s); dce: ... (book 0.13 s, toolkit 1.35 s, conversions 2.9 s)`
  - `B run 2: ... gvn: ... (book 0.67 s, toolkit 0.83 s, conversions 1.2 s); dce: ... (book 0.13 s, toolkit 0.33 s, conversions 1.1 s)`
  - `C run 2: ... gvn: ... (book 0.67 s, toolkit 0.83 s, conversions 1.2 s); dce: ... (book 0.12 s, toolkit 0.34 s, conversions 1.1 s)`
- Every run reported `0 final modules differ` and `0 differ` for both passes.
- The profile of C, filtered to the toolkit and the ported passes, showed 3.08 s of 13.1 s.
  - Most of it was the conversions' builder: `_make`, `newValue`, the builder proxy's `get`, `loc`, `id`.
  - Then the passes' own algorithm: `inOf` 0.20 s, `transfer` 0.11 s, `forwardLoads` 0.11 s, `visit` 0.09 s. The
    book's `inOf` takes 0.31 s in the same profile.

### What didn't work
- My first count of running node processes (`ps aux | grep -c ...`) said 2. They were the shell running my own command
  line; nothing else was running.

### What I learned
- **The proxies cost a factor of about 4 in passes that read many properties:** gvn went from 3.16 s to 0.86 s, and dce
  from 1.50 s to 0.36 s. History recording barely shows.
- **Correction to Step 3's figures** (5.64 s against 1.19 s for gvn): I took them while the full gvn check ran three
  node processes on this 8-core machine. The ratios were close to the clean ones (A: 4.4 times and 10.7 times), but the
  absolute times were about 1.7 times too high.

### What was tricky to build
- **Making the copies load their own toolkit.** Node resolves a symlinked module to its real path, so `hir/` had to be
  copied, not linked: otherwise `hir/tk/hir.js` would load the worktree's toolkit. `recomp/` and the book can be links,
  because they are the same in all three.

### What warrants a second pair of eyes
- **Only the toolkit objects lose their proxies.** The builder's proxy dispatches `b.add(...)` to ops, so it stays in all
  three variants. It shows in the conversions (`get` at `ir.js:1005`), not in the passes.

### What should be done in the future
- **A switch in the toolkit** (upstream): `strict()` becomes the identity when checks are off, for compiling as opposed
  to developing passes. Then measure under QuickJS, which is what the P4 runs.

### Code review instructions
- `scripts/04-wrapper-cost.sh` (the patches and their checks) and `scripts/05-cpuprofile-top.js`. To rerun:
  `ttmp/.../scripts/04-wrapper-cost.sh 0-29 build/gbrv011/wrapper-cost 2` from the repository root, about 5 minutes.

### Technical details
- The profile is in `build/gbrv011/wrapper-cost/prof/*.cpuprofile`, and the output in `build/gbrv011/04-wrapper-cost.txt`.

## Step 5: The checks become a mode; the ported passes at nearly the book's speed

The user asked for a mode that turns the toolkit's checks and proxies on, off by default for speed, and then to go on
porting. The toolkit side is IRWB-143's diary, Step 6, and compiler-workbench 8eefd0a. Here I synced it and timed the
same 30 regions in both modes. The results are identical in both. With the default, gvn takes 1.3 times the book's time
and dce 2.9 times. Before, they took 4.4 and 10.7 times.

### Prompt Context
**User prompt (verbatim):** "ok, make a mode to enable checks / proxies (off by dfault for speed)", then "then continue. Don't forget to keep a diary"
**Assistant interpretation:** Make the switch upstream, bring it here, measure; then continue the port (phase 2).
**Inferred user intent:** A fast toolkit by default, with the diagnostics on request; steady progress, documented.
**Commit (code):** 8be8031 (Steps 1-3), e177e2c (Step 4); this step's commit: see Step 6

### What I did
- `scripts/01-sync-toolkit.sh`: `synced imports/irwb-toolkit from 8eefd0abd2609605d31aff2c6314724627ce6064 (0 uncommitted)`.
- `node .../03-pass-check.js sml 0-29`, then the same with `TK_CHECKS=1`.
- The plan doc (§4, §7) updated.

### Why
- To confirm on the real passes what the toolkit's benchmark showed.

### What worked
- Checks off (default): `sml: 30 regions, 0 final modules differ (13.5 s); gvn: 180 runs, 0 differ (book 0.83 s, toolkit 1.11 s, conversions 0.9 s); dce: 180 runs, 0 differ (book 0.15 s, toolkit 0.43 s, conversions 0.9 s)`
- `TK_CHECKS=1`: `sml: 30 regions, 0 final modules differ (22.4 s); gvn: 180 runs, 0 differ (book 0.79 s, toolkit 3.74 s, conversions 3.7 s); dce: 180 runs, 0 differ (book 0.16 s, toolkit 1.65 s, conversions 3.6 s)`

### What didn't work
- N/A

### What I learned
- The conversions also got faster: 0.9 s, against 1.2 s with variant B of Step 4. B kept the builder's proxy; now op
  methods are real methods.

### What was tricky to build
- N/A (the toolkit side is in IRWB-143's diary)

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- Run the pass checks with `TK_CHECKS=1` while porting: a misspelled member then throws at once, instead of quietly
  reading `undefined`.

### Code review instructions
- `imports/irwb-toolkit/SOURCE`, then rerun the two commands above.

### Technical details
- N/A

## Step 6: fold and cfg ported; the toolkit gets a builder into existing code and block removal

Two more passes are ported: fold (with the book's bounds analysis from `flow.js`) and cfg. Both change values in place
or change the control flow, which the toolkit could not yet express. It lacked a builder positioned in an existing
function and a way to remove blocks. The subagent addressing PR #3's review owned the `irwb-143/toolkit` branch, so I
made those additions on a separate branch and worktree, `irwb-143/blocks`, to be rebased onto its work. Both passes
match the book on every run checked so far, and so does the chained pipeline.

### Prompt Context
**User prompt (verbatim):** see Step 5 ("then continue. Don't forget to keep a diary")
**Assistant interpretation:** Continue phase 2, pass by pass, with this diary kept current.
**Inferred user intent:** Steady, verified progress on the port.
**Commit (code):** (this step's gb-riscv32 commit: see Step 7); compiler-workbench `irwb-143/blocks` b712439, d194e5d (not
pushed yet)

### What I did
- Toolkit, on `irwb-143/blocks` (worktree `.claude/worktrees/irwb-143-blocks` of compiler-workbench, from 8eefd0a):
  - `fn.builder(at)`: a builder at the end of a block, or just before a value;
  - `fn.removeBlocks(blocks)` and `block.remove()`. They refuse the entry, a block that something still branches to, and
    a value used outside the blocks removed;
  - `block.params` and `block.phis` read only the leading values (see "What I learned");
  - test file `test/blocks.test.mjs`.
- `scripts/01-sync-toolkit.sh` records the branch it copied from (it said `irwb-143/toolkit` whatever the source was).
  `imports/irwb-toolkit/SOURCE`: `compiler-workbench d194e5d1a9b9e91296dca35bc542ac086be995dd (branch irwb-143/blocks)`.
- `hir/tk/passes.js`:
  - `bounds` and `returnBounds` (the book's flow.js), and `removeUnreachable`;
  - `fold`, with `bitsOf` and `romAt`;
  - `cfg`.

### Why
- **fold changes instructions in place:** a value becomes `const k`, an `and` becomes an `ltu`. The toolkit's mutations
  have no "change the op". So the port replaces the value with a new one, created by `replaceWith`'s builder with
  `b.id(old.id)`, in the same place and with the same number. All lookups go through `cur`, a map from number to the
  value holding it now, so a replaced value is never used afterwards.

### What worked
- `TK_CHECKS=1 node .../03-pass-check.js sml 0-9` with fold:
  `sml: 10 regions, 0 final modules differ (15.2 s); fold: 40 runs, 0 differ (book 0.34 s, toolkit 5.91 s, conversions 0.9 s); ...`
- With cfg: `cfg: 50 runs, 0 differ`.
- Chained, `--chain` on SML 0-19:
  `sml --chain: 20 regions, 0 final modules differ (31.4 s); fold: 80 runs, 0 differ ...; gvn: 120 runs ...; dce: 120 runs ...; cfg: 100 runs, 0 differ ...`
- Toolkit tests: `pass 21, fail 0` in both modes; QuickJS 6 runs with `failed 0` and `exit=0`.

### What didn't work
- My first blocks test expected 12 from `mod.run('f', [0])`. After the branch was replaced by a jump to `yes`, the
  function returns `1 + 0 + 10 = 11`. The code was right and the expectation wrong.
- The QuickJS check exited 1 when `$OUT` did not exist yet. It ran after `mkdir -p`.

### What I learned
- **fold was 3.1 times slower than the book** with checks off (`fold: 120 runs, 0 differ (book 0.74 s, toolkit 2.32 s, ...)`).
  The profile's top entry was `ir.js:516`, the `block.params` getter, at 0.72 s. It filtered all of a block's values,
  and `bounds` called it for every edge argument in every round. With the leading-values getter and the call hoisted:
  `fold: 120 runs, 0 differ (book 0.62 s, toolkit 0.91 s, conversions 0.4 s)`, 1.5 times.

### What was tricky to build
- **Merging blocks in cfg.** The jump is erased first. Then the successor's values (not its parameters) move up in
  order with `moveTo`, which appends because the block has no terminator for the moment. The successor's terminator
  arrives last and becomes the block's.
- **Substitutions.** The successor's parameters are substituted only at the end of the round, together, with chains
  resolved, as the book's `substitute` does. The emptied blocks are removed after that.

### What warrants a second pair of eyes
- **The "no origin" jump.** When cfg turns a branch with two equal edges into a jump, the jump gets no origin
  (`loc(null)`), because the book writes `{ op: 'jump', to: t.then }` without `o`. The other jumps keep theirs.
- **Phis and parameters in one block.** `_leading('arg')` assumes a block never mixes the two. No IR here does.

### What should be done in the future
- After the subagent's review fixes land: rebase `irwb-143/blocks` onto `irwb-143/toolkit`, run both test runners, push.

### Code review instructions
- `hir/tk/passes.js` from `// --- bounds` on. Run `TK_CHECKS=1 node ttmp/.../scripts/03-pass-check.js sml 0-9`, then
  `... sml 0-19 --chain`.

### Technical details
- The full three-game results are in `build/gbrv011/06-fold-*.txt` (dce, gvn, fold).

## Step 7: ssa, promote, licm, dse and splitbr ported; which passes fire on the games; the book corpus

Five more passes are ported: ssa (the book's `toSSA`), promote, licm, dse and splitbr. That makes nine of O2's twelve.
The full cfg check from Step 6 finished with 0 differences. A full check of the six passes then ported, over all
1,728 regions, also found 0 differences.

That check also counted, for the first time, the runs in which the book's pass changed the module at all. On our
three games, devirt, inline, promote, dse and splitbr never change anything, and licm changes one run. A pass that
changes nothing agrees with its port trivially, so those passes needed other test inputs. The book provides them: its
own engines on its own synthetic programs, where every pass fires. `scripts/06-book-corpus.js` runs O2 on those 15
modules and checks each ported pass wherever O2 runs it. On them promote, licm, dse and splitbr all fire, and all match
the book.

### Prompt Context
**User prompt (verbatim):** see Step 5 ("then continue. Don't forget to keep a diary")
**Assistant interpretation:** Continue phase 2, pass by pass, with this diary kept current.
**Inferred user intent:** Steady, verified progress on the port.
**Commit (code):** the gb-riscv32 commit that adds this step (hash in Step 8); compiler-workbench `irwb-143/blocks`
404985b (not pushed yet)

### What I did
- `hir/tk/passes.js`:
  - `ssa`: `toSSA` from `lib/hir/ssa.js`;
  - `promote`, `licm`, `dse`, `splitbr`.
- Toolkit, on `irwb-143/blocks`, commit 404985b: `fn.addBlock(name, { before | after })`. A block put before the entry
  becomes the entry. `b.block(name, at)` passes the place on. One more test; 22 pass in both modes; QuickJS
  `failed 0`, `exit=0`. Synced: `imports/irwb-toolkit/SOURCE` names 404985b.
- `scripts/03-pass-check.js`:
  - counts, per pass, the runs in which the book's pass changed the module ("changed something");
  - counts the same for the passes not ported yet ("not ported: ...").
- `scripts/06-book-corpus.js` (new): the book corpus check (below).

### Why
- **The census decides what the book corpus is for.** The games' regions are the oracle for byte-identical machine
  code, but they cannot test a pass that never fires on them. The book corpus can.

### What worked
- The full cfg check from Step 6 (`build/gbrv011/07-cfg-*.txt`):
  - SML: `cfg: 1325 runs, 0 differ`;
  - Metroid II: `cfg: 2605 runs, 0 differ`;
  - SML2: `cfg: 4710 runs, 0 differ`.
- The full check with six passes ported (ssa, fold, gvn, dce, cfg, promote; `build/gbrv011/08-census-*.txt`, checks off,
  the three games in parallel), runs checked and runs in which the book's pass changed something:

  | Pass | SML | Metroid II | SML2 | Differences |
  |---|---|---|---|---|
  | ssa | 530 (265) | 1,042 (521) | 1,884 (942) | 0 |
  | fold | 1,060 (180) | 2,084 (312) | 3,768 (440) | 0 |
  | gvn | 1,590 (564) | 3,126 (1,015) | 5,652 (1,689) | 0 |
  | dce | 1,590 (651) | 3,126 (1,254) | 5,652 (2,149) | 0 |
  | cfg | 1,325 (322) | 2,605 (593) | 4,710 (1,091) | 0 |
  | promote | 265 (0) | 521 (0) | 942 (0) | 0 |

  Not ported at that time, runs that changed something: cases 135, 240 and 340; licm 0, 0 and 1; devirt, inline, dse
  and splitbr 0 everywhere.
- The book corpus with seven passes ported (`build/gbrv011/09-book-corpus.txt`): 15 modules (templates on 6 programs,
  blocks on 3, static on 6), `exit=0`. Every ported pass agrees:
  - `promote: 15 runs (15 changed something), 0 differ`;
  - `licm: 15 runs (15 changed something), 0 differ`;
  - `ssa`, `fold`, `gvn`, `dce` and `cfg`: also 0 differences.

  It also showed that the unported dse changes 4 of the 15 modules.
- dse and splitbr, ported afterwards, on the `blocks` engine (3 modules):
  `dse: 3 runs (3 changed something), 0 differ`; `splitbr: 3 runs (3 changed something), 0 differ`.
  On templates/crc: `splitbr: 1 runs (1 changed something), 0 differ`.
- With checks on (`TK_CHECKS=1`), SML 0-29 with licm: every pass `0 differ`.

### What didn't work
- `grep -rln "optimize(" $B --include=*.js` failed in zsh with `(eval):1: no matches found: --include=*.js`: zsh expands
  the unquoted glob. I listed the directories explicitly instead.

### What I learned
- **Most of O2 does nothing on our games.** devirt, inline, promote, dse and splitbr never change a region of the three
  games, and licm changes one. Only ssa, fold, gvn, dce, cfg and cases shape the games' code. I have not yet looked into
  why (a region module's shape: its functions, calls and state accesses).
- **Speed with checks off** (the census, three processes at once): fold 1.5 times the book's time, gvn 1.2, dce 2.5,
  cfg 1.4, ssa 1.5, promote 1.2.

### What was tricky to build
- **Numbering new values in the book's order.** The book numbers with `f.next++` as it goes; the toolkit numbers values
  in the order they are created. So the port creates them in the book's order:
  - promote: block by block, a replaced load or store's values, then a call's write-backs, then its reloads, then a
    return's write-backs, and the entry's loads last;
  - a replaced load keeps its number through `b.id(v.id)`. A signed load gets a new `lget` first, then the `sext` with
    the old number, as in the book.
- **licm's preheader.** The book splices it in before the header, and the entry is whatever block comes first; the
  toolkit names its entry explicitly. That is why `addBlock(name, { before })` makes a block put before the entry the
  entry.
- **splitbr's sinking.** The book walks the block from the end and puts each sunk value at the front of the new block.
  `moveTo` appends before the terminator. The port therefore decides from the end, as the book does, counting the uses
  of the values already chosen as uses in the new block, then moves the chosen values in their original order.
- **splitbr's use counts are the book's.** After a split the book counts both edges' arguments once more, although only
  the then edge's are now read twice. The port keeps the same counts, because they decide what sinks.

### What warrants a second pair of eyes
- **splitbr's hint.** For an `or`, the first branch keeps the hint as it is (the book spreads `...t`); the new branch
  gets it only if truthy (`...(t.hint ? { hint } : {})`). The port does the same: `hint` and `hint ? hint : undefined`.
- **Keys split on ':'.** dse, like the book, splits field keys on ':' and would misread a global whose name contains
  one. No global's name does.

### What should be done in the future
- Port devirt, inline and cases.
- With all twelve ported: the full three-game check, `--chain` on all regions, and the book corpus.
- Rebase `irwb-143/blocks` onto `irwb-143/toolkit` after the review subagent's work; push.

### Code review instructions
- `hir/tk/passes.js` from `// --- ssa` on.
- Run `node ttmp/.../scripts/06-book-corpus.js blocks` (about 25 s), then `TK_CHECKS=1 node ttmp/.../scripts/03-pass-check.js sml 0-9`.

### Technical details
- Run the corpus check as `node 06-book-corpus.js [ENGINES] [PROGRAMS]`, for example `templates,static crc,sieve`. It
  builds the modules from the book's sources (`tools/hir/measure.js`); no ROM file is read.
- static/cold is the largest module: 83,003 instructions before O2, 35 s.

## Step 8: All twelve O2 passes ported; phase 2 done

The last three passes, cases, devirt and inline, are ported. All twelve O2 passes now run as toolkit passes and decide
exactly as the book's do, on every input we have:
- **Pass by pass:** 51,840 runs over all 1,728 regions of the three games, plus the 15 modules of the book corpus, where
  every pass fires.
- **Chained:** the ported passes replace the book's through the whole pipeline. On every region the final module
  equals `compileRegion`'s.

Meanwhile the user merged compiler-workbench #2 and #3, then #4 (my block API) and #5 (the subagent's user guide).
gb-riscv32 now vendors main.

### Prompt Context
**User prompt (verbatim):** see Step 5 ("then continue. Don't forget to keep a diary"); then "merged compiler-workbench #2
and #3 btw" and "merged #4 and #5 too"
**Assistant interpretation:** Finish phase 2. Move the toolkit work onto the merged main: a new PR for what the port
needs, and a sync from main.
**Inferred user intent:** The port proceeds on the reviewed, merged toolkit.
**Commit (code):** Step 7's commit is a6252b2. This step's commit is named in Step 9.

### What I did
- `hir/tk/passes.js`:
  - **cases:** `sinkCases`, `mergeCompare`;
  - **devirt:** `devirtModule`;
  - **inline:** `inlineModule`, `inlineAt`.
  - `unused` is now `unusedModule`, a function that inline calls between its rounds.
- **compiler-workbench:**
  - **PR #3 merged mid-work.** I told the review subagent to stop pushing to `irwb-143/toolkit` and to put the
    guide on a new branch. It became PR #5.
  - **PR #4.** I rebased `irwb-143/blocks` onto main 496f57d. Its commits are now 48d05cf, d940e4b and 601ff5f, followed
    by the diary commit 9e7df59. I opened PR #4 for it, then added 48a102a,
    `value.moveTo(block, { before })`, for phase 3's sink.
  - **Both merged.** Main is 70a57af.
- **The sync.** `imports/irwb-toolkit` is synced from main (detached checkout at 70a57af). `01-sync-toolkit.sh` now
  records the remote branch that points at a detached checkout; `SOURCE` says `(branch origin/main)`.

### Why
- **Numbering in inline.** The book numbers the copy's values lazily, at first sight, block by block: parameters, each
  instruction's operands, then its result, then the terminator's operands and edge arguments. A value can be numbered
  at a use, before its definition. The toolkit numbers a value when it is created, and a value can be created only
  after its operands. So the port first reserves the numbers in the book's order (`f.nextId++`). It then creates the
  values with those ids, block by block, in an order where operands exist (as `fromBook` does). Terminators come last.
  This relies on `b.id(n)` not advancing the counter, which the subagent's guide now documents.
- **devirt's counter is module-wide**, as in the book. Once one call in the module is devirtualized, every later
  function gets its unreachable blocks removed.

### What worked
- On templates/crc, the first try:
  - `devirt: 1 runs (1 changed something), 0 differ`;
  - `inline: 1 runs (1 changed something), 0 differ`.
- With cases, checks on, SML 0-29: `cases: 30 runs (19 changed something), 0 differ`.
- The full check, all twelve ported, checks off (`build/gbrv011/10-*.txt`):
  - **Book corpus:** 15 modules, `exit=0`. Every pass changed something in some module, and every pass
    `0 differ`; devirt, inline, promote, cases, splitbr and licm `15 runs (15 changed something)`, dse 4 of 15.
  - **Pass by pass**, per game: `0 final modules differ`, and every pass `0 differ`:
    - SML: 265 regions, 144.5 s;
    - Metroid II: 521 regions, 213.4 s;
    - SML2: 942 regions, 270.9 s.

    That is 30 runs per region, 51,840 in all.
  - **Chained:**
    - `sml --chain: 265 regions, 0 final modules differ (85.6 s)`;
    - `metroid2 --chain: 521 regions, 0 final modules differ (123.9 s)`;
    - `sml2 --chain: 942 regions, 0 final modules differ (153.1 s)`.
- On the rebased block branch and on main: `npm test` passes, 25 and then 26 tests, in both modes. QuickJS: `exit=0`.
- After each re-sync (blocks branch, then main), SML 0-29: every pass `0 differ`.

### What didn't work
- Nothing failed in this step.

### What I learned
- **Speed with checks off**, port against book on the games, from the per-pass check (three processes at once):
  - gvn 1.2 times and fold 1.6;
  - dce 2.5–2.8;
  - cfg 1.4;
  - cases about 0.5. I have not profiled why; one difference is that the book rebuilds its use lists for each switch,
    while the toolkit keeps them.
  - devirt, inline, dse and splitbr do nothing on the games, so only their scans count.

### What was tricky to build
- **sinkCases renames under a case.** Uses in the blocks a case dominates read that case's copies, and under a case of
  one key the switch's value is that key. Terminator arguments sit in the same flat argument list as the own operands,
  so `setArg` renames edge arguments too. After the renaming, the moved originals have no uses and are erased together.
- **A copy of any value** is `b[v.kind](...args, { ...v.attrs })`: the builder takes one trailing object as the
  attributes.

### What warrants a second pair of eyes
- **The `inlineN` counter.** The book's is process-wide and never reset; it goes into the copies' block names. The port
  keeps its own, equally process-wide. The two stay in step only if they start equal and inline the same calls. That
  holds in the checks, where both run on every input, but in a process that mixes book and ported inlining they would
  drift. On the games, inline never fires.
- **A void `calli`.** The book's devirt makes the direct call as `{ op: 'call', a, f }`, without a `void` field even when
  the `calli` had no value. The port sets `void: true`, because the toolkit decides from it whether the call has a
  result. devirt never rewrote a void `calli` in the corpus (the two would differ there), and it never fires on the
  games, so this case is unchecked.

### What should be done in the future
- Phase 3, the cleanup stage (Step 9).
- Phase 2 leaves the conversions in place around each ported pass. A pipeline that stays in the toolkit from build to
  encode needs phases 4 and 5.

### Code review instructions
- `hir/tk/passes.js` from `// --- cases` on.
- Run `node ttmp/.../scripts/06-book-corpus.js templates crc`, then `node ttmp/.../scripts/03-pass-check.js sml 0-29 --chain`.

### Technical details
- Results: `build/gbrv011/10-corpus-all12.txt`, `10-pass-<game>.txt`, `10-chain-<game>.txt`.

## Step 9: The cleanup stage ported (phase 3)

`hir/ours/bits.js`, our four clean-ups after O2 (thread, fold add chains, known bits, sink), is now a toolkit pass,
`hir/tk/cleanup.js`. It decides exactly as bits.js on all 1,728 regions. Chained, every stage from O2's start to the end
of the post passes now runs in the toolkit, and on every region the final module is identical to `compileRegion`'s.
`sink` needed one more toolkit method, `value.moveTo(block, { before })`. It is in PR #4, which the user merged.

### Prompt Context
**User prompt (verbatim):** see Step 5 and Step 8
**Assistant interpretation:** Continue with phase 3.
**Inferred user intent:** Steady, verified progress on the port.
**Commit (code):** the commit that adds Steps 8 and 9 (hash in Step 10)

### What I did
- `hir/tk/cleanup.js`:
  - `cleanup`, `cleanupWith(opts)`, `cleanupFunctions`;
  - inside: `threadEdges`, `foldAdds`, `knownBits`, `sinkValues`.
- `scripts/03-pass-check.js` checks the cleanup stage as one more pass, `cleanup`. In `--chain` mode the port replaces
  it too.
- compiler-workbench 48a102a (in PR #4, merged): `value.moveTo(block, { before: value })`, also within a block. 26 tests
  pass in both modes; QuickJS `exit=0`.

### Why
- **sink puts a value at the top of the successor, ahead of what is there,** one value at a time, from the end of the
  source block. The book does this with `unshift`. `moveTo` could only append before the terminator.

### What worked
- First try, `TK_CHECKS=1`, SML 0-29: `cleanup: 30 runs (29 changed something), 0 differ`.
- The full check, checks off (`build/gbrv011/11-*.txt`):
  - SML: `cleanup: 265 runs (250 changed something), 0 differ`;
  - Metroid II: `cleanup: 521 runs (487 changed something), 0 differ`;
  - SML2: `cleanup: 942 runs (868 changed something), 0 differ`.

  Every other pass: `0 differ`; every game `0 final modules differ`.
- Chained, with O2, cleanup and post all in the toolkit:
  - `sml --chain: 265 regions, 0 final modules differ (61.5 s)`;
  - `metroid2 --chain: 521 regions, 0 final modules differ (89.5 s)`;
  - `sml2 --chain: 942 regions, 0 final modules differ (112.4 s)`.

### What didn't work
- **The first version was slow:** `cleanup: 30 runs ... (book 0.72 s, toolkit 2.37 s ...)`, 3.3 times the book's time.
  The profile (`node --cpu-prof`, then `scripts/05-cpuprofile-top.js`) put the toolkit's `get edges` (frag.js:159, and
  the slicing at :162) at about 1 s. knownBits read `t.edges[e].args[k]` for every parameter, every incoming edge and
  every round, and the getter rebuilds all of a terminator's edge lists on each call. Nothing changes the function
  during the fixpoint, so the port now reads each block's parameters, values and incoming edge arguments once. After
  that: `book 0.64 s, toolkit 0.84 s`, twice in a row.
  On all games: SML 2.31 / 3.03 s, Metroid II 3.49 / 4.71 s, SML2 4.18 / 5.39 s, about 1.3 times.

### What I learned
- **`t.edges` is a computed view, not a field.** That keeps it always right after `setEdge`, but code that reads it in a
  loop should hoist it. The same pattern is in the ported dse and forwardLoads (`t.edges[e].args` in `inOf`). They are
  within 1.2 to 2.8 times the book's time; hoisting there is a later optimization.

### What was tricky to build
- **thread's "constant outside J"** is judged by the values that were constants when the round began, as the book's
  `defs` snapshot is. A constant that thread adds during the round does not count until the next one.
- **thread numbers before it knows.** The book takes a number (`f.next++`) for each constant an edge would need before it
  knows whether the edge can be threaded, and keeps the number when it cannot. The port reserves numbers the same way
  (`f.nextId++`). It creates the constants, with those ids, only for an edge it threads.
- **foldAdds mutates in place.** The book rewrites the instruction itself (`i.op = 'add'`, `i.a = [x, k]`), so later
  look-ups see the new add. The port replaces the value with an add of the same number, after the new constant.
  `replaceWith` redirects every use, so later chains see the add. A loop over a block's values works on a copy taken
  before the changes, as the book's loop over `b.insts` does.

### What warrants a second pair of eyes
- **threadEdges removes unreachable blocks** with `removeUnreachable` (`f.removeBlocks`), which refuses a block whose
  value a reachable block still uses. The book only filters its block list and leaves the check to `IR.verify`. A
  module the book would reject would therefore throw in the port, not pass silently.

### What should be done in the future
- Phase 4: the frontend, `hir/ours/module.js`, building directly with the toolkit's builder.
- Phase 5: the backend.

### Code review instructions
- `hir/tk/cleanup.js`. Run `TK_CHECKS=1 node ttmp/.../scripts/03-pass-check.js sml 0-29`, then
  `node ttmp/.../scripts/03-pass-check.js sml 0-29 --chain`.

### Technical details
- Results: `build/gbrv011/11-pass-<game>.txt`, `11-chain-<game>.txt`.

## Step 10: The frontend builds into the toolkit (phase 4); the toolkit compiler's machine code

The frontend now builds each region straight into a toolkit module. `hir/ours/module.js` and `hir/ours/sem.js` are
written against the book's builder, so `hir/tk/build.js` gives them a builder with the same interface that builds into
the toolkit. The frontend code itself does not change. On every region the module it builds is the book build's.

With that, everything from the frontend to the post passes runs in the toolkit without a conversion between stages.
`hir/tk/compile.js` (`compileRegionTk`) is the toolkit counterpart of `compileRegion`. Its backend is still the existing
one, run on the converted module. `scripts/08-machine-code-check.js` encodes both compilers' output and compares the
bytes. It is the check the plan was built around: the GBRV-006 sizes and CRCs, without and with compressed instructions.

### Prompt Context
**User prompt (verbatim):** see Step 5 and Step 8
**Assistant interpretation:** Continue with phase 4, and check the machine code as soon as the toolkit can produce it.
**Inferred user intent:** The same machine code from a compiler built on the toolkit.
**Commit (code):** see Step 11

### What I did
- `hir/tk/build.js`:
  - `FuncBuilder`, the book builder's interface over the toolkit;
  - `createModule(tm)`;
  - `regionsModuleTk`: the host stubs (parsed from the same text and converted once), then one function per group, then
    the tail stand-ins.
- `hir/ours/module.js` exports `regionFunction`, `HOST` and `TAIL`; nothing else changes. `hir/tk/hir.js` exports
  `importFunc`.
- `hir/tk/compile.js`: `compileRegionTk`.
- `scripts/07-build-check.js`: the build stage, book against toolkit.
- `scripts/03-pass-check.js --chain`: the whole HIR pipeline, from the frontend to the post passes, in the toolkit. The
  module is converted once, at the end, for the comparison. The line also times the book's own pipeline over the same
  stages.
- `scripts/08-machine-code-check.js`: machine code, reference against toolkit.

### Why
- **An adapter, not a rewrite of the frontend.** The frontend is about 660 lines of our own SM83 lowering, and nothing
  in it depends on the IR it builds. It treats values as opaque handles; it uses only `mb.func`, `fb.block` / `at` /
  `cur`, a block's `params`, one method per op and the terminators. One frontend source for both IRs is better than a
  fork that would have to be kept in step.
- **Numbering:**
  - the function's parameters take ids 0..n-1, then `nextId = n`;
  - a block's parameters are numbered when the block is made;
  - a value is numbered when it is emitted.

  That is the book builder's order.
- **The entry is the first block made,** as in the book. The toolkit makes its entry with the function, so the adapter
  names it when the frontend asks for its first block.

### What worked
- `TK_CHECKS=1`, SML 0-29: `sml: 30 regions, 0 differ (build: book 0.08 s, toolkit 0.68 s)`.
- All games, checks off (`build/gbrv011/12-build.txt`):
  - `sml: 265 regions, 0 differ (build: book 0.22 s, toolkit 0.61 s)`;
  - `metroid2: 521 regions, 0 differ (build: book 0.28 s, toolkit 0.78 s)`;
  - `sml2: 942 regions, 0 differ (build: book 0.36 s, toolkit 1.08 s)`.
- `--chain`, the whole HIR pipeline in the toolkit, SML 0-29:
  `30 regions, 0 final modules differ (10.2 s); HIR pipeline (build to post): book 2.63 s, toolkit 3.58 s`.
- Machine code, SML 0-29:
  `30 regions, 0 differ in machine code; bytes norvc 250,000, rvc 177,368; compile: reference 5.90 s, toolkit 6.31 s`.
- `--chain` on all games, one after another on an otherwise idle machine (`build/gbrv011/13-chain-*.txt`):

  | Game | Regions | Final modules differ | HIR pipeline: book | toolkit |
  |---|---|---|---|---|
  | SML | 265 | 0 | 7.92 s | 10.79 s (1.36x) |
  | Metroid II | 521 | 0 | 13.28 s | 18.65 s (1.40x) |
  | SML2 | 942 | 0 | 16.75 s | 22.94 s (1.37x) |

- **Machine code on all games** (`build/gbrv011/14-machine-code.txt`, `exit=0`). The machine code (sizes and CRCs,
  norvc and rvc) is identical on every region:

  | Game | Regions | Differ | norvc bytes | rvc bytes | Compile: reference | toolkit |
  |---|---|---|---|---|---|---|
  | SML | 265 | 0 | 771,340 | 553,016 | 12.93 s | 14.66 s |
  | Metroid II | 521 | 0 | 1,158,652 | 831,932 | 17.42 s | 20.66 s |
  | SML2 | 942 | 0 | 1,887,392 | 1,337,424 | 24.00 s | 27.89 s |

  SML's totals are GBRV-006's (771,340 and 553,016 bytes). With the base address advanced as GBRV-006 did, the SML run
  gives the same totals and 0 differences (`14-machine-code-sml-gbrv006-base.txt`).

### What didn't work
- **The base address.** My first version of 08 advanced it by the encoded size; GBRV-006's script advances it by
  `layoutSize`, rounded up to 64. The comparison was valid either way, since both compilers use the same base, but the
  script now follows GBRV-006, so that its totals are that script's. The totals did not change.

### What I learned
- **The plan's goal, "the same machine code", now holds** for the compiler with its whole Host IR half on the toolkit:
  1,728 regions of three games, two encodings, byte for byte.
- **Speed.** The toolkit's HIR pipeline takes 1.4 times the book's time; the whole compile, backend included, 1.13 to
  1.19 times. The backend is the larger part of a compile.

### What was tricky to build
- Nothing beyond the entry's name. A builder whose interface matches the book's, and a frontend that treats values as
  handles, made the frontend's port an adapter.

### What warrants a second pair of eyes
- **The adapter renames the toolkit's entry block** (`blk.name = label`) when the frontend asks for its first block.
  `Block.name` is a plain field, but nothing in the toolkit's API promises that renaming is safe.

### What should be done in the future
- Phase 5, the backend: whether and how to port it is a decision for the user (selection, the allocator and the
  machine-code clean-ups are register-based, unlike the HIR).
- Phase 6: the toolkit compiler under QuickJS on the P4 (bundle, compile time, heap).

### Code review instructions
- `hir/tk/build.js`, `hir/tk/compile.js`. Run:
  - `node ttmp/.../scripts/07-build-check.js sml 0-29`;
  - `node ttmp/.../scripts/03-pass-check.js sml 0-29 --chain`;
  - `node ttmp/.../scripts/08-machine-code-check.js sml 0-29`.

### Technical details
- `compileRegionTk(rom, rec, k, { L, tag })` returns `{ tm, m, mfs, group, ms }`, where ms has build, o2, post, convert
  and alloc. `m` and `mfs` go to `hir/p4/encode.js` `encodeModule` as compileRegion's do.

## Step 11: The user's choice: port the backend too; main merged; the machine IR as a toolkit IR, losslessly

I asked the user where to go after phase 4. They chose to port the backend too, and to merge the work into main now.
Main is fast-forwarded to a4986ad (local; not pushed).

The backend's first step mirrors phase 1: its machine IR as a toolkit IR, `hir/tk/mir.js`, with conversions both ways.
A round trip through it changes nothing after any backend stage, on any region.

### Prompt Context
**User prompt (verbatim):** answers to my two questions: next phase "Port the backend too"; merge "Merge into main now
(Recommended)"
**Assistant interpretation:** Fast-forward gb-riscv32 main to the port branch, then start phase 5 with the same method
as the HIR: a lossless IR, then the stages one by one, then the machine code.
**Inferred user intent:** One framework from the guest's blocks to the machine code, proven equal at every step.
**Commit (code):** Step 10's commit is a4986ad; this step's is named in Step 12.

### What I did
- `git -C <main checkout> merge --ff-only gbrv-011/toolkit-port`. Main is at a4986ad. The main checkout had nothing
  uncommitted except its untracked `.claude/`.
- `hir/rv32/index.js` exports `calleesFirst` and `writes`, so that the checks can run allocateModule's steps one at a
  time.
- `scripts/09-mir-survey.js`: the fields of machine functions, blocks and each op's instructions, with their types,
  after every backend stage. They are the same on all three games (`build/gbrv011/15-mir-survey-*.txt`).
- `hir/tk/mir.js`:
  - `MIR`; `fromMachine`, `addMachine`, `toMachine`, `canonMf`.
  - Ops: the ISA's loads, stores, R-type, I-type and shifts, the six branches, and selection's and the allocator's
    pseudo-instructions.
  - An instruction defines no value. Its fields are attributes, all optional, and an unknown field is an error.
  - Function fields go to `fn.meta.mf`, block fields (`src`, `edgeTo`) to `fn.meta.blocks[label]`.
- `scripts/10-mir-roundtrip.js`: the round trip after each stage (select, dead, allocate, reuse, thread, order,
  thread again). It also checks that the stages, run one at a time, end in compileRegion's machine functions.

### Why
- **Registers stay attributes.** After selection a virtual register may be written more than once: the copies at a
  block's end, the allocator's spills. After allocation every register is physical. Making them SSA values would
  change the IR, not port it.
- **Branches are ordinary instructions,** not toolkit terminators. A block may end in `bcc L1; j L2`, and after layout it
  may fall through. The toolkit requires a terminator only to interpret a function and in `verifySSA`; this IR uses
  neither.

### What worked
- `TK_CHECKS=1`, SML 0-9: `210 stage round-trips, 0 differ; 0 regions' stages differ from compileRegion`.
- All games (`build/gbrv011/16-mir-roundtrip.txt`):
  - `sml: 265 regions, 5565 stage round-trips, 0 differ`;
  - `metroid2: 521 regions, 10941 stage round-trips, 0 differ`;
  - `sml2: 942 regions, 19782 stage round-trips, 0 differ`.

  For every game, `0 regions' stages differ from compileRegion`. That makes 36,288 stage round trips.

### What didn't work
- `TypeError: op lb: attr 'targets' would hide the value member 'targets'`. The toolkit refuses an attribute named like
  a member of its values. `targets` (jr's jump-table labels) and `args` (pcopy's flag) are now the attributes
  `jumpTargets` and `argsCopy`, and are named back by `toMachine`.

### What I learned
- **`where` is a Map** (the allocator's places), although the survey reported "object". `canonMf` writes Maps and Sets
  as their entries in insertion order. A plain JSON comparison would have reduced every `where` to `{}`, and so checked
  nothing.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- **All attributes are `'any?'`.** The schema catches unknown fields, but not wrong types.

### What should be done in the future
- Port the stages in order of size: dead, reuse, thread and order (`cleanup.js`, 290 lines), then select (585 lines,
  a lowering from the toolkit HIR), then the allocator (`regalloc.js`, 733 lines), then the encoder.
- A per-stage check like 03's, and a chained mode ending in 08's machine-code check.

### Code review instructions
- `hir/tk/mir.js`. Run `node ttmp/.../scripts/10-mir-roundtrip.js sml 0-9`.

### Technical details
- The survey's fields (instruction): rd, rs1, rs2, imm, cc, hint, target, targets, sym, symlo, nargs, moves, args.
  Block: label, src, edgeTo. Function: name, params, ret, tables, calls, nv, frame, shrink, spills, remat, coalesced,
  saved, where.

## Step 12: The backend in the toolkit: clean-ups, selection, allocator, encoder; the whole compiler, same bytes

The rest of phase 5. The book's four machine clean-ups are toolkit passes over the machine IR. Selection reads the
toolkit HIR and builds into the machine IR. The allocator's rewrite edits the function in place. A driver runs these
callees first, as allocateModule does, and the encoder reads the toolkit modules. `compileRegionTk` now runs the whole
compiler in the toolkit, and every region of the three games encodes to the reference's bytes, norvc and rvc.

### Prompt Context
**User prompt (verbatim):** see Step 11 ("Port the backend too")
**Assistant interpretation:** Port every backend stage, check each against the book's on every region, then the
machine code.
**Inferred user intent:** One framework from the guest's blocks to the machine code, equal at every step.
**Commit (code):** named in Step 13. The toolkit additions are compiler-workbench c50c9e9 (branch `irwb-143/mir`, not
pushed), vendored by `01-sync-toolkit.sh`.

### What I did
- **Toolkit** (compiler-workbench c50c9e9, IRWB-143 diary Step 8):
  - `value.setAttr(name, v)`: checked against the op's attrs, recorded in the value's history;
  - `fn.orderBlocks(blocks)`.
- **`hir/tk/mclean.js`:** `dead`, `reuse`, `thread` and `layout` as toolkit passes (`mdead`, `mreuse`, `mthread`,
  `mlayout`).
  - The book's facts about instructions (select.js `useDef`, `succOf`) and its frequency estimate (freq.js) run on
    read-only views of the toolkit instructions in the book's shape (`inst`, `view`).
  - Changes are `erase`, `setAttr`, `removeBlocks` and `orderBlocks`.
- **`hir/tk/select.js` (`selectFn`):** our select.js over a toolkit HIR function, building into a MIR module. Registers
  are select.js's: V0 + value id, since the toolkit keeps the book's numbers. Machine blocks are made in select.js's
  order, and an edge's copies or a switch's search are appended to blocks that already exist.
- **`hir/tk/regalloc.js` (`allocateFn`):**
  - **Steps 1–4 are the book's code.** Positions, liveness, intervals, coalescing and the scan are copied unchanged and
    run on the views. They compute with register numbers and positions only.
  - **Step 5 edits the function.** `setAttr` gives operands their physical registers. Reloads, call saves and the
    prologue go in before an instruction, and a spilled definition's store after it. A parallel copy becomes its
    moves, and `ret` becomes the epilogue plus `jalr`. A rematerialized definition, or a move to its own register, is
    erased.
  - **Result fields go to `fn.meta.mf`.**
- **`hir/tk/backend.js`:**
  - `allocateModuleTk(tm, {layout})` runs select (as a module pass named `select`), then mdead, regalloc, mreuse,
    mthread, mlayout and mthread on each function, callees first, with the clobber sets.
  - Also `calleesFirstTk` and `writesTk`.
- **`hir/tk/encode.js`:** `encodeModuleTk(tm, fns, opts)` and `layoutSizeTk`. The encoder models gas and ld on sized
  items, not on an IR, so `hir/p4/encode.js` runs unchanged on views.
- **`hir/tk/compile.js`:** `compileRegionTk` now ends in `allocateModuleTk` and returns `{tm, mm, fns}`.
  `backend: 'book'` keeps the old path, `toBook` and then allocateModule, for the checks that compare against it.
- **Scripts:**
  - `11-backend-check.js`, three modes:
    - stage by stage: dead, allocate, reuse, thread, layout, thread, each against the book's;
    - `--chain`;
    - `--full`: allocateModuleTk against allocateModule on the same module.
  - `12-select-check.js`: selection per function, plus the return bounds, plus a census of the paths taken.
  - `13-backend-corpus.js`: both backends on the book corpus, raw and after O2.
  - `08-machine-code-check.js`: the toolkit side is now compileRegionTk plus hir/tk/encode.js.

### Why
- **Selection is built by hand, not with `tk.lower`.** `tk.lower` maps each source op to target values in the matching
  block, and carries the blocks over. Selection makes blocks of its own (an edge's copies, a switch's binary search, a
  bounds check). It turns one value into several instructions, or into none (a fused comparison), and its registers
  are attributes, not values.
- **The allocator's analysis stays the book's code.** Steps 1–4 work on numbers, and a rewrite into toolkit idioms
  would only add ways to differ.
- **The rewrite is real toolkit editing.** It does not rebuild the instruction lists, so the history of each
  instruction shows which pass did what (`regalloc: attr rs1 set`).

### What worked
- **Clean-ups, stage by stage** (`build/gbrv011/17-backend-*.txt`, then with the allocator `19-backend-*.txt`):
  | Game | dead | allocate | reuse | thread | layout |
  |---|---|---|---|---|---|
  | sml | 795 runs (265 changed) | 795 (795) | 795 (4) | 1,590 (412) | 795 (236) |
  | metroid2 | 1,563 runs (521 changed) | 1,563 (1,563) | 1,563 (6) | 3,126 (695) | 1,563 (431) |
  | sml2 | 2,826 runs (942 changed) | 2,826 (2,826) | 2,826 (12) | 5,652 (1,262) | 2,826 (838) |

  Every stage gives 0 differences, and the regions' final machine functions are equal to compileRegion's.
- **`--chain`** (every stage after selection in the toolkit): 0 regions differ on any game.
- **`--full`** (allocateModuleTk against the book's backend on the same module):
  - `sml: 265 regions, 0 regions' machine functions differ`;
  - metroid2: 521, 0;
  - sml2: 942, 0.
- **Selection** (`18-select-*.txt`):
  - `sml: 265 regions, 795 functions selected, 0 differ, 0 regions' return bounds differ`;
  - metroid2: 1,563 functions, 0;
  - sml2: 2,826 functions, 0.
- **Book corpus** (`13-backend-corpus.js`, `TK_CHECKS=1`): `30 modules: 30 equal, 0 throw the same error in both,
  0 differ; 7928 functions`. It covers what the games never reach:
  - gaddr 48,441, lget 38,313, lset 41,413, calli 36, leu 354, select 1,333, trap 30;
  - blocks with shared upper parts 72, %lo accesses 246;
  - spilled values 355, rematerialized 3,561, shrink-wrapped functions 56.
- **Machine code** (`build/gbrv011/20-machine-code-tk-backend.txt`): every region of all three games, compiled by compileRegionTk (the whole compiler in the toolkit) and encoded by
  hir/tk/encode.js, has the reference's bytes:
  - `sml: 265 regions, 0 differ in machine code; bytes norvc 771,340, rvc 553,016; compile: reference 12.83 s, toolkit 16.11 s`
  - `metroid2: 521 regions, 0 differ in machine code; bytes norvc 1,158,652, rvc 831,932; compile: reference 17.90 s, toolkit 23.59 s`
  - `sml2: 942 regions, 0 differ in machine code; bytes norvc 1,887,392, rvc 1,337,424; compile: reference 24.49 s, toolkit 32.57 s`
  - `exit=0`

  The byte totals are GBRV-006's.

### What didn't work
- **I ran a check from the main checkout.** A `cd` into the compiler-workbench worktree had reset the shell to the main
  checkout, so the next command ran there: `Error: Cannot find module '/home/manuel/code/wesen/2026-12-04--gb-riscv32/hir/tk/mir.js'`.
  It had also synced the toolkit into main and written 11-backend-check.js there. I moved the script to the worktree,
  restored main's two toolkit files with `git checkout --`, and synced again in the worktree. Main's `git status`
  afterwards showed only its untracked `.claude/`.
- **`view` had no `name`**, so the allocator's one error message would have said `undefined`. Fixed before any run
  needed it.

### What I learned
- **The selection paths the games never take:** gaddr, faddr, variables, indirect calls, leu/les, sign extension,
  mul/div/rem, shrs, trap, and addresses split into %hi/%lo. Shared upper parts and %lo accesses never occur on the
  games either: offsets always fit 12 bits. In the HIR the backend sees, gaddr is always gone (12's census).
- **Not even the book corpus reaches** faddr, les, sext8, sext16, mul, divu, remu or shrs. Those cases of selectFn are
  checked by reading only.

### What was tricky to build
- **Where the allocator's rewrite inserts.** The book builds each block's new instruction list in one pass:
  - before an instruction: pending restores, call saves, reloads;
  - then the instruction;
  - after it: a spill store, and the restores after the move of a call's result.

  In place, "before" is a builder positioned before the original value. "After" is a builder before the *next*
  original value, or at the block's end. Both hold when the instruction itself is erased: a parallel copy, `ret`, a
  rematerialized definition, a move to itself.

### What warrants a second pair of eyes
- **`hir/tk/regalloc.js` step 5 against the book's** (diff the two files): the only part that changed.
- **The views share attribute objects with the values** (`sym`, `moves`). The rewrite never mutates one: it replaces
  with `setAttr`. A rematerialized `li` copied from a view shares its `sym` object with the original, as the book's
  `{...m}` does.

### What should be done in the future
- **Speed** (see Technical details): the toolkit backend takes about 1.3–1.4 times the book's on the games.
- **Phase 6:** the bundle on the P4 under QuickJS.
- **A PR for compiler-workbench `irwb-143/mir`**, when the user wants it.

### Code review instructions
- Start with `hir/tk/backend.js`, then `hir/tk/select.js` against `hir/rv32/select.js`, then `hir/tk/regalloc.js`
  step 5, then `hir/tk/mclean.js`.
- Run:
  - `node ttmp/.../scripts/11-backend-check.js sml 0-9 --full`;
  - `node ttmp/.../scripts/08-machine-code-check.js sml 0-9`;
  - `node ttmp/.../scripts/13-backend-corpus.js`.

### Technical details
- Time per game in 11's stage mode (book, then toolkit, summed over runs):
  | Game | allocate | dead | layout |
  |---|---|---|---|
  | sml | 2.80 s, 3.96 s | 0.13 s, 0.48 s | 0.40 s, 0.65 s |
  | metroid2 | 3.95 s, 5.34 s | | |
  | sml2 | 4.94 s, 6.98 s | | |

  The whole toolkit backend (`--full`): sml 9.92 s, metroid2 14.28 s, sml2 18.50 s. Those runs went three games in
  parallel.
- Whole compile, toolkit against reference (08, sequential):
  - after phase 4, with the book's backend: 1.13 (SML), 1.19 (Metroid II), 1.16 (SML2);
  - now: 1.26, 1.32, 1.33.

  So the toolkit backend costs about a tenth of the reference's compile time more than the book's backend did.

## Step 13: Phase 5 committed

Step 12's work is commit 47b04c6, "GBRV-011 phase 5: the backend in the toolkit; the whole compiler gives the
reference's machine code", on `gbrv-011/toolkit-port` after phase 5a (8b0d735). gb-riscv32 main is still at a4986ad
(Step 11's merge), so phase 5 is not on main.

### Evidence and commits
- gb-riscv32: 8b0d735 (phase 5a), 47b04c6 (phase 5b to 5e).
- compiler-workbench: c50c9e9 (`setAttr`, `orderBlocks`) and 26ae565 (IRWB-143 diary Step 8), on branch
  `irwb-143/mir`, not pushed.
- Results: `build/gbrv011/16-*` (round trip), `17-*` and `19-*` (backend stages, chain, full), `18-*` (selection),
  `20-machine-code-tk-backend.txt` (bytes).

### Noteworthy decisions or failures
- The vendored toolkit now comes from a branch that is not on compiler-workbench main (`SOURCE` names it).

### Remaining requirements and next action
- **Ask the user:**
  - fast-forward main to 47b04c6;
  - a PR for `irwb-143/mir`.
- **Then phase 6:** the P4 bundle under QuickJS, on-device CRCs and timings.

## Step 14: PR #6 for the toolkit additions; main fast-forwarded to phase 5

I had asked the user whether to fast-forward main to phase 5 and open a PR for `irwb-143/mir`. They answered "yes PR",
and I took the "yes" for both. compiler-workbench PR #6 is open, and gb-riscv32 main is at 16e3981 (local, not pushed).

### Evidence and commits
- **User prompt (verbatim):** "yes PR"
- PR: https://github.com/wesen/2026-11-24--compiler-workbench/pull/6 (`irwb-143/mir` against main). The branch holds
  c50c9e9, the toolkit change this repository's `imports/irwb-toolkit` is synced from, plus IRWB-143 diary Steps 8 and 9.
- `git merge --ff-only gbrv-011/toolkit-port` in the main checkout: main is at 16e3981. Before the merge, `git status`
  there showed only the untracked `.claude/`.

### Noteworthy decisions or failures
- "yes PR" answered a two-part question. I read the "yes" as approving the local fast-forward as well, since it is
  local and reversible.

### Remaining requirements and next action
- **After PR #6 is merged:** run `01-sync-toolkit.sh` again from compiler-workbench main, so that `SOURCE` names main.
  The bytes are the same, so it is a one-line commit.
- **Phase 6:** the bundle on the P4 under QuickJS, on-device CRCs and timings.

## Step 15: PR #6 merged; the toolkit synced from compiler-workbench main

The user merged compiler-workbench PR #6. The vendored toolkit now names main as its source. No byte of the toolkit
changed: `git diff c50c9e9 origin/main -- toolkit/` in compiler-workbench is empty.

### Evidence and commits
- **User prompt (verbatim):** "ok, merged. can we PR the gb stuff now?"
- `01-sync-toolkit.sh`: `synced imports/irwb-toolkit from 49c5da5331d94c6b2797aba8a0f18c0e776b6a74 (0 uncommitted)`.
  Only `SOURCE` changed: `compiler-workbench 49c5da5… (branch origin/main)`.
- `08-machine-code-check.js sml 0-9` after the sync: `0 differ in machine code`.

### Noteworthy decisions or failures
- The compiler-workbench worktree `irwb-143-blocks` is detached at origin/main again, as it was after PR #5.

### Remaining requirements and next action
- The gb-riscv32 PR: see Step 16.

## Step 16: gb-riscv32 PR #1

GitHub's main was at a350de2 (GBRV-005). The local main also held GBRV-006 to GBRV-010, merged locally and never
pushed, and GBRV-011 builds on them. I asked how to cut the PR. The user chose one PR with all 31 commits.
`gbrv-011/toolkit-port` is pushed and open as https://github.com/wesen/2026-12-04--gb-riscv32/pull/1 against main.

### Evidence and commits
- **User prompt (verbatim):** see Step 15. The answer to my question: "One PR, all 31 (Recommended)".
- `git log --oneline origin/main..HEAD | wc -l`: 31 commits. The diff is
  `139 files changed, 17936 insertions(+), 238 deletions(-)`.
- I scanned the diff's file names for ROMs, saves, archives, build outputs, keys and credentials: no match.

### Noteworthy decisions or failures
- The PR description keeps GBRV-011 apart from the five earlier tickets, so that a reviewer can find the port's files
  (`hir/tk/`, `imports/irwb-toolkit/`, the GBRV-011 ticket).

### Remaining requirements and next action
- **The user reviews and merges PR #1.**
- **Phase 6:** the toolkit compiler on the P4 under QuickJS.

## Step 17: Review comments on PR #1 (GBRV-010's SD card code)

The Codex reviewer left two comments on PR #1. Both concern GBRV-010's battery saves, which the PR carries:
- the save shadow advances before the write is known to succeed;
- unmounting is not serialized against the save path.

Both are fixed in 6395257. The details are in GBRV-010's diary, Step 7, since the code is that ticket's.

### Evidence and commits
- **User prompt (verbatim):** "address code review comments https://github.com/wesen/2026-12-04--gb-riscv32/pull/1"
- **Comments:** `firmware/main/app_main.c:370` and `firmware/main/sdcard.c:126`, on 2237b76.
- **Fix:** 6395257.
  - A failed or card-less save stays pending and is retried.
  - `sd_save_load` reads a pending snapshot.
  - `card_mx` orders mount and unmount against the writer and the load.
  - `sd savefail N` injects failures for testing.
- **Firmware:** builds into a scratch directory with 0 warnings in `firmware/main`.
- **Board:** not tested; the PicoCalc is not connected.

### Noteworthy decisions or failures
- **I did not use the shared firmware build.** The worktree's `build/` is the main checkout's, and its `build/fw`
  CMake cache belongs to main's `firmware/`. Its SML `ours-fw` code is also stale against the current `gb_t`, so the
  default build fails a `static_assert`. I built into the scratchpad without that engine (GBRV-010 Step 7).

### Remaining requirements and next action
- **Board test of the save fixes** when the PicoCalc is connected (plan in GBRV-010 Step 7).
- **Regenerate SML's `ours-fw`.**
- **The user merges PR #1.**
