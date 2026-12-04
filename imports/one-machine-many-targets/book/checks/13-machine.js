'use strict';
// checks/13-machine.js: the numbers Chapter 13 states. They come from checks/out/hir-machine.json
// (tools/hir/machine.js, which checks every run against the full machine at the end of each frame and stops at the
// first that differs), the other emulators' from checks/out/ppu-others.json (tools/ppu/others.js), and §11.11's
// templates engine from checks/out/hir-hosted.json (tools/hir/hosted.js).
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/13-machine.md'), 'utf8');
const J = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'out', f), 'utf8'));
const M = J('hir-machine.json'), O = J('ppu-others.json'), H = J('hir-hosted.json');
const squeeze = (s) => s.replace(/\s+/g, ' ');
const has = (s) => assert.ok(squeeze(md).includes(squeeze(s)), `the chapter should say: ${s}`);
const f2 = (x) => x.toFixed(2);
const n = (x) => Math.round(x).toLocaleString('en-US');
const kb = (b) => `${Math.round(b / 1000)} KB`;
const S = M.games.snake, B = M.games.breakout, both = [S, B];

// the runs: 600 frames of §11.11's script, trained on 400 frames of other keys
assert.equal(M.frames, 600);
assert.equal(O.frames, 600);
has(`trains on ${M.trainFrames} frames`);
has(`measures the ${M.frames} frames of §11.11's script`);

// 13.1: what discovery finds, and code in RAM
has(`${S.found.foundAlone} of ${S.found.executed} in \`snake\` and ${B.found.foundAlone} of ${B.found.executed} in \`breakout\``);
for (const g of both) assert.equal(g.found.foundAlone, g.found.executed);
assert.equal(S.found.ramPerFrame, 0);
has(`runs it there for ${B.found.ramPerFrame} M-cycles a frame`);
has(`\`snake\`'s ${S.found.blocks} blocks hold ${n(S.found.instrs)} instructions`);
has(`\`snake\`'s ${S.found.basic} blocks hold ${S.found.basicInstrs}, each instruction once`);
// the engines, per awake M-cycle, with the code each makes
assert.equal(S.hosted.templates.perAwake, H.snake.O2.perAwake);
assert.equal(B.hosted.templates.perAwake, H.breakout.O2.perAwake);
const ROWS = {
  templates: 'templates (§11.11)',
  blocks: 'blocks, found through a table',
  static: 'direct jumps, one function',
  regions: 'regions (§13.2)',
};
for (const [k, name] of Object.entries(ROWS))
  has(`| ${name} | ${f2(S.hosted[k].perAwake)} | ${f2(B.hosted[k].perAwake)} | ${kb(S.hosted[k].textBytes)} |`);
{
  const half = S.hosted.blocks.perAwake / S.hosted.templates.perAwake;
  assert.ok(half > 0.45 && half < 0.55, half);
  has("Blocks take half the templates' cost on `snake`");
  const seventh = 1 - S.hosted.static.perAwake / S.hosted.blocks.perAwake;
  assert.ok(seventh > 0.12 && seventh < 0.16, seventh);
  has('Direct jumps take another seventh');
  for (const g of both) assert.ok(g.hosted.static.perAwake < Math.min(g.hosted.blocks.perAwake, g.hosted.templates.perAwake));
  has(`${n(S.hosted.static.largest)} Host IR instructions after \`O2\` for \`snake\`'s ${S.found.blocks} blocks`);
}

// 13.2: regions
has(`\`snake\`'s ${S.found.basic} blocks make ${S.found.groups} groups`);
has(`the largest group's function has ${n(S.groups['32'].largestGroup)} Host IR instructions`);
for (const [k, name] of [['1', '1'], ['8', '8'], ['32', '32'], ['all', 'any number']])
  has(`| ${name} | ${f2(S.groups[k].perAwake)} | ${f2(B.groups[k].perAwake)} |`);
for (const g of both) {
  assert.ok(g.groups['1'].perAwake > g.hosted.blocks.perAwake);
  assert.equal(g.groups['32'].perAwake, g.hosted.regions.perAwake);
}
assert.ok(Math.abs(S.hosted.regions.perAwake / S.hosted.static.perAwake - 1) < 0.01);
has(`With 32, \`snake\` costs what the direct jumps cost, in ${kb(S.hosted.regions.textBytes)} of code instead of ${Math.round(S.hosted.static.textBytes / 1000)}`);
{
  const pct = (x) => Math.round(100 * (x / B.hosted.static.perAwake - 1));
  has(`groups of 32 blocks cost ${pct(B.groups['32'].perAwake)} percent more than its direct jumps, and groups of any size ${pct(B.groups.all.perAwake)} percent more`);
}

// 13.4: the devices
const MROWS = {
  faithful: 'as the full machine writes them',
  quiet: "STAT's line looked at only when a source is selected",
  lines: 'and the rest of a line in one step',
  all: 'and DMA from WRAM a word at a time',
};
for (const [k, name] of Object.entries(MROWS))
  has(`| ${name} | ${n(S.machine[k].perFrame)} | ${n(B.machine[k].perFrame)} |`);
{
  const r = both.map((g) => g.machine.faithful.parts.devices / (g.machine.faithful.parts.blocks + g.machine.faithful.parts.cpu));
  const WORD = { 3: 'three', 4: 'four', 5: 'five', 11: 'eleven', 12: 'twelve', 13: 'thirteen' };
  const span = `${WORD[Math.round(Math.min(...r))]} to ${WORD[Math.round(Math.max(...r))]}`;
  has(`the devices cost ${span} times what the CPU costs. Per frame`);
  has(`the devices cost ${span} times what the CPU costs; checking`);
  // each step lowers the devices' cost on both games, but DMA on snake, which starts none
  for (const g of both) {
    assert.ok(g.machine.quiet.perFrame < g.machine.faithful.perFrame);
    assert.ok(g.machine.lines.perFrame < g.machine.quiet.perFrame);
  }
  assert.ok(B.machine.all.perFrame < B.machine.lines.perFrame);
  has(`there the change costs ${S.machine.all.perFrame - S.machine.lines.perFrame} instructions a frame`);
}
has(`| the CPU's blocks | ${n(S.machine.all.parts.blocks)} | ${n(B.machine.all.parts.blocks)} |`);
has(`| the rest of the CPU: \`run\`, the fallback, dispatch | ${n(S.machine.all.parts.cpu)} | ${n(B.machine.all.parts.cpu)} |`);
has(`| the devices | ${n(S.machine.all.parts.devices)} | ${n(B.machine.all.parts.devices)} |`);
for (const g of both) assert.equal(Math.floor(g.machine.all.parts.devices / 1000), 15);
has("The devices' 15 thousand instructions");
{
  const T = (g) => g.machine.templates;
  for (const g of both) assert.equal(T(g).parts.blocks, 0);
  has(`the CPU's part is ${n(T(S).parts.cpu)} and ${n(T(B).parts.cpu)} a frame, and the whole ${n(T(S).perFrame)} and ${n(T(B).perFrame)}`);
}
assert.equal(S.machine.all.calls.rd_far, B.machine.all.calls.rd_far);
has(`calls the far half of the bus ${S.machine.all.calls.rd_far} times a frame to read and ${S.machine.all.calls.wr_far} and ${B.machine.all.calls.wr_far} times to write`);

// 13.5: the whole machine beside the other emulators
const other = (g, w, k) => Math.round(O.games[g][w][k].steps / O.frames);
const whole = (g) => g.machine.all.perFrame + g.draw.ppu_span_words;
const WROWS = [
  ['the compiled machine, not drawing', (g) => g.machine.all.perFrame],
  ['drawing a pixel at a time', (g) => g.draw.ppu_span_ref],
  ['drawing four pixels to a word', (g) => g.draw.ppu_span_words],
  ['drawing sixteen pixels to a register, modelled', (g) => g.draw.ppu_span_vec],
  ['the whole machine, four pixels to a word', whole],
];
for (const [name, f] of WROWS) has(`| ${name} | ${n(f(S))} | ${n(f(B))} |`);
for (const [name, w, k] of [
  ['Peanut-GB, not drawing', 'peanut', 'noDraw'],
  ['Peanut-GB', 'peanut', 'draw'],
  ['gnuboy, not drawing', 'gnuboy', 'noDraw'],
  ['gnuboy', 'gnuboy', 'draw'],
])
  has(`| ${name} | ${n(other('snake', w, k))} | ${n(other('breakout', w, k))} |`);
{
  const ratio = (g, name, w, k) => other(name, w, k) / (k === 'draw' ? whole(g) : g.machine.all.perFrame);
  const r = (w, k) => [ratio(S, 'snake', w, k), ratio(B, 'breakout', w, k)].map((x) => x.toFixed(1));
  const [p1, p2] = r('peanut', 'draw'), [g1, g2] = r('gnuboy', 'draw'), [q1, q2] = r('peanut', 'noDraw');
  has(`the whole machine retires ${p1} and ${p2} times fewer instructions than Peanut-GB on the same frames, and ${g1} and ${g2} times fewer than gnuboy`);
  has(q1 === q2 ? `Not drawing, it retires ${q1} times fewer than Peanut-GB on both games` : `Not drawing, it retires ${q1} and ${q2} times fewer than Peanut-GB`);
  has(`retires ${p2} to ${p1} times fewer instructions a frame than Peanut-GB and ${g2} to ${g1} times fewer than gnuboy`);
  const share = both.map((g) => Math.round((100 * g.draw.ppu_span_words) / whole(g)));
  has(`${share[0]} percent of \`snake\`'s frame and ${share[1]} percent of \`breakout\`'s`);
  for (const s of share) assert.ok(s >= 88 && s <= 91, s);
  has('The picture is nine tenths of the whole');
  const mps = both.map((g) => ((whole(g) * 60) / 1e6).toFixed(1));
  has(`the whole machine is ${mps[0]} and ${mps[1]} million instructions a second`);
  const core = both.map((g) => Math.round((whole(g) * 60) / 400e6 * 100));
  has(`about ${core[0]} and ${core[1]} percent of a 400 MHz core`);
}
// 13.6: the code
{
  const pk = O.games.snake.peanut;
  has(`Peanut-GB is ${pk.noDraw.textBytes.toLocaleString('en-US')} bytes of RV32 code without its drawing and ${pk.draw.textBytes.toLocaleString('en-US')} with it`);
  const P = (g) => g.code.parts;
  for (const g of both) assert.equal(P(g).total, g.machine.all.textBytes);
  for (const [k, name] of [['groups', "the groups' functions"], ['run', '`run`, with the interpreter the passes inlined into it'], ['devices', 'the devices and the rest'], ['total', 'in all']])
    has(`| ${name} | ${kb(P(S)[k])} | ${kb(P(B)[k])} |`);
  has(`With the templates engine alone, the whole machine is ${kb(S.machine.templates.textBytes)}`);
  const LABEL = { 1: 'those the training run reached', 0.999: '99.9 percent', 0.99: '99 percent', 0.9: '90 percent' };
  for (const [name, g] of [['snake', S], ['breakout', B]]) {
    has(`| \`${name}\` | all | ${g.found.groups} | ${kb(g.machine.all.textBytes)} | ${n(g.machine.all.perFrame)} |`);
    for (const [share, label] of Object.entries(LABEL)) {
      const x = g.code[share];
      has(`| \`${name}\` | ${label} | ${x.groups} | ${kb(x.textBytes)} | ${n(x.perFrame)} |`);
    }
    // 99.9 percent: within a tenth of a percent, about a tenth less code
    const x = g.code['0.999'];
    assert.ok(x.perFrame / g.machine.all.perFrame - 1 < 0.001);
    const less = 1 - x.textBytes / g.machine.all.textBytes;
    assert.ok(less > 0.08 && less < 0.12, less);
  }
  has('within a tenth of a percent, in about a tenth less code');
  const s9 = S.code['0.9'], b9 = B.code['0.9'];
  has(`\`snake\` keeps ${Math.round((100 * s9.textBytes) / P(S).total)} percent of its code for ${(100 * (s9.perFrame / S.machine.all.perFrame - 1)).toFixed(1)} percent more instructions, and \`breakout\` pays ${Math.round(100 * (b9.perFrame / B.machine.all.perFrame - 1))} percent more`);
  assert.ok(b9.parts.cpu - B.machine.all.parts.cpu > (b9.perFrame - B.machine.all.perFrame) / 2);
  const fixed = P(S).run + P(S).devices;
  assert.equal(fixed, P(B).run + P(B).devices);
  // the compact interpreter
  const CI = (g) => g.compact.interp, CR = (g) => g.compact.ram, CH = (g) => g.compact.hot;
  const SH = require('../lib/hir/compact.js');
  const shapes = SH.shapes('op').length + SH.shapes('cb').length;
  has(`groups the 511 templates by **template shape**`);
  has(`finds ${shapes} shapes`);
  {
    // no shape's templates differ in more than one constant
    const P0 = require('../lib/sm83/spec.js');
    assert.equal(P0.templates.size, 511);
    const consts = (b) => { const o = []; const w = (x) => { if (Array.isArray(x)) return x.forEach(w); if (!x || typeof x !== 'object') return; if (x.k === 'const') o.push(x.v); for (const k of Object.keys(x).sort()) if (k !== 'origin') w(x[k]); }; w(b); return o; };
    for (const p of ['op', 'cb']) for (const g of SH.shapes(p)) {
      const v = g.map((t) => consts(t.body));
      assert.ok(v[0].filter((_, i) => new Set(v.map((x) => x[i])).size > 1).length <= 1);
    }
  }
  for (const g of both) assert.equal(CI(g).textBytes, CI(S).textBytes);
  has(`The whole machine with only this interpreter is ${kb(CI(S).textBytes)}: ${kb(CI(S).parts.handlers)} of handlers, ${kb(CI(S).parts.run)} of \`run\` and ${kb(CI(S).parts.devices)} of devices`);
  has(`${n(CI(S).perFrame)} and ${n(CI(B).perFrame)} instructions a frame against ${n(S.machine.templates.perFrame)} and ${n(B.machine.templates.perFrame)}`);
  for (const g of both) assert.ok(CI(g).perFrame > g.machine.templates.perFrame);
  has(`\`snake\` retires ${n(S.compact.regions.perFrame)} instructions a frame with it and ${n(S.machine.all.perFrame)} with the templates`);
  // code in HRAM
  assert.equal(S.compact.ramBlocks, 0);
  has(`\`breakout\`'s routine is ${B.compact.ramBlocks} blocks, and with them its frame costs ${n(CR(B).perFrame)} instructions instead of ${n(B.compact.regions.perFrame)}`);
  {
    const q = 1 - CR(B).perFrame / B.compact.regions.perFrame;
    assert.ok(q > 0.22 && q < 0.28, q);
    has("`breakout`'s DMA routine stops costing it a quarter of the instructions of a frame it does not draw");
  }
  has(`| every group, the compact interpreter, code in HRAM: code | ${kb(CR(S).textBytes)} | ${kb(CR(B).textBytes)} |`);
  has(`| instructions a frame | ${n(CR(S).perFrame)} | ${n(CR(B).perFrame)} |`);
  has(`| the groups that hold 99.9 percent: code | ${kb(CH(S).textBytes)} | ${kb(CH(B).textBytes)} |`);
  has(`| instructions a frame | ${n(CH(S).perFrame)} | ${n(CH(B).perFrame)} |`);
  const hw = (g) => CH(g).perFrame + CH(g).draw;
  for (const g of both) assert.equal(CH(g).draw, g.draw.ppu_span_words);
  has(`| and drawing four pixels to a word | ${n(hw(S))} | ${n(hw(B))} |`);
  const pd = (name) => Math.round(O.games[name].peanut.draw.steps / O.frames);
  has(`The last configuration retires ${(pd('snake') / hw(S)).toFixed(1)} and ${(pd('breakout') / hw(B)).toFixed(1)} times fewer instructions a frame than Peanut-GB, in ${(CH(S).textBytes / pk.draw.textBytes).toFixed(1)} and ${(CH(B).textBytes / pk.draw.textBytes).toFixed(1)} times its code`);
  const small = CI(S).parts.handlers + CI(S).parts.run + CI(S).parts.devices;
  has(`the handlers, \`run\` and the devices are ${kb(small)}, ${(small / pk.draw.textBytes).toFixed(1)} times Peanut-GB's whole emulator`);
  // key point
  has(`An interpreter of ${shapes} handlers, one per shape of template, with the devices takes ${kb(CI(S).textBytes)}; with the groups that hold 99.9 percent of the training run, \`snake\` is ${kb(CH(S).textBytes)} against Peanut-GB's ${kb(pk.draw.textBytes)}`);
  const quarter = hw(S) / pd('snake');
  assert.ok(quarter < 0.25, quarter);
  has('for under a quarter of its instructions');
  has(`What no share removes is the interpreter and the devices, ${kb(fixed)}`);
}
// key points
{
  const k = (g, c) => Math.round(g.machine[c].parts.devices / 1000);
  has(`from ${k(S, 'faithful')} or ${k(B, 'faithful')} thousand instructions a frame to ${k(S, 'all')} or ${k(B, 'all')} thousand`);
}
console.log('checks/13-machine.js: ok');
