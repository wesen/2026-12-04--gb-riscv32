'use strict';
// checks/02-time.js: the numbers Chapter 2 states, recomputed from the machine and the specification.
const assert = require('assert');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');
const STEP = require('../lib/sm83/step.js');
const RM = require('../lib/sm83/independent-machine.js');
const G = require('../lib/gb/machine.js');
const E = require('../lib/sem/effects.js');
const { programs } = require('../lib/gb/programs.js');
const { perFrame } = require('../lib/gb/measure.js');

// 2.1 clocks
const HZ = 4194304;
assert.equal(HZ / 4, 1048576);
assert.equal(G.DOTS_PER_LINE, 456); assert.equal(G.LINES, 154); assert.equal(G.H, 144); assert.equal(G.W, 160);
assert.equal(G.FRAME, 70224); assert.equal(G.FRAME / 4, 17556);
assert.equal((HZ / G.FRAME).toFixed(2), '59.73');
assert.equal((1 / (60 - HZ / G.FRAME)).toFixed(2), '3.67');
assert.equal(G.MODE3, 80); assert.equal(G.MODE0 - G.MODE3, 172);
assert.equal(HZ / 256, 16384);

// 2.2 the machine step: the dispatch takes 5 M-cycles; the step agrees with the independent one
assert.deepEqual(S.timing(STEP.dispatch).map((p) => p.cycles), [5]);
assert.deepEqual(S.timing(STEP.dispatch)[0].events.map((e) => `${e.cycle}${e.kind[0]}`), ['0t', '2s', '3s', '4t']);
assert.deepEqual(S.timing(STEP.halted).map((p) => p.cycles), [0, 1]);
assert.equal(S.showTemplate(STEP.dispatch).split('\n').length, 11);
const LOCS = Object.keys(P.machine.locations), W = P.machine.locations;
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }
function testBus(st, mem) {
  const trace = [];
  return { trace,
    read(a, cyc, kind) { const v = a === 0xffff ? st.IE : a === 0xff0f ? st.IF : mem.get(a) || 0; trace.push(kind[0], a, v, cyc); return v; },
    write(a, v, cyc) { if (a === 0xffff) st.IE = v; else if (a === 0xff0f) st.IF = v; else mem.set(a, v); trace.push('w', a, v, cyc); } };
}
let cases = 0, bad = 0, twin = 0, ieCancel = 0;
{
  const r = rng(7);
  for (let bits = 0; bits < (1 << 15); bits++) for (const sp of [0x0000, 0x0001, 0x0002, 0xfff0, 0xffff]) {
    const st = {}; for (const k of LOCS) st[k] = r() % 2 ** W[k];
    st.IME = bits & 1; st.EIP = (bits >> 1) & 1; st.MODE = (bits >> 2) & 3; st.HBUG = (bits >> 4) & 1;
    st.IE = ((bits >> 5) & 31) | (r() & 0xe0); st.IF = ((bits >> 10) & 31) | (r() & 0xe0); st.SP = sp;
    const mem = new Map(); for (let i = 0; i < 4; i++) mem.set((st.PC + i - 1) & 0xffff, r() & 0xff);
    if (r() & 1) mem.set(st.PC, 0xcb);
    const a = { ...st }, b = { ...st }, c = { ...st }, ma = new Map(mem), mb = new Map(mem), mc = new Map(mem);
    const ba = testBus(a, ma), bb = testBus(b, mb), bc = testBus(c, mc);
    const ca = STEP.step(a, ba), cb = RM.machineStep(b, bb), cc = STEP.step(c, bc, true);
    cases++;
    if (!(ca === cb && ba.trace.join() === bb.trace.join() && LOCS.every((k) => a[k] === b[k]) && [...ma].join() === [...mb].join())) bad++;
    if (!(ca === cc && ba.trace.join() === bc.trace.join() && LOCS.every((k) => a[k] === c[k]))) twin++;
    if (sp === 0x0000 && ca === 5 && a.PC === 0x0000) ieCancel++;
  }
}
assert.equal(cases, 163840); assert.equal(bad, 0); assert.equal(twin, 0);
assert.ok(ieCancel > 0);
// the IE push case: SP = 0x0000 with only the VBlank interrupt requested; the high byte of PC (0x01) lands in IE
{
  const st = { ...G.BOOT, IME: 1, IE: 0x01, IF: 0x01, SP: 0x0000, PC: 0x0150 };
  const mem = new Map();
  const c = STEP.step(st, testBus(st, mem));
  assert.equal(c, 5); assert.equal(st.PC, 0x0040); // PC high byte 0x01 keeps bit 0 of IE set
  const st2 = { ...G.BOOT, IME: 1, IE: 0x01, IF: 0x01, SP: 0x0000, PC: 0x0250 };
  STEP.step(st2, testBus(st2, mem));
  assert.equal(st2.IE, 0x02); assert.equal(st2.PC, 0x0000); assert.equal(st2.IF & 1, 1); // cancelled: PC 0, request kept
}

// 2.3 timed traces: the schedules agree on every event, and the pictures
const run = (name, o, n = 4) => { const m = new G.Machine(programs[name].rom, { trace: true, ...o }); m.runFrames(n); return m; };
const events = {};
for (const name of ['still', 'wave', 'split']) {
  const a = run(name, { sched: 'step' }), b = run(name, { sched: 'lookahead' });
  assert.equal(JSON.stringify(a.trace), JSON.stringify(b.trace), name);
  assert.ok(a.frame.every((v, i) => v === b.frame[i]), name);
  events[name] = a.trace.length;
}
assert.deepEqual(events, { still: 3139, wave: 4437, split: 3161 });
// most of the trace is the first two frames: LY reads while waiting for VBlank, then the checkerboard written to video RAM;
// from the third frame on, a frame adds 3, 434 and 9 events. No two interrupt requests come within 204 T-cycles.
{
  const grow = {}, gaps = {};
  for (const name of ['still', 'wave', 'split']) {
    const m = new G.Machine(programs[name].rom, { trace: true }), lens = [];
    for (let k = 0; k < 4; k++) { m.runFrames(1); lens.push(m.trace.length); }
    const f1 = m.trace.slice(0, lens[0]), f2 = m.trace.slice(lens[0], lens[1]);
    assert.equal(f1.filter((e) => e[1] === 'r' && e[2] === 0xff44).length, 2052, name);
    assert.equal(f2.filter((e) => e[1] === 'w' && e[2] >= 0x8000 && e[2] < 0xa000).length, 1072, name);
    assert.equal(lens[3] - lens[2], lens[2] - lens[1], name);
    grow[name] = lens[3] - lens[2];
    const rq = m.trace.filter((e) => e[1] === 'irq');
    gaps[name] = Math.min(...rq.slice(1).map((e, i) => e[0] - rq[i][0]));
  }
  assert.deepEqual(grow, { still: 3, wave: 434, split: 9 });
  assert.equal(Math.min(...Object.values(gaps)), 204);
}

// 2.5 accuracy levels: where split's palette changes, and which programs keep their picture
const LEVELS = { cycle: {}, instruction: { access: 'instruction' }, frame: { render: 'frame' } };
const pics = {};
for (const name of ['still', 'wave', 'split']) for (const [lv, o] of Object.entries(LEVELS)) pics[`${name}/${lv}`] = run(name, o).frame;
const same = (x, y) => x.every((v, i) => v === y[i]);
assert.ok(same(pics['still/cycle'], pics['still/instruction']) && same(pics['still/cycle'], pics['still/frame']));
assert.ok(same(pics['wave/cycle'], pics['wave/instruction']) && !same(pics['wave/cycle'], pics['wave/frame']));
assert.ok(!same(pics['split/cycle'], pics['split/instruction']) && !same(pics['split/cycle'], pics['split/frame']));
const sw = (f, y, inv) => { for (let x = 0; x < G.W; x++) if ((f[y * G.W + x] % 2 === 0) === inv) return x; return null; };
assert.equal(sw(pics['split/cycle'], 48, true), 104); assert.equal(sw(pics['split/instruction'], 48, true), 96);
assert.equal(sw(pics['split/cycle'], 96, false), 96); assert.equal(sw(pics['split/instruction'], 96, false), 84);
assert.equal(sw(pics['split/frame'], 48, true), null);
// the shifts are 4 dots per M-cycle of the store's position in its instruction (Chapter 1's timing pass)
const storeCycle = (id) => S.timing(P.templates.get(id))[0].events.find((e) => e.kind === 'store').cycle;
assert.equal(storeCycle('op:E0'), 2); assert.equal(storeCycle('op:EA'), 3);
assert.equal(104 - 96, 4 * storeCycle('op:E0')); assert.equal(96 - 84, 4 * storeCycle('op:EA'));
// the split pixels follow from the handler's cycles: dispatch 5, JP at the vector 4, PUSH AF 4, LDH 3, CP 2, JR not taken 2,
// LD A, n8 2, the loop 4 per pass and 3 for the last, LD A, n8 2, then the store in M-cycle 2 of LDH
{
  const tc = (id, choice = '') => S.timing(P.templates.get(id)).find((p) => p.choice === choice).cycles;
  const before = 5 + tc('op:C3') + tc('op:F5') + tc('op:F0') + tc('op:FE') + tc('op:20', 'F') + tc('op:3E') + 4 * (tc('op:3D') + tc('op:20', 'T')) + tc('op:3D') + tc('op:20', 'F') + tc('op:3E') + 2;
  // the STAT request is at dot 0 of line 48; the CPU, halted, takes it at the first M-cycle boundary after it
  assert.equal(4 * (before + 1) - G.MODE3, 104);
}

// 2.6 effects: the categories of the wave program's executed instructions, and its STAT handler in token form
const wave = perFrame('wave');
assert.deepEqual(wave.cats, { none: 1159, sync: 289, unknown: 1016 });
assert.equal(wave.instructions, 2464);
assert.equal(Math.round((100 * wave.cats.none) / wave.instructions), 47);
assert.equal(Math.round((100 * wave.cats.unknown) / wave.instructions), 41);
{
  const p = programs.wave, ins = [];
  let pc = p.labels.on_stat;
  for (let k = 0; k < 12; k++) { const tpl = P.decode(p.rom[pc], p.rom[pc + 1]); ins.push({ tpl, bytes: [...p.rom.slice(pc, pc + tpl.length)], pc }); pc += tpl.length; }
  assert.equal(ins[11].tpl.mnemonic, 'POP AF');
  const tf = E.tokenForm(P.machine, ins);
  assert.equal(tf.cycles, 31); assert.deepEqual(tf.tokens, { m: 10, t: 12 });
  assert.equal(tf.lines.filter((l) => / = (load|store)\.device /.test(l)).length, 2);
  assert.equal(tf.lines.filter((l) => /\.unknown /.test(l)).length, 10);
  const cat = (i) => [...E.effectSet(P.machine, ins[i].tpl, ins[i].bytes, ins[i].pc)].sort().join(' ');
  assert.equal(cat(2), 'device static'); assert.equal(cat(0), 'static unknown'); assert.equal(cat(3), 'static');
}

// 2.7 costs per frame
const cost = {};
for (const name of ['still', 'wave', 'split']) {
  const a = perFrame(name), b = perFrame(name, { sched: 'step' });
  assert.equal(a.mcycles, 17556); assert.equal(a.lockstep, 17556);
  cost[name] = { look: a.catchups, step: b.catchups, syncs: a.syncs, atHorizon: a.atHorizon, steps: a.steps, stepsEvery: b.steps, requests: a.requests };
}
assert.deepEqual(cost, {
  still: { look: 3, step: 17537, syncs: 2, atHorizon: 1, steps: 12, stepsEvery: 17535, requests: 1 },
  wave: { look: 434, step: 13350, syncs: 289, atHorizon: 145, steps: 2754, stepsEvery: 13061, requests: 145 },
  split: { look: 9, step: 17476, syncs: 6, atHorizon: 3, steps: 59, stepsEvery: 17470, requests: 3 },
});
// steps with lookahead are instructions, dispatches and halted jumps; the levels catch up equally often
for (const name of ['still', 'wave', 'split']) {
  const a = perFrame(name);
  assert.equal(a.steps, a.instructions + 2 * a.requests, name);
  assert.equal(perFrame(name, { access: 'instruction' }).catchups, a.catchups, name);
  assert.equal(perFrame(name, { render: 'frame' }).catchups, a.catchups, name);
}
assert.deepEqual(['still', 'split'].map((n) => perFrame(n).instructions), [10, 53]);
assert.equal(G.W * G.H, 23040);
// the 46 M-cycles of 2.5, term by term as the text lists them
{
  const tc = (id, choice = '') => S.timing(P.templates.get(id)).find((p) => p.choice === choice).cycles;
  assert.deepEqual([tc('op:C3'), tc('op:F5'), tc('op:F0'), tc('op:FE'), tc('op:20', 'F'), tc('op:3E'), 4 * (tc('op:3D') + tc('op:20', 'T')) + tc('op:3D') + tc('op:20', 'F')], [4, 4, 3, 2, 2, 2, 19]);
  assert.equal(1 + 5 + 4 + 4 + 3 + 2 + 2 + 2 + 19 + 2 + 2, 46);
}
// Figure 2.3's line
const L = require('../figs/02-line.js').counts;
assert.deepEqual(L, { lookahead: 3, step: 85, syncs: 2 });


// listings: every js listing appears verbatim in lib/, every plain listing is printed by the code
{
  const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
  const md = fs.readFileSync(path.join(root, 'chapters/02-time.md'), 'utf8');
  const blocks = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1], body: m[2].replace(/\n$/, '') }));
  const lib = ['lib/sm83/step.js', 'lib/gb/machine.js'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
  for (const b of blocks.filter((x) => x.lang === 'js')) assert.ok(lib.includes(b.body), `js listing not in lib:\n${b.body.slice(0, 80)}`);
  const plain = blocks.filter((x) => x.lang === '').map((x) => x.body);
  assert.equal(plain[0], S.showTemplate(STEP.dispatch));
  assert.equal(plain[1], S.showTemplate(STEP.halted));
  const p = programs.wave, ins = [];
  let pc = p.labels.on_stat;
  for (let k = 0; k < 12; k++) { const tpl = P.decode(p.rom[pc], p.rom[pc + 1]); ins.push({ tpl, bytes: [...p.rom.slice(pc, pc + tpl.length)], pc }); pc += tpl.length; }
  assert.equal(plain[2], E.tokenForm(P.machine, ins.slice(2, 10)).lines.join('\n'));
  assert.equal(plain.length, 3);
  // program sizes
  const size = (n) => programs[n].listing.reduce((a, l) => a + l.len, 0);
  assert.deepEqual([size('still'), size('wave'), size('split')], [143, 428, 181]);
}
// the single-step vectors begin every test with the opcode read (checks/out/sst-sm83.json)
{
  const sst = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'out', 'sst-sm83.json'), 'utf8')).summary;
  assert.equal(sst.opcodeFirst, sst.tests);
}
// every wave instruction with an unknown address is a stack access or an access through HL
{
  const m = new G.Machine(programs.wave.rom, {});
  m.runFrames(3);
  const names = new Set(), target = m.ppu.frames + 1;
  while (m.ppu.frames < target) {
    const st = m.st;
    if (!(st.IME && (st.IE & st.IF & 0x1f)) && st.MODE === 0) {
      const pc = st.PC, tpl = P.decode(m.read(pc), m.read((pc + 1) & 0xffff));
      const bytes = Array.from({ length: tpl.length }, (_, i) => m.read((pc + i) & 0xffff));
      if (E.category(E.effectSet(P.machine, tpl, bytes, pc)) === 'unknown') names.add(tpl.mnemonic);
    }
    m.step();
  }
  for (const n of names) assert.ok(/^(PUSH|POP|RET|RETI|CALL|RST)\b|\[HL\]/.test(n), n);
}

console.log('chapter 2: all numbers hold');
