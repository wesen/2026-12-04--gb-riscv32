'use strict';
// The second oracle: SingleStepTests/sm83 (MIT, https://github.com/SingleStepTests/sm83), 1,000 tests for each of
// the 500 legal opcodes, generated from the ares emulator's SM83 core. Each test gives a state, the RAM it touches,
// the state after one instruction, and the bus every M-cycle: read, write, or nothing.
//
// The vectors are third-party data: they are read as JSON from a directory given on the command line and never
// executed. The bus is the tests' own: 64 KB of flat RAM, no regions, no devices.
//
//   node checks/sst-sm83.js /path/to/sm83/v1 [--only c4,cb 16]
//
// Writes checks/out/sst-sm83.json: per opcode, how many tests agree in final state, in RAM, and M-cycle by M-cycle.

const fs = require('fs'), path = require('path');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');

const dir = process.argv[2];
if (!dir || !fs.existsSync(dir)) { console.error('usage: node checks/sst-sm83.js DIR_OF_JSON [--only xx,cb xx]'); process.exit(2); }
const onlyAt = process.argv.indexOf('--only');
const only = onlyAt > 0 ? new Set(process.argv[onlyAt + 1].split(',').map((s) => s.trim().toLowerCase())) : null;

const compiled = new Map();
for (const [id, t] of P.templates) compiled.set(id, S.compileStmts(t.body).fn);

// one instruction, as checks/sem-core.js runs it: decode the opcode bytes, move PC past the instruction, run the body
function specStep(st, io) {
  const pc0 = st.PC, imm = [];
  let cyc = 0;
  imm[0] = io.read(pc0, cyc++, 'fetch');
  if (imm[0] === 0xcb) imm[1] = io.read((pc0 + 1) & 0xffff, cyc++, 'fetch');
  const tpl = P.decode(imm[0], imm[1]);
  st.PC = (pc0 + tpl.length) & 0xffff;
  return compiled.get(tpl.id)(st, io, pc0, imm, cyc);
}

function load(init) {
  return {
    A: init.a, B: init.b, C: init.c, D: init.d, E: init.e, H: init.h, L: init.l, SP: init.sp, PC: init.pc,
    FZ: (init.f >> 7) & 1, FN: (init.f >> 6) & 1, FH: (init.f >> 5) & 1, FC: (init.f >> 4) & 1,
    IME: init.ime & 1, EIP: 0, MODE: 0, HBUG: 0, IE: 0, IF: 0,
  };
}
const fOf = (st) => (st.FZ << 7) | (st.FN << 6) | (st.FH << 5) | (st.FC << 4);
const REGS = [['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D'], ['e', 'E'], ['h', 'H'], ['l', 'L'], ['sp', 'SP'], ['pc', 'PC']];

function runTest(t) {
  const ram = new Map(t.initial.ram.map(([a, v]) => [a, v]));
  const bus = [];
  const io = {
    read(a, cyc) { const v = ram.has(a) ? ram.get(a) : 0; bus[cyc] = ['r', a, v]; return v; },
    write(a, v, cyc) { ram.set(a, v); bus[cyc] = ['w', a, v]; },
  };
  const st = load(t.initial);
  const cycles = specStep(st, io);
  const diffs = [];
  for (const [k, K] of REGS) if (t.final[k] !== st[K]) diffs.push(`${k} ${t.final[k]} != ${st[K]}`);
  if ((t.final.f & 0xf0) !== fOf(st)) diffs.push(`f ${t.final.f} != ${fOf(st)}`);
  if ('ime' in t.final && t.final.ime !== st.IME) diffs.push(`ime ${t.final.ime} != ${st.IME}`);
  const stateOk = diffs.length === 0;
  let ramOk = true;
  for (const [a, v] of t.final.ram) if ((ram.has(a) ? ram.get(a) : 0) !== v) { ramOk = false; diffs.push(`ram[${a}] ${v} != ${ram.get(a)}`); }
  let busOk = cycles === t.cycles.length;
  if (!busOk) diffs.push(`cycles ${t.cycles.length} != ${cycles}`);
  else for (let c = 0; c < cycles; c++) {
    const [a, v, pins] = t.cycles[c], ours = bus[c];
    const kind = pins.includes('w') ? 'w' : pins.includes('r') ? 'r' : '-';
    const ok = kind === '-' ? !ours : ours && ours[0] === kind && ours[1] === a && ours[2] === v;
    if (!ok) { busOk = false; diffs.push(`cycle ${c}: ${kind} ${a} ${v} != ${ours ? ours.join(' ') : '-'}`); break; }
  }
  return { stateOk, ramOk, busOk, diffs };
}

const out = [];
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
const t0 = Date.now();
let total = 0, allOk = 0, opcodeFirst = 0;
for (const f of files) {
  const key = f.replace(/\.json$/, '').toLowerCase();
  if (only && !only.has(key)) continue;
  const tests = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const bytes = key.split(' ').map((h) => parseInt(h, 16));
  const tpl = P.decode(bytes[0], bytes[1]);
  const r = { file: f, id: tpl.id, mnemonic: tpl.mnemonic, tests: tests.length, state: 0, ram: 0, bus: 0, all: 0, first: null };
  for (const t of tests) {
    const c0 = t.cycles[0];
    if (c0 && c0[0] === t.initial.pc && c0[2].includes('r') && c0[1] === bytes[0]) opcodeFirst++;
    const x = runTest(t);
    r.state += x.stateOk; r.ram += x.ramOk; r.bus += x.busOk;
    const ok = x.stateOk && x.ramOk && x.busOk;
    r.all += ok;
    if (!ok && !r.first) r.first = { name: t.name, diffs: x.diffs.slice(0, 4) };
  }
  total += r.tests; allOk += r.all;
  out.push(r);
}
const failing = out.filter((r) => r.all !== r.tests);
const summary = { opcodes: out.length, tests: total, agree: allOk, opcodeFirst, opcodesAllAgree: out.length - failing.length, seconds: Math.round((Date.now() - t0) / 1000), failing: failing.map((r) => ({ id: r.id, mnemonic: r.mnemonic, agree: r.all, of: r.tests, state: r.state, ram: r.ram, bus: r.bus, first: r.first })) };
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
if (!only) fs.writeFileSync(path.join(__dirname, 'out', 'sst-sm83.json'), JSON.stringify({ summary, perOpcode: out.map(({ first, ...r }) => r) }, null, 1));
console.log(`${summary.opcodes} opcodes, ${summary.tests} tests: ${summary.agree} agree in state, RAM and every M-cycle; ${summary.opcodesAllAgree} opcodes agree on all their tests (${summary.seconds} s)`);
for (const r of summary.failing) console.log(`  ${r.id} ${r.mnemonic}: ${r.agree}/${r.of} (state ${r.state}, ram ${r.ram}, bus ${r.bus}); first ${r.first.name}: ${r.first.diffs.join('; ')}`);
