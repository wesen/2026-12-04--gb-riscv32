// 55-bench-host.js — GBRV-004 Stage 3 step (b): the micro-benchmark hir/p4/bench.js on the host QuickJS, for the
// ratio to the chip's "js bench". Run from the repository root:
//   build/qjs/qjs-run hir/p4/bench.js ttmp/.../scripts/55-bench-host.js
// (the runner evaluates both files as global scripts, in order; bench.js uses now() and print() when P4 is absent)
P4Bench.run();
