'use strict';
// checks/09-host-ir.js: the listings and numbers Chapter 9 states. Module sizes, the listings, the framework's
// projection and one evaluator run are computed here; the runs of every engine on every program, by the evaluator and
// through clang, come from checks/out/hir.json (tools/hir/measure.js), whose agreement with the machine that tool
// asserts on every run.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/09-host-ir.md'), 'utf8');
const H = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'hir.json'), 'utf8'));
const IR = require('../lib/hir/ir.js'), TX = require('../lib/hir/text.js'), EN = require('../lib/hir/engines.js');
const RT = require('../lib/hir/runtime.js'), FWH = require('../lib/hir/fw.js');
const { evaluator } = require('../lib/hir/eval.js');
const P = require('../lib/sm83/spec.js');
const D = require('../lib/static/discover.js'), STA = require('../tools/host/static.js');
const { bench } = require('../lib/gb/bench.js');
const squeeze = (s) => s.replace(/ +/g, ' ');
const has = (s) => assert.ok(squeeze(md).includes(squeeze(s)), `the chapter should say: ${s}`);
const count = (f) => f.blocks.reduce((a, b) => a + b.insts.length + 1, 0);
const fence = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
assert.equal(fence.length, 2);

// 9.2: rd's listing is the runtime's text; its instructions; the text round-trips
const rtSrc = fs.readFileSync(path.join(root, 'lib/hir/runtime.js'), 'utf8');
assert.ok(rtSrc.includes(fence[0]), 'rd listing not in lib/hir/runtime.js');
const rom = bench.sieve.rom;
const rt = TX.parse(RT.runtimeText(rom));
assert.equal(count(rt.funcs.find((f) => f.name === 'rd')), 31); has('three statements of the C become 31 instructions');
// 9.4: the runtime's five functions and their size; sync_at is noinline
assert.deepEqual(rt.funcs.map((f) => f.name), ['sync_at', 'is_device', 'rd', 'wr', 'boot']);
assert.equal(rt.funcs.reduce((a, f) => a + count(f), 0), 116); has('116 instructions in all');
assert.ok(rt.funcs[0].noinline);
// 9.4: INC A as the templates engine has it; 511 templates
const tm = EN.templates(rom);
assert.equal(TX.printFunc(tm.funcs.find((f) => f.name === 'op_3C')).replace(/\n$/, ''), fence[1]);
assert.equal(P.templates.size, 511); has('511 of them');
// 9.4: the direct-jump module for sieve
const sm = EN.statics(rom, STA.blocksOf(rom, D.discover(rom, { values: true })));
IR.verify(sm);
const run = sm.funcs.find((f) => f.name === 'run');
assert.equal(sm.funcs.length, 520); assert.equal(sm.funcs.reduce((a, f) => a + count(f), 0), 18166);
assert.equal(run.blocks.length, 170); assert.equal(count(run), 3143);
has('a module of 520 functions and 18,166 instructions, in which `run` alone has 170 blocks and 3,143 instructions');
const text = TX.print(sm);
assert.equal(TX.print(TX.parse(text)), text);
// the evaluator on it, as tools/hir/measure.js ran it; and a program that breaks a region's promise traps
const E = evaluator(sm);
assert.equal(E.call('run'), H.static.sieve.mcycles);
assert.equal(E.steps, H.static.sieve.eval.steps);
{
  const bad = TX.parse('global A ram u8[4]\nglobal B state u8[4]\nfunc run() -> 1 {\nb0:\n  %a = gaddr A\n  %v = load.u8 state %a + 0x1\n  ret %v\n}\n');
  assert.throws(() => evaluator(bad).call('run'), /not in region state/);
}
// 9.3
assert.equal(H.templates.crc.eval.steps, 31385019); has('31,385,019 of them on `crc`');
assert.equal(IR.fold('divu', 7, 0), 0xffffffff); assert.equal(IR.fold('remu', 7, 0), 7); assert.equal(IR.fold('shl', 1, 33), 2);
// 9.5: the table, from hir.json; every run there was checked against the machine
const f2 = (x) => x.toFixed(2);
const row = (engine, src, progs) => `| ${engine === 'static' ? 'direct jumps' : engine} | ${src} | ${['sieve', 'crc', 'banks', 'smc', 'cold', 'disc'].map((p) => (progs.includes(p) ? f2(H[engine][p][src === 'Host IR' ? 'clang' : 'bookC'].per) : '')).join(' | ')} |`;
const all = ['sieve', 'crc', 'banks', 'smc', 'cold', 'disc'], three = ['sieve', 'crc', 'banks'];
has(row('templates', 'C of Chapter 3', all)); has(row('templates', 'Host IR', all));
has(row('blocks', 'C of Chapter 3', three)); has(row('blocks', 'Host IR', three));
has(row('static', 'C of Chapter 7', all)); has(row('static', 'Host IR', all));
// the prose: up to 9 percent more for the templates, the blocks and the direct jumps' crc; 3 to 13 percent less for
// the direct jumps' other five programs
{
  const more = [...Object.values(H.templates), ...Object.values(H.blocks), H.static.crc].map((x) => x.clang.per / x.bookC.per);
  assert.ok(more.every((r) => r > 1)); assert.equal(Math.round(100 * (Math.max(...more) - 1)), 9);
  const less = ['sieve', 'banks', 'smc', 'cold', 'disc'].map((p) => 1 - H.static[p].clang.per / H.static[p].bookC.per);
  assert.ok(less.every((r) => r > 0));
  assert.equal(Math.round(100 * Math.min(...less)), 3); assert.equal(Math.round(100 * Math.max(...less)), 13);
  has('to up to 9 percent more than the C the chapters wrote for the templates, the blocks and the direct jumps\' `crc`, and to 3 to 13 percent less for the direct jumps\' other five programs');
}
// the hints: the rd listing carries one, and the C printer passes it on
assert.ok(fence[0].includes('br %d, sync, ram !unlikely'));
assert.ok(require('../lib/hir/c.js').toC(rt).includes('__builtin_expect('));

// 9.6: the book's backend, without passes: the table, the ratios, and where crc's instructions go; and with them
{
  const r = (engine, progs) => `| ${engine === 'static' ? 'direct jumps' : engine} | the book's | ${all.map((p) => (progs.includes(p) ? f2(H[engine][p].ours.per) : '')).join(' | ')} |`;
  const c = (engine, progs) => `| ${engine === 'static' ? 'direct jumps' : engine} | clang | ${all.map((p) => (progs.includes(p) ? f2(H[engine][p].clang.per) : '')).join(' | ')} |`;
  has(r('templates', all)); has(c('templates', all)); has(r('blocks', three)); has(c('blocks', three)); has(r('static', all)); has(c('static', all));
  const ratios = [], opt = [];
  for (const e of ['templates', 'blocks', 'static']) for (const p of Object.keys(H[e])) { ratios.push(H[e][p].ours.per / H[e][p].clang.per); opt.push(H[e][p].opt.per / H[e][p].clang.per); }
  assert.equal(ratios.length, 15);
  has(`it retires ${f2(Math.min(...ratios))} to ${f2(Math.max(...ratios))} times as many instructions as clang does on the same module`);
  has(`without optimization it retires ${f2(Math.min(...ratios))} to ${f2(Math.max(...ratios))} times clang's instructions`);
  has(`with them the book's compiler retires ${f2(Math.min(...opt))} to ${f2(Math.max(...opt))} times clang's instructions over the same fifteen runs`);
  const T = require('../tools/host/tiers.js'), HC = require('../lib/hir/c.js'), os = require('os');
  const { compile } = require('../lib/hir/rv32/index.js');
  const crom = bench.crc.rom, cm = EN.statics(crom, STA.blocksOf(crom, D.discover(crom, { values: true })));
  const mc = H.static.crc.mcycles, per = (n) => (n / mc).toFixed(2);
  const ro = T.run(compile(cm)), by = {};
  for (const row of ro.prof) by[row.name] = (by[row.name] || 0) + row.steps;
  has(`The book's spends ${per(by.run)} in \`run\` and ${per(by.probe + by.add_T)} more in \`probe\` and \`add_T\``);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c9-')), b = T.build(HC.toC(cm), dir, 'crc'), rc = T.run(b);
  const globals = Object.entries(b.funcs).filter(([n]) => !n.startsWith('.')).sort((x, y) => x[1] - y[1]);
  const fnOf = (n) => { const a = b.funcs[n]; let g = null; for (const [gn, ga] of globals) if (ga <= a) g = gn; return g; };
  const inRun = rc.prof.filter((row) => fnOf(row.name) === 'run').reduce((a, row) => a + row.steps, 0);
  assert.equal(inRun, rc.steps - 0 - rc.prof.filter((row) => fnOf(row.name) !== 'run').reduce((a, row) => a + row.steps, 0));
  assert.equal(per(inRun), per(rc.steps)); assert.equal(per(rc.steps), H.static.crc.clang.per.toFixed(2));
  has(`clang's image spends all of its ${per(rc.steps)} instructions per M-cycle in \`run\``);
}
// 9.7: the framework's projection of the sieve module
{
  const { ents, rels } = FWH.project(sm);
  assert.equal(ents.length, 19727); assert.equal(rels.length, 35822);
  has('an artifact with 19,727 entities and 35,822 relations');
  const a = FWH.artifact('sieve-static', sm);
  assert.equal(a.kind, 'book.hir');
}
const V = JSON.parse(fs.readFileSync(path.join(root, 'vendor/irwb/VENDOR.json'), 'utf8'));
assert.equal(V.branch, 'research/r5');
console.log('checks/09-host-ir.js: ok');
