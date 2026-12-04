#!/usr/bin/env node
'use strict';
// GBRV-002 hir-backend-survey: run the book's Chapter 13 pipeline (train -> gameBlocks -> groupsOf -> regions
// engine -> passes O2 -> RV32 backend -> the book's RV32 interpreter) on one of our ROMs, and report sizes, times,
// per-frame instruction counts, the image's composition and its register use. Scratch tool; nothing is committed.
//
//   node ttmp/.../GBRV-002--*/scripts/04-hir-machine-driver.js --rom roms/X.gb [--train 400] [--frames 300] [--cap 32]
//        [--mode machine|hosted|both] [--no-check] [--out build/hirsurvey/X.json] [--keep build/hirsurvey/X]
//
// --keep DIR writes text.bin / data.bin / meta.json of the machine image (ignored build output; it contains the ROM
// as data, so never commit or copy it anywhere).
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
// the repository root: this script lives in ttmp/YYYY/MM/DD/TICKET/scripts/
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const BOOK = path.join(REPO, 'imports', 'one-machine-many-targets', 'book');
const req = (p) => require(path.join(BOOK, p));
const GM = req('lib/hir/game.js');
const D = req('lib/hir/devices.js');
const { hosted } = req('lib/hir/hosted.js');
const { host } = req('lib/hir/host.js');
const P = req('lib/hir/passes.js');
const IR = req('lib/hir/ir.js');
const { compile } = req('lib/hir/rv32/index.js');
const { FullMachine } = req('lib/gb/full.js');
const RV = globalThis.typedRv32Interp; // loaded by devices.js / host.js

// ------------------------------------------------------------------ arguments
const argv = process.argv.slice(2);
const opt = { train: 400, frames: 300, cap: 32, mode: 'machine', check: true, out: null, keep: null, rom: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--rom') opt.rom = argv[++i];
  else if (a === '--train') opt.train = +argv[++i];
  else if (a === '--frames') opt.frames = +argv[++i];
  else if (a === '--cap') {
    const v = argv[++i];
    opt.cap = v === 'all' ? Infinity : +v;
  }
  else if (a === '--mode') opt.mode = argv[++i];
  else if (a === '--no-check') opt.check = false;
  else if (a === '--out') opt.out = argv[++i];
  else if (a === '--keep') opt.keep = argv[++i];
  else if (a === '--keys') opt.keys = argv[++i];
  else if (a === '--train-keys') opt.trainKeys = argv[++i];
  else throw new Error(`unknown option ${a}`);
}
if (!opt.rom) throw new Error('--rom required');
const rom = new Uint8Array(fs.readFileSync(opt.rom));
const romName = path.basename(opt.rom);

// keys: the training run's and the measured run's differ (as tools/hir/machine.js does). START gets past the title
// screen of all three games; RIGHT and A move the player in the two Marios.
const TRAIN = new Map([
  [100, ['start', 1]], [105, ['start', 0]],
  [160, ['right', 1]], [330, ['right', 0]],
  [200, ['a', 1]], [208, ['a', 0]],
  [260, ['a', 1]], [270, ['a', 0]],
  [300, ['start', 1]], [304, ['start', 0]],
  [320, ['start', 1]], [324, ['start', 0]],
]);
// "frame:key:len,..." (the format of our host tool's --keys) to the book's script, a Map(frame -> [key, down])
const parseKeys = (s) => {
  const m = new Map();
  for (const part of s.split(',')) {
    const [f, k, n] = part.split(':');
    m.set(+f, [k, 1]);
    m.set(+f + +n, [k, 0]);
  }
  return m;
};
let SCRIPT = new Map([
  [120, ['start', 1]], [125, ['start', 0]],
  [180, ['right', 1]], [290, ['right', 0]],
  [230, ['a', 1]], [236, ['a', 0]],
  [250, ['left', 1]], [256, ['left', 0]],
]);

if (opt.trainKeys) TRAIN.clear(), parseKeys(opt.trainKeys).forEach((v, k) => TRAIN.set(k, v));
if (opt.keys) SCRIPT = parseKeys(opt.keys);
const log = (...a) => console.error(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const T0 = Date.now();
const timed = (name, fn, rec) => {
  const t = Date.now();
  const r = fn();
  rec[name] = Date.now() - t;
  log(name, `${rec[name]} ms`);
  return r;
};
const mb = (n) => +(n / 1048576).toFixed(2);
const hash = (fr) => crypto.createHash('md5').update(fr).digest('hex');

// ------------------------------------------------------------------ image analysis
// the share of the data image each global takes, by size
function dataParts(m, img) {
  const lay = img.layout,
    out = {};
  for (const g of m.globals) out[g.name] = IR.sizeOf(g);
  const tables = img.data.length - (lay.end - IR.DATA);
  const big = Object.entries(out)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  return { biggest: Object.fromEntries(big), jumpTablesBytes: Math.max(0, tables), globals: m.globals.length };
}
// what in the text and data holds an absolute address (what a relocating loader or an assembler would have to fix)
function relocSites(img) {
  let liData = 0,
    la = 0,
    lahi = 0,
    symLoads = 0,
    calls = 0,
    hostCalls = 0,
    jr = 0,
    callr = 0,
    insts = 0,
    maxFrame = 0,
    maxFn = { name: '', n: 0 };
  const dataLo = IR.DATA,
    dataHi = IR.DATA + img.data.length;
  for (const mf of img.mfs) {
    let n = 0;
    for (const b of mf.blocks)
      for (const m of b.insts) {
        n++;
        if (m.op === 'li' && (m.imm >>> 0) >= dataLo && (m.imm >>> 0) < dataHi + 0x1000) liData++;
        else if (m.op === 'la') la++;
        else if (m.op === 'lahi') lahi++;
        else if (m.sym && m.op !== 'call') symLoads++;
        else if (m.op === 'call') calls++;
        else if (m.op === 'jr') jr++;
        else if (m.op === 'callr') callr++;
      }
    insts += n;
    if (n > maxFn.n) maxFn = { name: mf.name, n };
    maxFrame = Math.max(maxFrame, mf.frame || 0);
  }
  hostCalls = img.relocations.length;
  let tables = 0,
    tableEntries = 0;
  for (const mf of img.mfs) for (const t of mf.tables) (tables++, (tableEntries += t.labels.length));
  return {
    machineInsts: insts,
    functions: img.mfs.length,
    largestFunction: maxFn,
    maxFrameBytes: maxFrame,
    liOfDataAddress: liData,
    la,
    lahi,
    loadsWithSymLo: symLoads,
    directCalls: calls,
    hostCallSites: hostCalls,
    imports: img.imports.map((f) => f.name),
    indirectJumps: jr,
    indirectCalls: callr,
    jumpTables: tables,
    jumpTableEntries: tableEntries,
  };
}
// which registers the encoded text reads and writes; gp (3) and tp (4) must be absent for ESP-IDF
function regUse(text) {
  const rd = new Array(32).fill(0),
    rs = new Array(32).fill(0),
    ops = {};
  const OPN = { 0x03: 'load', 0x13: 'op-imm', 0x17: 'auipc', 0x23: 'store', 0x33: 'op', 0x37: 'lui', 0x63: 'branch', 0x67: 'jalr', 0x6f: 'jal', 0x73: 'system' };
  for (let p = 0; p < text.length; p += 4) {
    const w = text.readUInt32LE(p),
      op = w & 0x7f,
      d = (w >> 7) & 31,
      s1 = (w >> 15) & 31,
      s2 = (w >> 20) & 31;
    ops[OPN[op] || `0x${op.toString(16)}`] = (ops[OPN[op] || `0x${op.toString(16)}`] || 0) + 1;
    if (op === 0x33) {
      if (((w >> 25) & 0x7f) === 1) ops.mulDiv = (ops.mulDiv || 0) + 1;
    }
    const hasRd = [0x03, 0x13, 0x17, 0x33, 0x37, 0x67, 0x6f].includes(op),
      hasRs1 = [0x03, 0x13, 0x23, 0x33, 0x63, 0x67].includes(op),
      hasRs2 = [0x23, 0x33, 0x63].includes(op);
    if (hasRd) rd[d]++;
    if (hasRs1) rs[s1]++;
    if (hasRs2) rs[s2]++;
  }
  const NAMES = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'];
  const named = (arr) => Object.fromEntries(arr.map((n, i) => [NAMES[i], n]).filter(([, n]) => n));
  return { words: text.length / 4, ops, written: named(rd), read: named(rs), gpTouched: rd[3] + rs[3], tpTouched: rd[4] + rs[4] };
}

// ------------------------------------------------------------------ a run, checked against the full machine
function same(ref, t, frames, frame, cpu, f) {
  while (ref.t < 4 * t) ref.step();
  ref.catchUp(ref.t);
  const bad = cpu ? Object.keys(cpu).filter((k) => cpu[k] !== ref.st[k]) : [];
  if (ref.t !== 4 * t || ref.ppu.frames !== frames || hash(ref.frame) !== hash(frame) || bad.length)
    throw new Error(
      `frame ${f} differs from the machine's: t ${4 * t} vs ${ref.t}, frames ${frames} vs ${ref.ppu.frames}, ` +
        `picture ${hash(ref.frame) === hash(frame) ? 'same' : 'differs'}, regs ${bad.join(',')}`,
    );
}
const PART = (name) =>
  /^rgn_/.test(name)
    ? 'blocks'
    : /^(run|step1|step_hbug|irq_dispatch|add_T|probe|op_|cb_)/.test(name)
      ? 'cpu'
      : 'devices';

function playMachine(img, rec) {
  const h = D.machineHost(rom, img, { counts: true }),
    ref = opt.check ? new FullMachine(rom, { engine: 'step' }) : null;
  const per = [];
  let checked = 0,
    firstBad = null;
  const t = Date.now();
  for (let f = 0; f < opt.frames; f++) {
    const s0 = h.steps;
    h.runFrames(1);
    per.push(h.steps - s0);
    if (ref && !firstBad) {
      try {
        same(ref, h.mcycles, h.frames, h.frame, h.cpu(), f);
        checked++;
      } catch (e) {
        firstBad = e.message;
        log('CHECK FAILED', e.message);
      }
    }
    const k = SCRIPT.get(f);
    if (k) {
      h.press(k[0], !!k[1]);
      if (ref) ref.press(k[0], !!k[1]);
    }
  }
  rec.runMs = Date.now() - t;
  const rows = RV.profile({ image: new Uint8Array(img.text), entries: img.funcs }, h.counts);
  const parts = { blocks: 0, cpu: 0, devices: 0 };
  for (const r of rows) parts[PART(r.name)] += r.steps;
  const hot = rows
    .slice()
    .sort((a, b) => b.steps - a.steps)
    .slice(0, 12)
    .map((r) => [r.name, Math.round(r.steps / opt.frames)]);
  const far = Object.fromEntries(
    ['rd_far', 'wr_far', 'ppu_draw'].map((n) => [n, +(((rows.find((r) => r.name === n) || { entries: 0 }).entries / opt.frames).toFixed(1))]),
  );
  return {
    frames: opt.frames,
    framesChecked: checked,
    firstMismatch: firstBad,
    perFrameMean: Math.round(per.reduce((a, b) => a + b, 0) / per.length),
    perFrameMax: Math.max(...per),
    perFrameLast100Mean: Math.round(per.slice(-100).reduce((a, b) => a + b, 0) / Math.min(100, per.length)),
    partsPerFrame: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v / opt.frames)])),
    hottestPerFrame: hot,
    callsPerFrame: far,
    awake: +((h.mcycles - h.halted) / h.mcycles).toFixed(4),
    mcycles: h.mcycles,
    pictureHashLast: hash(h.frame),
  };
}

function playHosted(img, rec) {
  const h = host(rom, img),
    ref = opt.check ? new FullMachine(rom, { engine: 'step' }) : null;
  let checked = 0,
    firstBad = null;
  const per = [];
  const t = Date.now();
  for (let f = 0; f < opt.frames; f++) {
    const s0 = h.steps;
    h.runFrames(1);
    per.push(h.steps - s0);
    if (ref && !firstBad) {
      try {
        same(ref, h.mcycles, h.m.ppu.frames, h.frame, null, f);
        checked++;
      } catch (e) {
        firstBad = e.message;
        log('CHECK FAILED', e.message);
      }
    }
    const k = SCRIPT.get(f);
    if (k) {
      h.press(k[0], !!k[1]);
      if (ref) ref.press(k[0], !!k[1]);
    }
  }
  rec.runMs = Date.now() - t;
  const awake = h.mcycles - h.halted;
  return {
    frames: opt.frames,
    framesChecked: checked,
    firstMismatch: firstBad,
    cpuInstsPerFrameMean: Math.round(per.reduce((a, b) => a + b, 0) / per.length),
    perAwakeMcycle: +(h.steps / awake).toFixed(2),
    awake: +(awake / h.mcycles).toFixed(4),
    slices: h.slices,
    hostSteps: h.hostSteps,
  };
}

// ------------------------------------------------------------------ the pipeline
const out = { rom: romName, romBytes: rom.length, cartType: rom[0x147], opt: { ...opt, cap: String(opt.cap) }, ms: {} };
const ms = out.ms;
const tr = timed('train', () => GM.train(rom, TRAIN, opt.train), ms);
const blks = timed('gameBlocks', () => GM.gameBlocks(rom, tr, { basic: true }), ms);
const groups = timed('groupsOf', () => GM.groupsOf(blks, tr, opt.cap), ms);
const live = [...blks.values()].filter(Boolean);
out.found = {
  entries: tr.entries.length,
  heatKeys: tr.heat.size,
  basicBlocks: blks.size,
  liveBlocks: live.length,
  instrs: live.reduce((a, b) => a + b.instrs.length, 0),
  groups: groups.length,
  largestGroup: Math.max(...groups.map((g) => g.length)),
};
log('found', JSON.stringify(out.found));

function pipeline(kind) {
  const rec = { ms: {} };
  const m0 = timed(`${kind}: build module`, () => (kind === 'machine' ? D.machine(rom, { engine: 'regions', blocks: blks, groups }) : hosted(rom, { engine: 'regions', blocks: blks, groups })), rec.ms);
  const count = (m) => m.funcs.reduce((a, f) => a + f.blocks.reduce((x, b) => x + b.insts.length + 1, 0), 0);
  rec.hirBefore = { funcs: m0.funcs.length, insts: count(m0), globals: m0.globals.length };
  const opt2 = timed(`${kind}: optimize O2`, () => P.optimize(m0, P.O2), rec.ms);
  const m = opt2.m;
  rec.hirAfter = {
    funcs: m.funcs.length,
    insts: count(m),
    largestRegionFn: Math.max(0, ...m.funcs.filter((f) => /^rgn_/.test(f.name)).map((f) => f.blocks.reduce((a, b) => a + b.insts.length + 1, 0))),
    slowestPasses: Object.entries(opt2.ms).sort((a, b) => b[1] - a[1]).slice(0, 6),
  };
  const heap0 = process.memoryUsage().heapUsed;
  const img = timed(`${kind}: compile (rv32)`, () => compile(m), rec.ms);
  rec.heapMB = mb(process.memoryUsage().heapUsed);
  rec.image = {
    textBytes: img.textBytes,
    dataBytes: img.data.length,
    dataGlobalsEnd: img.layout.end - IR.DATA,
    spills: img.stats.spills,
    frameBytesTotal: img.stats.frames,
    data: dataParts(m, img),
    sites: relocSites(img),
    regs: regUse(img.text),
  };
  log(`${kind}: image`, JSON.stringify({ text: img.textBytes, data: img.data.length, spills: img.stats.spills }));
  if (opt.keep && kind === 'machine') {
    fs.mkdirSync(opt.keep, { recursive: true });
    fs.writeFileSync(path.join(opt.keep, 'text.bin'), img.text);
    fs.writeFileSync(path.join(opt.keep, 'data.bin'), img.data);
    fs.writeFileSync(
      path.join(opt.keep, 'meta.json'),
      JSON.stringify({ funcs: img.funcs, syms: img.syms, imports: img.imports, relocations: img.relocations, dataBase: IR.DATA }, null, 1),
    );
  }
  rec.play = kind === 'machine' ? playMachine(img, rec.ms) : playHosted(img, rec.ms);
  log(`${kind}: play`, JSON.stringify(rec.play));
  return rec;
}

try {
  if (opt.mode === 'machine' || opt.mode === 'both') out.machine = pipeline('machine');
  if (opt.mode === 'hosted' || opt.mode === 'both') out.hosted = pipeline('hosted');
} catch (e) {
  out.error = { message: e.message, stack: e.stack.split('\n').slice(0, 8).join('\n') };
  log('ERROR', e.stack);
}
out.totalMs = Date.now() - T0;
out.peakRssMB = mb(process.memoryUsage().rss);
const json = JSON.stringify(out, null, 1);
if (opt.out) fs.writeFileSync(opt.out, json + '\n');
console.log(json);
