'use strict';
// checks/11-backend.js: the numbers Chapter 11 states. The machine-instruction counts of run come from
// checks/out/hir-llvm.json (tools/hir/llvm-passes.js static crc), the instruction mixes and the runs of every engine
// from checks/out/hir.json (tools/hir/measure.js, which checks each run against the machine), the backend's
// ablation from checks/out/hir-ablate.json (tools/hir/ablate.js), and the games from checks/out/hir-hosted.json
// (tools/hir/hosted.js, which checks every frame against the full machine).
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/11-backend.md'), 'utf8');
const J = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'out', f), 'utf8'));
const H = J('hir.json'), A = J('hir-ablate.json'), L = J('hir-llvm.json'), G = J('hir-hosted.json');
const ISA = require('../lib/hir/rv32/isa.js');
const FREQ = require('../lib/hir/rv32/freq.js');
const squeeze = (s) => s.replace(/ +/g, ' ');
const has = (s) => assert.ok(squeeze(md).includes(squeeze(s)), `the chapter should say: ${s}`);
const f2 = (x) => x.toFixed(2);
const n = (x) => x.toLocaleString('en-US');
const pct = (a, b) => Math.round(100 * (a / b - 1));

// 11.1: run's machine instructions, step by step
{
  const m = L.ours.mir;
  has(`selection makes ${n(m.selected)} machine instructions, \`dead\` leaves ${n(m.live)}, allocation makes ${n(m.allocated)} of them, and \`thread\` leaves ${n(m.final)} in ${n(m.blocks)} blocks`);
}
// 11.6: the registers the allocator gives, and those it keeps
assert.equal(ISA.CALLER.length + ISA.ARGS.length + ISA.CALLEE.length, 24); has('The allocator has 24 registers to give');
assert.deepEqual(ISA.SCRATCH, [29, 30, 31]); assert.equal(ISA.CALLEE.length, 12);
// 11.2: the jump-table rule
has('at least four keys and its range is at most 8,192 and at most 64 times the number of keys');
// 11.5: the estimate's numbers, from freq.js itself
{
  const p = (insts) => FREQ.probabilities({ insts }, null);
  const two = (cc, hint) => [{ op: 'bcc', cc, target: 'T', hint }, { op: 'j', target: 'F' }];
  assert.equal(p(two('bltu', 'likely'))[0][1], 15 / 16); assert.equal(p(two('bltu', 'unlikely'))[0][1], 1 / 16);
  assert.equal(p(two('beq'))[0][1], 3 / 8); assert.equal(p(two('bne'))[0][1], 5 / 8); assert.equal(p(two('bltu'))[0][1], 1 / 2);
  has('by the hint when the Host IR gave one, 15/16 and 1/16'); has('`beq` taken 3/8 of the time and `bne` 5/8');
}
// 11.9: the two instruction mixes
const cols = ['total', 'mv', 'li', 'spillLoad', 'spillStore', 'load', 'store', 'alu', 'branch', 'jump'];
const mixRow = (label, mx) => `| ${label} | ${cols.map((c) => f2(mx[c])).join(' | ')} |`;
for (const [e, p] of [['static', 'crc'], ['templates', 'sieve']]) {
  const r = H[e][p];
  has(mixRow('clang, raw module', r.clang.mix)); has(mixRow('clang, `O2` output', r.opt.clang.mix)); has(mixRow('the book\'s, `O2` output', r.opt.mix));
}
{
  const c = H.static.crc;
  assert.ok(c.opt.mix.branch > c.opt.clang.mix.branch);
  assert.ok(c.opt.mix.mv < c.opt.clang.mix.mv && c.opt.mix.alu < c.opt.clang.mix.alu);
  const st = (x) => x.spillLoad + x.spillStore;
  assert.ok(Math.abs(st(c.opt.mix) - st(c.opt.clang.mix)) < 0.05);
  const t = H.templates.sieve.opt;
  has(`The book's retires ${f2(t.clang.mix.alu - t.mix.alu)} fewer ALU instructions per M-cycle`);
  assert.ok(t.mix.li - t.clang.mix.li > (t.clang.mix.alu - t.mix.alu) / 2);
  assert.ok(t.clang.mix.spillStore > t.mix.spillStore && t.clang.mix.jump > t.mix.jump && t.mix.spillLoad > t.clang.mix.spillLoad);
}
// LLVM's machine code for the same function
assert.equal(L.llvm.isel.insts, 1179); assert.equal(L.llvm.isel.phis, 466); assert.equal(L.llvm.isel.copies, 34);
assert.equal(L.llvm.rewritten.spillLoads + L.llvm.rewritten.spillStores, 0);
has(`Its instruction selection makes 1,179 machine instructions, 466 of them phis and 34 copies, and after its allocator has coalesced the phis away, ${L.llvm.rewritten.insts} remain, with no load or store of a stack slot`);
// 11.10: the backend's ablation
const RUNS = ['static/crc', 'templates/sieve', 'blocks/banks'];
const LABEL = {
  all: 'all of it', 'no fusion': 'no compare fused into its branch', 'no clean-up': 'no clean-up before and after allocation',
  'no holes': 'intervals without holes', 'no coalescing': 'no coalescing', 'no saves around calls': 'no caller-saved registers across calls',
  'no rematerialization': 'no rematerialization', 'weights by loop depth alone': 'weights by loop depth alone',
  'a flat floor under weights': 'a quarter of the loop under every block', 'no taking from cheap holders': 'no taking registers from cheap holders',
  'every call clobbers': 'every call clobbers every caller-saved register', 'no shrink-wrapping': 'no shrink-wrapping',
  "blocks in selection's order": "blocks in selection's order",
};
for (const [k, label] of Object.entries(LABEL)) has(`| ${label} | ${RUNS.map((r) => f2(A.backend[r][k].per)).join(' | ')} |`);
{
  const b = (r, k) => A.backend[r][k], all = (r) => b(r, 'all').per;
  const holes = b('static/crc', 'no holes').per / all('static/crc');
  assert.ok(holes > 6 && holes < 7); has('without them `crc` costs more than six times as much');
  for (const r of ['static/crc', 'blocks/banks']) assert.ok(b('templates/sieve', 'no coalescing').per / all('templates/sieve') > b(r, 'no coalescing').per / all(r));
  const fus = RUNS.map((r) => pct(b(r, 'no fusion').per, all(r)));
  has(`Fusing comparisons into branches is worth ${Math.min(...fus)} to ${Math.max(...fus)} percent everywhere`);
  const fq = RUNS.map((r) => pct(b(r, 'weights by loop depth alone').per, all(r)));
  has(`The frequencies are worth ${Math.min(...fq)} to ${Math.max(...fq)} percent`);
  assert.equal(pct(b('blocks/banks', 'no taking from cheap holders').per, all('blocks/banks')), 24); has('is worth a quarter on the blocks engine');
  for (const r of RUNS) assert.ok(Math.abs(b(r, 'no rematerialization').per - all(r)) < 0.015);
  has(`though without it ${RUNS.map((r) => b(r, 'no rematerialization').spills - b(r, 'all').spills).join(', ').replace(/, (\d+)$/, ' and $1')} more values go to stack slots`);
  for (const r of RUNS) assert.equal(b(r, 'no saves around calls').per, all(r));
  for (const r of RUNS) assert.ok(b(r, 'every call clobbers').per - all(r) < 0.05);
}
// 11.10: the same O2 output, two backends, and a profile
{
  const all = ['sieve', 'crc', 'banks', 'smc', 'cold', 'disc'], three = ['sieve', 'crc', 'banks'];
  const eng = (e) => (e === 'static' ? 'direct jumps' : e);
  const row = (e, who, progs, get) => `| ${eng(e)} | ${who} | ${all.map((p) => (progs.includes(p) ? f2(get(H[e][p])) : '')).join(' | ')} |`;
  for (const [e, progs] of [['templates', all], ['blocks', three], ['static', all]]) {
    has(row(e, 'clang', progs, (r) => r.opt.clang.per)); has(row(e, 'the book\'s', progs, (r) => r.opt.per));
    has(row(e, 'the book\'s, with a profile', progs, (r) => r.opt.profiled.per));
  }
  const ratios = [], prof = [];
  for (const e of ['templates', 'blocks', 'static']) for (const p of Object.keys(H[e])) {
    ratios.push([e, p, H[e][p].opt.per / H[e][p].opt.clang.per]);
    prof.push(H[e][p].opt.profiled.per / H[e][p].opt.clang.per);
  }
  const lo = f2(Math.min(...ratios.map((x) => x[2]))), hi = f2(Math.max(...ratios.map((x) => x[2])));
  const plo = f2(Math.min(...prof)), phi = f2(Math.max(...prof));
  has(`the book's backend retires ${lo} to ${hi} times clang's instructions, and with a profile ${plo} to ${phi} times`);
  has(`On the same IR, the book's backend retires ${lo} to ${hi} times clang's instructions, and ${plo} to ${phi} times with a profile`);
  for (const [e, p, x] of ratios) if (e !== 'static' && p !== 'smc') assert.ok(Math.abs(x - 1) <= 0.05, `${e} ${p}`);
  const st = Object.fromEntries(ratios.filter(([e]) => e === 'static').map(([, p, x]) => [p, x]));
  assert.ok(st.crc < 1 && st.banks < 1); has('the book\'s is ahead on `crc` and `banks` of the direct jumps');
  for (const p of ['sieve', 'smc', 'cold', 'disc']) assert.ok(st[p] > 1, p);
}
// 11.11: the games, frame for frame
{
  const pc = (x) => `${(100 * x).toFixed(1)}%`;
  for (const g of ['snake', 'breakout']) {
    const r = G[g];
    assert.equal(r.O2.frames, 600); assert.equal(r.none.awake, r.O2.awake);
    has(`| ${g} | ${pc(r.O2.awake)} | ${f2(r.none.perAwake)} | ${f2(r.O2.perAwake)} | ${f2(r.O2.per)} |`);
  }
  has('plays each of the book\'s games for 600 frames');
}
console.log('checks/11-backend.js: ok');
