'use strict';
// Chapter 9's measurements: each engine as a Host IR module
// (lib/hir/engines.js), on each of the book's six programs, run three ways and
// checked against the JavaScript machine:
//   eval    Host IR's evaluator (lib/hir/eval.js): the meaning
//   clang   the module printed as C (lib/hir/c.js), compiled by clang -O2
//           for RV32IM and run on the interpreter of §P.5, as Chapters 3 to 8
//           measured their C
//   ours    the module compiled by the book's own backend (lib/hir/rv32/)
//           without any pass, on the same interpreter
//   opt     the module after the passes of O2 (lib/hir/passes.js), checked
//           under the evaluator, then compiled by the book's backend (opt), by
//           the book's backend with the evaluator's counts from that run as a
//           profile (opt.profiled) and, printed as C, by clang (opt.clang)
// and, for comparison, the C that Chapters 3 and 7 wrote for the same engine
// (bookC). Each run must leave the program's result, its M-cycles, every byte
// of WRAM and every location but IF as the machine does. The cost is RV32
// instructions retired per guest M-cycle.
//
//   node tools/hir/measure.js [--only sieve] [--engines static,blocks]
//       writes checks/out/hir.json
const fs = require('fs'),
  path = require('path'),
  os = require('os');
const root = path.join(__dirname, '..', '..');
const IR = require(path.join(root, 'lib/hir/ir.js'));
const EN = require(path.join(root, 'lib/hir/engines.js'));
const HC = require(path.join(root, 'lib/hir/c.js'));
const { evaluator } = require(path.join(root, 'lib/hir/eval.js'));
const { OFF } = require(path.join(root, 'lib/hir/runtime.js'));
const { compile } = require(path.join(root, 'lib/hir/rv32/index.js'));
const P = require(path.join(root, 'lib/hir/passes.js'));
const { mix } = require('./mix.js');
const T = require(path.join(root, 'tools/host/tiers.js'));
const D = require(path.join(root, 'lib/static/discover.js'));
const STA = require(path.join(root, 'tools/host/static.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { bench, expected } = require(path.join(root, 'lib/gb/bench.js'));
const SMC = require(path.join(root, 'lib/gb/smc.js')),
  COLD = require(path.join(root, 'lib/gb/cold.js')),
  DISC = require(path.join(root, 'lib/gb/disc.js'));

const PROGRAMS = {
  sieve: [bench.sieve.rom, expected.sieve],
  crc: [bench.crc.rom, expected.crc],
  banks: [bench.banks.rom, expected.banks],
  smc: [SMC.smc.rom, SMC.expected],
  cold: [COLD.cold.rom, COLD.expected],
  disc: [DISC.disc.rom, DISC.expected],
};
// the engines, and the programs each is made for: blocks needs a run to find
// its blocks, and is made for the three programs of Chapter 3, as its C is `c`:
// the C the book's chapters wrote for the same engine, built and run the same
// way, for comparison
const discovered = (rom) =>
  STA.blocksOf(rom, D.discover(rom, { values: true }));
const ENGINES = {
  templates: {
    programs: Object.keys(PROGRAMS),
    make: (rom) => EN.templates(rom),
    c: (rom) => T.engineTemplates(rom),
  },
  blocks: {
    programs: ['sieve', 'crc', 'banks'],
    make: (rom) => EN.blocks(rom, runBlocks(rom)),
    c: (rom) => T.engineBlocks(rom, runBlocks(rom), rom.length / 0x4000, true),
  },
  static: {
    programs: Object.keys(PROGRAMS),
    make: (rom) => EN.statics(rom, discovered(rom)),
    c: (rom) => STA.MAKE.goto(rom, discovered(rom)),
  },
};
function runBlocks(rom) {
  const m = new Machine(rom, { engine: 'blocks' });
  let n = 0;
  while (m.st.MODE !== 1 && n++ < 5e6) m.step();
  return m.blocks;
}
function reference(rom) {
  const m = new Machine(rom, {});
  let n = 0;
  while (m.st.MODE !== 1 && n++ < 5e6) m.step();
  return m;
}

// the guest's state after a run, however it was run, as the machine keeps it
function agree(ref, exp, read) {
  const ram = (a) => read('RAM', a & 0x7fff);
  const value = ram(exp.at) | (ram(exp.at + 1) << 8);
  let wram = 0;
  for (let a = 0xc000; a < 0xe000; a++)
    if (ram(a) !== ref.wram[a - 0xc000]) wram++;
  const locs = Object.keys(OFF).filter(
    (k) =>
      k !== 'IF' &&
      (OFF[k] >= 18
        ? read('st', OFF[k]) | (read('st', OFF[k] + 1) << 8)
        : read('st', OFF[k])) !== ref.st[k],
  );
  return { result: value === exp.value, wram, locs };
}
function check(what, a, mcycles, ref) {
  if (!a.result || a.wram || a.locs.length || mcycles !== ref.stats.mcycles)
    throw new Error(
      `${what}: result ${a.result}, ${a.wram} WRAM bytes, ` +
        `locations ${a.locs}, M-cycles ${mcycles} of ${ref.stats.mcycles}`,
    );
}

function measure(engine, name, dir) {
  const [rom, exp] = PROGRAMS[name],
    ref = reference(rom),
    out = { mcycles: ref.stats.mcycles };
  const m = ENGINES[engine].make(rom);
  IR.verify(m);
  out.funcs = m.funcs.length;
  out.insts = m.funcs.reduce(
    (a, f) => a + f.blocks.reduce((b, bl) => b + bl.insts.length + 1, 0),
    0,
  );
  // the evaluator
  const E = evaluator(m);
  const mc = E.call('run');
  check(`${engine}/${name} eval`, agree(ref, exp, E.read), mc, ref);
  out.eval = { steps: E.steps };
  // clang on the printed C
  const b = T.build(HC.toC(m), dir, `${engine}-${name}`),
    r = T.run(b);
  const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset);
  check(
    `${engine}/${name} clang`,
    agree(ref, exp, (g, i) => r.bytes[b.syms[g] + i]),
    r.mcycles,
    ref,
  );
  void dv;
  const perMix = (x) =>
    Object.fromEntries(
      Object.entries(x).map(([k, v]) => [
        k,
        +(v / ref.stats.mcycles).toFixed(2),
      ]),
    );
  out.clang = {
    steps: r.steps,
    per: +(r.steps / ref.stats.mcycles).toFixed(2),
    textBytes: b.textBytes,
    mix: perMix(mix(b.text, r.counts)),
  };
  // the book's own backend, on the same module
  const t0 = Date.now(),
    img = compile(m),
    ms = Date.now() - t0,
    ro = T.run(img);
  check(
    `${engine}/${name} ours`,
    agree(ref, exp, (g, i) => ro.bytes[img.syms[g] + i]),
    ro.mcycles,
    ref,
  );
  out.ours = {
    steps: ro.steps,
    per: +(ro.steps / ref.stats.mcycles).toFixed(2),
    textBytes: img.textBytes,
    spills: img.stats.spills,
    ms,
  };
  // the passes, then the book's backend and clang on the result
  const t1 = Date.now(),
    { m: mo, stats, ms: passMs } = P.optimize(m, P.O2),
    pms = Date.now() - t1;
  IR.verify(mo, { ssa: true });
  const Eo = evaluator(mo, { count: true }),
    mco = Eo.call('run');
  check(`${engine}/${name} opt eval`, agree(ref, exp, Eo.read), mco, ref);
  const t2 = Date.now(),
    io = compile(mo),
    cms = Date.now() - t2,
    rp = T.run(io);
  check(
    `${engine}/${name} opt`,
    agree(ref, exp, (g, i) => rp.bytes[io.syms[g] + i]),
    rp.mcycles,
    ref,
  );
  const bo = T.build(HC.toC(mo), dir, `opt-${engine}-${name}`),
    ro2 = T.run(bo);
  check(
    `${engine}/${name} opt clang`,
    agree(ref, exp, (g, i) => ro2.bytes[bo.syms[g] + i]),
    ro2.mcycles,
    ref,
  );
  out.opt = {
    insts: mo.funcs.reduce(
      (a, f) => a + f.blocks.reduce((b, bl) => b + bl.insts.length + 1, 0),
      0,
    ),
    funcs: mo.funcs.length,
    eval: { steps: Eo.steps },
    stats,
    passMs,
    ms: pms,
    compileMs: cms,
    steps: rp.steps,
    per: +(rp.steps / ref.stats.mcycles).toFixed(2),
    textBytes: io.textBytes,
    spills: io.stats.spills,
    mix: perMix(mix(io.text, rp.counts)),
    clang: {
      steps: ro2.steps,
      per: +(ro2.steps / ref.stats.mcycles).toFixed(2),
      textBytes: bo.textBytes,
      mix: perMix(mix(bo.text, ro2.counts)),
    },
  };
  // the same with a profile: the evaluator's counts from that run
  {
    const img = compile(mo, {
        profile: { counts: Eo.counts, edges: Eo.edges },
      }),
      rf = T.run(img);
    check(
      `${engine}/${name} opt with a profile`,
      agree(ref, exp, (g, i) => rf.bytes[img.syms[g] + i]),
      rf.mcycles,
      ref,
    );
    out.opt.profiled = {
      per: +(rf.steps / ref.stats.mcycles).toFixed(2),
      mix: perMix(mix(img.text, rf.counts)),
    };
  }
  // the same without devirtualization, for §10.10
  {
    const pipe = P.O2.filter((x) => x !== 'devirt');
    const img = compile(P.optimize(m, pipe).m),
      rn = T.run(img);
    check(
      `${engine}/${name} opt without devirt`,
      agree(ref, exp, (g, i) => rn.bytes[img.syms[g] + i]),
      rn.mcycles,
      ref,
    );
    out.opt.noDevirt = +(rn.steps / ref.stats.mcycles).toFixed(2);
  }
  // the same without promotion, for §10.7's warning
  {
    const pipe = P.O2.filter((x) => x !== 'promote');
    const img = compile(P.optimize(m, pipe).m),
      rn = T.run(img);
    check(
      `${engine}/${name} opt without promote`,
      agree(ref, exp, (g, i) => rn.bytes[img.syms[g] + i]),
      rn.mcycles,
      ref,
    );
    out.opt.noPromote = +(rn.steps / ref.stats.mcycles).toFixed(2);
  }
  // the book's C for the engine
  const bc = T.build(ENGINES[engine].c(rom), dir, `c-${engine}-${name}`),
    rc = T.run(bc);
  if (rc.mcycles !== ref.stats.mcycles)
    throw new Error(
      `${engine}/${name}: the book's C took ${rc.mcycles} M-cycles`,
    );
  out.bookC = {
    steps: rc.steps,
    per: +(rc.steps / ref.stats.mcycles).toFixed(2),
  };
  return out;
}

if (require.main === module) {
  const args = process.argv.slice(2),
    opt = (k) => {
      const i = args.indexOf(k);
      return i >= 0 ? args[i + 1] : null;
    };
  const only = opt('--only'),
    engines = opt('--engines')
      ? opt('--engines').split(',')
      : Object.keys(ENGINES);
  const file = path.join(root, 'checks/out/hir.json');
  const res = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hir-'));
  for (const engine of engines)
    for (const name of ENGINES[engine].programs) {
      if (only && name !== only) continue;
      const t0 = Date.now(),
        o = measure(engine, name, dir);
      (res[engine] = res[engine] || {})[name] = o;
      const n = (x) => x.toFixed(2).padStart(6);
      const steps = o.eval.steps.toLocaleString().padStart(11);
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(
        `${engine.padEnd(10)} ${name.padEnd(6)} eval ${steps} steps   ` +
          `clang ${n(o.clang.per)}   ours ${n(o.ours.per)}   ` +
          `opt ${n(o.opt.per)} (clang ${n(o.opt.clang.per)})   ` +
          `book's C ${n(o.bookC.per)}   ${secs} s`,
      );
    }
  fs.writeFileSync(file, JSON.stringify(res, null, 1) + '\n');
}

module.exports = {
  PROGRAMS,
  ENGINES,
  measure,
  agree,
  check,
  reference,
  runBlocks,
};
