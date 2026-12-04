'use strict';
// The acceptance check of the sem core (design note, section "Validation").
//
// For every one of the 511 templates: its inputs are derived from the specification by the read-set analysis
// (locations read, operand bytes, one byte per load), and enumerated. If the input space has at most 2^LIMIT
// cases, every case is run (exhaustive); otherwise SAMPLE cases are drawn, each input taking a boundary value or
// a random one. Every case runs the interpreter generated from the specification and the independent reference
// (lib/sm83/independent.js) from the same state, and requires the same final state, the same bus accesses (kind,
// address, value written, M-cycle) and the same cycle count. Each template also gets RANDOM cases with every
// location random, so a reference that read a location the specification does not would show.
//
//   node checks/sem-core.js [--limit 24] [--sample 200000] [--random 4096] [--only op:27,cb:7E] [--workers 2]
//
// Writes checks/out/sem-core.json and prints a summary. Exits non-zero on any mismatch.

const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs'), path = require('path');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');
// SEM_REF names another reference module, for planting a bug: the chapter check uses it to reproduce Section 1.7
const REF = require(process.env.SEM_REF || '../lib/sm83/independent.js');

const LOCS = Object.keys(P.machine.locations);
const W = P.machine.locations;
// a fixed starting state with a different value in every location
const BASE = { A: 0x81, B: 0x42, C: 0x24, D: 0x18, E: 0xe7, H: 0xc3, L: 0x5a, SP: 0xdff0, PC: 0x4321, FZ: 1, FN: 0, FH: 1, FC: 0, IME: 0, EIP: 0, MODE: 0, HBUG: 0, IE: 0x1f, IF: 0x00 };

// xorshift32, seeded: every recorded result reproduces
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }

// ------------------------------------------------------------------ the generated interpreter
const compiled = new Map();
for (const [id, t] of P.templates) compiled.set(id, S.compileStmts(t.body).fn);
// One instruction: the decoder reads the opcode bytes, PC moves past the instruction, then the body runs.
function specStep(st, io, useEvaluator) {
  const pc0 = st.PC, imm = [];
  let cyc = 0;
  imm[0] = io.read(pc0, cyc++, 'fetch');
  if (imm[0] === 0xcb) imm[1] = io.read((pc0 + 1) & 0xffff, cyc++, 'fetch');
  const tpl = P.decode(imm[0], imm[1]);
  st.PC = (pc0 + tpl.length) & 0xffff;
  if (useEvaluator) { const env = { st, tmp: {}, imm, pc0, cyc }; S.execStmts(tpl.body, env, io); return env.cyc; }
  return compiled.get(tpl.id)(st, io, pc0, imm, cyc);
}

// ------------------------------------------------------------------ the test bus
// Reads are answered in order: the instruction's bytes first, then one input byte per load. Every access is
// recorded as four numbers: kind (0 fetch, 1 load, 2 store), address, value, cycle.
function makeBus() {
  const bus = { code: [], data: [], ri: 0, di: 0, trace: [] };
  bus.read = (a, cyc, kind) => {
    const v = kind === 'fetch' ? bus.code[bus.ri++] : bus.data[bus.di++];
    bus.trace.push(kind === 'fetch' ? 0 : 1, a, v === undefined ? 0x100 : v, cyc);
    return v === undefined ? 0 : v;
  };
  bus.write = (a, v, cyc) => { bus.trace.push(2, a, v, cyc); };
  bus.reset = (code, data) => { bus.code = code; bus.data = data; bus.ri = 0; bus.di = 0; bus.trace.length = 0; };
  return bus;
}

// ------------------------------------------------------------------ one template
function inputsOf(tpl) {
  const rs = S.readSet(tpl);
  const ins = rs.locs.map((name) => ({ kind: 'loc', name, w: W[name] }));
  for (const i of rs.imms) if (i >= tpl.fetch.length) ins.push({ kind: 'imm', i, w: 8 });
  for (let k = 0; k < rs.maxLoads; k++) ins.push({ kind: 'mem', k, w: 8 });
  return ins;
}

function opcodeBytes(tpl) { const op = parseInt(tpl.id.slice(3), 16); return tpl.id.startsWith('cb:') ? [0xcb, op] : [op]; }

function checkTemplate(tpl, { limit, sample, random }) {
  const ins = inputsOf(tpl), bits = ins.reduce((n, x) => n + x.w, 0);
  const exhaustive = bits <= limit;
  const ops = opcodeBytes(tpl);
  const busA = makeBus(), busB = makeBus();
  const a = {}, bst = {};
  const code = ops.concat([0, 0]).slice(0, tpl.length), data = [];
  let cases = 0, mismatches = 0, first = null;
  const run = (setInputs) => {
    for (const k of LOCS) a[k] = BASE[k];
    data.length = 0; code.length = ops.length; for (let i = ops.length; i < tpl.length; i++) code[i] = 0;
    setInputs();
    for (const k of LOCS) bst[k] = a[k];
    busA.reset(code, data); busB.reset(code, data);
    const before = first ? null : { ...a };
    const ca = specStep(a, busA), cb = REF.step(bst, busB);
    cases++;
    let bad = ca !== cb || busA.trace.length !== busB.trace.length;
    if (!bad) for (let i = 0; i < busA.trace.length; i++) if (busA.trace[i] !== busB.trace[i]) { bad = true; break; }
    if (!bad) for (const k of LOCS) if (a[k] !== bst[k]) { bad = true; break; }
    if (bad) {
      mismatches++;
      if (!first) first = { before, code: code.slice(), data: data.slice(), spec: { cycles: ca, state: { ...a }, trace: busA.trace.slice() }, ref: { cycles: cb, state: { ...bst }, trace: busB.trace.slice() } };
    }
  };
  const assign = (n) => () => {
    let sh = 0;
    for (const x of ins) {
      const v = Math.floor(n / 2 ** sh) % 2 ** x.w;
      if (x.kind === 'loc') a[x.name] = v; else if (x.kind === 'imm') code[x.i] = v; else data[x.k] = v;
      sh += x.w;
    }
  };
  const r = rng(0x9e3779b9 ^ parseInt(tpl.id.slice(3), 16) ^ (tpl.id[0] === 'c' ? 0x10000 : 0));
  const boundary = (w) => { const m = 2 ** w - 1; const set = [0, 1, m, m - 1, m >>> 1, (m >>> 1) + 1, 0x0f & m, 0x10 & m, 0xff & m, 0x100 & m, 0xfff & m, 0x1000 & m]; return set[r() % set.length]; };
  const drawn = (allLocs) => () => {
    if (allLocs) for (const k of LOCS) a[k] = r() % 2 ** W[k];
    for (const x of ins) {
      const v = allLocs || r() & 1 ? r() % 2 ** x.w : boundary(x.w);
      if (x.kind === 'loc') a[x.name] = v; else if (x.kind === 'imm') code[x.i] = v; else data[x.k] = v;
    }
    if (allLocs) for (let k = 0; k < 4; k++) if (data[k] === undefined) data[k] = r() & 0xff;
  };
  if (exhaustive) { const total = 2 ** bits; for (let n = 0; n < total; n++) run(assign(n)); }
  else for (let n = 0; n < sample; n++) run(drawn(false));
  const main = cases;
  for (let n = 0; n < random; n++) run(drawn(true));
  return { id: tpl.id, mnemonic: tpl.mnemonic, inputs: ins.map((x) => (x.kind === 'loc' ? x.name : x.kind === 'imm' ? `imm${x.i}` : `mem${x.k}`)), bits, method: exhaustive ? 'exhaustive' : 'sampled', cases: main, randomCases: cases - main, mismatches, first };
}

// The evaluator is the definition and the compiled function its twin: hold them to the same results too.
function checkTwin(tpl, n) {
  const ins = inputsOf(tpl), ops = opcodeBytes(tpl), r = rng(0x51ed ^ parseInt(tpl.id.slice(3), 16));
  const bA = makeBus(), bB = makeBus();
  let bad = 0;
  for (let c = 0; c < n; c++) {
    const st = {}; for (const k of LOCS) st[k] = r() % 2 ** W[k];
    st.PC = r() & 0xffff;
    const code = ops.slice(); while (code.length < tpl.length) code.push(r() & 0xff);
    const data = [r() & 0xff, r() & 0xff];
    const st2 = { ...st };
    bA.reset(code, data); bB.reset(code, data);
    const x = specStep(st, bA, false), y = specStep(st2, bB, true);
    if (x !== y || bA.trace.join() !== bB.trace.join() || LOCS.some((k) => st[k] !== st2[k])) bad++;
  }
  void ins;
  return bad;
}

// ------------------------------------------------------------------ driver
if (!isMainThread) {
  const { ids, opts } = workerData;
  const out = [];
  for (const id of ids) {
    const t0 = Date.now();
    const res = checkTemplate(P.templates.get(id), opts);
    res.twinMismatches = checkTwin(P.templates.get(id), 256);
    res.ms = Date.now() - t0;
    out.push(res);
    parentPort.postMessage({ progress: id });
  }
  parentPort.postMessage({ done: out });
} else {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
  const opts = { limit: +arg('limit', 24), sample: +arg('sample', 200000), random: +arg('random', 4096) };
  const only = arg('only', null);
  const nw = +arg('workers', 2);
  let ids = only ? only.split(',') : [...P.templates.keys()];
  // balance the workers by input-space size, largest first
  const size = (id) => { const b = inputsOf(P.templates.get(id)).reduce((n, x) => n + x.w, 0); return b <= opts.limit ? 2 ** b : opts.sample; };
  ids.sort((x, y) => size(y) - size(x));
  const buckets = Array.from({ length: nw }, () => ({ ids: [], load: 0 }));
  for (const id of ids) { const bk = buckets.reduce((m, b) => (b.load < m.load ? b : m)); bk.ids.push(id); bk.load += size(id) + opts.random; }
  const t0 = Date.now();
  let done = 0;
  const results = [];
  Promise.all(buckets.filter((b) => b.ids.length).map((b) => new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { ids: b.ids, opts } });
    w.on('message', (m) => { if (m.progress) { done++; if (done % 64 === 0) process.stderr.write(`  ${done}/${ids.length} templates, ${((Date.now() - t0) / 1000).toFixed(0)} s\n`); } if (m.done) { results.push(...m.done); resolve(); } });
    w.on('error', reject);
  }))).then(() => {
    results.sort((x, y) => (x.id < y.id ? -1 : 1));
    const sum = (f) => results.reduce((n, r) => n + f(r), 0);
    const summary = {
      date: new Date().toISOString().slice(0, 10), options: opts, templates: results.length,
      exhaustive: results.filter((r) => r.method === 'exhaustive').length, sampled: results.filter((r) => r.method === 'sampled').length,
      cases: sum((r) => r.cases), randomCases: sum((r) => r.randomCases), mismatches: sum((r) => r.mismatches),
      twinMismatches: sum((r) => r.twinMismatches), seconds: Math.round((Date.now() - t0) / 1000),
      largestSampled: results.filter((r) => r.method === 'sampled').sort((x, y) => y.bits - x.bits).slice(0, 5).map((r) => `${r.id} ${r.mnemonic} (${r.bits} bits)`),
    };
    fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
    if (!only && !process.env.SEM_REF) fs.writeFileSync(path.join(__dirname, 'out', 'sem-core.json'), JSON.stringify({ summary, results }, null, 1));
    console.log(JSON.stringify(summary, null, 1));
    for (const r of results.filter((x) => x.mismatches || x.twinMismatches)) console.log('MISMATCH', r.id, r.mnemonic, r.mismatches, r.twinMismatches, JSON.stringify(r.first));
    process.exit(summary.mismatches || summary.twinMismatches ? 1 : 0);
  });
}
