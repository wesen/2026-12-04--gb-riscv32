'use strict';
// checks/07-static.js: the numbers and the listing Chapter 7 states. Discovery and the analysis are run here in full;
// the RV32 counts come from checks/out/static.json, written by tools/host/static.js, which compares every run with
// the JavaScript machine. One emitted program is built and run again here.
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/07-static.md'), 'utf8');
const S = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'static.json'), 'utf8'));
const T = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'tiers.json'), 'utf8'));
const J = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'jit.json'), 'utf8')).programs;
const D = require('../lib/static/discover.js');
const DI = require('../lib/gb/disc.js'), SMC = require('../lib/gb/smc.js'), COLD = require('../lib/gb/cold.js');
const { bench } = require('../lib/gb/bench.js');
const { programs } = require('../lib/gb/programs.js');
const ST = require('../tools/host/static.js'), TI = require('../tools/host/tiers.js');
const SPEC = require('../lib/sem/specialize.js');
const VALUES = require('../figs/07-values.js');
const pct = (a, b) => 100 * (a / b - 1);
const toHalt = (m) => { while (m.st.MODE !== 1) m.step(); };
const frames = (m) => m.runFrames(4);
const rom = DI.disc.rom, L = DI.disc.labels;
const key0 = (pc) => D.keyOf(0, pc);

// 7.1 the listing is the code; how controlOf tries an instruction; the entry points; disc
{
  const fence = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
  assert.equal(fence.length, 1);
  const src = fs.readFileSync(path.join(root, 'lib/static/discover.js'), 'utf8');
  assert.ok(src.includes(fence[0]));
  assert.ok(src.includes('for (let n = 0; n < 8; n++)') && src.includes('for (let f = 0; f < 16; f++)') && src.includes('m1 = memOf(rnd()), m2 = memOf(rnd())'));
  assert.deepEqual(D.VECTORS, [0x40, 0x48, 0x50, 0x58, 0x60]);
  // the classes controlOf finds on all 511 templates
  const P = require('../lib/sm83/spec.js'), c = { jump: 0, cond: 0, call: 0, ret: 0, computed: 0, halt: 0, lock: 0, fall: 0 };
  for (const t of P.templates.values()) {
    const op = t.id.startsWith('cb:') ? [0xcb, parseInt(t.id.slice(3), 16)] : [parseInt(t.id.slice(3), 16)];
    const r = D.controlOf(t, 0x200, [...op, 0x34, 0x12].slice(0, t.length));
    c[r.lock ? 'lock' : r.halt ? 'halt' : r.computed ? 'computed' : r.ret ? 'ret' : r.call ? 'call' : r.targets.length && r.fall ? 'cond' : r.targets.length ? 'jump' : 'fall']++;
  }
  assert.deepEqual(c, { jump: 2, cond: 8, call: 13, ret: 6, computed: 1, halt: 2, lock: 11, fall: 468 });
  // a call to the next instruction has the next instruction as its target
  const cnz = D.controlOf(P.decode(0xc4), 0x200, [0xc4, 0x03, 0x02]);
  assert.ok(cnz.call && cnz.targets.includes(0x203));
}
const ran = D.executed(rom, toHalt);
{
  const { Machine } = require('../lib/gb/machine.js');
  const m = new Machine(rom, {});
  toHalt(m);
  assert.equal(m.stats.steps, 6558); assert.equal(m.stats.mcycles, 17681);
  assert.equal(m.read(0xc000, m.t) | (m.read(0xc001, m.t) << 8), DI.expected.value);
  assert.equal(ran.size, 85); assert.equal(new Set([...ran].map((k) => k.split(':')[1])).size, 84);
  assert.ok(DI.disc.source.includes('cp 64'));
  // eight bytes of data in bank 3; the VBlank handler is reached by no run
  assert.ok(![...ran].some((k) => k.startsWith('3:')));
  assert.ok(![...ran].some((k) => { const pc = +k.split(':')[1]; return pc >= L.vblank && pc < L.hidden; }));
}

// 7.2 linear sweep and recursive descent
const lin = D.linearSweep(rom).found;
{
  assert.equal(rom.length, 65536); assert.equal(lin.size, 65453);
  const miss = [...ran].filter((k) => !lin.has(k)).sort();
  assert.deepEqual(miss, [key0(0x1ab), key0(0x1d1)].sort());
  assert.equal(L.ovl, 0x1aa);
  const read = D.readROM(rom);
  assert.equal(D.decodeAt(read, 0, 0x1aa).tpl.mnemonic, 'LD A, n8'); assert.equal(rom[0x1ab], 0xaf);
  assert.equal(D.decodeAt(read, 0, 0x1ab).tpl.mnemonic, 'XOR A, A');
  // the arguments 02 C3 21 before the RET at 0x01D1: LD [BC], A and JP $C921
  assert.deepEqual([...rom.slice(0x1ce, 0x1d2)], [0x02, 0xc3, 0x21, 0xc9]);
  assert.equal(D.decodeAt(read, 0, 0x1ce).tpl.mnemonic, 'LD [BC], A');
  assert.equal(D.decodeAt(read, 0, 0x1cf).tpl.mnemonic, 'JP n16');
  assert.ok(lin.has(key0(0x1ce)) && lin.has(key0(0x1cf)));
  // the jump table's eight bytes and bank 3's data are decoded as code; 65,351 NOPs from the zero bytes
  assert.ok(lin.has(key0(L.table)) && lin.has('3:16384'));
  const rd0 = D.readROM(rom);
  assert.equal([...lin].filter((k) => { const [b, p] = k.split(':').map(Number); return D.decodeAt(rd0, b, p).tpl.mnemonic === 'NOP'; }).length, 65351);
}
const rd = D.discover(rom, { values: false });
{
  assert.equal(rd.found.size, 24);
  assert.ok([...rd.found.keys()].every((k) => ran.has(k)));
  assert.deepEqual([...rd.unresolved.values()].map((u) => [u.kind, u.at]), [['computed jump', key0(0x176)]]);
  assert.equal(rd.found.get(key0(0x176)).tpl.mnemonic, 'JP HL');
}

// 7.3 value sets
assert.equal(D.K, 16); assert.equal(D.CAP, 4096);
{
  // PUSH HL: SP's new value depends on SP alone
  const P = require('../lib/sm83/spec.js');
  const push = P.decode(0xe5), deps = D.depsOf(push);
  assert.deepEqual([...deps.get('SP')], ['SP']);
}
const vs = D.discover(rom);
{
  // Figure 7.2: B has more than K values, AND brings A to four, JP HL has the four cases as targets
  const rows = VALUES.rows;
  assert.equal(rows[0][2], 'A any'); assert.equal(rows[1][2], 'A {0, 1, 2, 3}');
  assert.equal(rows[rows.length - 1][2], 'to {$017F, $0183, $0187, $018B}');
  assert.deepEqual([L.case0, L.case1, L.case2, L.case3], [0x17f, 0x183, 0x187, 0x18b]);
  // B is any at round because a call forgets it, whatever K is: the same with K = 100
  assert.equal(vs.states.get(key0(L.round)).B, D.TOP);
  assert.equal(D.discover(rom, { k: 100 }).states.get(key0(L.round)).B, D.TOP);
  assert.equal(L.cased, 0x18d); assert.equal(vs.found.get(key0(0x18d)).tpl.mnemonic, 'CALL n16');
  // across a call only SP, the bank and IE are kept
  assert.ok(fs.readFileSync(path.join(root, 'lib/static/discover.js'), 'utf8').includes('const continuation = (st) => ({ ...topState(), SP: st.SP, BANK:'));
  // the bank: {1, 2} at the call at 0x0197, which reaches 0x4000 under each; bank 3 never
  const call = vs.found.get(key0(0x197));
  assert.equal(call.tpl.mnemonic, 'CALL n16'); assert.equal(call.bytes[1] | (call.bytes[2] << 8), 0x4000);
  assert.deepEqual([...vs.states.get(key0(0x197)).BANK].sort(), [1, 2]);
  assert.ok(vs.found.has('1:16384') && vs.found.has('2:16384'));
  assert.ok(![...vs.found.keys()].some((k) => k.startsWith('3:')));
  // 83 found, 81 of the 85; the two others decoded are data; four missed; two transfers unresolved
  assert.equal(vs.found.size, 83);
  const hit = [...ran].filter((k) => vs.found.has(k));
  assert.equal(hit.length, 81);
  assert.deepEqual([...vs.found.keys()].filter((k) => !ran.has(k)).sort(), [key0(0x1ce), key0(0x1cf)].sort());
  assert.deepEqual([...ran].filter((k) => !vs.found.has(k)).sort(), [0x1d1, L.hidden, L.hidden + 1, L.hidden + 4].map(key0).sort());
  const un = [...vs.unresolved.values()].map((u) => (u.kind === 'computed jump' ? `${u.kind} ${u.at}` : `${u.kind} ${u.pc}`)).sort();
  assert.deepEqual(un, [`computed jump ${key0(0x1e0)}`, `leaves ROM ${0xc921}`].sort());
  assert.equal(L.call_hl, 0x1e0);
}
// every other program: exact, but for smc's code in RAM
const PROGS = { sieve: [bench.sieve.rom, toHalt], crc: [bench.crc.rom, toHalt], banks: [bench.banks.rom, toHalt], cold: [COLD.cold.rom, toHalt], still: [programs.still.rom, frames], wave: [programs.wave.rom, frames], split: [programs.split.rom, frames] };
const results = {};
for (const [n, [r, run]] of Object.entries(PROGS)) {
  const res = D.discover(r), ex = D.executed(r, run);
  results[n] = res;
  assert.deepEqual([...res.found.keys()].sort(), [...ex].sort(), n);
  assert.equal(res.unresolved.size, 0, n);
}
{
  const res = D.discover(SMC.smc.rom), ex = D.executed(SMC.smc.rom, toHalt);
  const inRom = [...ex].filter((k) => +k.split(':')[1] < 0x8000);
  assert.equal(inRom.length, 27); assert.equal(ex.size - inRom.length, 6);
  assert.deepEqual([...res.found.keys()].sort(), inRom.sort());
}
// Try it: K = 3 loses the table and finds case 0 only; K = 1 also loses the bank at the call to 0x4000; K = 4 is enough
{
  const k3 = D.discover(rom, { k: 3 }), k1 = D.discover(rom, { k: 1 }), k4 = D.discover(rom, { k: 4 });
  assert.ok([...k3.unresolved.values()].some((u) => u.kind === 'computed jump' && u.at === key0(0x176)));
  assert.ok(k3.found.has(key0(L.case0)) && ![L.case1, L.case2, L.case3].some((c) => k3.found.has(key0(c))));
  assert.ok(![...k3.unresolved.values()].some((u) => u.kind === 'bank unknown'));
  assert.ok([...k1.unresolved.values()].some((u) => u.kind === 'bank unknown' && u.at === key0(0x197)));
  assert.equal(k4.found.size, 83);
}

// 7.4 the assumptions
{
  const dd = D.discipline(rom, toHalt);
  assert.equal(dd.calls, 640); assert.equal(dd.rets, 640); assert.equal(dd.broken.length, 64);
  assert.ok(dd.broken.every((b) => b.want === 0x1ce && b.to === 0x1d1 && b.why === 'address'));
  assert.equal(L.inline + 3, 0x1ce);
  for (const [n, r, calls] of [['banks', bench.banks.rom, 192], ['smc', SMC.smc.rom, 1024], ['cold', COLD.cold.rom, 6648]]) {
    const d = D.discipline(r, toHalt);
    assert.equal(d.calls, calls, n); assert.equal(d.rets, calls, n); assert.equal(d.broken.length, 0, n);
  }
  let ints = 0;
  for (const n of ['still', 'wave', 'split']) {
    const d = D.discipline(programs[n].rom, frames);
    assert.equal(d.calls, 0); assert.equal(d.broken.length, 0); assert.equal(d.preserved, d.interrupts); assert.equal(d.changed.length, 0);
    ints += d.interrupts;
  }
  assert.equal(ints, 445);
  // disc's RETIs at four vectors are never reached: nothing found can enable interrupts
  assert.deepEqual([0x48, 0x50, 0x58, 0x60].map((v) => rom[v]), [0xd9, 0xd9, 0xd9, 0xd9]);
  assert.ok(![...vs.found.keys()].some((k) => D.VECTORS.includes(+k.split(':')[1])));
  assert.equal(vs.vectors, null);
}
{
  // wave: SP 0xFFFE in the main loop, 0xFFFC in the handler; every access of the STAT handler in one region
  const res = results.wave, W = programs.wave.labels;
  assert.deepEqual([...res.states.get(key0(W.main)).SP], [0xfffe]);
  assert.deepEqual([...res.vectors.SP], [0xfffc]);
  const acc = D.accesses(programs.wave.rom, res), slots = [];
  for (const [k, sl] of acc) { const pc = +k.split(':')[1]; if (pc >= W.on_stat && pc < W.on_vblank) for (const s of sl) slots.push({ pc, ...s, c: D.classOf(s) }); }
  assert.equal(slots.length, 14); assert.ok(slots.every((s) => s.c));
  const stack = slots.filter((s) => s.c.region === 'hram' && [...s.addrs].every((a) => a >= 0xfff8) && res.found.get(key0(s.pc)).tpl.mnemonic !== 'RETI');
  assert.equal(stack.length, 8);
  const all = new Set(stack.flatMap((s) => [...s.addrs]));
  assert.equal(Math.min(...all), 0xfff8); assert.equal(Math.max(...all), 0xfffb);
  const hl = slots.filter((s) => s.c.region === 'rom0');
  assert.equal(hl.length, 1); assert.equal(Math.min(...hl[0].addrs), 0x400); assert.equal(Math.max(...hl[0].addrs), 0x4ff);
  const reti = slots.filter((s) => res.found.get(key0(s.pc)).tpl.mnemonic === 'RETI');
  assert.deepEqual(reti.map((s) => [...s.addrs]), [[0xfffc], [0xfffd]]);
  // Chapter 3's 10: the handler's accesses but RETI's and the two through constant addresses
  assert.equal(slots.length - reti.length - slots.filter((s) => res.found.get(key0(s.pc)).tpl.mnemonic.startsWith('LDH')).length, 10);
  // still, wave, split: 84 of 93 accesses in one region; three in each are not, the loops into video RAM
  let tot = 0, one = 0;
  for (const n of ['still', 'wave', 'split']) {
    const a = D.accesses(programs[n].rom, results[n]), bad = [];
    for (const [k, sl] of a) for (const s of sl) { tot++; if (D.classOf(s)) one++; else bad.push(+k.split(':')[1]); }
    const P = programs[n].labels;
    assert.equal(bad.length, 3, n);
    assert.ok(bad.every((pc) => pc >= P.copy && pc < P.col + 8), n);
  }
  assert.deepEqual([one, tot], [84, 93]);
}

// 7.5 the emitted program
const per = (n, kind, x = 'first') => S[n][x].linkages[kind].perMcycle;
{
  const k = S.cold.known, f = S.cold.first;
  assert.equal(f.blocks, 259); assert.equal(f.unknown, 636); assert.equal(f.checks, 127);
  assert.equal(k.unknown, 0); assert.equal(k.checks, 0); assert.equal(k.knownBlocks, 259);
  assert.equal(S.banks.first.unknown, 15); assert.equal(S.banks.known.unknown, 3);
  assert.equal(S.banks.first.checks, 3); assert.equal(S.banks.known.checks, 0);
  for (const n of ['sieve', 'crc']) assert.equal(S[n].known.unknown, S[n].first.unknown, n);
  assert.ok(S.sieve.first.unknown > 0 && S.crc.first.unknown > 0);
  const src = fs.readFileSync(path.join(root, 'tools/host/static.js'), 'utf8');
  assert.ok(src.includes("const KNOWN = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'SP'];"));
  assert.ok(fs.readFileSync(path.join(root, 'lib/sem/specialize.js'), 'utf8').includes('opts.maxInstrs || 32'));
  // Figure 7.3
  for (const n of ['sieve', 'crc', 'banks']) assert.ok(Math.abs(pct(per(n, 'table'), T[n].engines.blocks.perMcycle)) < 3, n);
  const save = ['sieve', 'crc', 'banks', 'cold'].map((n) => -pct(per(n, 'goto'), per(n, 'table')));
  assert.deepEqual([Math.min(...save), Math.max(...save)].map(Math.round), [14, 38]);
  const code = ['sieve', 'crc', 'banks'].map((n) => -pct(per(n, 'opt'), per(n, 'goto')));
  assert.deepEqual([Math.min(...code), Math.max(...code)].map(Math.round), [12, 22]);
  assert.equal(Math.round(pct(per('cold', 'opt'), per('cold', 'goto'))), 7);
  const kn = ['sieve', 'crc', 'banks'].map((n) => -pct(per(n, 'goto', 'known'), per(n, 'goto')));
  assert.ok(Math.min(...kn) > 0.35 && Math.min(...kn) < 0.45 && Math.max(...kn) > 5 && Math.max(...kn) < 5.5);
  assert.deepEqual([per('cold', 'goto'), per('cold', 'goto', 'known'), per('cold', 'opt', 'known')], [6.46, 3.09, 3.02]);
  assert.equal(S.cold.knownSP.linkages.goto.perMcycle, 3.09); assert.equal(S.cold.knownNotSP.linkages.goto.perMcycle, 6.46);
  // linking counts for more than the code: on all four, direct jumps save more than Chapters 4 and 5's code
  for (const n of ['sieve', 'crc', 'banks', 'cold']) assert.ok(-pct(per(n, 'goto'), per(n, 'table')) > -pct(per(n, 'opt'), per(n, 'goto')), n);
  // every run with every linkage gives the machine's result; the last but for flags nothing reads
  for (const n of Object.keys(S).filter((x) => !['variants', 'hard'].includes(x))) for (const x of ['first', 'known', 'second', 'knownSP', 'knownNotSP']) if (S[n][x]) {
    for (const [kind, v] of Object.entries(S[n][x].linkages)) assert.ok(kind === 'opt' ? v.sameR : v.same, `${n} ${x} ${kind}`);
  }
  assert.ok(Object.values(S).some((x) => x.first && x.first.linkages.opt && !x.first.linkages.opt.same));
}

// 7.6 fallback and hybrid recompilation
{
  assert.equal(S.smc.first.instructions, 7732); assert.equal(S.smc.first.linkages.goto.fallbacks, 5630);
  assert.equal(per('smc', 'goto'), 35.05);
  const jit1 = J.smc.runs[0].hostInstructions / J.smc.mcycles;
  assert.ok(Math.abs(pct(per('smc', 'goto'), jit1)) < 1.5);
  assert.equal(S.disc.first.linkages.table.fallbacks, 4 * 64);
  assert.deepEqual(S.disc.first.fallbackAt.slice().sort(), [0x1d1, L.hidden, L.hidden + 1, L.hidden + 4].map(key0).sort());
  assert.deepEqual([S.disc.first.blocks, S.disc.second.blocks], [35, 39]);
  assert.equal(S.disc.second.linkages.goto.fallbacks, 0);
  assert.deepEqual([per('disc', 'goto'), per('disc', 'goto', 'second')], [9.69, 8.38]);
}

// 7.7 return-address discipline as linkage
{
  const src = ST.gotoProgram(rom, ST.blocksOf(rom, vs), { returns: true });
  assert.ok(src.includes('RS[64]'));
  // cold: 128 of the 192 blocks that end in a return made the call it answers
  {
    const blocks = ST.blocksOf(COLD.cold.rom, results.cold);
    let ret = 0, own = 0;
    for (const b of blocks.values()) {
      const last = b.instrs[b.instrs.length - 1];
      if (!D.controlOf(last.tpl, last.pc, last.bytes).ret) continue;
      ret++;
      if (b.instrs.some((ins, i) => { const c = D.controlOf(ins.tpl, ins.pc, ins.bytes), nx = b.instrs[i + 1]; return c.call && nx && nx.pc !== ((ins.pc + ins.tpl.length) & 0xffff); })) own++;
    }
    assert.deepEqual([own, ret], [128, 192]);
  }
  assert.equal(S.banks.first.linkages.returns.predicted, 192);
  assert.equal(S.cold.first.linkages.returns.predicted, 6648);
  assert.equal(S.disc.second.linkages.returns.predicted, 576);
  assert.deepEqual([per('cold', 'returns'), per('cold', 'goto')], [6.32, 6.46]);
  assert.deepEqual([per('disc', 'returns', 'second'), per('disc', 'goto', 'second')], [8.27, 8.38]);
  assert.deepEqual([per('cold', 'returns', 'known'), per('cold', 'goto', 'known')], [3.25, 3.09]);
  assert.deepEqual([per('banks', 'returns'), per('banks', 'goto')], [9.82, 9.28]);
  const b = S.banks.first.linkages;
  assert.equal(Math.round((b.returns.hostInstructions - b.goto.hostInstructions) / 192), 237);
}

// 7.8 differential testing: the variants, the hard programs, and how discovery decodes the variants' arguments
{
  assert.deepEqual(S.variants.map((v) => v.rounds), [1, 7, 33, 100, 255]);
  assert.ok(S.variants.every((v) => Object.values(v.same).every(Boolean) && Object.values(v.known).every(Boolean)));
  assert.deepEqual(Object.keys(S.variants[0].same), ['table', 'goto', 'returns', 'opt']);
  const read = (r) => D.readROM(r);
  const v33 = DI.variant(33, [255, 255]), v100 = DI.variant(100, [0x18, 0xfe]);
  assert.equal(D.decodeAt(read(v33.rom), 0, v33.labels.inline + 4).tpl.mnemonic, 'RST 38h');
  assert.equal(D.decodeAt(read(v33.rom), 0, v33.labels.inline + 5).tpl.mnemonic, 'RST 38h');
  const jr = D.decodeAt(read(v100.rom), 0, v100.labels.inline + 4);
  assert.equal(jr.tpl.mnemonic, 'JR e8'); assert.equal(jr.bytes[1], 0xfe);
  const f33 = D.discover(v33.rom), f100 = D.discover(v100.rom);
  assert.ok(f33.found.has(key0(v33.labels.inline + 4)) && f100.found.has(key0(v100.labels.inline + 4)));
  assert.ok(fs.readFileSync(path.join(root, 'tools/host/static.js'), 'utf8').includes("filter((n) => n !== 'IF' && got[n] !== m.st[n])"));
  // the five hard programs: all right, with every linkage and with guarded known registers
  const { hard } = require('../lib/gb/hard.js');
  assert.deepEqual(Object.keys(S.hard), ['retpast', 'spdrift', 'getpc', 'rsbank', 'selfswap']);
  for (const [n, h] of Object.entries(S.hard)) {
    assert.ok(Object.values(h.same).every(Boolean) && Object.values(h.known).every(Boolean), n);
    assert.ok(h.knownBlocks > 0, n);
  }
  assert.deepEqual(Object.values(S.hard).map((h) => h.guardFallbacks), [2, 6, 0, 0, 0]);
  const limit = (m) => { let k = 0; while (m.st.MODE !== 1 && k++ < 1e6) m.step(); };
  const why = Object.fromEntries(Object.entries(hard).map(([n, p]) => [n, D.discipline(p.rom, limit).broken.map((b) => b.why)]));
  assert.deepEqual(why, { retpast: ['address'], spdrift: ['SP'], getpc: [], rsbank: ['bank'], selfswap: [] });
  // discovery is exact on rsbank: the continuation at 0x4003 is analysed under bank 2 too
  const rs = D.discover(hard.rsbank.rom), rsRan = D.executed(hard.rsbank.rom, limit);
  assert.ok([...rsRan].every((k) => rs.found.has(k)));
}

// one emitted program again: cold, direct jumps, with the registers the analysis knows
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-check-'));
  const blocks = ST.blocksOf(COLD.cold.rom, results.cold, { known: true });
  const b = TI.build(ST.gotoProgram(COLD.cold.rom, blocks), dir, 'cold-known');
  const r = TI.run(b);
  assert.equal(r.steps, S.cold.known.linkages.goto.hostInstructions);
  // banks' shadow stack with its indirect jumps replaced by jumps to the dispatcher, every push and pop kept
  const bb = ST.blocksOf(bench.banks.rom, results.banks), rsrc = ST.gotoProgram(bench.banks.rom, bb, { returns: true });
  assert.equal((rsrc.match(/goto \*RS\[nrs & 63u\]\.l;/g) || []).length, 3);
  const nb = TI.build(rsrc.replace(/goto \*RS\[nrs & 63u\]\.l;/g, 'goto dispatch;'), dir, 'banks-noind'), nr = TI.run(nb);
  assert.equal((nr.steps / nr.mcycles).toFixed(2), '9.39');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal([...blocks.values()].reduce((n, x) => n + ST.unknownOf(SPEC.deadCode(x.tpl.body)), 0), 0);
}
console.log('chapter 7: all numbers hold');
