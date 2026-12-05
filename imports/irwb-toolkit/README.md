# toolkit — a composable compiler toolkit

A small JavaScript library for writing compilers:

- **IRs** are defined with a fluent builder, and a builder's methods are the IR's ops.
- **Values** are changed directly, and every change records who made it (the provenance).
- **Rewrite rules, passes and analyses** are values that compose.
- **A standard library** of graph and dataflow algorithms works on any graph.
- **Lowerings** go from one IR to another.
- **Stage graphs** connect a compiler's stages and recompute only what changed.

```js
import { tk } from './src/index.js';

const Arith = tk.ir('arith')
  .op('const', { attrs: { value: 'i32' }, eval: (_, { value }) => value })
  .op('add', { args: 2, eval: ([a, b]) => (a + b) | 0 })
  .op('mul', { args: 2, eval: ([a, b]) => Math.imul(a, b) });

const b = Arith.builder();
const e = b.add(b.const(2), b.mul(b.const(3), b.const(4)));
Arith.eval(e);                  // 14
e.apply(tk.std.fold).print();   // const 14
```

The design, as fourteen examples from simple to complex:
`ttmp/2026/12/04/IRWB-143--*/design-doc/01-the-toolkit-api-in-examples.md`. Thirteen of the examples run as tests in
`test/examples.test.mjs`.

- **Tests:** `npm test`, from this directory, with node 22 or later. It runs the tests twice, with the checks off and on.
- **Checks:** off by default, for speed. With `TK_CHECKS=1` (or `tk.checks(true)` before building), objects are proxies
  that turn a misspelled member into an error with a "did you mean", and stale analyses throw. Under node the checks cost
  3 to 9 times in passes that read many properties, and 2 to 4 times under QuickJS (`scripts/02-checks-cost.bench.mjs`
  in the IRWB-143 ticket).
- **Under QuickJS:** `QJS=<host qjs-run> node ttmp/2026/12/04/IRWB-143--*/scripts/01-quickjs-check.mjs`, from the
  repo root.
- **Dependencies:** none. The toolkit is plain ES modules and imports nothing from the workbench's `src/`.

| File | What it holds |
|---|---|
| `src/index.js` | the `tk` namespace |
| `src/ir.js` | IRs, ops, values and their five kinds of change, blocks, functions, modules, the builder proxy, the analysis cache, traces |
| `src/frag.js` | the fragments `cfg`, `ssa` and `machine` |
| `src/rules.js` | patterns, rule sets, the greedy driver |
| `src/pass.js` | passes, analyses, `seq`, `fixpoint`, `when`, `choose` |
| `src/lower.js` | lowering between IRs |
| `src/stages.js` | `tk.graph` |
| `src/data.js` | `tk.attr` |
| `src/diag.js` | errors, "did you mean", the checks switch (`tk.checks`, `TK_CHECKS`) and the strict proxy |
| `src/std/graph.js` | `depthFirst`, `dominators`, `loops`, `scc` |
| `src/std/dataflow.js` | the worklist solver |
| `src/std/lattice.js` | `sets`, `constants` |
| `src/std/passes.js` | `fold`, `dce`, `verifySSA` |
| `src/std/asm.js` | assembly text from a machine IR, with traceable lines |
