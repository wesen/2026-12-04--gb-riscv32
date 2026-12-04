'use strict';
// checks/06-jit.js: the numbers and listings Chapter 6 states. The RV32 counts come from checks/out/jit.json, written by
// tools/host/jit.js (which itself checks every run's result and M-cycles against the JavaScript machine); two of the
// runs are made again here, and the stencils compiled again. The frame states are checked here in full.
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/06-jit.md'), 'utf8');
const J = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'jit.json'), 'utf8')), PR = J.programs;
const T = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'tiers.json'), 'utf8'));
const D = require('../lib/host/jit-data.js');
const JIT = require('../tools/host/jit.js'), ST = require('../tools/host/stencils.js');
const F = require('../lib/sem/frames.js');
const COLD = require('../lib/gb/cold.js'), SMC = require('../lib/gb/smc.js');
const { corpus } = require('../lib/ir/corpus.js');
const { bench } = require('../lib/gb/bench.js');
const { programs } = require('../lib/gb/programs.js');
const KS = [1, 2, 4, 8, 16, 32, 64, 128, 256];
const pct = (a, b) => 100 * (a / b - 1);
const M = (v) => (v / 1e6).toFixed(2);

// 6.1 the cold program and tier economics
assert.equal(COLD.calls(0), 4096); assert.equal(COLD.calls(15), 16);
assert.equal(Array.from({ length: COLD.N }, (_, i) => COLD.calls(i)).filter((n) => n === 1).length, 19);
assert.ok(Array.from({ length: 19 }, (_, j) => COLD.calls(COLD.N - 1 - j)).every((n) => n === 1));
const C = PR.cold;
assert.equal(C.instructions, 106442); assert.equal(C.mcycles, 199591);
assert.equal((C.mcycles / C.instructions).toFixed(3), '1.875');
assert.equal(D.c1.toFixed(1), '47.5'); assert.equal(D.c2.toFixed(1), '25.8'); assert.equal(Math.round(D.X), 782);
const nstar = D.X / (D.c1 - D.c2);
assert.equal(Math.round(nstar), 36);
const best = (o) => KS.reduce((a, k) => (o[k].hostInstructions < o[a].hostInstructions ? k : a), 1);
assert.equal(best(C.runs), 16); assert.equal(best(C.oracle), 32);
assert.equal(M(C.runs[1].hostInstructions), '3.64'); assert.equal(M(C.runs[0].hostInstructions), '5.06'); assert.equal(M(C.runs[16].hostInstructions), '3.10');
assert.ok(pct(C.runs[32].hostInstructions, C.runs[16].hostInstructions) < 0.5);
assert.equal(pct(C.runs[16].hostInstructions, C.oracle[32].hostInstructions).toFixed(1), '4.0');
assert.equal(Math.round(pct(C.runs[1].hostInstructions, C.runs[16].hostInstructions)), 17);
assert.equal(Math.round(pct(C.runs[0].hostInstructions, C.runs[16].hostInstructions)), 63);
{
  // the three-number model, from the blocks' run counts and sizes, against every measured total
  const size = new Map(D.sizes);
  assert.equal(D.runs.reduce((n, [pc, r]) => n + r * size.get(pc), 0), C.instructions);
  const model = (k, clair) => { let c = 0; for (const [pc, n] of D.runs) { const s = size.get(pc); c += n < k ? n * D.c1 * s : clair ? D.X * s + n * D.c2 * s : (k - 1) * D.c1 * s + D.X * s + (n - k + 1) * D.c2 * s; } return c; };
  const err = Math.max(...KS.flatMap((k) => [Math.abs(pct(model(k, false), C.runs[k].hostInstructions)), Math.abs(pct(model(k, true), C.oracle[k].hostInstructions))]));
  assert.ok(err > 1.6 && err < 1.7);
  // exact at the two ends it was fitted on; between them it under-predicts the JIT, by up to 1.1 percent
  assert.ok(Math.abs(pct(model(1, false), C.runs[1].hostInstructions)) < 0.01 && Math.abs(pct(model(1e9, false), C.runs[0].hostInstructions)) < 0.01);
  const under = KS.slice(2).map((k) => pct(model(k, false), C.runs[k].hostInstructions));
  assert.ok(under.every((x) => x < 0) && Math.min(...under) > -1.1 && Math.min(...under) < -1.0);
  // the model's best threshold, on every integer
  let bk = 1; for (let k = 1; k <= 300; k++) if (model(k, false) < model(bk, false)) bk = k;
  assert.equal(bk, 21);
  let hot = 0, mid = 0; for (const [pc, n] of D.runs) { const s = size.get(pc); if (n >= nstar) hot += n * s; else if (n >= 16) mid += n * s; }
  assert.equal(hot, 101494); assert.equal(mid, 2203);
  assert.ok(D.runs.filter(([, n]) => n >= 16 && n < nstar).every(([, n]) => n <= 35));
}
// asynchronous tier-up: translation off the guest's thread
{
  const free = C.runs[1].hostInstructions - C.runs[1].translate;
  assert.equal(C.runs[1].translate, 894085); assert.equal(M(free), '2.74');
  assert.equal(Math.round(-pct(free, C.runs[16].hostInstructions)), 12);
}
// the programs of Chapter 3: every threshold from 1 to 16 within 2.4 percent of the best
for (const n of ['sieve', 'crc', 'banks']) {
  const b = Math.min(...KS.map((k) => PR[n].runs[k].hostInstructions));
  assert.ok([1, 2, 4, 8, 16].every((k) => pct(PR[n].runs[k].hostInstructions, b) < 2.45), n);
}
assert.ok(pct(PR.banks.runs[16].hostInstructions, Math.min(...KS.map((k) => PR.banks.runs[k].hostInstructions))) > 2.35);
// the third tier: Chapter 5's selector, from tiers.json
assert.deepEqual(['sieve', 'crc', 'banks'].map((n) => T[n].engines['ir-sel'].perMcycle.toFixed(1)), ['10.7', '6.7', '11.9']);

// 6.2 tier 1
const per = (n, r) => r.hostInstructions / PR[n].mcycles;
{
  const save = ['sieve', 'crc', 'banks'].map((n) => -pct(per(n, PR[n].runs[0]), T[n].engines.predecoded.hostInstructions / T[n].mcycles));
  assert.deepEqual(save.map(Math.round), [17, 21, 10]);
  const disp = ['sieve', 'crc', 'banks'].map((n) => Math.round(PR[n].runs[0].dispatch / PR[n].runs[0].tier1Runs));
  assert.deepEqual(disp, [74, 74, 80]);
  const share = ['sieve', 'crc', 'banks'].map((n) => Math.round(100 * PR[n].runs[0].dispatch / PR[n].runs[0].hostInstructions));
  assert.deepEqual([Math.min(...share), Math.max(...share)], [40, 42]);
  assert.equal(PR.sieve.runs[0].decodes, 55); assert.equal(PR.sieve.instructions, 47895);
  // Chapter 3's loop: 23 to 26 per M-cycle
  assert.deepEqual(['sieve', 'crc', 'banks'].map((n) => Math.round(T[n].engines.predecoded.loop / T[n].mcycles)), [23, 25, 26]);
}
// the listings: NEXT and LD A, B's handler are in the JIT's C, the exit stencil in the stencils' C
{
  const fences = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
  assert.equal(fences.length, 3);
  const src = JIT.source(COLD.cold.rom, '');
  assert.ok(src.includes(fences[0]) && src.includes(fences[1]));
  assert.ok(ST.stencilSource().includes(fences[2]));
}

// 6.3 tier 2: the stencils, compiled again
{
  const s = ST.stencils({ listing: true });
  assert.equal(s.size, 512); assert.equal(J.stencils.count, 512);
  const bytes = [...s.values()].reduce((n, x) => n + x.code.length, 0);
  assert.equal(bytes, 40404); assert.equal(J.stencils.bytes, 40404);
  assert.ok([...s.entries()].filter(([k]) => k !== 's_exit').every(([, x]) => x.fallthrough));
  // Figure 6.3: ADD A, n8; the operand byte and PC + 2 are holes of two instructions each, and the byte is masked again
  const add = s.get('s_op_C6');
  assert.equal(add.code.length, 92); assert.equal(add.holes.length, 5);
  assert.deepEqual(add.holes.slice(0, 4).map((h) => `${h.type} ${h.what}+${h.addend}`), ['HI20 B1+0', 'LO12_I B1+0', 'HI20 PC+2', 'LO12_I PC+2']);
  assert.ok(add.listing.includes('andi a3, a2, 0xff'));
  assert.equal(COLD.cold.rom[0x0421], 0xc6); assert.equal(COLD.cold.rom[0x0422], 0xed);
}
{
  const tr = ['sieve', 'crc', 'banks', 'cold'].map((n) => Math.round(PR[n].runs[1].translate / PR[n].runs[1].translatedInstrs));
  assert.deepEqual([Math.min(...tr), Math.max(...tr)], [782, 1059]);
  // translation's parts on cold, and the other programs within two points
  const share = (n, k) => 100 * PR[n].runs[1].parts[k] / PR[n].runs[1].translate;
  assert.deepEqual(['copy', 'holes', 'loop'].map((k) => Math.round(share('cold', k))), [16, 56, 26]);
  for (const n of ['sieve', 'crc', 'banks']) for (const k of ['copy', 'holes', 'loop']) assert.ok(Math.abs(share(n, k) - share('cold', k)) < 2.65, `${n} ${k}`);
  // tier 2 against Chapter 3's block engine: whole, without translation, its code, its dispatch
  const ratios = (f) => ['sieve', 'crc', 'banks'].map((n) => f(PR[n].runs[1], T[n].engines.blocks));
  const r2 = (xs) => [Math.min(...xs), Math.max(...xs)].map((x) => x.toFixed(2));
  assert.deepEqual(r2(ratios((r, e) => r.hostInstructions / e.hostInstructions)), ['1.16', '1.27']);
  assert.deepEqual(r2(ratios((r, e) => (r.hostInstructions - r.translate) / e.hostInstructions)), ['1.07', '1.20']);
  assert.deepEqual(ratios((r, e) => (r.tier2 - r.exits + r.bus) / e.body).map((x) => x.toFixed(1)), ['1.5', '2.2', '1.7']);
  assert.ok(ratios((r, e) => (r.dispatch + r.exits) / e.loop).every((x) => x > 0.4 && x < 0.6));
  const bus = ['sieve', 'banks'].map((n) => Math.round(100 * PR[n].runs[1].bus / PR[n].runs[1].hostInstructions));
  assert.deepEqual(bus, [15, 11]);
  // the code buffer: 32,768 words, 128 KB, never reclaimed; cold at threshold 1 fills 84 percent
  assert.ok(/CODE_WORDS\s*\(?32768u?\)?/.test(JIT.source(COLD.cold.rom, '')) || /CODE_WORDS = 32768/.test(fs.readFileSync(path.join(__dirname, '..', 'tools/host/jit.js'), 'utf8')));
  assert.ok(md.includes('a code buffer of 128 KB that is never reclaimed'));
  assert.equal(Math.round(100 * C.runs[1].code_top / 32768), 84);
}

// 6.4 chaining and the exit stencils
{
  assert.equal(PR.crc.unchained.tier2Runs, 69635); assert.equal(PR.crc.runs[1].tier2Runs, 18);
  assert.equal(M(PR.crc.unchained.hostInstructions), '9.40'); assert.equal(M(PR.crc.runs[1].hostInstructions), '4.59');
  assert.deepEqual(['sieve', 'banks'].map((n) => Math.round(-pct(PR[n].runs[1].hostInstructions, PR[n].unchained.hostInstructions))), [43, 43]);
  const perExit = ['sieve', 'crc', 'banks'].map((n) => PR[n].runs[1].exits / PR[n].unchained.tier2Runs);
  assert.ok(Math.min(...perExit) > 14 && Math.max(...perExit) < 15);
  const share = ['sieve', 'crc', 'banks'].map((n) => Math.round(100 * PR[n].runs[1].exits / PR[n].runs[1].tier2));
  assert.deepEqual([Math.min(...share), Math.max(...share)], [20, 23]);
  assert.equal(J.stencils.exitBytes, 104);
}

// 6.5 self-modifying code: five patterns at four thresholds (jit.js checks each result against the machine), and smc
{
  assert.deepEqual(Object.keys(J.tests), ['hram', 'twopage', 'straddle', 'push', 'echo']);
  assert.ok(Object.values(J.tests).every((t) => ['0', '1', '2', '4'].every((k) => k in t)));
  assert.deepEqual(Object.values(SMC.tests).map((t) => t.expected.value), [8, 14, 3, 1, 8]);
  const S = PR.smc, t1 = S.runs[0].hostInstructions;
  assert.equal(t1, 700678);
  assert.equal(M(S.kills[1e9].hostInstructions), '3.00'); assert.equal((S.kills[1e9].hostInstructions / t1).toFixed(1), '4.3');
  assert.equal(S.kills[1e9].invalidations, 139); assert.equal(S.kills[1e9].invalidated, 382);
  assert.equal(Math.round(100 * S.kills[1e9].code_top / 32768), 88);
  assert.equal(S.runs[1].hostInstructions, 865881); assert.equal(S.kills[2].hostInstructions, 865881);
  assert.equal(Math.round(pct(S.runs[1].hostInstructions, t1)), 24);
  const two = S.kills[2].hostInstructions - S.kills[0].hostInstructions;
  assert.equal(Math.round(two / 1000), 27); assert.equal(Math.round(two / 2 / 1000), 14);
  assert.equal(Math.round(pct(S.kills[0].hostInstructions, t1)), 20);
  assert.equal(Math.round(pct(S.runs[256].hostInstructions, t1)), 8);
  assert.ok(KS.every((k) => S.runs[k].hostInstructions > t1));
}

// two of the runs again, on RV32: the counts reproduce
{
  const table = ST.tableC(ST.stencils()), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jit-check-'));
  const again = (name, rom, th, kills) => JIT.run(JIT.build(JIT.source(rom, table), dir, name), th, kills).steps;
  assert.equal(again('smc', SMC.smc.rom, 1, 2), PR.smc.runs[1].hostInstructions);
  assert.equal(again('cold', COLD.cold.rom, 16, 2), C.runs[16].hostInstructions);
  fs.rmSync(dir, { recursive: true, force: true });
}

// 6.6 frame states: every boundary of the corpus, recovered and deoptimized
{
  const items = corpus().map(({ program, blk }) => ({ blk, rom: (bench[program] || programs[program]).rom }));
  const r = F.frameCheck(items, { states: 40 });
  assert.equal(r.blocks, 129); assert.equal(r.boundaries, 478);
  assert.equal(r.checked, 14486); assert.equal(r.recovered, r.checked); assert.equal(r.deopts, r.checked); assert.equal(r.fails.length, 0);
  assert.equal(r.early, 540); assert.equal(129 * 40, 5160);
  // with every dead flag complemented, each run ends where the residual program does
  assert.equal(r.garbled, 7873); assert.equal(r.garbledSame, r.garbled);
  const tot = { boundaries: 0, entries: 0, tmpEntries: 0, extra: 0, extraLive: 0 };
  for (const it of items) { const c = F.frameCost(it.blk); for (const k in tot) tot[k] += c[k]; }
  assert.deepEqual(tot, { boundaries: 478, entries: 9082, tmpEntries: 960, extra: 58, extraLive: 0 });
  // a frame that names a wrong temporary is caught
  const blk = items.find((x) => x.blk.instrs.length > 3 && Object.values(x.blk.instrs[2].frame).some((l) => l.k === 'tmp'));
  const i = blk.blk.instrs[2], name = Object.keys(i.frame).find((n) => i.frame[n].k === 'tmp');
  const other = Object.values(blk.blk.instrs[blk.blk.instrs.length - 1].frame).find((l) => l.k === 'tmp' && l.name !== i.frame[name].name);
  assert.ok(other);
  const bad = { ...blk.blk, instrs: blk.blk.instrs.map((x, j) => (j === 2 ? { ...x, frame: { ...x.frame, [name]: other } } : x)) };
  assert.ok(F.frameCheck([{ blk: bad, rom: blk.rom }], { states: 40 }).fails.length > 0);
}
console.log('chapter 6: all numbers hold');
