'use strict';
// checks/10-passes.js: the listings and numbers Chapter 10 states. The promotion example is run here; the pass trace
// of LLVM and of the book's pipeline comes from checks/out/hir-llvm.json (tools/hir/llvm-passes.js static crc), the
// ablation from checks/out/hir-ablate.json (tools/hir/ablate.js), and every engine's runs from checks/out/hir.json
// (tools/hir/measure.js), which checks each run against the machine as it makes it.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/10-passes.md'), 'utf8');
const J = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'out', f), 'utf8'));
const H = J('hir.json'), A = J('hir-ablate.json'), L = J('hir-llvm.json');
const IR = require('../lib/hir/ir.js'), TX = require('../lib/hir/text.js'), P = require('../lib/hir/passes.js');
const { evaluator } = require('../lib/hir/eval.js');
const { OFF } = require('../lib/hir/runtime.js');
const M = require('../tools/hir/measure.js');
const squeeze = (s) => s.replace(/ +/g, ' ');
const has = (s) => assert.ok(squeeze(md).includes(squeeze(s)), `the chapter should say: ${s}`);
const f2 = (x) => x.toFixed(2);
const fence = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
assert.equal(fence.length, 3);

// 10.1: the pipeline as the chapter lists it
assert.equal(squeeze(fence[0].replace(/\n/g, " ")), `O2 = ${P.O2.join(" ")}`);
// the trace of run, LLVM's rows and the book's
{
  const nth = (rows, pass, k = 0) => rows.filter((r) => r.pass === pass)[k];
  const row = (who, after, c) => `| ${who} | ${after} | ${c.insts} | ${c.load} | ${c.store} | ${c.call} | ${c.phi} |`;
  const lp = L.llvm.passes, op = L.ours.rows;
  assert.equal(L.engine, 'static'); assert.equal(L.program, 'crc'); assert.equal(L.fn, 'run'); assert.equal(L.from, 'raw');
  has(row('LLVM', 'SROA', nth(lp, 'SROAPass').count));
  has(row('LLVM', 'the first InstCombine', nth(lp, 'InstCombinePass').count));
  has(row('LLVM', 'the inliner', nth(lp, 'InlinerPass').count));
  has(row('LLVM', 'GVN', nth(lp, 'GVNPass').count));
  has(row('LLVM', 'the last pass', lp[lp.length - 1].count));
  has(row('the book\'s', 'nothing', nth(op, 'start').count));
  has(row('the book\'s', '`ssa`', nth(op, 'ssa').count));
  has(row('the book\'s', '`inline`', nth(op, 'inline').count));
  has(row('the book\'s', '`promote`', nth(op, 'promote').count));
  has(row('the book\'s', 'the second `ssa`', nth(op, 'ssa', 1).count));
  has(row('the book\'s', 'the last pass', op[op.length - 1].count));
  const gvn = lp.indexOf(nth(lp, 'GVNPass'));
  assert.equal(lp[gvn - 1].count.load - lp[gvn].count.load, 42); has('so that 42 loads disappear');
  const inl = nth(op, 'inline').count, last = op[op.length - 1].count, n = (x) => x.toLocaleString('en-US');
  has(`loads fall from ${n(inl.load)} to ${n(last.load)} and stores from ${n(inl.store)} to ${n(last.store)}`);
  has(`the row after inlining holds ${n(inl.insts)} instructions and ${inl.call} calls`);
  const lastL = lp[lp.length - 1].count;
  has(`LLVM's IR ends with ${lastL.insts} instructions, ${lastL.phi} of them phis`);
  has(`\`llc\` leaves ${L.llvm.rewritten.insts} machine instructions in \`run\``);
  has(`raise \`run\` from ${n(nth(op, 'ssa').count.insts)} instructions to ${n(inl.insts)}, which the passes after it bring down to ${n(last.insts)}`);
}
// 10.2: the largest function after O2
{
  const [rom] = M.PROGRAMS.cold, m = P.optimize(M.ENGINES.static.make(rom), P.O2).m;
  const n = m.funcs.find((f) => f.name === 'run').blocks.length;
  has(`\`run\` of the direct-jump engine on \`cold\` has ${n.toLocaleString('en-US')} blocks after \`O2\``);
}
// 10.3
has('at most 80 instructions');
// 10.7: the example, before and after, and what the evaluator counts
{
  const m = TX.parse(fence[1]), o = P.optimize(m, P.O2).m;
  assert.equal(TX.print(o).replace(/\n$/, ''), fence[2]);
  IR.verify(o, { ssa: true });
  const E0 = evaluator(m), E1 = evaluator(o);
  assert.equal(E0.call('count', [300]), 44); assert.equal(E1.call('count', [300]), 44);
  has(`For 300 trips the evaluator counts ${E0.steps.toLocaleString('en-US')} steps before and ${E1.steps.toLocaleString('en-US')} after`);
}
// the fields promotion makes variables in run, for the direct jumps on crc
{
  const [rom] = M.PROGRAMS.crc, m = P.optimize(M.ENGINES.static.make(rom), P.O2.slice(0, P.O2.indexOf('promote'))).m;
  P.PASSES.promote(m);
  const name = Object.fromEntries(Object.entries(OFF).map(([k, v]) => [v, k]));
  const fields = m.funcs.find((f) => f.name === 'run').locals.filter((l) => l.startsWith('p_')).map((l) => {
    const [, g, off] = l.match(/^p_(\w+?)_(\d+)_\d+$/);
    return g === 'st' ? name[+off] : g;
  }).sort();
  assert.deepEqual(fields, ['A', 'B', 'C', 'D', 'E', 'EIP', 'FC', 'FH', 'FN', 'FZ', 'H', 'HBUG', 'IE', 'IF', 'IME', 'IMM', 'IMM', 'IMM', 'L', 'MODE', 'PC', 'SP', 'T', 'bank', 'horizon']);
  has('it promotes 25 fields: the seven 8-bit registers, SP and PC, the four flags, the six fields of interrupt and halt state, the three bytes of `IMM`');
}
has(`clang's \`crc\` drops from ${f2(H.static.crc.clang.per)} instructions per M-cycle to ${f2(H.static.crc.opt.clang.per)}, below the ${f2(H.static.crc.bookC.per)} of the C that Chapter 7 wrote by hand`);
assert.ok(H.static.crc.opt.clang.per < H.static.crc.bookC.per);
// 10.7's warning: smc, cold and disc pay for promotion on the direct jumps
for (const p of ['smc', 'cold', 'disc']) assert.ok(H.static[p].opt.noPromote < H.static[p].opt.per, p);
has(`\`smc\` retires ${f2(H.static.smc.opt.per)} instructions per M-cycle with it and ${f2(H.static.smc.opt.noPromote)} without, \`cold\` ${f2(H.static.cold.opt.per)} and ${f2(H.static.cold.opt.noPromote)}, \`disc\` ${f2(H.static.disc.opt.per)} and ${f2(H.static.disc.opt.noPromote)}`);
// 10.6: dse's stores in the templates' run
assert.equal(H.templates.sieve.opt.stats.dse, 0); assert.equal(H.blocks.sieve.opt.stats.dse, 10);
has('It removes no store from the templates\' `run` and ten from the blocks engine\'s functions');
// 10.10: the ablation table
const RUNS = ['static/crc', 'templates/sieve', 'blocks/banks'];
{
  const label = (k) => k.replace(/^O2 without (\w+)$/, '`O2` without `$1`').replace(/^(O1|O2)$/, '`$1`').replace(/^ssa$/, '`ssa`');
  for (const k of Object.keys(A.passes[RUNS[0]])) has(`| ${label(k)} | ${RUNS.map((r) => f2(A.passes[r][k].per)).join(' | ')} |`);
  const o2 = (r) => A.passes[r].O2.per, wo = (r, p) => A.passes[r][`O2 without ${p}`].per;
  has(`without it \`crc\` costs ${f2(wo('static/crc', 'promote'))} instead of ${f2(o2('static/crc'))}`);
  // inlining is worth the most on every engine; devirt next on the templates
  for (const r of RUNS) for (const p of ['devirt', 'fold', 'gvn', 'dce', 'cfg', 'promote', 'licm', 'splitbr', 'dse', 'cases']) assert.ok(wo(r, 'inline') > wo(r, p), `${r} ${p}`);
  for (const p of ['fold', 'gvn', 'dce', 'cfg', 'promote', 'licm', 'splitbr', 'dse', 'cases']) assert.ok(wo('templates/sieve', 'devirt') > wo('templates/sieve', p));
  has(`\`sieve\` costs ${f2(wo('templates/sieve', 'devirt'))} instead of ${f2(o2('templates/sieve'))}`);
  assert.equal(Math.round(100 * (wo('templates/sieve', 'cases') / o2('templates/sieve') - 1)), 16); has('The case pass is worth 16 percent there');
  for (const r of ['static/crc', 'blocks/banks']) assert.equal(wo(r, 'cases'), o2(r));
  for (const r of RUNS) assert.equal(wo(r, 'dse'), o2(r)); has('Dead stores change nothing on these three runs');
  assert.ok(wo('static/crc', 'devirt') < o2('static/crc')); has(`${f2(o2('static/crc'))} against ${f2(wo('static/crc', 'devirt'))}`);
  // branch splitting and code motion
  const pct = ['licm', 'splitbr'].flatMap((p) => RUNS.map((r) => 100 * (wo(r, p) / o2(r) - 1)));
  assert.equal(Math.round(Math.min(...pct)), 6); assert.equal(Math.round(Math.max(...pct)), 25);
}
// smc with and without devirtualization
has(`without devirtualization the direct jumps retire ${f2(H.static.smc.opt.noDevirt)} instructions per M-cycle there, with it ${f2(H.static.smc.opt.per)}, against clang's ${f2(H.static.smc.clang.per)}`);
// 10.10: O2 against clang over the fifteen runs, with and without a profile
{
  const all = ['sieve', 'crc', 'banks', 'smc', 'cold', 'disc'], three = ['sieve', 'crc', 'banks'];
  const eng = (e) => (e === 'static' ? 'direct jumps' : e);
  const row = (e, who, progs, get) => `| ${eng(e)} | ${who} | ${all.map((p) => (progs.includes(p) ? f2(get(H[e][p])) : '')).join(' | ')} |`;
  for (const [e, progs] of [['templates', all], ['blocks', three], ['static', all]]) {
    has(row(e, 'clang', progs, (r) => r.clang.per)); has(row(e, 'the book\'s, `O2`', progs, (r) => r.opt.per));
    has(row(e, 'the book\'s, `O2` and a profile', progs, (r) => r.opt.profiled.per));
  }
  const ratios = [], prof = [];
  for (const e of ['templates', 'blocks', 'static']) for (const p of Object.keys(H[e])) {
    ratios.push([e, p, H[e][p].opt.per / H[e][p].clang.per]);
    prof.push(H[e][p].opt.profiled.per / H[e][p].clang.per);
  }
  assert.equal(ratios.length, 15);
  const lo = f2(Math.min(...ratios.map((x) => x[2]))), hi = f2(Math.max(...ratios.map((x) => x[2])));
  has(`retires from ${lo} to ${hi} times the instructions clang retires on the same raw module, fewer on fourteen of fifteen`);
  assert.equal(ratios.filter((x) => x[2] < 1).length, 14);
  const geo = Math.exp(ratios.reduce((a, x) => a + Math.log(x[2]), 0) / 15);
  has(`the geometric mean is ${f2(geo)}`);
  assert.ok(prof.every((x) => x < 1)); has(`the backend makes it ${f2(Math.min(...prof))} to ${f2(Math.max(...prof))} times, fewer on all fifteen`);
  const t = ratios.filter(([e]) => e === 'templates').map((x) => x[2]);
  has(`On the templates the book's compiler retires ${f2(Math.min(...t))} to ${f2(Math.max(...t))} of clang's instructions`);
  assert.equal(ratios.filter(([e, , x]) => e === 'static' && x < 1).length, 5); has('ahead on five of six programs');
  assert.ok(ratios.find(([e, p]) => e === 'static' && p === 'cold')[2] > 1);
  const b = ratios.filter(([e]) => e === 'blocks').map((x) => x[2]);
  assert.ok(Math.min(...b) > Math.max(...t) && Math.min(...b) > Math.min(...ratios.filter(([e]) => e === 'static').map((x) => x[2])));
  has(`- With \`O2\`, the book's compiler retires ${lo} to ${hi} times clang's instructions over fifteen runs, fewer on fourteen; with a profile, fewer on all fifteen.`);
}
console.log('checks/10-passes.js: ok');
