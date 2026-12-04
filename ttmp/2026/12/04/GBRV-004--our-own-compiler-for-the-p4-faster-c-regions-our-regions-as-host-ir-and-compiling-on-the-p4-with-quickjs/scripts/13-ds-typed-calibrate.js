'use strict';
// GBRV-004 Track B, Stage 3 feasibility: a host-to-P4 calibration for QuickJS. ds-js-os compiles its Agenda world
// with QuickJS on the P4 at every cold boot and recorded how long that takes (PICOCALC-COMPILER-DEVICE-COST diary:
// "Agenda loads in 72 ms and calls for 2.50 s", reference/01-diary.md:263-264; boot compile median 2.797 s, :843).
// This runs the same compile (the same QuickJS sources, the same compiler bundles, the same driver as that ticket's
// scripts/11-compile-driver.js: typedRv32.compile(SOURCE, typedWorld.imports, 1 << 20, {policy})) on the host, so
// that device_time / host_qjs_time is a measured slowdown factor for this QuickJS on the P4.
//
//   qjs-run 13-ds-typed-calibrate.js -- DIR [APP] [RUNS]   DIR: a copy of ds-js-os's compiler/typed/*.js bundles
//                                                          (DIR/compiler) and apps/typed/APP (DIR/APP; default agenda)
//   node    13-ds-typed-calibrate.js DIR [APP] [RUNS]       the policy and compiler modules come from APP's app.json
// The device's native lexer index (typed_lex_index.c) is absent here, as in that ticket's host runs: the Typed lexer
// runs as JavaScript (4-7% of a compile in its jitless profile), so the host time is slightly pessimistic.
const QJS = typeof evalScript === 'function';
const args = QJS ? scriptArgs : process.argv.slice(2);
const dir = args[0],
  name = args[1] || 'agenda',
  runs = +(args[2] || 3);
const read = QJS ? readFile : (p) => require('fs').readFileSync(p, 'utf8');
const ev = QJS ? evalScript : (src, name) => require('vm').runInThisContext(src, { filename: name });
const clock = QJS ? now : () => performance.now();
const app = JSON.parse(read(`${dir}/${name}/app.json`));
const policy = app.policy || 'default';
const extra = (app.compiler || []).map((m) => m.replace('typed/', 'typed-'));
const t0 = clock();
for (const f of ['tape.js', 'typed-wasm.js', ...extra, 'typed-rv32.js', 'typed-rv32-inline.js', 'typed-rv32-loops.js', 'typed-world.js'])
  ev(read(`${dir}/compiler/${f}`), f);
const loadMs = clock() - t0;
const SOURCE = app.sources.map((s) => read(`${dir}/${name}/${s}`) + '\n').join('');
const times = [];
let result;
for (let r = 0; r < runs; r++) {
  const t = clock();
  const program = globalThis.typedRv32.compile(SOURCE, globalThis.typedWorld.imports, 1 << 20, { policy });
  times.push(Math.round(clock() - t));
  let sum = 0;
  for (const byte of program.image) sum = (sum * 31 + byte) >>> 0;
  result = { bytes: program.image.length, sum };
}
const out = { engine: QJS ? 'qjs' : 'node', app: name, policy, sourceBytes: SOURCE.length, loadMs: Math.round(loadMs), compileMs: times, ...result };
if (QJS) out.heapPeakKB = Math.round(heapStats().peak / 1024);
(QJS ? print : console.log)(JSON.stringify(out));
