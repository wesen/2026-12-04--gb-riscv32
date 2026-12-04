---
Title: 'Diary: cpu-oracle-test'
Ticket: GBRV-001
Status: active
Topics:
    - gameboy
    - riscv
    - esp32-p4
    - recompilation
    - serial
DocType: log
Intent: long-term
Owners: []
RelatedFiles:
    - Path: repo://runtime/gb_cpu.h
      Note: GB_TEST_BUS hook for RD/WR
    - Path: repo://tests/cpu/check-meta.js
      Note: sm83.js metadata (len maxcyc defs writes kind cond) vs the spec
    - Path: repo://tests/cpu/cpu_vectors.c
      Note: replays vectors through gb_interp_one (bus-logged and flat builds)
    - Path: repo://tests/cpu/gen-vectors.js
      Note: oracle vectors from the book's SM83 spec
ExternalSources: []
Summary: ""
LastUpdated: 2026-12-04T01:11:09.244256201-05:00
WhatFor: ""
WhenToUse: ""
---

# Diary: cpu-oracle-test

Subagent diary for the differential CPU test on GBRV-001: our SM83 semantics (`recomp/sm83.js` over
`runtime/gb_cpu.h`, run through the generated interpreter) checked against the book's executable specification
(`imports/one-machine-many-targets/book/lib/sm83/spec.js`) as the oracle. Format from `/AGENTS.md`.

## Step 1: Take the assignment, read the code under test and the oracle

The main agent spawned me as a verification subagent. I read `AGENTS.md`, created this diary with
`docmgr doc add --ticket GBRV-001 --doc-type log --title "Diary: cpu-oracle-test"` (it became
`log/04-diary-cpu-oracle-test.md`), then read the code under test (`recomp/sm83.js`, `recomp/gen-interp.js`,
`runtime/gb_cpu.h`, `runtime/gb.h`, `runtime/gb_interp.c`, `runtime/gb_run.c`, the memory map in
`runtime/gb_core.c`) and the oracle (`lib/sm83/spec.js`, `lib/sm83/step.js`, `lib/sem/core.js`,
`checks/sst-sm83.js` in the book workspace).

### Prompt Context
**User prompt (verbatim):** "You are a verification subagent on ticket GBRV-001 in /home/manuel/code/wesen/2026-12-04--gb-riscv32. First read /home/manuel/code/wesen/2026-12-04--gb-riscv32/AGENTS.md and obey it — especially the MANDATORY diary: create your own with `docmgr doc add --ticket GBRV-001 --doc-type log --title \"Diary: cpu-oracle-test\"` (run from the repo root) and write entries in the AGENTS.md format as you work. Do not write into other diaries. Do NOT commit (the main agent commits). Do not touch the serial port/board.

## Context
We run Game Boy games on an ESP32-P4 via a C runtime in `runtime/`. Every SM83 instruction is written ONCE in `recomp/sm83.js` as a C snippet over the macros in `runtime/gb_cpu.h`; `node recomp/gen-interp.js` generates the interpreter's cases into `runtime/gen/interp_ops.inc` (included by `runtime/gb_interp.c`), and the recompiler (being written concurrently by the main agent in other files under recomp/) instantiates the same snippets with constant operands. So the correctness of sm83.js + gb_cpu.h is the foundation of everything. Read those files and `runtime/gb.h`.

The imported book workspace `imports/one-machine-many-targets/book/` has an executable SM83 specification checked against hardware test data: `lib/sm83/spec.js` (templates, `decode(b0,b1)`), `lib/sem/core.js` (`execStmts(body, env, io)`, `timing(tpl)`), `lib/sm83/step.js`. Also `checks/sst-sm83.js` shows how the book checks itself against the SingleStepTests sm83 JSON vectors. A survey of these files is in `ttmp/2026/12/04/GBRV-001--*/reference/02-book-codebase-map-for-the-gb-to-rv32-recompiler.md` (may still be in progress) — skim it.

## Task
Build a differential test of our instruction semantics against the book's specification as the oracle, for all 256 base opcodes and all 256 CB opcodes (skip the 11 illegal opcodes, and treat HALT/STOP/EI/DI/RETI specially as you see fit), and report/fix every mismatch.
1. A Node generator `tests/cpu/gen-vectors.js` that, for each opcode, makes N (e.g. 200; more for 8-bit ALU ops) random initial states (registers, flags, SP, PC, plus memory contents at the addresses the instruction touches — random addresses for HL/BC/DE/SP; keep accesses away from 0xFE00-0xFFFF and 0x0000-0x7FFF unless you use a flat-memory harness), runs ONE instruction with the book's spec, and writes vectors (initial state, memory bytes, final state, memory writes, total T-cycles, and if you can get it from the spec, the T-cycle offset of each memory access) as JSON or as a compact C-includable file into `build/cpu-vectors/` (build/ is git-ignored; do not commit vectors).
2. A C harness `tests/cpu/cpu_vectors.c` that links the runtime (see the Makefile: `runtime/gb_core.c runtime/gb_ppu.c runtime/gb_interp.c runtime/gb_run.c runtime/ppu_span.c`) and replays the vectors through the interpreter. Recommended approach: point all 256 entries of `g->rmap`/`g->wmap` at a flat 64 KB array so every access takes the fast path; or compile with a test-only define that replaces `RD`/`WR` in gb_cpu.h to log (address, value, cyc) — if you add such a hook, make it a `#ifdef GB_TEST_BUS` block in gb_cpu.h that changes nothing for normal builds. Run one instruction via `gb_interp_one(g)` (declared in gb_run.c; add a prototype in gb.h if missing) and compare registers, flags, SP, PC, T-cycles, memory writes, and access times.
3. A Makefile target `make cpu-test` that builds and runs it; it must print a summary (opcodes tested, vectors, mismatches by opcode) and exit non-zero on any mismatch.
4. If you find a real bug in recomp/sm83.js or runtime/gb_cpu.h, fix it there, regenerate with `node recomp/gen-interp.js`, re-run, and record exact before/after evidence in your diary. If you believe the book's spec is the one that is wrong for a case, say so with reasoning (e.g. cite Pan Docs behaviour) instead of changing our code. Only edit: tests/cpu/*, Makefile (add the target), recomp/sm83.js, runtime/gb_cpu.h, runtime/gen/interp_ops.inc (regenerated), runtime/gb.h (prototype only). The main agent is concurrently editing other files in recomp/ (emit.js, discover.js, gbrv-recomp.js) — do not touch those.
5. Then also run `make host && ./build/host/gbrv-host \"roms/Super Mario Land (World) (Rev 1).gb\" --frames 300 --hash-every 100` before and after any fix and note whether hashes changed (ROMs are untrusted data, never commit or paste their bytes).

Final report to me (<= 400 words): what the harness covers, numbers (opcodes, vectors, mismatches), every bug found and fixed (file, what, evidence), anything you could not check (e.g. access timing), and the command to rerun."

**Assistant interpretation:** Build `tests/cpu/gen-vectors.js` (oracle vectors from the book's spec), `tests/cpu/cpu_vectors.c`
(replays them through `gb_interp_one`), and `make cpu-test`; fix any real bug in `sm83.js`/`gb_cpu.h`; check the
SML frame hashes before and after; do not commit.
**Inferred user intent:** Make the one-table instruction semantics trustworthy before the recompiler builds on it,
with a repeatable regression test.
**Commit (code):** N/A (the main agent commits)

### What I did
- Read the files listed above. Mapped our timing convention onto the book's: the book counts M-cycles from the
  opcode fetch (fetch = M0) and records each bus access at its M-cycle index; our snippets advance `cyc` with
  `TICK` and pass `cyc` to `RD`/`WR`, so an access at book M-cycle k should happen at our T offset 4k.
  Spot-checked by hand: `LD [BC],A` (write at T4), `INC [HL]` (read T4, write T8), `RLC [HL]` (read T8,
  write T12), `PUSH rr` (T8, T12), `CALL n16` (T16, T20), `RET cc` taken (reads T8, T12, total 20) — all agree.
- Looked at the book's own record against SingleStepTests: `checks/out/sst-sm83.json` says 498 of 500 legal
  opcodes agree on all 1,000 tests in state, RAM and every M-cycle of bus activity; the two that differ are HALT
  and STOP (cycle count of the low-power mode, and STOP's length; `chapters/01-specifying.md:195`). So the spec is
  a strong oracle including access timing, with HALT/STOP needing care.

### Why
- The harness compares at a convention boundary (M-cycle index vs T offset); getting the mapping right first avoids
  false mismatches.

### What worked
- The conventions line up: the T offset of an access is 4 x the book's M-cycle index.

### What didn't work
- N/A

### What I learned
- Our interpreter fetches operand bytes with `gb_peek` (untimed); only data accesses go through `RD`/`WR`. So the
  harness can time-check loads and stores, not opcode/operand fetches.
- Our runtime does not model the HALT bug (`HALT` always sets `g->halted = 1`); the spec arms `HBUG` when IME=0
  and `IE & IF & 0x1f` is non-zero. Not something `sm83.js` can fix alone (the next fetch must not advance PC,
  which is the interpreter loop's job).

### What was tricky to build
- N/A (reading only)

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A

### Technical details
- Book step for one instruction (as in `checks/sst-sm83.js`): fetch opcode at M0 (and CB's second byte at M1),
  set PC past the instruction, run the compiled template body; `io.read(addr, mcycle, kind)` / `io.write(addr, v, mcycle)`.

## Step 2: Build the vector generator, the metadata check, the C harness and `make cpu-test`

I wrote the generator, a metadata checker, and the C harness, added a `GB_TEST_BUS` hook to `gb_cpu.h` and a
`gb_interp_one` prototype to `gb.h`, and added `make cpu-test`. On the first run every check passed: 0 mismatches
in 1,462,272 vectors over 500 opcodes, and 0 metadata findings. With no failures at all, the harness itself still
had to be shown to work (Step 3).

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Deliverables 1-3 of the task.
**Inferred user intent:** A repeatable oracle test that fails loudly on any semantic, timing or metadata drift.
**Commit (code):** N/A (the main agent commits). Note: the main agent's commit `96e92cc` already contains my
`gb_interp_one` prototype in `runtime/gb.h` (it was in the working tree when they committed).

### What I did
- Baseline first (task item 5), before any edit: `make host && ./build/host/gbrv-host "roms/Super Mario Land (World) (Rev 1).gb" --frames 300 --hash-every 100`
  printed hashes `1ea4d412` at frames 100, 200 and 300 (pc 0297, bank 2).
- `tests/cpu/gen-vectors.js`: for each of the 500 legal opcodes (244 base without 0xCB and the 11 illegal ones, plus
  256 CB) it makes random initial states (seeded mulberry32, 20% edge values such as 0x00/0x0F/0x10/0x7F/0x80/0xFF/0x99
  for bytes and 0x0000/0x00FF/0x0FFF/0xFFFF for words; random IME, EI-pending, IE, IF), runs one instruction with the
  book's spec exactly as `checks/sst-sm83.js` does (compiled templates; `--evaluator` uses `execStmts`), on a lazy flat
  memory (a byte first read gets a random value and joins the initial memory). Counts: 200 per opcode; 2000 for the
  8-bit ALU on registers, INC/DEC r, ADD HL, ADD SP / LD HL,SP+e8, RLCA..CCF, CB rotates/shifts and all conditional
  transfers; DAA exhaustively (256 A x 16 flag combinations); the eight `ALU A,n8` opcodes exhaustively over
  A x n8 x carry-in (131,072 each). HALT vectors avoid the HALT-bug state. Output: a compact little-endian binary
  `build/cpu-vectors/vectors.bin` (61.5 MB, 3.4 s), whose format is documented in the file header.
- `tests/cpu/check-meta.js`: sm83.js's recompiler-facing metadata against the spec: `len` = template length;
  `maxcyc` = 4 x the longest path of `SEM.timing`; then on ~398k spec runs: `defs` covers every register the spec
  changes; `writes` names every address the spec stores to; the next PC is what `kind` + `decode()`'s
  `next`/`target` + `cond` predict; a conditional transfer takes the spec's long path exactly when `cond` holds.
- `runtime/gb_cpu.h`: `#ifdef GB_TEST_BUS` replaces `RD`/`WR` with `gb_test_rd`/`gb_test_wr` (defined by the
  test); the `#else` branch is the old two lines, byte for byte.
- `tests/cpu/cpu_vectors.c`: flat 64 KB memory behind all 256 rmap/wmap pages; per vector sets the registers, IME,
  EI-pending, IE, IF and a varying `g->cyc` (wrap-around included), runs `gb_interp_one(g)`, compares A-L, F, SP, PC,
  IME, EI-pending, halted/stopped mode, T-cycles (= 4 x spec M-cycles), and checks on the fly that the T-cycles are
  within `maxcyc` and the changed registers within `defs`. Built twice: `-DGB_TEST_BUS` compares the logged data
  accesses (order, address, value, T offset = 4 x spec M-cycle); the plain build uses the production RD/WR fast
  path and compares final memory, scanning all 64 KB for stray writes on every storing vector and every 16th other.
- `Makefile`: `cpu-test` (vectors depend on the generator, `sm83.js` and the book's `spec.js`/`core.js`; binaries
  on `RT_SRC`/`RT_HDR`, so an `sm83.js` edit regenerates `interp_ops.inc` and the vectors).

### Why
- Binary instead of JSON: C has no JSON parser here and 1.46 M vectors would be large as text.
- Two builds: the hook build is the only way to see access times; the plain build proves the production macros.
- The metadata matters as much as the snippets: the recompiler trusts `defs` (which registers a block stores),
  `maxcyc` (the horizon check), `len`/`kind`/`target` (block cutting).

### What worked
- `make cpu-test` (5.8 s, vectors cached):
  `check-meta: 500 opcodes, 397896 vectors: 0 opcodes with metadata mismatches (0 findings)`
  `cpu_vectors [test-bus (logged RD/WR)]: 500 opcodes, 1462272 vectors (93978 data accesses), 0 mismatching vectors in 0 opcodes`
  `cpu_vectors [flat (production RD/WR)]: 500 opcodes, 1462272 vectors (93978 data accesses), 0 mismatching vectors in 0 opcodes`
  `cpu-test: PASS`

### What didn't work
- First flat build warned `tests/cpu/cpu_vectors.c:36:17: warning: 'logv' defined but not used [-Wunused-variable]`;
  moved the access log under `#ifdef GB_TEST_BUS`.

### What I learned
- The book's flat-memory single-step (as in its SST check) is directly usable as a vector oracle; one spec run
  costs ~2 us compiled.

### What was tricky to build
- Lazy initial memory: the spec's reads decide which bytes exist, so the vector lists exactly the bytes the
  instruction reads (its own bytes included); everything else is a fixed filler in the harness, so any extra read or
  write by our code shows up (an extra access in the log, or a stray byte in the 64 KB scan).

### What warrants a second pair of eyes
- The timing convention (our access `cyc` - start = 4 x the spec's M-cycle index). It is the same convention for
  every opcode and SST confirms the spec's per-M-cycle bus, so I believe it, but it is a convention boundary.

### What should be done in the future
- Replay the same vectors through emitted single-instruction blocks (`recomp/emit.js`), which also bind operands
  as constants and (per commit `96e92cc`) turn constant WRAM/HRAM accesses into direct array accesses, a path this
  harness does not exercise.

### Code review instructions
- Start at `tests/cpu/cpu_vectors.c` `main` (the compare block), then `tests/cpu/gen-vectors.js` `specRun`/`setups`,
  then `tests/cpu/check-meta.js`. Run `make cpu-test`.

### Technical details
- Rerun with other parameters: `node tests/cpu/gen-vectors.js OUT --n 1000 --seed 7` then
  `build/cpu-test/cpu_vectors_bus OUT [--op cb46] [--show N]`.

## Step 3: Prove the harness can fail (mutation testing)

With zero mismatches I could not tell whether the harness can find anything at all, so I seeded 19 deliberate bugs, one at a
time, into a sandbox copy (`$SCRATCH/mut/pristine`: `runtime/`, `recomp/sm83.js`, `recomp/gen-interp.js`,
`tests/cpu/`, `Makefile`, `imports` symlinked). The sandbox kept the real files untouched while the main agent works.
Every mutant made `make cpu-test` exit non-zero, each at the mutated opcodes.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Validate the validator before trusting a clean result.
**Inferred user intent:** A green test that means something.
**Commit (code):** N/A

### What I did
- Script `$SCRATCH/mut/mutate.py` (scratchpad, not committed), each mutant applied by exact string replacement:
  M1 SBC8 half-carry ignores carry-in; M2 PUSH16 writes the low byte first; M3 INC/DEC [HL] store one M-cycle late;
  M4 ADD HL,rr `defs` lose FC; M5 CALL cc `maxcyc` 20; M6 DAA threshold 0x9a; M7 LD [n16],SP `writes: 'hl'`;
  M8 JP cc condition inverted in the code; M9 ADC8 carry `>= 0xff`; M10 SPE carry from 16 bits; M11 RRA sets Z;
  M12 POP AF takes A from the low byte; M13 LD [HL],n8 `len: 3`; M14 HALT sets stopped; M15 EI sets IME at once;
  M16 RETI pops one M-cycle late; M17 SRA loses bit 7; M18 BIT n,[HL] tests bit n+1; M19 LD [rr],A also writes rr+0x100.

### Why
- Each targets one check: flags, store order, access timing only, defs, maxcyc, writes class, branch condition, len,
  mode, IME, stray writes.

### What worked
- All 19 detected (make exit 2). Examples: M3 `bus: access 1: w 0048=80 @T12, spec w 0048=80 @T8` (bus build only,
  as expected for a pure timing change); M4 `09 ADD HL, BC: spec changes FC, not in defs [H L FN FH] (x1033)` plus
  harness `meta: changed outside defs: FC`; M5 `c4 CALL NZ, n16: maxcyc 20, spec 24`; M6 caught by exactly the 4
  exhaustive DAA vectors with A=0x9a, N=0, C=0; M16 `bus: access 0: r 8c98=12 @T8, spec r 8c98=12 @T4`; M19 caught
  by both builds: `02 LD [BC], A 200/200 bad (... bus 200 ...)` in the bus build and the same count in the flat build
  (stray-write scan).

### What didn't work
- check-meta alone does not catch M19 (it only sees the spec's stores); the C harness does. Expected.

### What I learned
- Timing-only mutants (M3, M16) pass the flat build and fail the bus build, which is the reason for having both.

### What was tricky to build
- The sandbox must keep mtimes (`cp -a` / `copytree`) so make regenerates `interp_ops.inc` only from the mutated
  `sm83.js`.

### What warrants a second pair of eyes
- N/A

### What should be done in the future
- N/A

### Code review instructions
- N/A (scratch script)

### Technical details
- `$SCRATCH` = `/tmp/claude-1000/-home-manuel-code-wesen-2026-12-04--gb-riscv32/440b1f73-a309-4fe5-a3ed-02e681e0668f/scratchpad`.

## Step 4: Extra oracle runs, SML hashes, and what the harness does not cover

No bug was found in `recomp/sm83.js` or `runtime/gb_cpu.h`, so nothing was fixed or regenerated. I confirmed the result
with the spec's tree evaluator and with a 3.1 M-vector second seed, checked that SML's frame hashes are unchanged
after my header edits, and wrote down the known differences between our runtime and the spec that sit outside these
two files.

### Prompt Context
**User prompt (verbatim):** see Step 1
**Assistant interpretation:** Task items 4 and 5, plus the gaps for the report.
**Inferred user intent:** Know exactly what is and is not verified.
**Commit (code):** N/A

### What I did
- `node tests/cpu/gen-vectors.js build/cpu-vectors/eval.bin --evaluator --seed 3` then the bus harness:
  `1462272 vectors, 0 mismatching vectors in 0 opcodes`.
- `node tests/cpu/gen-vectors.js build/cpu-vectors/big.bin --n 1000 --seed 7` (3,100,672 vectors, 130.5 MB, 7.2 s),
  bus and flat harness: 0 mismatches each. Deleted both extra files.
- SML after: `./build/host/gbrv-host "roms/Super Mario Land (World) (Rev 1).gb" --frames 300 --hash-every 100`
  printed `1ea4d412` at frames 100/200/300, the same as the baseline (`diff` of the frame lines: identical).
  `make host` reported nothing to do; the binary (01:21:13) is newer than my `gb_cpu.h`/`gb.h` edits (01:17:15),
  so it had been rebuilt with them (by the main agent).
- Read `gb_service_interrupt` (`runtime/gb_core.c:128`) against the spec's `irq:dispatch` (`step.js`).

### Why
- The evaluator is the spec's definition; the compiled twin is what generated the main vector file.

### What worked
- All of the above, 0 mismatches.

### What didn't work
- N/A

### What I learned
- Known differences, none in `sm83.js`/`gb_cpu.h`, none fixable inside my allowed files:
  1. HALT bug not modeled: with IME=0 and `IE & IF & 0x1f` non-zero the spec (and hardware, Pan Docs "halt bug")
     does not halt and reads the next opcode byte twice; ours sets `halted`, `gb_run_frame` wakes at once, and the
     next instruction runs normally. Fixing it needs the interpreter loop/dispatcher (PC not advanced on the next
     fetch). HALT vectors avoid that state.
  2. STOP: ours and the spec agree (2 bytes, stopped/MODE 2); the book records that SingleStepTests treat it as 1 byte
     (`chapters/01-specifying.md:195`). Real STOP behaviour depends on joypad/interrupt state; not relevant for
     DMG games that never STOP.
  3. Interrupt dispatch timing matches the spec (high byte at T8, low byte at T12, 20 T); the spec additionally
     re-reads IE/IF after the high-byte push (SP=0x0000 makes it overwrite IE at 0xFFFF and can cancel the dispatch,
     PC=0); ours chooses the vector before pushing. A corner case, not in my files.
  4. Not covered here: instruction fetch timing (ours fetches with untimed `gb_peek`), device-side effects of
     accesses (flat memory), EI delay / HALT wake / dispatch (in `gb_run.c`), and recompiled blocks.

### What was tricky to build
- N/A

### What warrants a second pair of eyes
- Item 1 (HALT bug), if a game turns out to rely on it.

### What should be done in the future
- Run these vectors through emitted single-instruction blocks (see Step 2).
- A step-level differential test (`gb_interp_step` vs the spec's `step.js`: HALT wake, EI delay, dispatch) would
  cover items 1 and 3.

### Code review instructions
- `make cpu-test`; expect `cpu-test: PASS`.

### Technical details
- N/A
