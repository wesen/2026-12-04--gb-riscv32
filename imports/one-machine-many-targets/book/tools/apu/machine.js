'use strict';
// Chapter 14's whole machine with sound: the tune (lib/gb/tune.js) on Chapter
// 13's compiled machine (lib/hir/devices.js) made with { apu: true }, which
// keeps a log of the writes to the sound registers and DIV, and a host whose
// sound unit is the C of lib/apu/apu.c on the RV32 interpreter. Every frame is
// checked against the full machine with its APU (lib/gb/full.js): at the end
// of each frame of the compiled run, the machine is brought to the same
// M-cycle, and its picture, its frame count, the CPU's registers and the
// frame's samples must be the same.
//
// The code is found from a training run with the tune's training keys, and
// compiled as §13.6's last configuration is: the compact interpreter, the code
// the training run saw in HRAM, and the groups that hold 99.9 percent of the
// training run. The cost a frame: the image (CPU, devices and the log), the
// sound unit, and Chapter 12's word renderer drawing.
//
//   node tools/apu/machine.js        writes checks/out/apu-machine.json
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto'),
  os = require('os');
const root = path.join(__dirname, '..', '..');
const GM = require(path.join(root, 'lib/hir/game.js'));
const D = require(path.join(root, 'lib/hir/devices.js'));
const P = require(path.join(root, 'lib/hir/passes.js'));
const { compile } = require(path.join(root, 'lib/hir/rv32/index.js'));
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));
const { tune } = require(path.join(root, 'lib/gb/tune.js'));
const SP = require(path.join(root, 'tools/ppu/spans.js'));
const S = require(path.join(root, 'tools/apu/samples.js'));
const O = require(path.join(root, 'tools/ppu/others.js'));
const RV = globalThis.typedRv32Interp;

const FRAMES = 600,
  TRAIN_FRAMES = 400;
const hash = (x) => crypto.createHash('md5').update(x).digest('hex');

// the full machine brought to the compiled run's M-cycle, and compared
function same(ref, h, f) {
  while (ref.t < 4 * h.mcycles) ref.step();
  ref.catchUp(ref.t);
  const cpu = h.cpu(),
    bad = Object.keys(cpu).filter((k) => cpu[k] !== ref.st[k]);
  if (ref.t !== 4 * h.mcycles || ref.ppu.frames !== h.frames || hash(ref.frame) !== hash(h.frame) || bad.length)
    throw new Error(`frame ${f} differs from the machine's`);
  if (h.sound) {
    const a = ref.sound[h.sound.length - 1], b = h.sound[h.sound.length - 1];
    if (ref.sound.length !== h.sound.length || a.length !== b.length || a.some((x, k) => x !== b[k]))
      throw new Error(`frame ${f}: the samples differ from the machine's`);
  }
}

// the tune on the whole machine, with sound unless apu is false
function play(rom, opts, { apu = true, stage = 'noise', draw = null, script = tune.script, frames = FRAMES } = {}) {
  const m = P.optimize(D.machine(rom, { ...opts, apu }), P.O2).m;
  const img = compile(m),
    sound = apu ? S.capu(stage) : null,
    h = D.machineHost(rom, img, { draw, sound }),
    ref = new FullMachine(rom, { engine: 'step', apu });
  for (let f = 0; f < frames; f++) {
    h.runFrames(1);
    same(ref, h, f);
    const k = script.get(f);
    if (k) {
      h.press(k[0], !!k[1]);
      ref.press(k[0], !!k[1]);
    }
  }
  const per = (n) => Math.round(n / frames);
  const samples = apu ? h.sound.reduce((a, s) => a + s.length / 2, 0) : 0;
  return {
    perFrame: per(h.steps),
    sound: apu ? per(sound.steps) : 0,
    draw: per(h.drawSteps),
    writes: +(h.writes / frames).toFixed(2),
    reads: +(h.reads / frames).toFixed(3),
    samples,
    textBytes: img.textBytes,
  };
}

function measure() {
  const rom = tune.rom;
  const tr = GM.train(rom, tune.train, TRAIN_FRAMES);
  const blks = GM.gameBlocks(rom, tr, { basic: true, ram: true });
  const groups = GM.hottest(GM.groupsOf(blks, tr, 32), tr, 0.999);
  const opts = { engine: 'regions', blocks: blks, groups, compact: true };
  const words = SP.renderer('ppu_span_words');
  const out = { frames: FRAMES, trainFrames: TRAIN_FRAMES, groups: groups.length };
  out.silent = play(rom, opts, { apu: false });
  out.sound = play(rom, opts, { draw: words });
  // the other two emulators on the tune, with and without their sound
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apu-others-'));
  out.others = {};
  for (const which of ['peanut', 'gnuboy']) {
    const r = {};
    for (const sound of [0, 1])
      r[sound ? 'sound' : 'silent'] = O.measure(which, rom, true, dir, { script: tune.script, frames: FRAMES, sound });
    out.others[which] = {
      commit: O.commit(which === 'peanut' ? O.PEANUT : O.GNUBOY),
      perFrame: per(r.sound.steps),
      sound: per(r.sound.steps - r.silent.steps),
      textBytes: r.sound.textBytes,
    };
  }
  return out;
  function per(n) {
    return Math.round(n / FRAMES);
  }
}

module.exports = { play, measure, same, FRAMES };

if (require.main === module) {
  const t0 = Date.now();
  const out = measure();
  console.log(JSON.stringify(out), `${((Date.now() - t0) / 1000).toFixed(0)} s`);
  fs.writeFileSync(path.join(root, 'checks/out/apu-machine.json'), JSON.stringify(out, null, 1) + '\n');
}
