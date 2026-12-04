'use strict';
// Chapter 14's sound unit in C (lib/apu/apu.c, compiled by clang -O2 for
// RV32IM) beside the full machine's own (lib/gb/apu.js): every write, DIV
// write and NR52 read the machine's APU sees, the C APU sees too, at the same
// T, on the book's RV32 interpreter; at the end of each frame both make the
// frame's samples, and every sample must be the same, as must every value read.
// The cost is the RV32 instructions the C retires, per sample.
//
//   node tools/apu/samples.js       the tune: checks/out/apu.json
const fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  os = require('os');
const root = path.join(__dirname, '..', '..');
const T = require(path.join(root, 'tools/host/tiers.js'));
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));
if (!globalThis.typedRv32Interp)
  vm.runInThisContext(
    fs.readFileSync(path.join(root, 'tools/host/rv32-interp.js'), 'utf8'),
  );
const RV = globalThis.typedRv32Interp;

const SRC = fs.readFileSync(path.join(root, 'lib/apu/apu.c'), 'utf8');
// the four stages of lib/apu/apu.c: the reference loop, spans, runs, and
// the noise by linearity
const VARIANTS = {
  ref: ['-DAPU_STAGE=1'],
  spans: ['-DAPU_STAGE=2'],
  runs: ['-DAPU_STAGE=3'],
  noise: ['-DAPU_STAGE=4'],
};
// stages 2 to 4 again, counting what they do (lib/apu/apu.c's APU_COUNT)
const COUNTED = {
  count2: ['-DAPU_STAGE=2', '-DAPU_COUNT'],
  count3: ['-DAPU_STAGE=3', '-DAPU_COUNT'],
  count4: ['-DAPU_STAGE=4', '-DAPU_COUNT'],
};
const built = {};
function build(variant) {
  if (built[variant]) return built[variant];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apu-'));
  built[variant] = T.build(`${SRC}\nvoid run(void) {}\n`, dir, `apu-${variant}`, null, [
    '-w',
    ...(VARIANTS[variant] || COUNTED[variant]),
  ]);
  return built[variant];
}

// a C APU on the interpreter: its entry points, the instructions they took, and
// the samples it made since the last take, as int16 pairs
function capu(variant) {
  const b = build(variant);
  const mem = new Uint8Array((0x100000 + b.data.length + 0x10000 + 15) & ~15);
  mem.set(b.data, 0x100000);
  const names = ['apu_start', 'apu_write', 'apu_div', 'apu_read', 'apu_run', 'apu_log'];
  const program = {
    image: new Uint8Array(b.text),
    entries: Object.fromEntries(names.map((n) => [n, b.syms[n]])),
    relocations: [],
  };
  const dv = new DataView(mem.buffer);
  const a = { steps: 0, b, mem, dv };
  const call = (entry, args) => {
    const r = RV.run(program, entry, args, mem, { memory: mem, limit: 1e9, checks: false });
    if (r.trap) throw new Error(`trap in ${entry}`);
    a.steps += r.steps;
    return r.result >>> 0;
  };
  call('apu_start', []);
  a.steps = 0;
  a.write = (t, addr, v) => call('apu_write', [t, addr, v]);
  a.div = (t) => call('apu_div', [t]);
  a.read = (t, addr) => call('apu_read', [t, addr]);
  a.run = (t) => call('apu_run', [t]);
  a.log = (words, n) => {
    mem.set(words, b.syms.LOG);
    return call('apu_log', [n]);
  };
  a.take = () => {
    const n = dv.getUint32(b.syms.NOUT, true);
    const out = new Int16Array(mem.buffer.slice(b.syms.OUT, b.syms.OUT + 4 * n));
    dv.setUint32(b.syms.NOUT, 0, true);
    return out;
  };
  return a;
}

// a run of `rom` on the full machine with its APU, the C APU `variant` fed the
// same accesses; every frame's samples compared
function play(rom, variant, { frames = 600, script = new Map() } = {}) {
  const m = new FullMachine(rom, { engine: 'blocks', apu: true });
  const c = capu(variant), j = m.apu;
  let writes = 0, reads = 0, samples = 0;
  const write = j.write.bind(j), div = j.div.bind(j), read = j.read.bind(j), take = j.take.bind(j);
  j.write = (addr, v, t) => { writes++; c.write(t, addr, v); write(addr, v, t); };
  j.div = (t) => { writes++; c.div(t); div(t); };
  j.read = (addr, t) => {
    const v = read(addr, t);
    if (addr === 0xff26) { reads++; if (c.read(t, addr) !== v) throw new Error(`NR52 at ${t} differs`); }
    return v;
  };
  j.take = () => {
    c.run(j.now);
    const mine = take(), theirs = c.take();
    if (mine.length !== theirs.length || mine.some((x, k) => x !== theirs[k]))
      throw new Error(`${variant}: the samples before ${j.now} differ`);
    samples += mine.length / 2;
    return mine;
  };
  for (let f = 0; f < frames; f++) {
    m.runFrames(1);
    const k = script.get(f);
    if (k) m.press(k[0], !!k[1]);
  }
  const r = { frames, samples, writes, reads, steps: c.steps, perSample: +(c.steps / samples).toFixed(2), textBytes: c.b.textBytes, m };
  if (COUNTED[variant]) {
    const at = c.b.syms.STATS, u = (k) => c.dv.getUint32(at + 4 * k, true);
    r.stats = { spans: u(0), runs: u(1), oneByOne: u(2), steps: u(3), quiet: u(4) };
  }
  return r;
}

// the APU of a full machine caught up after every step of the CPU, against
// one caught up only at its own registers, DIV and the end of each frame: the
// two must make the same samples
function lazy(rom, { frames = 600, script = new Map() } = {}) {
  const mk = () => new FullMachine(rom, { engine: 'blocks', apu: true });
  const a = mk(), b = mk();
  const step = b.step.bind(b);
  let steps = 0;
  b.step = () => {
    const c = step();
    b.apu.advance(b.t);
    steps++;
    return c;
  };
  for (let f = 0; f < frames; f++) {
    a.runFrames(1);
    b.runFrames(1);
    const k = script.get(f);
    if (k) a.press(k[0], !!k[1]), b.press(k[0], !!k[1]);
  }
  // b's unit has run past the end of the last frame: its samples go on further
  const all = (m) => Int16Array.from(m.sound.flatMap((x) => Array.from(x)));
  const x = all(a), y = all(b);
  if (y.length < x.length) throw new Error('caught up eagerly, the unit made fewer samples');
  for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) throw new Error(`sample ${k >> 1} differs when caught up eagerly`);
  return { same: x.length / 2, eagerPerFrame: Math.round(steps / frames) };
}

module.exports = { capu, play, build, lazy };

if (require.main === module) {
  const { tune } = require(path.join(root, 'lib/gb/tune.js'));
  const out = { frames: 600, variants: {} };
  out.lazy = lazy(tune.rom, { frames: 600, script: tune.script });
  console.log('lazy', JSON.stringify(out.lazy));
  for (const v of [...Object.keys(VARIANTS), ...Object.keys(COUNTED)]) {
    const r = play(tune.rom, v, { frames: 600, script: tune.script });
    delete r.m;
    out.variants[v] = r;
    console.log(v, JSON.stringify(r));
  }
  fs.writeFileSync(path.join(root, 'checks/out/apu.json'), JSON.stringify(out, null, 1) + '\n');
}
