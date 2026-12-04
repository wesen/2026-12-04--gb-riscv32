'use strict';
// GBRV-004 Track B, Stage 3 feasibility: ONE region of a game through our Host IR compile path (GBRV-002 Phase B),
// unchanged, under node or under bare QuickJS (scripts/10-qjs-runner.c + scripts/11-node-shim.js):
//
//   our profiles -> book discovery + basic blocks -> groupsOf (all groups) -> SELECT one group -> EN.regions (the
//   module: the run loop, the runtime, one rgn_K function) -> parts, prune, verify   [hir/module.js buildModule]
//   -> the book's O2 passes (P.optimize(m, P.O2))
//   -> allocation (hir/rv32/index.js allocateModule: our selection fork + the book's regalloc/cleanup)
//   -> the assembler printer (hir/asm.js toAsm)
//
// The path is the real one: hir/module.js's buildModule is called as is, with the book's GM.groupsOf wrapped so that
// it returns only the selected group (module.js calls GM.groupsOf through the module object, so the wrapper is what
// it gets). Every other book function used by the path is wrapped only to time it.
//
//   node    12-region-compile.js --rom ROM --prof F1,F2,... --select SEL --out OUT.S [--json OUT.json] [--cap 32]
//   qjs-run 11-node-shim.js -- 12-region-compile.js (the same arguments)
//     SEL: hottest (groups[0]: it starts at the hottest block), median (the group of median SM83 instruction count),
//          largest, none (no region: only the run loop and the runtime), or an index
//     --stop groups|module|o2   stop after that phase (to measure the module-free parts alone)
//
// Prints one JSON summary (phases in ms, per-phase heap peaks under qjs, sizes, the selected group's shape and heat
// share); writes the .S (derived from the cartridge: under build/, never committed, never pasted into docs).
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const BOOK = path.join(ROOT, 'imports', 'one-machine-many-targets', 'book');

const argv = process.argv.slice(2);
const opt = { cap: 32, select: 'hottest' };
for (let i = 0; i < argv.length; i++) opt[argv[i].replace(/^--/, '')] = argv[++i];
if (!opt.rom || !opt.prof || !opt.out) throw new Error('usage: 12-region-compile.js --rom ROM --prof F1,F2 --select SEL --out OUT.S');

const QJS = typeof heapStats === 'function';
const clock = QJS ? now : () => performance.now();
const heap = () => (QJS ? heapStats() : { live: process.memoryUsage().heapUsed, peak: NaN });
const T = {}, // ms per phase
  H = {}; // heap per phase: {peak, live} (qjs: the tracking allocator; node: heapUsed after)
let peakAll = 0;
const KB = (x) => Math.round(x / 1024);
const phase = (label, f) => {
  if (QJS) heapReset();
  const before = heap().live;
  const t0 = clock();
  const r = f();
  T[label] = (T[label] || 0) + (clock() - t0);
  const h = heap();
  if (QJS) peakAll = Math.max(peakAll, h.peak);
  // peakKB: the phase's peak of the whole heap; extraKB: how far above the heap it started from it went
  H[label] = { beforeKB: KB(before), peakKB: KB(h.peak), extraKB: KB(h.peak - before), liveKB: KB(h.live) };
  return r;
};
const wrapTime = (obj, name, label) => {
  const f = obj[name];
  obj[name] = function (...a) {
    const t0 = clock();
    try {
      return f.apply(this, a);
    } finally {
      T[label] = (T[label] || 0) + (clock() - t0);
      H[label] = { liveAfterKB: KB(heap().live) };
    }
  };
};

const tLoad = clock();
const GM = require(path.join(BOOK, 'lib/hir/game.js'));
const DI = require(path.join(BOOK, 'lib/static/discover.js'));
const STA = require(path.join(BOOK, 'tools/host/static.js'));
const EN = require(path.join(BOOK, 'lib/hir/engines.js'));
const P = require(path.join(BOOK, 'lib/hir/passes.js'));
const OURS = require(path.join(ROOT, 'recomp/discover.js'));
const RVI = require(path.join(ROOT, 'hir/rv32/index.js'));
wrapTime(RVI, 'allocateModule', 'allocate'); // before hir/asm.js destructures it
const { buildModule } = require(path.join(ROOT, 'hir/module.js'));
const { toAsm } = require(path.join(ROOT, 'hir/asm.js'));
T.loadModules = clock() - tLoad;
H.loadModules = { liveKB: Math.round(heap().live / 1024) };

// the allocator's liveness (book lib/hir/flow.js liveness, called by rv32/regalloc.js per function): how many
// entries its per-block live-in/live-out sets hold, and the heap they add (qjs), largest call
const FLOW = require(path.join(BOOK, 'lib/hir/flow.js'));
const LV = { calls: 0, maxBlocks: 0, maxEntries: 0, maxAddedKB: 0, ms: 0 };
{
  const liveness = FLOW.liveness;
  FLOW.liveness = function (...a) {
    const before = heap().live,
      t0 = clock();
    const r = liveness.apply(this, a);
    LV.ms += clock() - t0;
    const sets = [...(r.in || []), ...(r.out || [])];
    const entries = sets.reduce((x, st) => x + (st && st.size ? st.size : 0), 0);
    LV.calls++;
    if (entries > LV.maxEntries) Object.assign(LV, { maxEntries: entries, maxBlocks: (r.out || []).length, maxAddedKB: KB(heap().live - before) });
    return r;
  };
}
wrapTime(DI, 'discover', 'discover');
wrapTime(STA, 'blocksOf', 'blocksOf');
wrapTime(EN, 'regions', 'regions');

let chosen = null;
const groupsOf = GM.groupsOf;
GM.groupsOf = function (blks, training, cap) {
  const t0 = clock();
  const groups = groupsOf(blks, training, cap);
  T.groupsOf = clock() - t0;
  const instrsOf = (g) => g.reduce((a, k) => a + blks.get(k).instrs.length, 0);
  const sizes = groups.map(instrsOf);
  let k;
  if (opt.select === 'hottest') k = 0;
  else if (opt.select === 'largest') k = sizes.indexOf(Math.max(...sizes));
  else if (opt.select === 'median') {
    const order = sizes.map((s, i) => [s, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    k = order[order.length >> 1][1];
  } else if (opt.select === 'none') k = -1;
  else k = +opt.select;
  // heat share: how often the group's instructions started, over all instructions in blocks (our profiles' H lines)
  const heatOf = (g) =>
    g.reduce((a, key) => {
      const bank = +key.split(':')[0];
      return a + blks.get(key).instrs.reduce((x, i) => x + (training.heat.get(OURS.keyOf(bank, i.pc)) || 0), 0);
    }, 0);
  const total = groups.reduce((a, g) => a + heatOf(g), 0);
  const sorted = sizes.slice().sort((a, b) => a - b);
  chosen = {
    select: opt.select,
    index: k,
    groups: groups.length,
    groupInstrs: { min: sorted[0], median: sorted[sorted.length >> 1], max: sorted[sorted.length - 1], sum: sorted.reduce((a, b) => a + b, 0) },
  };
  if (k >= 0) {
    Object.assign(chosen, { blocks: groups[k].length, instrs: sizes[k], heatShare: +(heatOf(groups[k]) / total).toFixed(4) });
    return [groups[k]];
  }
  return [];
};

const rom = new Uint8Array(fs.readFileSync(opt.rom));
const profiles = opt.prof.split(',').filter(Boolean);
const summary = { engine: QJS ? 'qjs' : `node ${process.version}`, rom: path.basename(opt.rom), profiles: profiles.length };
const count = (m) => m.funcs.reduce((a, f) => a + f.blocks.reduce((x, b) => x + b.insts.length + 1, 0), 0);

let built;
if (opt.stop === 'groups') {
  // the module-free part only: profiles, discovery, blocks, groups (buildModule's first lines, through the wrapper)
  GM.groupsOf = ((sel) =>
    function (...a) {
      sel.apply(this, a);
      throw Object.assign(new Error('stop'), { stop: true });
    })(GM.groupsOf);
  try {
    phase('build', () => buildModule(rom, { profiles, cap: +opt.cap, optimize: false }));
  } catch (e) {
    if (!e.stop) throw e;
  }
} else {
  built = phase('build', () => buildModule(rom, { profiles, cap: +opt.cap, optimize: false }));
  summary.module = { funcs: built.m.funcs.length, globals: built.m.globals.length, hirInsts: count(built.m) };
}
summary.chosen = chosen;

let S = null;
if (built && opt.stop !== 'module') {
  // what a P4 region compile would start from: the module alone. The whole-ROM analysis (discovery, blocks, groups)
  // is dropped here; a P4 design would get the region's blocks from the host instead.
  const m = built.m;
  built = { m: null };
  if (QJS) gc();
  H.moduleOnly = { liveKB: KB(heap().live) };
  const o = phase('o2', () => P.optimize(m, P.O2));
  summary.o2 = {
    hirInsts: count(o.m),
    funcs: o.m.funcs.length,
    slowestPasses: Object.entries(o.ms)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6),
  };
  if (opt.stop !== 'o2') {
    const r = phase('asm', () => toAsm(o.m, { name: 'sml', crc: 0, romPath: '/rom.gb' }));
    S = r.S;
    summary.asm = r.stats;
    fs.writeFileSync(opt.out, S);
  }
}
T.asmPrint = T.asm !== undefined ? T.asm - (T.allocate || 0) : undefined;
summary.ms = Object.fromEntries(Object.entries(T).map(([k, v]) => [k, v === undefined ? v : Math.round(v)]));
summary.heap = H;
summary.liveness = { ...LV, ms: Math.round(LV.ms) };
if (require.shimStats) summary.loaded = { modules: require.shimStats.modules, sourceKB: KB(require.shimStats.bytes), evalMs: Math.round(require.shimStats.ms) };
if (QJS) summary.heapPeakKB = Math.round(Math.max(peakAll, heapStats().peak) / 1024);
const text = JSON.stringify(summary);
if (opt.json) fs.writeFileSync(opt.json, text + '\n');
console.log(text);
