# plan2.py: prerequisite graph for "Recompiled", revised for a compiler-literate reader and an IR-design spine.
# Unit "R" lists what the reader brings; the book's prose defines none of it.

chapters = [
    ("R", "Reader brings",
     ["IR", "SSA", "basic block", "control-flow graph", "dominance", "dataflow analysis", "lattice",
      "fixpoint", "liveness", "register allocation", "instruction selection", "peephole optimization",
      "interpreter"],
     []),
    ("P", "How to read this book",
     ["guest", "host", "trace", "step", "test ROM", "bench", "M-cycle", "cost unit"],
     []),
    ("1", "Specifying a machine",
     ["machine state", "transition function", "ISA specification", "bus", "memory-mapped I/O",
      "bank switching", "observable event", "observable trace", "simulation relation",
      "reference semantics", "oracle", "location", "sem", "template", "decoder", "operand byte", "effect class", "accuracy level", "exhaustive check"],
     ["guest", "host", "trace", "test ROM", "interpreter"]),
    ("2", "Time and effects as semantics",
     ["effect bitset", "T-cycle", "timed trace", "raster effect", "discrete-event simulation",
      "catch-up", "lookahead", "sync point", "effect token", "clock domain"],
     ["observable trace", "memory-mapped I/O", "transition function", "simulation relation", "SSA"]),
    ("3", "Binding time: from interpreter to compiler",
     ["specialization point", "memory promise", "probe folding", "tier", "dispatch", "threaded code", "predecoding", "lazy flag evaluation", "binding time",
      "partial evaluation", "residual program", "Futamura projection", "staging", "meta-tracing"],
     ["ISA specification", "transition function", "machine state", "step", "reference semantics",
      "interpreter"]),
    ("4", "Designing a lifting IR",
     ["cross-ISA correspondence", "residual language", "lifting", "dialect", "progressive lowering", "flag value", "volatile effect", "SMT solver",
      "translation validation", "exhaustive validation"],
     ["specialization point", "effect bitset", "residual program", "effect token", "sync point", "timed trace", "ISA specification", "SSA", "IR",
      "simulation relation", "memory-mapped I/O", "lazy flag evaluation", "clock domain"]),
    ("5", "Rewriting: optimization, selection and retargeting",
     ["rewrite rule", "term rewriting", "e-graph", "equality saturation", "rule synthesis", "flag liveness",
      "tiling", "retargeting"],
     ["dialect", "progressive lowering", "translation validation", "SMT solver", "liveness",
      "instruction selection", "peephole optimization", "lattice", "flag value"]),
    ("6", "Dynamic translation",
     ["tier economics", "asynchronous tier-up", "translation block", "block cache", "block chaining", "guard", "self-modifying code", "invalidation",
      "precise state recovery", "deoptimization", "trace compilation", "copy-and-patch",
      "tiered translation"],
     ["cross-ISA correspondence", "probe folding", "tier", "basic block", "residual program", "staging", "binding time", "rewrite rule", "equality saturation",
      "sync point", "bank switching", "dispatch", "dialect"]),
    ("7", "Static recompilation",
     ["resumable function", "tier-equivalence hash", "static recompilation", "code discovery", "linear sweep", "recursive descent", "abstract interpretation",
      "value-set analysis", "jump table", "context sensitivity", "overlapping instructions", "coverage",
      "emitted program", "runtime", "fallback dispatcher", "hybrid recompilation",
      "return-address discipline", "differential testing", "memory model"],
     ["specialization point", "memory promise", "cross-ISA correspondence", "tier economics", "control-flow graph", "lattice", "fixpoint", "lifting", "self-modifying code", "bank switching",
      "block cache", "translation validation", "oracle", "observable trace", "sync point", "retargeting",
      "dialect", "tiered translation"]),
    ("8", "New targets: structure, parallelism, hardware and replacement",
     ["schedule IR", "content-addressed cache", "structured control flow", "irreducible control flow", "control-flow structuring",
      "data-parallel lowering", "register-transfer level", "high-level synthesis", "high-level emulation",
      "observational refinement", "type recovery", "matching decompilation"],
     ["residual language", "tier-equivalence hash", "probe folding", "dominance", "control-flow graph", "emitted program", "retargeting", "clock domain", "timed trace",
      "accuracy level", "raster effect", "simulation relation", "translation validation", "code discovery",
      "lifting", "effect token", "e-graph"]),
    ("A", "The engines and targets side by side",
     [],
     ["predecoding", "copy-and-patch", "block chaining", "flag liveness", "static recompilation",
      "hybrid recompilation", "coverage", "accuracy level", "step", "data-parallel lowering"]),
]

defined_in = {}
for i, (n, _, defines, _) in enumerate(chapters):
    for t in defines:
        assert t not in defined_in, f"{t} is defined in two chapters"
        defined_in[t] = i
for i, (n, _, _, needs) in enumerate(chapters):
    for t in needs:
        assert t in defined_in, f"Chapter {n} needs '{t}', which no chapter defines"
        assert defined_in[t] < i, f"Chapter {n} needs '{t}' from a later chapter"

book = sum(len(d) for n, _, d, _ in chapters if n != "R")
print(f"ok: {book} terms defined by the book, {len(chapters[0][2])} brought by the reader; order holds")
