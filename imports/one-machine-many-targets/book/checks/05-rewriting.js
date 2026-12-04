'use strict';
// checks/05-rewriting.js: the numbers and listings Chapter 5 states. The RV32 costs come from checks/out/tiers.json
// (tools/host/tiers.js); the WebAssembly counts are measured again here by tools/host/wasm-run.js.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const P = require('../lib/sm83/spec.js');
const IR = require('../lib/ir/ir.js');
const X = require('../lib/ir/passes.js');
const R = require('../lib/ir/rewrite.js');
const E = require('../lib/ir/egraph.js');
const SY = require('../lib/ir/synth.js');
const L = require('../lib/ir/liveness.js');
const SP = require('../lib/sem/specialize.js');
const RV = require('../lib/host/rv32sel.js');
const WA = require('../lib/host/wasm.js');
const { optimizeProgram, ALL_RULES } = require('../lib/ir/opt.js');
const { corpus } = require('../lib/ir/corpus.js');
const { Machine } = require('../lib/gb/machine.js');
const { bench, expected } = require('../lib/gb/bench.js');
const { programs } = require('../lib/gb/programs.js');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/05-rewriting.md'), 'utf8');
const T = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'tiers.json'), 'utf8'));
const LOCS = Object.keys(P.machine.locations), WID = P.machine.locations;
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }
const c = corpus();
const lowered = c.map(({ blk }) => X.pipeline(P.machine, blk).w);
const count = (ws) => ws.reduce((n, w) => n + IR.count(w.body), 0);

// 5.1 the rules and their proofs; a rule with its guard removed fails
assert.equal(R.RULES.length, 32);
assert.equal(R.RULES.filter((r) => r.egraphOnly).length, 5); assert.equal(R.RULES.filter((r) => r.both).length, 3);
{
  const proved = R.proveRules();
  assert.equal(Object.values(proved).reduce((s, v) => s + v.instances, 0), 273);
  assert.ok(Object.values(proved).every((v) => v.proved === v.instances && !v.counterexample));
  const ph = R.RULES.find((r) => r.name === 'pair-high');
  const bad = R.proveRules([{ ...ph, name: 'pair-high-unguarded', proof: () => ph.proof().map((i) => ({ ...i, pre: i.pre.replace(/^And\((.*), (ULT\(h.*)\)$/, '$2') })) }]);
  assert.ok(bad['pair-high-unguarded'].proved < bad['pair-high-unguarded'].instances && bad['pair-high-unguarded'].counterexample);
  // the guards, tested against the rules' meaning; one bit too generous is caught, and so were the two shift guards
  const all = [...R.RULES, ...SY.loadRules()], tg = R.testGuards(all);
  assert.equal(Object.keys(tg).length, 34); assert.equal(Object.values(tg).reduce((n, v) => n + v.admitted, 0), 37576);
  assert.ok(Object.values(tg).every((v) => v.admitted > 0 && v.failures.length === 0));
  const loose = R.RULES.find((r) => r.name === 'and-mask');
  assert.ok(R.testGuards([{ ...loose, guard: (e) => R.kOfMask(e['#c']) > 0 && e.bits('?x') <= R.kOfMask(e['#c']) + 1 }])['and-mask'].failures.length);
  const pl = R.RULES.find((r) => r.name === 'pair-low');
  assert.ok(R.testGuards([{ ...pl, guard: (e) => e['#k'] >= 1 && e['#c'] === R.ones(e['#k']) && e.bits('?l') <= e['#k'] }])['pair-low'].failures.length);
  // the bound analysis, seven Z3 queries; the synthesized rules, proved like the hand-written ones
  const pb = R.proveBits();
  assert.equal(Object.keys(pb).length, 7); assert.ok(Object.values(pb).every((v) => v === 'proved'));
  const ps = R.proveRules(SY.loadRules());
  assert.equal(Object.keys(ps).length, 22); assert.ok(Object.values(ps).every((v) => v.proved === v.instances && v.instances === 1));
}
// the range rule's listing is the rule's source
const blocks = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1], body: m[2].replace(/\n$/, '') }));
const lib = ['lib/ir/rewrite.js', 'lib/host/rv32sel.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
for (const b of blocks.filter((x) => x.lang === 'js')) assert.ok(lib.includes(b.body), `js listing not in lib:\n${b.body.slice(0, 60)}`);
// greedy rewriting over the corpus
{
  const g = lowered.map((w) => R.rewriteBlock(w));
  assert.equal(c.length, 129); assert.equal(count(lowered), 4279); assert.equal(count(g), 3970);
  assert.equal(Math.max(...g.map((x) => x.rounds)), 5);
  // sharing alone, and greedy rewriting with sharing, against saturation with the same rules
  const share = (w) => E.optimize(w, { rules: [] }).block;
  assert.equal(count(lowered.map(share)), 3699);
  const g2 = g.map(share).map((w) => R.rewriteBlock(w)).map(share);
  assert.equal(count(g2), 3186);
  assert.equal(count(lowered.map((w) => E.optimize(w).block)), 3090);
  assert.equal(Math.round(100 * (1 - 3090 / 3186)), 3);
}

// 5.2 saturation: limits, sizes, extraction, and the result checked against the lowered blocks on random states
{
  let sat = 0, nodes = [], improved = 0, hand = 0, all = 0, ops = 0, bad = 0;
  const unsat = [];
  const G = require('../lib/gb/machine.js'), V = require('../lib/ir/validate.js');
  const classOf = (a, d) => G.regionClass[d][a];
  lowered.forEach((w, i) => {
    const eg = E.fromBlock(w), s = E.saturate(eg, ALL_RULES);
    if (s.saturated) nodes.push(s.size), sat++; else unsat.push([c[i].program, c[i].blk.pc, s.size]);
    const ex = E.extract(eg, E.RV32);
    if (ex.moves) improved++;
    all += ex.cost; hand += E.optimize(w).cost;
    const o = E.optimize(w, { rules: ALL_RULES }).block;
    IR.verify(o, ['w']); ops += IR.count(o.body);
    // Chapter 4's block check: boundary states, a memory that remembers, the residual program as the reference
    bad += V.blockCheck(P.machine, SP.deadCode(c[i].blk.tpl.body), [o], { classOf }).fails.length;
  });
  assert.equal(sat, 125); assert.equal(Math.round(nodes.reduce((a, b) => a + b, 0) / nodes.length), 35); assert.equal(Math.max(...nodes), 264);
  assert.deepEqual(unsat.map((u) => u[2]).sort((a, b) => a - b), [563, 1055, 1055, 1055]);
  assert.deepEqual(unsat.filter((u) => u[2] === 1055).map((u) => [u[0], u[1]]), [['still', 0x170], ['wave', 0x170], ['split', 0x170]]);
  assert.equal(improved, 33); assert.equal(hand, 2031); assert.equal(all, 2015); assert.equal(ops, 3073); assert.equal(bad, 0);
  // with 12 iterations, one block grows past 20,000 nodes
  const big = lowered.map((w) => E.saturate(E.fromBlock(w), ALL_RULES, { iters: 12, nodes: 20000 }).size).filter((n) => n > 20000);
  assert.equal(big.length, 1);
}
// Figure 5.1: INC A's zero flag tests the new A against zero, though the class also holds eq(A, 255); r holds add(r, 0)
{
  const blk = SP.specializeBlock(P.machine, { bank: 1, read: (a) => (a === 0x200 ? 0x3c : 0) }, 0x200, { maxInstrs: 1 });
  const w = X.pipeline(P.machine, blk).w, eg = E.fromBlock(w); E.saturate(eg, ALL_RULES);
  const ex = E.extract(eg, E.RV32), exit = [...IR.allOps(w.body)].find((o) => o.op === 'exit');
  const fz = eg.find(eg.of.get(exit.attrs.locs.FZ)), fh = eg.find(eg.of.get(exit.attrs.locs.FH));
  const A = eg.find(eg.of.get([...IR.allOps(w.body)].find((o) => o.op === 'w.get').id));
  const k = (id) => eg.cls.get(eg.find(id)).k;
  assert.ok(eg.cls.get(fz).nodes.some((n) => n.op === 'w.eq' && eg.find(n.args[0]) === A && k(n.args[1]) === 255));
  const best = ex.best.get(fz); assert.ok(best.op === 'w.eq' && k(best.args[1]) === 0 && eg.find(best.args[0]) !== A);
  const r = eg.find(ex.best.get(fh).args[0]);
  assert.ok(eg.cls.get(r).nodes.some((n) => n.op === 'w.add' && eg.find(n.args[0]) === r && k(n.args[1]) === 0));
}

// 5.3 synthesis: the rules found again equal the file the optimizer uses, and each holds on every input in range
{
  const handOnly = lowered.map((w) => E.optimize(w).block);
  const t0 = Date.now(), found = SY.synthRules(handOnly), ms = Date.now() - t0;
  const file = require('../lib/ir/synth-rules.js');
  assert.equal(found.harvested, 226); assert.equal(found.rules.length, 22);
  assert.deepEqual(found.rules.map((r) => [r.lhs, r.rhs, r.widths]), file.map((r) => [r.lhs, r.rhs, r.widths]));
  assert.equal(file.reduce((s, r) => s + r.cases, 0), 462344); assert.equal(Math.max(...file.map((r) => r.cases)), 65536);
  assert.ok(ms < 30000);
  for (const r of file) {
    const n = r.widths.reduce((s, w) => s + w, 0);
    for (let v = 0; v < 2 ** n; v++) {
      let x = v; const env = {};
      r.widths.forEach((w, j) => { env[SY.VARS[j]] = x % 2 ** w; x = Math.floor(x / 2 ** w); });
      if (SY.evalTerm(r.lhs, env) !== SY.evalTerm(r.rhs, env)) assert.fail(`${r.name} differs`);
    }
  }
  const has = (lhs, rhs) => file.some((r) => JSON.stringify(r.lhs) === JSON.stringify(lhs) && JSON.stringify(r.rhs) === JSON.stringify(rhs));
  assert.ok(has(['eq', ['and', ['sub', '?x', ['const', 1]], ['const', 255]], ['const', 0]], ['eq', '?x', ['const', 1]]));
  assert.ok(has(['ltu', ['or', ['shl', '?x', 8], '?y'], ['const', 40960]], ['ltu', ['shl', '?x', 8], ['const', 40960]]));
  // the first round, without the six laws generalized from it, found cp-zero's instances at six constants
  const laws = ['ltu-zero', 'snez', 'cp-zero', 'mask-in-add', 'mask-in-sub', 'xor-xor'];
  assert.ok(laws.every((n) => R.RULES.some((r) => r.name === n)));
  const before = R.RULES.filter((r) => !laws.includes(r.name));
  const first = SY.synthRules(lowered.map((w) => E.optimize(w, { rules: before }).block));
  const ks = first.rules.map((r) => JSON.stringify(r.lhs).match(/^\["eq",\["and",\["sub","\?x",\["const",(\d+)\]\],\["const",255\]\],\["const",0\]\]$/)).filter(Boolean).map((m) => +m[1]).sort((a, b) => a - b);
  assert.deepEqual(ks, [1, 32, 46, 48, 144, 200]);
}

// 5.4 flag liveness: per program, and the pruned blocks run exactly
const run = (name, m) => { if (bench[name]) { while (m.st.MODE !== 1) m.step(); } else m.runFrames(4); return m; };
const PROGS = ['sieve', 'crc', 'banks', 'still', 'wave', 'split'];
const machines = Object.fromEntries(PROGS.map((n) => [n, run(n, new Machine((bench[n] || programs[n]).rom, { engine: 'blocks' }))]));
{
  const table = {}, rounds = [];
  for (const n of PROGS) {
    const list = [...machines[n].blocks.entries()].filter(([, b]) => b).map(([key, b]) => ({ key, pc: b.pc, instrs: b.instrs, w: X.pipeline(P.machine, b).w }));
    const intr = list.some((b) => b.instrs.some((i) => /^(EI|RETI)$/.test(i.tpl.mnemonic)));
    const r = L.flagLiveness(list, { interrupts: intr });
    table[n] = [r.writes, r.dead]; rounds.push(r.rounds);
    const opt = optimizeProgram(machines[n].blocks);
    assert.equal(opt.stats.flagWrites, r.writes); assert.equal(opt.stats.deadWrites, r.dead);
    // the program, with every block run as its pruned w by IR.run, against stepping
    const rom = (bench[n] || programs[n]).rom;
    const ref = run(n, new Machine(rom, { trace: true }));
    const m = run(n, new Machine(rom, { trace: true, engine: 'blocks', compile: (b, key) => { const w = opt.w.get(key); return (st, io) => IR.run(w, st, io); } }));
    assert.equal(JSON.stringify(m.trace), JSON.stringify(ref.trace), n); assert.equal(m.stats.mcycles, ref.stats.mcycles);
    if (bench[n]) { const e = expected[n]; assert.equal(m.read(e.at, 0) | (m.read(e.at + 1, 0) << 8), e.value); } else assert.ok(m.frame.every((v, i) => v === ref.frame[i]));
  }
  assert.deepEqual(table, { sieve: [104, 84], crc: [42, 38], banks: [90, 54], still: [103, 0], wave: [111, 0], split: [118, 0] });
  assert.equal(84 + 38 + 54, 176); assert.equal(104 + 42 + 90, 236);
  assert.equal(Math.min(...rounds), 2); assert.equal(Math.max(...rounds), 4);
}

// 5.5 tiles, proved; a tile that forgets sign extension fails; the selector's code
{
  const pr = RV.proveTiles();
  assert.equal(RV.TILES.length, 23); assert.equal(RV.TILES.filter((t) => t.branch).length, 5);
  assert.equal(Object.values(pr).reduce((s, v) => s + v.queries, 0), 85); assert.ok(Object.values(pr).every((v) => v.proved === v.queries));
  const bad = RV.proveTiles([{ name: 'andi-u', w: ['and', '?x', ['uimm', 'k']], rv: [['andi', 'd', 'x', 'k']] }])['andi-u'];
  assert.ok(bad.proved === 0 && /k = 2048/.test(bad.counterexample));
  const wp = WA.proveTiles();
  assert.equal(WA.TILES.length, 13); assert.equal(Object.values(wp).reduce((s, v) => s + v.queries, 0), 75); assert.ok(Object.values(wp).every((v) => v.proved === v.queries));
  const wbad = WA.proveTiles([{ name: 'select-swapped', w: ['sel', '?c', '?x', '?y'], wasm: ['y', 'x', 'c', 'select'] }])['select-swapped'];
  assert.ok(wbad.proved === 0);
  let spills = 0, callee = 0;
  for (const n of PROGS) for (const w of optimizeProgram(machines[n].blocks).w.values()) { const s = RV.selectBlock(w, 'b'); spills += s.spills; callee = Math.max(callee, s.callee); }
  assert.equal(spills, 0); assert.equal(callee, 9);
  // without saturation, one block of sieve spills once
  assert.equal(T.sieve.engines['ir-sel-raw'].spills, 1); assert.equal(T.crc.engines['ir-sel-raw'].spills + T.banks.engines['ir-sel-raw'].spills, 0);
  // the synthesized rules: the selector's static code, by program, with all rules and with the hand-written ones
  const stat = (rules) => PROGS.reduce((n, p) => { for (const w of optimizeProgram(machines[p].blocks, { rules }).w.values()) n += RV.selectBlock(w, 'b').instrs; return n; }, 0);
  assert.equal(stat(R.RULES), 6069); assert.equal(stat(ALL_RULES), 6179); assert.equal((100 * (6179 / 6069 - 1)).toFixed(1), '1.8');
  // banks' three CALL blocks keep 7 callee-saved registers with them, 4 without
  const calls = (rules) => [...optimizeProgram(machines.banks.blocks, { rules }).w.entries()].filter(([k]) => ['1:350', '2:358', '3:366'].includes(k)).map(([, w]) => RV.selectBlock(w, 'b').callee);
  assert.deepEqual(calls(ALL_RULES), [7, 7, 7]); assert.deepEqual(calls(R.RULES), [4, 4, 4]);
  // executed on RV32, up to 1.1 percent more with them
  const ex = ['sieve', 'crc', 'banks'].map((n) => 100 * (T[n].engines['ir-sel'].hostInstructions / T[n].engines['ir-sel-hand'].hostInstructions - 1));
  assert.ok(Math.max(...ex) > 1.05 && Math.max(...ex) < 1.1 && Math.min(...ex) > -0.01);
}
// 5.4: without raising, the corpus saturates to 3,077 operations instead of 3,073
{
  const noRaise = c.map(({ blk }) => IR.dce(X.lower(IR.dce(X.lift(P.machine, blk, SP.deadCode(blk.tpl.body))))));
  assert.equal(count(noRaise.map((w) => E.optimize(w, { rules: ALL_RULES }).block)), 3077);
}
// the DEC B block: 16 operations lowered, 9 after; its RV32 and WebAssembly listings are what the selectors print
{
  const plain = blocks.filter((x) => x.lang === '').map((x) => x.body);
  assert.equal(plain.length, 2);
  const m = machines.crc, key = [...m.blocks.entries()].find(([, b]) => b && b.pc === 0x016d)[0];
  const rv = optimizeProgram(m.blocks).w.get(key), wa = optimizeProgram(m.blocks, { cost: E.WASM }).w.get(key);
  assert.equal(IR.count(X.pipeline(P.machine, m.blocks.get(key)).w.body), 16); assert.equal(IR.count(rv.body), 9);
  assert.equal(plain[0], RV.selectBlock(rv, 'blk_016D').asm.split('\n').filter((l) => l && !/^\s+\.(globl|p2align|type|size)/.test(l)).join('\n'));
  assert.equal(plain[1], WA.show(wa).join('\n'));
  assert.ok(![...IR.allOps(rv.body)].some((o) => o.op === 'exit' && ['FZ', 'FN', 'FH', 'FC'].some((f) => f in o.attrs.locs)));
}
// the two hosts' extractions differ in 37 of the 129 blocks
{
  let d = 0;
  for (const n of PROGS) {
    const a = optimizeProgram(machines[n].blocks).w, b = optimizeProgram(machines[n].blocks, { cost: E.WASM }).w;
    for (const k of a.keys()) if (IR.show(a.get(k)).join().replace(/%\d+/g, '') !== IR.show(b.get(k)).join().replace(/%\d+/g, '')) d++;
  }
  assert.equal(d, 37);
}

// Figure 5.2 and the RV32 table
const f2 = (v) => v.toFixed(2);
const per = (e) => Object.fromEntries(['sieve', 'crc', 'banks'].map((n) => [n, f2(T[n].engines[e].perMcycle)]));
assert.deepEqual(per('blocks'), { sieve: '10.17', crc: '7.56', banks: '11.73' });
assert.deepEqual(per('ir'), { sieve: '10.38', crc: '7.61', banks: '12.03' });
assert.deepEqual(per('ir-eg'), { sieve: '9.80', crc: '7.53', banks: '11.92' });
assert.deepEqual(per('ir-live'), { sieve: '9.68', crc: '6.90', banks: '10.88' });
assert.deepEqual(per('ir-opt'), { sieve: '9.29', crc: '6.87', banks: '10.73' });
assert.deepEqual(per('ir-opt-call'), { sieve: '10.39', crc: '6.93', banks: '11.59' });
assert.deepEqual(per('ir-sel-raw'), { sieve: '13.68', crc: '6.93', banks: '13.04' });
assert.deepEqual(per('ir-sel'), { sieve: '10.74', crc: '6.67', banks: '11.87' });
{
  const pct = (a, b, n) => 100 * (1 - T[n].engines[a].perMcycle / T[n].engines[b].perMcycle);
  const range = (a, b) => ['sieve', 'crc', 'banks'].map((n) => Math.round(pct(a, b, n)));
  assert.deepEqual(range('ir-eg', 'ir'), [6, 1, 1]);
  assert.ok(T.sieve.engines['ir-eg'].perMcycle < T.sieve.engines.blocks.perMcycle && T.crc.engines['ir-eg'].perMcycle < T.crc.engines.blocks.perMcycle && T.banks.engines['ir-eg'].perMcycle > T.banks.engines.blocks.perMcycle);
  assert.deepEqual(range('ir-live', 'ir'), [7, 9, 10]);
  assert.deepEqual(range('ir-opt', 'ir'), [11, 10, 11]);
  assert.deepEqual(range('ir-sel', 'ir-sel-raw'), [21, 4, 9]);
  assert.deepEqual(range('ir-sel', 'ir-opt-call'), [-3, 4, -2]);
  // given dead-flag removal, saturation with clang and with the selector
  const pct1 = (a, b) => ['sieve', 'crc', 'banks'].map((n) => +pct(a, b, n).toFixed(1));
  assert.deepEqual(pct1('ir-opt', 'ir-live'), [4.0, 0.4, 1.4]);
  // the dispatch loop every engine shares, and the selector against clang outside it
  const loop = ['sieve', 'crc', 'banks'].map((n) => +(T[n].engines['ir-sel'].loop / T[n].mcycles).toFixed(1));
  assert.deepEqual(loop, [3.5, 4.4, 5.8]);
  assert.ok(['sieve', 'crc', 'banks'].every((n) => ['ir-opt', 'ir-opt-call', 'ir-sel', 'ir-sel-hand'].every((e) => T[n].engines[e].loop === T[n].engines['ir-sel'].loop)));
  const body = ['sieve', 'crc', 'banks'].map((n) => +(100 * (T[n].engines['ir-sel'].body / T[n].engines['ir-opt-call'].body - 1)).toFixed(1));
  assert.deepEqual(body, [5.1, -10.5, 4.8]);
  // with the bus inline, clang's code costs 11 and 16 percent less than the selector's on banks and sieve
  assert.deepEqual(['banks', 'sieve'].map((n) => Math.round(100 * (T[n].engines['ir-sel'].perMcycle / T[n].engines['ir-opt'].perMcycle - 1))), [11, 16]);
  // Chapter 4's stack cost against Chapter 3's C
  assert.ok(['sieve', 'crc', 'banks'].every((n) => T[n].engines.ir.perMcycle / T[n].engines.blocks.perMcycle - 1 <= 0.03));
}

// 5.6 WebAssembly: every program exact, the counts, and the static comparison with clang
{
  execFileSync('node', [path.join(root, 'tools/host/wasm-run.js')], { encoding: 'utf8' });
  const Wj = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'wasm.json'), 'utf8'));
  const row = (cost) => PROGS.map((n) => f2(Wj[n][cost].perMcycle));
  assert.deepEqual(row('wasm'), ['6.98', '4.47', '6.98', '7.34', '7.76', '7.29']);
  assert.deepEqual(row('rv32'), ['7.09', '4.47', '6.99', '7.46', '7.86', '7.42']);
  const saved = PROGS.map((n) => 100 * (1 - Wj[n].wasm.executed / Wj[n].rv32.executed));
  assert.ok(Math.min(...saved) >= 0 && Math.max(...saved) < 1.75 && Math.max(...saved) > 1.65);
  assert.deepEqual(['sieve', 'crc', 'banks'].map((n) => Wj[n].clang.staticInstrs), [607, 238, 958]);
  assert.deepEqual(['sieve', 'crc', 'banks'].map((n) => Wj[n].wasm.staticInstrs), [1007, 421, 1345]);
  // with the hand-written rules only, WebAssembly executes up to 1.6 percent fewer instructions
  const hand = PROGS.map((n) => 100 * (Wj[n].wasm.executed / Wj[n]['wasm-hand'].executed - 1));
  assert.equal(Math.max(...hand).toFixed(1), '1.6');
  // local traffic: 33 to 40 percent of what the selector writes; sieve's 381 of 1,007
  const traffic = PROGS.map((n) => { let l = 0, t = 0; for (const w of optimizeProgram(machines[n].blocks, { cost: E.WASM }).w.values()) { const sb = WA.selectBlock(w); t += sb.instrs; l += (JSON.stringify(sb.body).match(/"local\.(get|set)/g) || []).length; } return [l, t]; });
  assert.deepEqual(traffic[0], [381, 1007]);
  const shares = traffic.map(([l, t]) => 100 * l / t);
  assert.equal(Math.floor(Math.min(...shares)), 33); assert.equal(Math.round(Math.max(...shares)), 40);
}
// the St layout the selectors assume is the one clang gives the runtime's struct
{
  const src = '#include <stddef.h>\n#include <stdint.h>\ntypedef struct { uint8_t A, B, C, D, E, H, L, FZ, FN, FH, FC, IME, EIP, MODE, HBUG, IE, IF; uint16_t SP, PC; } St;\n' +
    `int o[] = { ${Object.keys(RV.OFF).map((n) => `offsetof(St, ${n})`).join(', ')} };\n`;
  const asm = execFileSync('clang', ['--target=riscv32-unknown-elf', '-march=rv32im', '-O2', '-S', '-x', 'c', '-', '-o', '-'], { input: src, encoding: 'utf8' });
  const words = [...asm.matchAll(/\.word\s+(\d+)/g)].map((m) => +m[1]);
  assert.deepEqual(words, Object.values(RV.OFF));
}
console.log('chapter 5: all numbers hold');
