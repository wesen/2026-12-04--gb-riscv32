# Plan for the rest of the book (Chapters 4 to 8, Appendix A)

The user asked (2026-12-03 01:47): "write the rest of the book". Same bar as Chapters 1-3: real code in lib/,
computed figures (figs/NN-*.js), runnable sketches (sketches/NN-slug/), a check script asserting every number
(checks/NN-slug.js), harness/check.js clean, glossary entries for every new bold term, then a newcomer read
(fresh general-purpose agent, book order, report to review/NN-newcomer.md), triage, revise, republish
(slug 41dd1cb7-fae1-4b0c-974e-00c34af1a180, publish_files with dist/index.html, mode patch).

Newcomer reads in order: P+1 (running), then 2, then 3, then each new chapter. Reviewer of chapter N skims 1..N-1.

Terms per chapter come from /home/claude/work/plan3.py (the prerequisite graph); "probe" and "dispatch" are taken.

## Chapter 4: Designing a lifting IR  (chapters/04-ir.md, lib/ir/)
Terms: cross-ISA correspondence, residual language, lifting, dialect, progressive lowering, flag value,
volatile effect, SMT solver, translation validation, exhaustive validation.
Build:
- lib/ir/ir.js: SSA IR. Op = {id, op 'dialect.name', args [value ids], attrs, w, origin}. Blocks with exits.
  Two effect tokens (m, t) as values (Chapter 2's token form made real); t-ops carry @cycle.
  Verifier per dialect (op signatures), printer, interpreter (for validation).
- Dialects: `g` (lifted sem: the specializer's residual programs in SSA; lifting = specializeBlock + SSA),
  `f` (flag values: an op records operation and operands; z/n/h/c derived lazily), `w` (32-bit host-neutral
  word ops, memory ops on private RAM, volatile bus calls), and emission to C from `w` (reuse lib/host/c.js ideas).
- Progressive lowering passes g->f (recognize flag patterns), f->w, w->C. Each pass checked by translation
  validation: per-rule exhaustive validation at 8 bits (2^16 cases); blocks by random differential testing.
  SMT solver: defined; z3 via pip (z3-solver) for 16-bit rules if available, else say so.
- Correspondence: every op keeps origin = instance id (bank:pc + statement path, Chapter 1's identity table);
  measure fraction of emitted C statements with origin; used by Chapter 6 for state recovery.
- Measure: ops per dialect for the bench blocks; RV32 host instructions per M-cycle of the IR path vs Ch3 blocks.
Figures: the dialect stack with op counts; one block (crc inner loop) at each dialect; validation table.

## Chapter 5: Rewriting  (chapters/05-rewriting.md, lib/ir/rewrite.js, lib/ir/egraph.js, lib/host/rv32.js)
Terms: rewrite rule, term rewriting, e-graph, equality saturation, rule synthesis, flag liveness, tiling, retargeting.
Build: rule language (pattern -> pattern with width conditions), each rule validated exhaustively at 8 bits;
small e-graph (hashcons, union-find, rebuild, e-match, cost extraction) and equality saturation on flag
expressions; enumerative rule synthesis for cheaper flag formulas; global flag liveness over the block graph
(dataflow to fixpoint) removing dead exit writes; instruction selection by tiling w-dialect trees to RV32
assembly (maximal munch), linear-scan register allocation, assembled with clang (.s) and linked with the C runtime,
counted on rv32-interp; retargeting = a second rule set to WebAssembly (binary emitted, run in Node, counted by
instrumentation). Compare: clang-from-C path vs own selector.

## Chapter 6: Dynamic translation  (chapters/06-jit.md)
Terms: tier economics, asynchronous tier-up, translation block, block cache, block chaining, guard,
self-modifying code, invalidation, precise state recovery, deoptimization, trace compilation, copy-and-patch,
tiered translation.
Build: a two-tier JIT written in C running on RV32 (tools/host/rv32-interp.js extended with an executable
data region): tier 1 threaded interpreter; tier 2 copy-and-patch from stencils compiled by clang with holes
(relocations read with llvm-readelf), block cache, chaining by patched jumps, guards (bank, SMC), invalidation
on stores to translated RAM; a self-modifying guest program; translation cost in RV32 instructions;
break-even counts (tier economics); precise state recovery via correspondence when blocks defer writes.

## Chapter 7: Static recompilation  (chapters/07-static.md)
Terms: resumable function, tier-equivalence hash, static recompilation, code discovery, linear sweep,
recursive descent, abstract interpretation, value-set analysis, jump table, context sensitivity, overlapping
instructions, coverage, emitted program, runtime, fallback dispatcher, hybrid recompilation, return-address
discipline, differential testing, memory model.
Build: discovery from ROM alone (entry 0x100, vectors), recursive descent vs linear sweep, value-set analysis
for JP HL jump tables, bank as context; a guest program with a jump table and banked code; emit one C program
from all discovered blocks (reuse lowering) + runtime + fallback dispatcher to the interpreter; differential
testing against the machine (timed traces); coverage numbers; return-address discipline (CALL/RET as host calls
when the stack is disciplined).

## Chapter 8: New targets  (chapters/08-targets.md)
Terms: schedule IR, content-addressed cache, structured control flow, irreducible control flow, control-flow
structuring, data-parallel lowering, register-transfer level, high-level synthesis, high-level emulation,
observational refinement, type recovery, matching decompilation.
Build (computed demos): control-flow structuring of Chapter 7's CFGs for WebAssembly (Stackifier-style, with an
irreducible example); data-parallel lowering of the PPU (render all lines independently from the timed
trace's register log; equal to the dot renderer); a schedule IR from the time chain and an RTL sketch of one
template (high-level synthesis: ops to clock cycles); high-level emulation of crc's routine under observational
refinement (equal results, different timed trace: allowed only at frame-exact); content-addressed cache of
residual programs by hash; type recovery and matching decompilation discussed with the pret projects.

## Appendix A: The engines and targets side by side (chapters/09-appendix.md or A)
One table of every engine x program cost, the API index across chapters, glossary.
