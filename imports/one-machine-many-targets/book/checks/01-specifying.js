'use strict';
// checks/01-specifying.js: the numbers Chapter 1 states, asserted against the code that produces them. The
// acceptance totals come from checks/out/sem-core.json, written by checks/sem-core.js (22 minutes on two cores);
// everything else is recomputed here.
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');
const F = require('../lib/sem/fold.js');
const root = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const T = (id) => P.templates.get(id);
const W = P.machine.locations;

// 1.1
assert.equal(Object.keys(W).length, 19);
assert.equal(P.machine.bus.reduce((n, r) => n + r.hi - r.lo + 1, 0), 65536);
assert.deepEqual(P.machine.regionAt(0xff44), P.machine.bus.find((r) => r.name === 'io'));
const romx = P.machine.bus.find((r) => r.name === 'romx');
assert.equal(romx.lo, 0x4000); assert.equal(romx.hi - romx.lo + 1, 16 * 1024);
assert.equal(P.machine.regionAt(0x2000).write, 'remap');

// 1.2
assert.equal(src('lib/sm83/independent.js').split('\n').length - 1, 182);
{
  const st = Object.fromEntries(Object.keys(W).map((k) => [k, 0]));
  Object.assign(st, { B: 0x0f, FC: 1 });
  const env = { st, tmp: {}, imm: [0x04], pc0: 0, cyc: 1 };
  S.execStmts(T('op:04').body, env, { read: () => 0, write: () => {} });
  assert.deepEqual([env.tmp.v, env.tmp.r, st.B, st.FZ, st.FN, st.FH, st.FC], [0x0f, 0x10, 0x10, 0, 0, 1, 1]);
}
assert.throws(() => { const b = S.builder(P.machine); b.set('A', b.loc('SP')); }, /set A: width 16, location 8/);
assert.equal(S.showTemplate(T('op:04')).split('\n').length, 8);

// 1.3
const all = [...P.templates.values()];
assert.equal(all.filter((t) => t.id.startsWith('op')).length, 255);
assert.equal(all.filter((t) => t.id.startsWith('cb')).length, 256);
assert.equal(all.filter((t) => t.mnemonic.startsWith('illegal')).length, 11);
assert.equal(all.filter((t) => /^LD [A-L\[]/.test(t.mnemonic) && /^op:[4-7]/.test(t.id)).length, 63);
assert.equal(all.filter((t) => /^op:[89AB]/.test(t.id)).length, 64);
{
  const bound = F.bindOperands(T('op:E0'), [0xe0, 0x40]);
  const store = bound.body.find((s) => s.s === 'store');
  assert.equal(store.a.k, 'const'); assert.equal(store.a.v, 0xff40);
  assert.deepEqual(S.effectOf(P.machine, store.a.v, 'write'), { region: 'io', cls: 'device' });
  assert.equal(bound.body.filter((s) => s.s === 'ifetch').length, 1);
}
const cycles = (t) => [...new Set(S.timing(t).map((p) => p.cycles))].sort((a, b) => b - a);
const conditional = all.filter((t) => cycles(t).length > 1);
assert.equal(conditional.length, 16);
assert.ok(conditional.every((t) => /^(JR|JP|CALL|RET) (N?Z|N?C),?/.test(t.mnemonic)));
for (const t of all.filter((x) => x.id.startsWith('cb'))) {
  const z = parseInt(t.id.slice(3), 16) & 7, c = cycles(t)[0];
  if (z === 6) assert.ok(c === 3 || c === 4, t.id); else assert.equal(c, 2, t.id);
}

// 1.4
assert.deepEqual(cycles(T('op:C4')), [6, 3]);
{
  const taken = S.timing(T('op:C4')).find((p) => p.choice === 'T');
  assert.deepEqual(taken.events.map((e) => `${e.cycle}${e.kind[0]}`), ['0i', '1i', '2i', '3t', '4s', '5s']);
}

// 1.6
assert.equal(src('lib/sem/core.js').split('\n').findIndex((l) => l.startsWith('function execStmts')) >= 0, true);
{
  const lines = src('lib/sem/core.js').split('\n'), i = lines.findIndex((l) => l.startsWith('function execStmts'));
  const j = lines.findIndex((l, k) => k > i && l === '}');
  assert.equal(j - i + 1, 14);
}

// 1.7: inputs
const bits = (t) => { const rs = S.readSet(t); return rs.locs.reduce((n, l) => n + W[l], 0) + rs.imms.filter((i) => i >= t.fetch.length).length * 8 + rs.maxLoads * 8; };
assert.equal(bits(T('op:04')), 8);
assert.deepEqual(S.readSet(T('op:C4')).locs, ['FZ', 'PC', 'SP']); assert.equal(bits(T('op:C4')), 49);
assert.equal(bits(T('op:27')), 11);
assert.equal(all.filter((t) => bits(t) === 8).length, 289);
assert.equal(Math.max(...all.map(bits)), 49);
assert.equal(all.filter((t) => bits(t) <= 25).length, 472);
assert.equal(all.filter((t) => bits(t) > 25).length, 39);
// 1.7: the acceptance run
{
  const { summary, results } = JSON.parse(src('checks/out/sem-core.json'));
  assert.equal(summary.options.limit, 25); assert.equal(summary.options.sample, 1000000); assert.equal(summary.options.random, 4096);
  assert.equal(summary.exhaustive, 472); assert.equal(summary.sampled, 39);
  assert.equal(results.filter((r) => r.method === 'exhaustive').reduce((n, r) => n + r.cases, 0), 1181175058);
  assert.equal(summary.randomCases, 2093056);
  assert.equal(summary.mismatches, 0); assert.equal(summary.twinMismatches, 0);
  assert.equal(summary.seconds, 1319);
  assert.equal(results.find((r) => r.id === 'op:27').cases, 2048);
}
// 1.7: the planted bug: the acceptance harness on DAA with a reference whose low-digit correction is removed
{
  const os = require('os'), { execFileSync } = require('child_process');
  const refSrc = src('lib/sm83/independent.js');
  const mutated = refSrc.replace('if (s.FH) a = (a - 0x06) & 0xff;', '/* planted: the low-digit correction is gone */');
  assert.notEqual(mutated, refSrc);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planted-')), file = path.join(dir, 'reference.js');
  fs.writeFileSync(file, mutated);
  let out = '';
  try { execFileSync('node', [path.join(root, 'checks/sem-core.js'), '--only', 'op:27', '--workers', '1'], { env: { ...process.env, SEM_REF: file }, encoding: 'utf8', stdio: 'pipe' }); }
  catch (e) { out = e.stdout; } // it must fail
  const summary = JSON.parse(out.slice(0, out.indexOf('\nMISMATCH')));
  assert.equal(summary.cases + summary.randomCases, 6144);
  assert.equal(summary.mismatches, 1536);
}
// 1.7: the sketch's numbers in the Try it (seed 1, 512 cases)
{
  const Module = require('module'), orig = Module._resolveFilename;
  const alias = { 'book:sem': 'lib/sem/core.js', 'book:sm83': 'lib/sm83/spec.js', 'book:sm83/independent': 'lib/sm83/independent.js' };
  Module._resolveFilename = function (r, ...a) { if (alias[r]) r = path.join(root, alias[r]); return orig.call(this, r, ...a); };
  const sk = require('../sketches/01-specifying/check.js');
  Module._resolveFilename = orig;
  const count = (drop) => { let out = null; const ctx = new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 1 }) : k === 'fillText' ? (s) => { const m = /^(\d+) of 512$/.exec(s); if (m) out = +m[1]; } : () => {}), set: () => true });
    sk.draw(ctx, { w: 640, h: 400, t: 0, params: { map: 'one-byte', op: 0x27, drop, cases: 512, seed: 1 }, theme: {} }); return out; };
  assert.equal(count(-1), 0); assert.equal(count(5), 261); assert.equal(count(6), 248);
  assert.ok(S.showStmts([T('op:27').body[5]], '')[0] === 'FZ := (A == 0)');
  assert.ok(S.showStmts([T('op:27').body[6]], '')[0] === 'FH := 0');
}
console.log('chapter 1: all numbers hold');

// 1.6: the second oracle, from checks/out/sst-sm83.json (written by checks/sst-sm83.js over the vectors)
{
  const sst = JSON.parse(src('checks/out/sst-sm83.json')).summary;
  assert.equal(sst.opcodes, 500); assert.equal(sst.tests, 500000);
  assert.equal(sst.opcodesAllAgree, 498); assert.equal(sst.agree, 498000);
  assert.deepEqual(sst.failing.map((f) => f.mnemonic).sort(), ['HALT', 'STOP']);
  for (const f of sst.failing) { assert.equal(f.agree, 0); assert.ok(f.first.diffs.some((d) => d.startsWith('cycles 3 != 1'))); }
  assert.ok(sst.failing.find((f) => f.mnemonic === 'STOP').first.diffs.some((d) => /^pc \d+ != \d+/.test(d)));
}

// the DAA listing in 1.7 is the printer's
{
  const md = src('chapters/01-specifying.md');
  const blocks = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
  assert.ok(blocks.includes(S.showTemplate(T('op:27'))));
  assert.equal(T('op:27').body.length, 8);
  assert.equal(S.showStmts([T('op:27').body[5]], '')[0], 'FZ := (A == 0)');
  assert.equal(S.showStmts([T('op:27').body[6]], '')[0], 'FH := 0');
  // sixteen INC and DEC on 8-bit operands
  assert.equal(all.filter((t) => /^(INC|DEC) ([A-L]|\[HL\])$/.test(t.mnemonic)).length, 16);
}
