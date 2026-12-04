'use strict';
// checks/03-binding.js: the numbers Chapter 3 states. The RV32 counts come from checks/out/tiers.json, written by
// tools/host/tiers.js (clang, ld.lld and the reference RV32 interpreter); everything else is recomputed here.
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');
const SP = require('../lib/sem/specialize.js');
const { Machine } = require('../lib/gb/machine.js');
const { programs } = require('../lib/gb/programs.js');
const { bench, expected } = require('../lib/gb/bench.js');
const root = path.join(__dirname, '..');
const T = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'tiers.json'), 'utf8'));
const md = fs.readFileSync(path.join(root, 'chapters/03-binding.md'), 'utf8');
const f1 = (x) => x.toFixed(1);
const count = (ss) => ss.reduce((n, s) => n + 1 + (s.s === 'if' ? count(s.then) + count(s.else) : 0), 0);

// the benchmark programs compute what they should
const runTo = (rom, o = {}) => { const m = new Machine(rom, o); while (m.st.MODE !== 1) m.step(); return m; };
for (const n of ['sieve', 'crc', 'banks']) {
  const m = runTo(bench[n].rom), e = expected[n];
  assert.equal(m.wram[e.at - 0xc000] | (m.wram[e.at - 0xc000 + 1] << 8), e.value, n);
  assert.equal(m.stats.mcycles, T[n].mcycles); assert.equal(m.stats.steps, T[n].instructions);
}
assert.equal(expected.sieve.value, 309);

// 3.1
assert.equal(T.sieve.instructions, 47895);
assert.equal(T.sieve.engines.predecoded.decodes, 55);
assert.equal(Math.round(47895 / 55), 871);
assert.equal(f1(T.sieve.engines.templates.loop / T.sieve.mcycles), '19.6');
assert.equal(f1(T.sieve.engines.templates.body / T.sieve.mcycles), '14.5');

// 3.2, Figure 3.1
{
  const one = (bytes, pc) => {
    const mem = new Map(bytes.map((b, i) => [pc + i, b]));
    return SP.specializeBlock(P.machine, { bank: 1, read: (a) => (mem.has(a) ? mem.get(a) : 0) }, pc, { maxInstrs: 1 });
  };
  const jr = SP.showResidual(SP.deadCode(one([0x20, 0xfb], 0x016e).tpl.body)).join('\n');
  assert.ok(jr.includes('PC := 0x16B') && jr.includes('PC := 0x170') && jr.includes('if (FZ == 0)'));
  assert.ok(SP.showResidual(one([0xe0, 0x43], 0x01ad).tpl.body).join('\n').includes('store 0xFF43, A'));
  const call = SP.showResidual(SP.deadCode(one([0xcd, 0x00, 0x40], 0x0158).tpl.body)).join('\n');
  assert.ok(call.includes('store (SP - 1), 1') && call.includes('store (SP - 2), 0x5B') && call.includes('PC := 0x4000'));
}

// 3.3 listings: the js listings are verbatim from lib/, the plain ones are what the specializer prints
const blocks = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1], body: m[2].replace(/\n$/, '') }));
const lib = ['lib/sem/core.js', 'lib/sem/specialize.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
for (const b of blocks.filter((x) => x.lang === 'js')) assert.ok(lib.includes(b.body), `js listing not in lib:\n${b.body.slice(0, 60)}`);
const plain = blocks.filter((x) => x.lang === '').map((x) => x.body);
const code = (n) => ({ bank: 1, read: (a) => bench[n].rom[a] });
const crcBlock = SP.specializeBlock(P.machine, code('crc'), bench.crc.labels.bit);
assert.deepEqual(crcBlock.instrs.map((i) => i.tpl.mnemonic), ['SLA E', 'RL D', 'JR NC, e8']);
assert.equal(crcBlock.pc, 0x015f);
assert.equal(crcBlock.instrs.reduce((n, i) => n + count(i.tpl.body) + i.tpl.fetch.length, 0), 25);
assert.deepEqual(crcBlock.cycles, { min: 6, max: 7 });
assert.equal(plain[0], SP.showResidual(SP.deadCode(crcBlock.tpl.body)).join('\n'));
const fill = SP.specializeBlock(P.machine, code('sieve'), bench.sieve.labels.fill);
assert.equal(plain[1], SP.showResidual(SP.deadCode(fill.tpl.body)).join('\n'));
assert.equal(plain.length, 2);
assert.equal(fill.pc, 0x015a);
// the block before the fill loop's head runs its first passes with HL constant: five stores, no class check
{
  const first = SP.specializeBlock(P.machine, code('sieve'), 0x0151);
  const lines = SP.showResidual(SP.deadCode(first.tpl.body)).join('\n');
  assert.ok(!lines.includes('sync(') && (lines.match(/store 0x/g) || []).length === 5 && first.end === 'length' && first.instrs.length === 32);
}
// the crc residual counted whole (an if with its arms), and on each path, against its templates
{
  const body = SP.deadCode(crcBlock.tpl.body);
  const whole = (ss) => ss.reduce((n, x) => n + (x.s === 'if' ? 1 + whole(x.then) + whole(x.else) : 1), 0);
  const paths = (ss) => { let n = 0; for (let i = 0; i < ss.length; i++) { const x = ss[i]; if (x.s === 'if') return [...paths(x.then), ...paths(x.else)].map((p) => p + n + 1); n++; } return [n]; };
  assert.equal(whole(body), 24); assert.deepEqual(paths(body).sort(), [16, 17]);
  // the templates on each path: fetches and statements, with JR's taken arm or its other arm
  const tplPath = crcBlock.instrs.slice(0, 2).reduce((n, i) => n + count(i.tpl.body) + i.tpl.fetch.length, 0);
  assert.equal(tplPath, 20); // SLA E and RL D, then JR's fetches and test: 23 not taken, 25 taken
}
// exactness of the block engine on all six programs
for (const n of ['still', 'wave', 'split']) {
  const a = new Machine(programs[n].rom, { trace: true }), b = new Machine(programs[n].rom, { trace: true, engine: 'blocks' });
  a.runFrames(4); b.runFrames(4);
  assert.equal(JSON.stringify(a.trace), JSON.stringify(b.trace), n);
  assert.ok(a.frame.every((v, i) => v === b.frame[i]));
  assert.equal(JSON.stringify(a.st), JSON.stringify(b.st));
}
const jit = {};
for (const n of ['sieve', 'crc', 'banks']) {
  const a = runTo(bench[n].rom, { trace: true }), b = runTo(bench[n].rom, { trace: true, engine: 'blocks' });
  assert.equal(JSON.stringify(a.trace), JSON.stringify(b.trace), n);
  assert.equal(JSON.stringify(a.st), JSON.stringify(b.st)); assert.equal(a.t, b.t);
  assert.ok(a.wram.every((v, i) => v === b.wram[i]) && a.hram.every((v, i) => v === b.hram[i]));
  jit[n] = b;
}
assert.equal(jit.sieve.stats.blocks, 9611); assert.equal(T.sieve.engines.blocks.blockRuns, 9611);
assert.equal(Math.round(T.sieve.engines.templates.loop / T.sieve.instructions), 37);
assert.equal([...jit.sieve.blocks.values()].filter(Boolean).length, 17);

// 3.4 memory promises in banks
{
  const L = [...jit.banks.blocks.values()].filter(Boolean);
  assert.equal(L.length, 23); assert.equal(L.filter((b) => b.promise).length, 15);
  const bank0 = L.filter((b) => b.promise && b.pc < 0x4000);
  assert.equal(bank0.length, 3);
  assert.ok(bank0.every((b) => b.instrs[0].tpl.mnemonic === 'CALL n16' && b.instrs.some((i) => i.pc >= 0x4000)));
  assert.deepEqual(bank0.map((b) => b.promise.bank).sort(), [1, 2, 3]);
}

// 3.5 probes: one per instruction when stepping, one per block run; the first block probe fails (horizon 0)
assert.equal(T.sieve.instructions, 47895);
{
  const m = new Machine(bench.sieve.rom, { engine: 'blocks' });
  let probes = 0;
  const orig = m.block.bind(m);
  m.block = (pc) => { const b = orig(pc); if (b) probes++; return b; };
  while (m.st.MODE !== 1) m.step();
  assert.equal(probes, 9612); assert.equal(m.stats.blocks, 9611);
}
// wave's handler as blocks: 9 of its 10 unknown accesses remain (the pushes, the pops, the load through {4, ...})
{
  const m = new Machine(programs.wave.rom, { engine: 'blocks' });
  m.runFrames(4);
  let unknown = 0, known = 0;
  const walk = (ss) => { for (const x of ss) { if (x.s === 'load' || x.s === 'store') { if (x.a.k === 'const') known++; else unknown++; } if (x.s === 'if') { walk(x.then); walk(x.else); } } };
  const h0 = [...m.blocks.values()].find((b) => b && b.pc === 0x48), h1 = [...m.blocks.values()].find((b) => b && b.pc === programs.wave.labels.on_stat + 15);
  walk(h0.body);
  const pops = h1.body.filter((x) => x.s === 'load').length;
  assert.equal(h1.instrs.map((i) => i.tpl.mnemonic).join(), 'POP HL,POP AF,RETI');
  assert.equal(unknown + 4, 9); assert.equal(pops, 6); // the two POPs' four loads, of RETI's six
  assert.ok(SP.showResidual(h0.body).join('\n').includes('load 0xFF80'));
}

// 3.6 the four engines
const per = (e) => Object.fromEntries(['sieve', 'crc', 'banks'].map((n) => [n, f1(T[n].engines[e].perMcycle)]));
assert.deepEqual(per('eval'), { sieve: '421.4', crc: '409.4', banks: '449.3' });
assert.deepEqual(per('templates'), { sieve: '34.2', crc: '33.4', banks: '37.9' });
assert.deepEqual(per('predecoded'), { sieve: '31.4', crc: '29.8', banks: '33.8' });
assert.deepEqual(per('blocks'), { sieve: '10.2', crc: '7.6', banks: '11.7' });
assert.deepEqual(per('blocks-eager'), { sieve: '10.5', crc: '7.8', banks: '11.8' });
for (const n of ['sieve', 'crc', 'banks']) {
  const e = T[n].engines, m = T[n].mcycles;
  assert.equal(Math.round(e.eval.perMcycle / e.templates.perMcycle), 12);
  const saved = 1 - e.predecoded.perMcycle / e.templates.perMcycle; assert.ok(saved > 0.08 && saved < 0.11, n);
  const f = e.predecoded.perMcycle / e.blocks.perMcycle; assert.ok(f > 2.85 && f < 3.95, n);
  const bl = e.blocks.loop / m, tl = e.predecoded.loop / m; assert.ok(bl >= 3.5 && bl < 5.85 && tl > 23 && tl < 26, n);
  // the predecoded engine: a dearer loop, cheaper templates (no operand reads), part of the saving taken back
  const cl = e.templates.loop / m; assert.ok(Math.round(cl) >= 20 && Math.round(cl) <= 24, n);
  const cut = 1 - e.predecoded.body / e.templates.body; assert.ok(cut > 0.42 && cut < 0.55, n);
  const back = (e.predecoded.loop - e.templates.loop) / (e.templates.body - e.predecoded.body); assert.ok(back >= 0.295 && back < 0.575, n);
  assert.ok(e['blocks-eager'].perMcycle / e.blocks.perMcycle - 1 < 0.04);
  const ipb = T[n].instructions / e.blocks.blockRuns; assert.ok(ipb > 3.7 && ipb <= 5, n);
}
// lazy flags: flag writes to the state, stepping and in blocks
{
  const FL = new Set(['FZ', 'FN', 'FH', 'FC']);
  const writes = (n, engine) => {
    const m = new Machine(bench[n].rom, { engine });
    let w = 0;
    m.st = new Proxy(m.st, { set(t, k, v) { if (FL.has(k)) w++; t[k] = v; return true; } });
    while (m.st.MODE !== 1) m.step();
    return w;
  };
  assert.deepEqual([writes('crc', 'step'), writes('crc', 'blocks')], [523456, 262024]);
  assert.deepEqual([writes('sieve', 'step'), writes('sieve', 'blocks')], [60787, 38432]);
}

// 3.7 Figure 3.3
{
  const specs = require('../figs/03-when.js').specs;
  assert.equal(specs.length, 23);
  assert.equal(specs.filter((e) => e.t / 4 < 1500).length, 22);
  assert.ok(specs[22].t / 4 > 83000);
}

console.log('chapter 3: all numbers hold');
