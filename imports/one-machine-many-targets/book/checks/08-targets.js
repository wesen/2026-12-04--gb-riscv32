'use strict';
// checks/08-targets.js: the numbers and the listing Chapter 8 states. Everything is recomputed here but the RV32 run
// of crc with its host function, which comes from checks/out/targets.json (tools/host/targets.js) and is built and
// run again at the end.
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/08-targets.md'), 'utf8');
const TG = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'targets.json'), 'utf8'));
const S7 = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'static.json'), 'utf8'));
const D = require('../lib/static/discover.js');
const ST = require('../tools/host/static.js'), TI = require('../tools/host/tiers.js');
const S = require('../lib/sem/core.js'), SPEC = require('../lib/sem/specialize.js'), P = require('../lib/sm83/spec.js');
const CAS = require('../lib/targets/cas.js'), SG = require('../lib/targets/structure.js'), X = require('../lib/targets/pixels.js'), W = require('../lib/targets/wasm.js');
const R = require('../lib/targets/rtl.js'), H = require('../lib/targets/hle.js'), REC = require('../lib/targets/recover.js');
const { Machine } = require('../lib/gb/machine.js');
const { bench } = require('../lib/gb/bench.js');
const { programs } = require('../lib/gb/programs.js');
const COLD = require('../lib/gb/cold.js'), DI = require('../lib/gb/disc.js');
const { crcirq } = require('../lib/gb/crcirq.js');
const TY = require('../lib/gb/typed.js');
const { assemble } = require('../lib/gb/asm.js');
const toHalt = (m) => { let n = 0; while (m.st.MODE !== 1 && n++ < 2e6) m.step(); return m; };
const blocksOf = (rom, opts) => ST.blocksOf(rom, D.discover(rom), opts);
const fence = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
assert.equal(fence.length, 3);

// 8.1 content-addressed translation
{
  assert.equal(CAS.fnv64(''), 'cbf29ce484222325'); assert.equal(CAS.fnv64('a'), 'af63dc4c8601ec8c');
  const lists = [['disc', blocksOf(DI.disc.rom)]];
  for (const [n, a] of [[1, [0]], [7, [1, 2, 3]], [33, [255, 255]], [100, [0x18, 0xfe]], [255, [0xc9]]]) lists.push([`v${n}`, blocksOf(DI.variant(n, a).rom)]);
  const r = CAS.share(lists);
  assert.equal(r.reduce((n, x) => n + x.newByAddress, 0), 212);
  assert.equal(r.reduce((n, x) => n + x.newByContent, 0), 68);
  assert.deepEqual(r.map((x) => x.newByContent), [35, 11, 11, 7, 3, 1]);
  assert.deepEqual(r.map((x) => x.newByBytes), [35, 13, 13, 8, 3, 2]);
  assert.equal(r.reduce((n, x) => n + x.newByBytes, 0), 74);
  // the six that content saves over bytes: five RETs and JP HLs that moved, and one block whose bytes differ only in
  // a value it overwrites before reading it
  const byB = new Set(), byC = new Map(), saved = [];
  for (const [, bl] of lists) for (const [k, b] of bl) {
    const ck = CAS.contentKey(b), bk = `${k}/${b.instrs.map((i) => i.bytes.join(',')).join(';')}`;
    if (!byB.has(bk) && byC.has(ck)) saved.push([k, b, byC.get(ck)]);
    byB.add(bk); if (!byC.has(ck)) byC.set(ck, [k, b]);
  }
  assert.equal(saved.length, 6);
  assert.equal(saved.filter(([k, b, [k2]]) => k !== k2 && b.instrs.length === 1 && ['RET', 'JP HL'].includes(b.instrs[0].tpl.mnemonic)).length, 5);
  const [[k6, b6, [k6b, o6]]] = saved.filter(([, b]) => b.instrs.length > 1);
  assert.equal(k6, k6b);
  const diff = b6.instrs.filter((x, i) => x.bytes.join() !== o6.instrs[i].bytes.join());
  assert.equal(diff.length, 1);
  // LD BC, n16 with another low byte: C, which the block loads again before reading it, so no residual program writes it
  assert.equal(diff[0].tpl.mnemonic, 'LD BC, n16');
  assert.deepEqual([diff[0].bytes[2], diff[0].bytes[1] === o6.instrs[b6.instrs.indexOf(diff[0])].bytes[1]], [o6.instrs[b6.instrs.indexOf(diff[0])].bytes[2], false]);
  assert.ok(b6.instrs.some((x) => x.tpl.mnemonic === 'LD C, [HL]'));
  assert.equal(SPEC.showResidual(b6.tpl.body).join('\n'), SPEC.showResidual(o6.tpl.body).join('\n'));
  const r2 = CAS.share(['still', 'wave', 'split'].map((n) => [n, blocksOf(programs[n].rom)]));
  assert.deepEqual([r2.reduce((n, x) => n + x.newByAddress, 0), r2.reduce((n, x) => n + x.newByBytes, 0), r2.reduce((n, x) => n + x.newByContent, 0)], [98, 66, 63]);
  // only the code is shared: guards and links depend on where a block runs
  const ks = blocksOf(bench.sieve.rom, { known: true }).get('0:349'), kc = blocksOf(COLD.cold.rom, { known: true }).get('0:349');
  assert.equal(CAS.contentKey(ks), CAS.contentKey(kc));
  assert.deepEqual([Object.keys(ks.known).sort(), Object.keys(kc.known)], [['A', 'D', 'E', 'SP'], ['SP']]);
  const bk = blocksOf(bench.banks.rom);
  assert.equal(new Set([1, 2, 3].map((b) => CAS.contentKey(bk.get(`${b}:${0x4005}`)))).size, 1);
}

// 8.2 structured control flow
const walks = {};
let edges = 0, changes = 0, missed = 0;
const indices = (prog) => { const out = []; const f = (it) => { for (const x of it) { if (x.br !== undefined) out.push([x, 'br']); if (x.br_table) x.depths.forEach((_, j) => out.push([x.depths, j])); for (const k of ['body', 'then', 'else']) if (x[k]) f(x[k]); } }; f(prog); return out; };
for (const [n, rom] of [['sieve', bench.sieve.rom], ['crc', bench.crc.rom], ['banks', bench.banks.rom], ['cold', COLD.cold.rom], ['disc', DI.disc.rom]]) {
  walks[n] = {};
  const ref = toHalt(new Machine(rom, {}));
  for (const basic of [false, true]) {
    const disc = D.discover(rom), blocks = ST.blocksOf(rom, disc, { basic });
    const g = SG.graph(blocks, SG.entriesOf(disc, blocks, D.controlOf)), s = SG.structure(g);
    for (const b of blocks.values()) { b.body = SPEC.deadCode(b.tpl.body); b.fn = S.compileStmts(b.body).fn; }
    // every br and br_table arm reaches its edge's target, taken or not
    edges += SG.verify(s.prog, g);
    // run by WebAssembly's rules beside the machine
    const m = new Machine(rom, { engine: 'blocks' }), c = SG.walk(s.prog, g, m);
    assert.equal(m.stats.mcycles, ref.stats.mcycles, n); assert.equal(JSON.stringify(m.st), JSON.stringify(ref.st), n);
    // and as a WebAssembly module, which the engine validates and runs
    const mw = new Machine(rom, { engine: 'blocks' }), cw = W.run(s, g, mw);
    assert.equal(mw.stats.mcycles, ref.stats.mcycles, n); assert.equal(JSON.stringify(mw.st), JSON.stringify(ref.st), n);
    assert.deepEqual([cw.calls, cw.entries, cw.interpreted], [c.nodes, c.dispatch + 1 + c.fallback, c.fallback], n);
    assert.equal(c.inline + c.br + c.dispatch, c.nodes - 1);
    walks[n][basic ? 'basic' : 'super'] = { ...c, irreducible: s.irreducible.length };
    // every change of one index by one is caught by the static check
    for (const d of [1, -1]) for (const [o, key] of indices(s.prog)) {
      if (o[key] + d < 0) continue;
      o[key] += d; changes++;
      try { SG.verify(s.prog, g); missed++; } catch (e) { /* caught */ }
      o[key] -= d;
    }
  }
  assert.equal(walks[n].basic.irreducible, 0, n);
}
assert.equal(changes, 1860); assert.equal(missed, 0);
assert.deepEqual(['sieve', 'crc', 'banks', 'cold', 'disc'].map((n) => walks[n].super.irreducible), [3, 4, 6, 0, 0]);
assert.deepEqual(['sieve', 'crc', 'banks', 'cold', 'disc'].map((n) => [walks[n].super.dispatch, walks[n].basic.dispatch]), [[2090, 0], [32831, 0], [6260, 384], [6648, 6648], [639, 640]]);
assert.deepEqual([walks.disc.super.fallback, walks.disc.basic.fallback], [192, 192]); assert.equal(192, 3 * Number(DI.disc.source.match(/cp (\d+)/)[1]));
for (const n of ['sieve', 'crc', 'banks', 'cold']) assert.equal(walks[n].super.fallback + walks[n].basic.fallback, 0);
assert.deepEqual([walks.crc.super.nodes - 1, walks.crc.basic.nodes, walks.crc.basic.nodes - walks.crc.super.nodes], [69629, 90012, 20382]);
assert.equal(Math.round(100 * (walks.crc.basic.nodes / walks.crc.super.nodes - 1)), 29);
{
  // crc's block at `byte` runs through the bit loop's first pass and leaves at the XOR or at nox
  const blocks = blocksOf(bench.crc.rom), L = bench.crc.labels, b = blocks.get(`0:${L.byte}`);
  assert.ok(b.instrs.some((i) => i.pc === L.bit));
  assert.deepEqual([...SG.exitsOf(b.tpl.body)].sort(), [L.nox, 0x165].sort());
  assert.equal(P.decode(bench.crc.rom[0x165]).mnemonic, 'LD A, D');
  // the listings: crc's loop, and its structured program with basic blocks
  const src = bench.crc.source;
  assert.equal(fence[0], src.slice(src.indexOf('byte:'), src.indexOf('jr nz, byte') + 'jr nz, byte'.length));
  const disc = D.discover(bench.crc.rom), bb = ST.blocksOf(bench.crc.rom, disc, { basic: true });
  const g = SG.graph(bb, SG.entriesOf(disc, bb, D.controlOf)), s = SG.structure(g);
  assert.equal(fence[1], SG.show(s.prog, { names: new Map(Object.entries(L).map(([k, v]) => [`0:${v}`, k])) }).join('\n'));
  // of crc's 40 changes of one index by one, WebAssembly's validator accepts all and a run catches 26
  const cd = D.discover(bench.crc.rom), cb = ST.blocksOf(bench.crc.rom, cd), cg = SG.graph(cb, SG.entriesOf(cd, cb, D.controlOf)), cs = SG.structure(cg);
  for (const x of cb.values()) x.fn = S.compileStmts(SPEC.deadCode(x.tpl.body)).fn;
  const ref = toHalt(new Machine(bench.crc.rom, {}));
  let n = 0, valid = 0, caught = 0;
  for (const d of [1, -1]) for (const [o, key] of indices(cs.prog)) {
    if (o[key] + d < 0) continue;
    o[key] += d; n++;
    if (WebAssembly.validate(W.encode(cs.prog, [...cg.blocks.keys()]))) {
      valid++;
      const m = new Machine(bench.crc.rom, { engine: 'blocks' });
      try { W.run(cs, cg, m); if (m.stats.mcycles !== ref.stats.mcycles || JSON.stringify(m.st) !== JSON.stringify(ref.st)) caught++; } catch (e) { caught++; }
    }
    o[key] -= d;
  }
  assert.deepEqual([n, valid, caught], [40, 40, 26]);
}

// 8.3 pixels in parallel
for (const n of ['still', 'wave', 'split']) {
  const m = new Machine(programs[n].rom, { trace: true }); m.runFrames(4);
  const mf = new Machine(programs[n].rom, { trace: true, render: 'frame' }); mf.runFrames(4);
  const k = X.frameStarts(m.trace).length - 1;
  assert.equal(k, 3, n);
  const f = X.frame(m.trace, k);
  assert.equal(f.pixels.length, 23040);
  assert.ok(f.pixels.every((v, i) => v === m.frame[i]), n);
  // read at VBlank: the frame-exact engine's picture
  const vbl = X.frameStarts(m.trace)[k] + X.H * X.DOTS_PER_LINE;
  assert.ok(X.frame(m.trace, k, { at: vbl }).pixels.every((v, i) => v === mf.frame[i]), n);
  // the frame-exact engine's trace is the cycle-exact engine's, and its frame from the trace the cycle-exact picture
  assert.equal(JSON.stringify(mf.trace), JSON.stringify(m.trace), n);
  const T0 = f.T0, inFrame = (r) => f.log[r].filter(([t]) => t >= T0 && t < T0 + 154 * X.DOTS_PER_LINE);
  if (n === 'wave') assert.equal(inFrame('scx').length, 144);
  if (n === 'split') {
    assert.equal(inFrame('bgp').length, 2);
    assert.ok(inFrame('bgp').every(([t]) => { const d = (t - T0) % X.DOTS_PER_LINE; return d > X.MODE3 && d < X.MODE3 + X.W; }));
    assert.ok(!X.frame(m.trace, k, { at: vbl }).pixels.every((v, i) => v === m.frame[i]));
  }
}

// 8.4 a schedule for hardware
{
  const T = [...P.templates.values()];
  assert.equal(T.length, 511);
  let seed = 12345;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
  const LOCS = P.machine.locations;
  // n cases; the odd ones put each location at 0, 1 or its largest value. Memory is a fixed function of the address
  // and the case, with writes kept aside. With first, stop at the first case that differs.
  const run = (t, rtl, n, first = false) => {
    let fails = 0;
    for (let i = 0; i < n; i++) {
      const st = {};
      for (const l of Object.keys(LOCS)) { const top = 2 ** LOCS[l] - 1; st[l] = i % 2 ? [0, 1, top][rnd() % 3] : rnd() % (top + 1); }
      const pc0 = rnd() & 0xffff, salt = rnd(); st.PC = (pc0 + t.length) & 0xffff;
      const op = t.id.startsWith('cb:') ? [0xcb, parseInt(t.id.slice(3), 16)] : [parseInt(t.id.slice(3), 16)];
      const base = (a) => { for (let j = 0; j < op.length; j++) if (a === ((pc0 + j) & 0xffff)) return op[j]; return Math.imul(a ^ salt, 2654435761) >>> 24; };
      const memory = () => { const w = new Map(); return { read: (a) => (w.has(a & 0xffff) ? w.get(a & 0xffff) : base(a & 0xffff)), write: (a, v) => w.set(a & 0xffff, v) }; };
      const mA = memory(), mB = memory(), s1 = { ...st }, bus1 = [], env = { st: s1, tmp: {}, imm: [], pc0, cyc: 0 };
      S.execStmts(t.fetch.concat(t.body), env, { read: (a, c) => { a &= 0xffff; const v = mA.read(a); bus1.push(['r', a, v, c]); return v; }, write: (a, v, c) => { a &= 0xffff; mA.write(a, v); bus1.push(['w', a, v, c]); } });
      const out = R.simulate(rtl, st, pc0, mB);
      const same = Object.keys(s1).every((k) => s1[k] === out.st[k]) && JSON.stringify(bus1) === JSON.stringify(out.bus) && env.cyc === out.cycles;
      if (!same) { fails++; if (first) return fails; }
    }
    return fails;
  };
  let cases = 0, states = 0, maxPipe = 0, maxAdd = 0, maxNoFetch = 0;
  const forks = [], five = new Set(), widths = new Set();
  for (const t of T) {
    const rtl = R.lower(t);
    assert.equal(run(t, rtl, 200), 0, t.mnemonic); cases += 200;
    const res = R.resources(rtl);
    states += res.states; maxPipe = Math.max(maxPipe, res.pipeBits);
    for (const s of res.per) { if (s.adder > maxAdd) { maxAdd = s.adder; five.clear(); } if (s.adder === maxAdd) five.add(t.mnemonic.split(' ')[0]); }
    for (const st of R.states(rtl)) {
      const adds = st.wires.filter((x) => x.kind === 'op' && (x.op === 'add' || x.op === 'sub'));
      adds.forEach((x) => widths.add(x.w));
      const fetch = adds.filter((x) => x.args.some((y) => y.kind === 'pc0'));
      maxNoFetch = Math.max(maxNoFetch, adds.length - fetch.length);
      // the fifth addition of a state is the operand fetch's address, pc0 + 1
      if (adds.length === 5) assert.ok(fetch.length === 1 && fetch[0].op === 'add' && fetch[0].args[1].v === 1, t.mnemonic);
    }
    if (R.states(rtl).some((s) => s.next && s.next.cond)) forks.push(t.mnemonic);
    // one state per M-cycle of the longest path
    assert.equal(res.states, Math.max(...S.timing(t).map((p) => p.cycles)), t.mnemonic);
  }
  assert.equal(cases, 102200); assert.equal(states, 1032); assert.equal(maxPipe, 16); assert.equal(maxAdd, 5); assert.equal(maxNoFetch, 4);
  assert.deepEqual([Math.min(...widths), Math.max(...widths)], [5, 17]);
  assert.deepEqual([...five].sort(), ['ADC', 'SBC']);
  assert.equal(forks.length, 16);
  assert.ok(forks.every((m) => /^(JR|JP|CALL|RET) (NZ|Z|NC|C)\b/.test(m)));
  // the listing is INC [HL]'s machine; its pipeline registers are 16 bits, and 8 with the flags computed before the store
  const inc = T.find((t) => t.mnemonic === 'INC [HL]');
  assert.equal(fence[2], R.show(R.lower(inc)).join('\n'));
  assert.equal(R.resources(R.lower(inc)).pipeBits, 16);
  const body = inc.body, iStore = body.findIndex((x) => x.s === 'store');
  assert.deepEqual(body.slice(iStore + 1).map((x) => x.name), ['FZ', 'FN', 'FH']);
  const moved = { ...inc, id: `${inc.id}-flags-first`, body: [...body.slice(0, iStore), ...body.slice(iStore + 1), body[iStore]] };
  assert.equal(R.resources(R.lower(moved)).pipeBits, 8);
  assert.equal(run(moved, R.lower(moved), 200), 0);
  // the comparison catches a multiplexer with its arms swapped, and every register write left out but ten, which
  // write a location's own value
  const swap = (rtl) => { for (const s of R.states(rtl)) for (const x of s.wires) if (x.op === 'ite') { const [c, a, b] = x.args; x.args = [c, b, a]; return true; } return false; };
  let muxes = 0, swapped = 0, latches = 0;
  const escaped = [];
  for (const t of T) {
    const a = R.lower(t); if (swap(a)) { muxes++; if (run(t, a, 200, true) > 0) swapped++; }
    const n = R.states(R.lower(t)).reduce((k, s) => k + s.latch.size, 0);
    for (let i = 0; i < n; i++) {
      const b = R.lower(t); let j = 0, which = null;
      for (const s of R.states(b)) for (const k of [...s.latch.keys()]) if (j++ === i) { which = k; s.latch.delete(k); }
      latches++;
      if (run(t, b, 200, true) === 0) escaped.push(`${t.mnemonic}: ${which}`);
    }
  }
  assert.ok(muxes > 0 && swapped === muxes, `${swapped} of ${muxes}`);
  assert.equal(latches, 1279);
  assert.deepEqual(escaped.sort(), ['AND A, A: A', 'LD A, A: A', 'LD B, B: B', 'LD C, C: C', 'LD D, D: D', 'LD E, E: E', 'LD H, H: H', 'LD L, L: L', 'OR A, A: A', 'SBC A, A: FC']);
}

// 8.5 high-level emulation
{
  const { rom, labels } = bench.crc, c = H.costs(H.loopOf(rom, labels), labels);
  assert.deepEqual(H.loopOf(rom, labels).map((i) => i.mnemonic).slice(0, 4), ['LD A, [HL+]', 'XOR A, D', 'LD D, A', 'LD B, n8']);
  const ref = toHalt(new Machine(rom, { trace: true }));
  const m = toHalt(H.withHLE(new Machine(rom, { trace: true }), labels.byte, (st, read, b) => H.crcHost(st, read, c, b)));
  assert.equal(ref.stats.steps, 290203); assert.equal(m.stats.steps, 12); assert.equal(m.stats.hle, 1);
  assert.equal(m.stats.mcycles, ref.stats.mcycles); assert.equal(JSON.stringify(m.st), JSON.stringify(ref.st));
  assert.ok(m.wram.every((v, i) => v === ref.wram[i]));
  // RV32: the emitted program with the host function in C
  // the host function runs only with HL below 0x2000, where every byte it reads is in ROM bank 0
  assert.equal(H.crcHost({ D: 0, E: 0, H: 0x20, L: 0, A: 0, B: 0 }, () => 0, c), null);
  assert.notEqual(H.crcHost({ D: 0, E: 0, H: 0x1f, L: 0xff, A: 0, B: 0 }, () => 0, c), null);
  assert.equal(TG.crc.hle.hostInstructions, 73977); assert.equal(TG.crc.hle.mcycles, 519489); assert.ok(TG.crc.hle.same);
  assert.equal((TG.crc.hle.hostInstructions / TG.crc.hle.mcycles).toFixed(2), '0.14');
  assert.equal(S7.crc.known.linkages.goto.perMcycle, 4.65);
  // the tables: every pass's M-cycles and CRC change depend on D ^ byte alone
  const t = H.tables(c);
  for (let i = 0; i < 256; i += 17) {
    const st = { D: i, E: 0x5a, H: 0x1f, L: 0xff, A: 0, B: 0 }, c1 = H.crcHost(st, () => 0, c);
    assert.equal(c1, t.cyc[i] + c.byteDone);
  }
  // crcirq: the machine, and three host functions
  const r0 = toHalt(new Machine(crcirq.rom, { trace: true }));
  const row = (m) => [m.stats.hle || 0, m.stats.steps, m.stats.mcycles, m.wram[2], JSON.stringify(m.trace) === JSON.stringify(r0.trace)];
  assert.deepEqual(row(r0), [0, 290449, 520372, 30, true]);
  assert.equal(r0.trace.filter((e) => e[1] === 'irq').length, 29);
  assert.equal(new Machine(crcirq.rom, {}).st.IF & 1, 1); // the VBlank request pending at reset
  const L2 = crcirq.labels, c2 = H.costs(H.loopOf(crcirq.rom, L2), L2), fn = (st, read, b) => H.crcHost(st, read, c2, b);
  const h1 = toHalt(H.withHLE(new Machine(crcirq.rom, { trace: true }), L2.byte, fn));
  const h2 = toHalt(H.withHLE(new Machine(crcirq.rom, { trace: true }), L2.byte, fn, { probe: false }));
  const h3 = toHalt(H.withHLE(new Machine(crcirq.rom, { trace: true }), L2.byte, fn, { cycles: false }));
  assert.deepEqual(row(h1), [30, 2304, 520372, 30, true]);
  assert.equal(JSON.stringify(h1.st), JSON.stringify(r0.st)); assert.ok(h1.wram.every((v, i) => v === r0.wram[i]));
  assert.deepEqual(row(h2), [1, 34, 519560, 2, true]);
  // the 812 M-cycles it loses are 28 runs of the handler, each 29 M-cycles with the interrupt's dispatch (5)
  const hs = crcirq.source.slice(crcirq.source.indexOf('vblank:')).split('\n').slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith(';'));
  const hcyc = (a) => { let pc = a, n = 0; for (;;) { const t = P.decode(crcirq.rom[pc]); n += Math.max(...S.timing(t).map((x) => x.cycles)); if (t.mnemonic === 'RETI') return n; pc += t.length; } };
  assert.deepEqual(hs.slice(0, 6), ['push af', 'ld a, [$C002]', 'inc a', 'ld [$C002], a', 'pop af', 'reti']);
  assert.equal(5 + 4 + hcyc(L2.vblank), 29); // the dispatch, JP vblank at 0x0040, and the handler
  assert.equal(P.decode(crcirq.rom[0x40]).mnemonic, 'JP n16');
  assert.equal(520372 - 519560, (30 - 2) * 29);
  assert.deepEqual(row(h3), [32, 57, 68, 1, false]);
  assert.equal(520372 - 68, 520304);
  for (const x of [h1, h2, h3]) assert.equal(x.wram[0] | (x.wram[1] << 8), r0.wram[0] | (r0.wram[1] << 8));
}

// 8.6 from a ROM back to source
{
  const rom = DI.disc.rom, res = D.discover(rom), facts = REC.typeFacts(rom, res, { run: toHalt });
  assert.deepEqual(facts.entries, [[0, DI.disc.labels.hidden]]);
  assert.deepEqual([...facts.tables].map((k) => +k.split(':')[1]), [0x177, 0x179, 0x17b, 0x17d]);
  assert.equal(facts.data.size, 1); assert.equal(res.found.get([...facts.data][0]).bytes[1] | (res.found.get([...facts.data][0]).bytes[2] << 8), 0x177);
  assert.equal(facts.dynamic.size, 1); assert.equal(res.found.get([...facts.dynamic][0]).bytes[1] | (res.found.get([...facts.dynamic][0]).bytes[2] << 8), DI.disc.labels.hidden);
  const res2 = D.discover(rom, { entries: facts.entries }), facts2 = REC.typeFacts(rom, res2, { run: toHalt });
  const rows = [];
  for (const [rs, fs2, use] of [[res, facts, ['control']], [res, facts, ['control', 'tables', 'data']], [res2, facts2, ['control', 'tables', 'data', 'dynamic']]]) {
    const src = REC.disassemble(rom, rs, fs2, { use }), back = assemble(src, { banks: 4 }).rom;
    assert.ok(back.every((v, i) => v === rom[i]));
    const shifted = assemble(REC.disassemble(rom, rs, fs2, { use, shift: 1 }), { banks: 4 }).rom, m = toHalt(new Machine(shifted, {}));
    rows.push([src.split('\n').length, m.st.MODE === 1 ? m.wram[0] | (m.wram[1] << 8) : 'never halts']);
  }
  assert.deepEqual(rows, [[113, 'never halts'], [121, 22240], [125, 24256]]);
  assert.equal(DI.expected.value, 24256);
  assert.ok(REC.disassemble(rom, res, facts).includes('L_01AA + 1'));
  // LD HL, $0177 reaches LD A, [HL+] through ADD HL, DE
  const k177 = [...facts.data][0], pc177 = +k177.split(':')[1];
  assert.deepEqual([0, 3, 4].map((o) => res.found.get(`0:${pc177 + o}`).tpl.mnemonic), ['LD HL, n16', 'ADD HL, DE', 'LD A, [HL+]']);
}
{
  // count and absload: each survives the shift with both data rules, and not without them
  const shiftRun = (rom, facts, res, use) => {
    const src = REC.disassemble(rom, res, facts, { use });
    assert.ok(assemble(src, { banks: 2 }).rom.every((v, i) => v === rom[i]));
    const m = toHalt(new Machine(assemble(REC.disassemble(rom, res, facts, { use, shift: 1 }), { banks: 2 }).rom, {}));
    return m.wram[0] | (m.wram[1] << 8);
  };
  const all = ['control', 'tables', 'data', 'dynamic'];
  for (const n of ['count', 'absload']) {
    const rom = TY.typed[n].rom, res = D.discover(rom), facts = REC.typeFacts(rom, res, { run: toHalt });
    assert.equal(toHalt(new Machine(rom, {})).wram[0] | (toHalt(new Machine(rom, {})).wram[1] << 8), TY.expected[n]);
    assert.equal(shiftRun(rom, facts, res, all), TY.expected[n], n);
    assert.equal(facts.data.size, 1, n);
  }
  assert.deepEqual(TY.expected, { count: 0x242, absload: 0x42 });
  // absload without the rule for LD A, [n16] reads the byte before the table
  { const rom = TY.typed.absload.rom, res = D.discover(rom), facts = REC.typeFacts(rom, res); assert.equal(shiftRun(rom, facts, res, ['control']), 0); }
  // count with a rule that names every immediate equal to an address some load reads: BC's count is renamed too
  {
    const rom = TY.typed.count.rom, res = D.discover(rom), facts = REC.typeFacts(rom, res), loads = new Set();
    for (const slots of D.accesses(rom, res).values()) for (const x of slots) if (x.kind === 'load' && x.addrs !== D.TOP) for (const a of x.addrs) loads.add(a);
    const equal = new Set([...res.found].filter(([, d]) => /^LD (BC|DE|HL), n16$/.test(d.tpl.mnemonic) && loads.has(d.bytes[1] | (d.bytes[2] << 8))).map(([k]) => k));
    assert.equal(equal.size, 2);
    assert.equal(shiftRun(rom, { ...facts, data: equal }, res, all), 0x243);
  }
}

// crc with the host function, built and run again on RV32
{
  const { hleProgram } = require('../tools/host/targets.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'targets-check-'));
  const b = TI.build(hleProgram(bench.crc.rom, bench.crc.labels).src, dir, 'crc-hle'), r = TI.run(b);
  assert.equal(r.steps, TG.crc.hle.hostInstructions);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('chapter 8: all numbers hold');
