'use strict';
// hir/p4/device.js — the compiler driver on the P4 (GBRV-004 Stage 3; design doc 03 §3.4, §8, §9). It runs in the
// firmware's p4c task (core 0) under QuickJS, inside the bundle hir/p4/bundle.js makes, and talks to the firmware only
// through the global P4 object (firmware/main/p4jit.c):
//   P4.records() P4.rom() P4.layout() P4.syms()      what to compile, from what, for which gb_t and runtime
//   P4.program(nbanks, crc, caps)                     create the RAM program of engine p4 (empty: all interpreted)
//   P4.alloc(n) P4.place(addr, bytes)                 the code cache (an executable alias of PSRAM)
//   P4.install(k, fn, Int32Array [bank, pc, maxcyc, entry]*)   queue a region for the emulator (drained between frames)
//   P4.wanted()                                       a region the dispatcher missed, not compiled yet, or -1
//   P4.stopped() P4.heap() P4.heapReset() P4.now() P4.print(s), gc()
// Every result is one console line "#P4 {json}" (ev: init, region, fail, done, status) for the host scripts.
//
//   job(line)        a console line "p4 load | p4 compile K|A-B|all | p4 bg | p4 status"
//   compileOne(k)    compile, place and install region k; null if it was done already or failed
const { compileRegion } = require('./compile.js');
const { encodeModule, layoutSize } = require('./encode.js');
const { crc32 } = require('./records.js');

let S = null;
const r1 = (x) => Math.round(x * 10) / 10;
const hex = (x) => (x >>> 0).toString(16).padStart(8, '0');
const emit = (o) => P4.print('#P4 ' + JSON.stringify(o));
const collect = () => {
  if (typeof gc === 'function') gc();
};

function init() {
  if (S) return S;
  const t0 = P4.now();
  const text = P4.records();
  if (!text) throw new Error('p4: no region records for this game');
  const rec = JSON.parse(text);
  const rom = new Uint8Array(P4.rom());
  const crc = hex(crc32(rom));
  if (crc !== rec.crc32) throw new Error(`p4: the records are for ROM ${rec.crc32}, the game is ${crc}`);
  const L = P4.layout();
  const syms = P4.syms();
  const caps = new Array(rec.nbanks).fill(0);
  const where = []; // [bank, pc, region] of every block, sorted: the firmware maps the dispatcher's misses to regions
  rec.regions.forEach((r, k) =>
    r.forEach(([bank, pc]) => {
      const b = pc < 0x4000 ? 0 : bank;
      caps[b]++;
      where.push([b, pc, k]);
    }),
  );
  where.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const map = new Int32Array(3 * where.length);
  where.forEach((w, i) => map.set(w, 3 * i));
  P4.program(rec.nbanks, parseInt(rec.crc32, 16), caps, map, rec.regions.length);
  S = { rec, rom, L, syms, tag: `${rec.name}_p4`, done: new Set(), failed: new Map(), bytes: 0, ms: 0 };
  emit({ ev: 'init', name: rec.name, regions: rec.regions.length, blocks: rec.blocks, ms: r1(P4.now() - t0), syms: { gb_read_slow: hex(syms.gb_read_slow), gb_write_slow: hex(syms.gb_write_slow) }, L });
  return S;
}

function compileOne(k, src = 'list') {
  const s = init();
  if (s.done.has(k) || s.failed.has(k)) return null;
  if (!(k >= 0 && k < s.rec.regions.length)) throw new Error(`p4: no region ${k}`);
  collect();
  P4.heapReset();
  const h0 = P4.heap();
  const t0 = P4.now();
  let r;
  try {
    r = compileRegion(s.rom, s.rec.regions[k], k, { L: s.L, tag: s.tag, verify: false, clock: P4.now });
  } catch (e) {
    const h = P4.heap();
    s.failed.set(k, String((e && e.message) || e));
    emit({ ev: 'fail', k, error: s.failed.get(k), ms: r1(P4.now() - t0), heapPeakKB: Math.round(h.peak / 1024) });
    collect();
    return null;
  }
  const t1 = P4.now();
  const size = layoutSize(r.m, r.mfs);
  const base = P4.alloc(size);
  if (base < 0) {
    s.failed.set(k, 'code cache full');
    emit({ ev: 'fail', k, error: 'code cache full', size });
    return null;
  }
  const e = encodeModule(r.m, r.mfs, { base, syms: s.syms });
  const t2 = P4.now();
  P4.place(base, e.bytes);
  const fn = e.funcs.get(`gbrv_${s.tag}_r${k}`);
  const ents = new Int32Array(4 * r.group.length);
  r.group.forEach((b, i) => ents.set([b.bank, b.pc, b.maxcyc, i], 4 * i));
  P4.install(k, fn, ents);
  const t3 = P4.now();
  s.done.add(k);
  s.bytes += e.size;
  s.ms += t3 - t0;
  const ms = {};
  for (const [a, v] of Object.entries(r.ms)) ms[a] = r1(v);
  ms.encode = r1(t2 - t1);
  ms.place = r1(t3 - t2);
  const h = P4.heap();
  const gc = h.gcs !== undefined ? { gcs: h.gcs - h0.gcs, gcMs: r1(h.gc_ms - h0.gc_ms) } : {};
  emit({ ev: 'region', k, src, blocks: r.stats.blocks, insns: r.stats.insns, ms, passMs: r.stats.passMs, totalMs: r1(t3 - t0), addr: hex(base), size: e.size, insts: e.insts, crc: hex(crc32(e.bytes)), heapPeakKB: Math.round(h.peak / 1024), ...gc });
  return e;
}

function parseSel(sel, n) {
  if (!sel || sel === 'all') return [...Array(n).keys()];
  if (/^\d+-\d+$/.test(sel)) {
    const [a, b] = sel.split('-').map(Number);
    return [...Array(Math.max(0, Math.min(b, n - 1) - a + 1)).keys()].map((i) => a + i);
  }
  return sel.split(',').map(Number);
}

// compile a list (ahead of play), or everything not done yet in the background: regions the dispatcher missed first
// (P4.wanted), then record order, which is heat order (each group starts at the hottest block left)
function run(list, background) {
  const s = init();
  const t0 = P4.now();
  let n = 0;
  const todo = list.slice();
  for (;;) {
    if (P4.stopped()) break;
    let k = background ? P4.wanted() : -1;
    let src = 'miss';
    if (k < 0 || s.done.has(k) || s.failed.has(k)) {
      src = background ? 'heat' : 'list';
      while (todo.length && (s.done.has(todo[0]) || s.failed.has(todo[0]))) todo.shift();
      if (!todo.length) break;
      k = todo.shift();
    }
    if (compileOne(k, src)) n++;
  }
  emit({ ev: 'done', compiled: n, ms: Math.round(P4.now() - t0), total: s.done.size, failed: [...s.failed.keys()], bytes: s.bytes, compileMs: Math.round(s.ms) });
}

function job(line) {
  const a = String(line).trim().split(/\s+/);
  const cmd = a[1] || 'status';
  if (cmd === 'load') return void init();
  if (cmd === 'compile') return run(parseSel(a[2], init().rec.regions.length), false);
  if (cmd === 'bg') return run(parseSel(a[2], init().rec.regions.length), true);
  if (cmd === 'status') {
    const s = init();
    const h = P4.heap();
    return emit({ ev: 'status', done: s.done.size, regions: s.rec.regions.length, failed: [...s.failed], bytes: s.bytes, compileMs: Math.round(s.ms), heapKB: Math.round(h.live / 1024), heapPeakKB: Math.round(h.peak / 1024) });
  }
  throw new Error(`p4: unknown job ${line}`);
}

module.exports = { init, compileOne, job, parseSel };
