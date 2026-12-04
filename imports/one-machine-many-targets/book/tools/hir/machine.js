'use strict';
// Chapter 13's measurements, on the book's two games. Each game's code is
// found from a training run (lib/hir/game.js) with keys of its own, then
// measured on tools/hir/hosted.js's script of keys for its 600 frames, so that
// the run measured is not the run that found the code. Every run is checked
// against the full machine (lib/gb/full.js): at the end of each frame of the
// compiled run, the machine is brought to the same M-cycle, and its picture,
// its frame count and the CPU's registers must be the same.
//
//   hosted      the CPU compiled, the devices in the host (lib/hir/hosted.js):
//               templates, blocks, direct jumps and regions, per awake M-cycle
//   groups      regions with groups of at most 1, 8, 32 and any number of
//               blocks
//   machine     the devices in Host IR too (lib/hir/devices.js), per frame:
//               as machine.js writes them, then with each of the three
//               speedups of §13.5 added, and the templates engine for
//               comparison; with where the instructions went
//   code        the bytes of the whole machine's code, and the code and cost
//               when only the hottest groups are compiled
//   compact     the same with the compact interpreter (lib/hir/compact.js),
//               and with the code the training run saw in HRAM compiled
//   draw        the same run, with Chapter 12's C renderers drawing every span
//
//   node tools/hir/machine.js         writes checks/out/hir-machine.json
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const root = path.join(__dirname, '..', '..');
const G = require(path.join(root, 'lib/gb/games.js'));
const GM = require(path.join(root, 'lib/hir/game.js'));
const { hosted } = require(path.join(root, 'lib/hir/hosted.js'));
const { host } = require(path.join(root, 'lib/hir/host.js'));
const D = require(path.join(root, 'lib/hir/devices.js'));
const P = require(path.join(root, 'lib/hir/passes.js'));
const { compile } = require(path.join(root, 'lib/hir/rv32/index.js'));
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));
const { SCRIPT, FRAMES } = require(path.join(root, 'tools/hir/hosted.js'));
const SP = require(path.join(root, 'tools/ppu/spans.js'));
const DI = require(path.join(root, 'lib/static/discover.js'));
const RV = globalThis.typedRv32Interp;

// the training run's keys: other keys, at other times, for fewer frames
const TRAIN = new Map([
  [40, ['start', 1]],
  [46, ['start', 0]],
  [120, ['left', 1]],
  [130, ['left', 0]],
  [220, ['a', 1]],
  [226, ['a', 0]],
  [300, ['down', 1]],
  [312, ['down', 0]],
]);
const TRAIN_FRAMES = 400;
const hash = (fr) => crypto.createHash('md5').update(fr).digest('hex');

// the full machine brought to the compiled run's M-cycle, and compared
function same(ref, t, frames, frame, cpu, f) {
  while (ref.t < 4 * t) ref.step();
  ref.catchUp(ref.t);
  const bad = cpu ? Object.keys(cpu).filter((k) => cpu[k] !== ref.st[k]) : [];
  if (
    ref.t !== 4 * t ||
    ref.ppu.frames !== frames ||
    hash(ref.frame) !== hash(frame) ||
    bad.length
  )
    throw new Error(`frame ${f} differs from the machine's`);
}

// the CPU compiled, the devices in the host
// the largest function after O2, in Host IR instructions
const largest = (m) =>
  Math.max(
    0,
    ...m.funcs.map((f) => f.blocks.reduce((a, b) => a + b.insts.length + 1, 0)),
  );

function playHosted(rom, opts) {
  const m = P.optimize(hosted(rom, opts), P.O2).m;
  const img = compile(m),
    h = host(rom, img),
    ref = new FullMachine(rom, { engine: 'step' });
  for (let f = 0; f < FRAMES; f++) {
    h.runFrames(1);
    same(ref, h.mcycles, h.m.ppu.frames, h.frame, null, f);
    const k = SCRIPT.get(f);
    if (k) {
      h.press(k[0], !!k[1]);
      ref.press(k[0], !!k[1]);
    }
  }
  const awake = h.mcycles - h.halted;
  return {
    perAwake: +(h.steps / awake).toFixed(2),
    awake: +(awake / h.mcycles).toFixed(4),
    textBytes: img.textBytes,
    largest: largest(m),
    largestGroup: largest({
      funcs: m.funcs.filter((f) => /^rgn_/.test(f.name)),
    }),
  };
}

// which functions are the CPU's blocks, its fallback and loop, and the
// devices', for where the instructions went
const PART = (name) =>
  /^rgn_/.test(name)
    ? 'blocks'
    : /^(run|step1|step_hbug|irq_dispatch|add_T|probe|op_|cb_)/.test(name)
      ? 'cpu'
      : 'devices';

// the whole machine in Host IR
function playMachine(rom, opts, draw = null) {
  const m = P.optimize(D.machine(rom, opts), P.O2).m;
  const img = compile(m),
    h = D.machineHost(rom, img, { counts: true, draw }),
    ref = new FullMachine(rom, { engine: 'step' });
  for (let f = 0; f < FRAMES; f++) {
    h.runFrames(1);
    same(ref, h.mcycles, h.frames, h.frame, h.cpu(), f);
    const k = SCRIPT.get(f);
    if (k) {
      h.press(k[0], !!k[1]);
      ref.press(k[0], !!k[1]);
    }
  }
  const rows = RV.profile(
    { image: new Uint8Array(img.text), entries: img.funcs },
    h.counts,
  );
  const parts = { blocks: 0, cpu: 0, devices: 0 };
  for (const r of rows) parts[PART(r.name)] += r.steps;
  const per = (n) => Math.round(n / FRAMES);
  // how often the CPU's code crosses into the devices' far half of the bus
  const calls = Object.fromEntries(
    ['rd_far', 'wr_far'].map((n) => [
      n,
      +(
        (rows.find((r) => r.name === n) || { entries: 0 }).entries / FRAMES
      ).toFixed(1),
    ]),
  );
  return {
    perFrame: per(h.steps),
    parts: Object.fromEntries(
      Object.entries(parts).map(([k, v]) => [k, per(v)]),
    ),
    draw: per(h.drawSteps),
    calls,
    awake: +((h.mcycles - h.halted) / h.mcycles).toFixed(4),
    textBytes: img.textBytes,
  };
}

// the instructions the measured run executes, how many of them recursive
// descent finds alone, and the M-cycles a frame the CPU runs code from RAM
function coverage(rom, plain) {
  const m = new FullMachine(rom, { engine: 'step' }),
    run = new Set();
  let ram = 0;
  const step = m.step.bind(m);
  m.step = () => {
    const awake = m.st.MODE === 0,
      pc = m.st.PC,
      c = step();
    if (awake && pc >= 0x8000) ram += c;
    else if (awake) run.add(GM.keyOf(m.bank, pc));
    return c;
  };
  for (let f = 0; f < FRAMES; f++) {
    const k = SCRIPT.get(f);
    if (k) m.press(k[0], !!k[1]);
    m.runFrames(1);
  }
  return {
    executed: run.size,
    foundAlone: [...run].filter((k) => plain.found.has(k)).length,
    ramPerFrame: Math.round(ram / FRAMES),
  };
}

// the bytes of each part of an image: the groups' functions, `run` with the
// interpreter the passes inlined into it, and the devices and the rest
function codeParts(rom, opts) {
  const img = compile(P.optimize(D.machine(rom, opts), P.O2).m);
  const at = Object.entries(img.funcs).sort((a, b) => a[1] - b[1]);
  const out = {
    groups: 0,
    run: 0,
    handlers: 0,
    devices: 0,
    total: img.text.length,
  };
  at.forEach(([name, a], i) => {
    const size = (i + 1 < at.length ? at[i + 1][1] : img.text.length) - a;
    out[
      /^rgn_/.test(name)
        ? 'groups'
        : name === 'run'
          ? 'run'
          : /^(h_\d+|rd_i|wr_i)$/.test(name)
            ? 'handlers'
            : 'devices'
    ] += size;
  });
  return out;
}

function measure(rom) {
  const tr = GM.train(rom, TRAIN, TRAIN_FRAMES);
  const overlapping = GM.gameBlocks(rom, tr),
    blks = GM.gameBlocks(rom, tr, { basic: true });
  const count = (b) =>
    [...b.values()].filter(Boolean).reduce((a, x) => a + x.instrs.length, 0);
  const g32 = GM.groupsOf(blks, tr, 32);
  const out = {
    found: {
      entries: tr.entries.length,
      blocks: overlapping.size,
      instrs: count(overlapping),
      basic: blks.size,
      basicInstrs: count(blks),
      groups: g32.length,
      ...coverage(rom, DI.discover(rom, { values: false })),
    },
    hosted: {},
    groups: {},
    machine: {},
    draw: {},
  };
  out.hosted.templates = playHosted(rom, {});
  out.hosted.blocks = playHosted(rom, {
    engine: 'blocks',
    blocks: overlapping,
  });
  out.hosted.static = playHosted(rom, {
    engine: 'static',
    blocks: overlapping,
  });
  out.hosted.regions = playHosted(rom, {
    engine: 'regions',
    blocks: blks,
    groups: g32,
  });
  for (const cap of [1, 8, 32, Infinity])
    out.groups[cap === Infinity ? 'all' : cap] = playHosted(rom, {
      engine: 'regions',
      blocks: blks,
      groups: GM.groupsOf(blks, tr, cap),
    });
  const R = { engine: 'regions', blocks: blks, groups: g32 };
  out.machine.faithful = playMachine(rom, {
    ...R,
    quiet: false,
    lines: false,
    dma: false,
  });
  out.machine.quiet = playMachine(rom, { ...R, lines: false, dma: false });
  out.machine.lines = playMachine(rom, { ...R, dma: false });
  out.machine.all = playMachine(rom, R);
  out.machine.templates = playMachine(rom, {});
  // the code: where it goes in the full build, and how much is left when only
  // the hottest groups are compiled
  out.code = { parts: codeParts(rom, R) };
  for (const share of [0.9, 0.99, 0.999, 1]) {
    const hot = GM.hottest(g32, tr, share);
    out.code[share] = {
      groups: hot.length,
      ...playMachine(rom, { ...R, groups: hot }),
    };
  }
  // §13.6: the compact interpreter, alone and under the regions, and the code
  // the training run saw in HRAM compiled too; the hottest groups of that,
  // with the word renderer drawing
  const C = { compact: true };
  out.compact = { interp: playMachine(rom, C) };
  out.compact.interp.parts = codeParts(rom, C);
  out.compact.regions = playMachine(rom, { ...R, ...C });
  const blksR = GM.gameBlocks(rom, tr, { basic: true, ram: true }),
    gR = GM.groupsOf(blksR, tr, 32),
    RR = { engine: 'regions', blocks: blksR, compact: true };
  out.compact.ramBlocks = [...blksR.keys()].filter(
    (k) => +k.split(':')[1] >= 0x8000 && blksR.get(k),
  ).length;
  out.compact.ram = playMachine(rom, { ...RR, groups: gR });
  out.compact.ram.parts = codeParts(rom, { ...RR, groups: gR });
  out.compact.hot = playMachine(
    rom,
    { ...RR, groups: GM.hottest(gR, tr, 0.999) },
    SP.renderer('ppu_span_words'),
  );
  for (const fn of ['ppu_span_ref', 'ppu_span_words', 'ppu_span_vec'])
    out.draw[fn] = playMachine(rom, R, SP.renderer(fn)).draw;
  return out;
}

if (require.main === module) {
  const out = { frames: FRAMES, trainFrames: TRAIN_FRAMES, games: {} };
  for (const name of Object.keys(G.games)) {
    const t0 = Date.now();
    out.games[name] = measure(G.games[name].rom);
    console.log(
      name,
      JSON.stringify(out.games[name]),
      `${((Date.now() - t0) / 1000).toFixed(0)} s`,
    );
  }
  fs.writeFileSync(
    path.join(root, 'checks/out/hir-machine.json'),
    JSON.stringify(out, null, 1) + '\n',
  );
}

module.exports = { measure, TRAIN, TRAIN_FRAMES };
