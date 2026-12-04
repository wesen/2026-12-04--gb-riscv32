'use strict';
// checks/04-ir.js: the numbers and listings Chapter 4 states. The RV32 costs come from checks/out/tiers.json.
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../lib/sem/core.js');
const P = require('../lib/sm83/spec.js');
const M = require('../lib/sm83/step.js');
const SP = require('../lib/sem/specialize.js');
const IR = require('../lib/ir/ir.js');
const X = require('../lib/ir/passes.js');
const V = require('../lib/ir/validate.js');
const { emitC } = require('../lib/ir/emitc.js');
const { corpus } = require('../lib/ir/corpus.js');
const { bench } = require('../lib/gb/bench.js');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/04-ir.md'), 'utf8');
const T = JSON.parse(fs.readFileSync(path.join(__dirname, 'out', 'tiers.json'), 'utf8'));

// the corpus and its counts at every level
const c = corpus();
assert.equal(c.length, 129);
const cnt = (ss) => ss.reduce((n, s) => n + (s.s === 'tick' ? 0 : 1) + (s.s === 'if' ? cnt(s.then) + cnt(s.else) - 1 : 0), 0);
const tot = { sem: 0, g: 0, f: 0, w: 0, raised: 0, records: 0, origin: 0, consts: 0, gets: 0 };
const LOCS = Object.keys(P.machine.locations), W = P.machine.locations;
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; }; }
const G = require('../lib/gb/machine.js');
const classOf = (a, d) => G.regionClass[d][a];
let cases = 0, bad = 0;
for (const { blk } of c) {
  const p = X.pipeline(P.machine, blk);
  IR.verify(p.g, ['g']); IR.verify(p.f, ['g', 'f']); IR.verify(p.w, ['w']);
  tot.sem += cnt(p.sem); tot.g += IR.count(p.g.body); tot.f += IR.count(p.f.body); tot.w += IR.count(p.w.body);
  const rf = X.raiseFlags(p.g); tot.raised += rf.raised; tot.records += rf.records;
  for (const o of IR.allOps(p.w.body)) {
    if (o.op === 'exit' || o.op === 'if') continue;
    if (o.origin) tot.origin++; else if (o.op === 'w.const') tot.consts++; else if (o.op === 'w.get') tot.gets++; else assert.fail(`${o.op} without origin`);
  }
  // every level against the residual program: 200 states each, half at boundaries, with a memory that remembers
  const bc = V.blockCheck(P.machine, p.sem, [p.g, p.f, p.w], { classOf });
  cases += bc.states; bad += bc.fails.length;
}
assert.deepEqual(tot, { sem: 1980, g: 3073, f: 3090, w: 4279, raised: 81, records: 70, origin: 3263, consts: 823, gets: 193 });
assert.equal(cases, 129 * 200); assert.equal(bad, 0);

// 4.2 and 4.4 listings
const blocks = [...md.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m) => m[2].replace(/\n$/, ''));
const code = { bank: 1, read: (a) => bench.crc.rom[a] };
const dec = X.pipeline(P.machine, SP.specializeBlock(P.machine, code, bench.crc.labels.nox));
assert.equal(blocks[0], IR.show(dec.g, { origins: true }).join('\n'));
const byteBlock = X.pipeline(P.machine, SP.specializeBlock(P.machine, code, bench.crc.labels.byte));
assert.ok(IR.show(byteBlock.g).includes(blocks[1]));
const fLines = IR.show(dec.f);
for (const l of blocks[2].split('\n')) assert.ok(fLines.includes(l), l);
assert.equal(blocks[3], emitC(dec.w, 'blk_016D').replace(/\n$/, ''));
assert.equal(blocks.length, 4);

// 4.5 validation: instances from the templates and from the lowered blocks, with their bounds
const lowered = c.map(({ blk }) => X.lower(IR.dce(X.raiseFlags(X.lift(P.machine, blk, SP.deadCode(blk.tpl.body))))));
const val = V.validateLowering([...P.templates.values(), ...M.templates.values()], { blocks: lowered });
assert.equal(V.instances([...P.templates.values(), ...M.templates.values()]).length, 73);
assert.equal(val.instances, 100); assert.equal(val.exhaustive, 93); assert.equal(val.cases, 2770820); assert.equal(val.smt, 7);
assert.equal(val.failed.length, 0);
assert.ok(val.results.filter((x) => x.method === 'exhaustive').every((x) => x.bits <= 20 && x.smt === 'proved'));
const smtKeys = val.results.filter((x) => x.method === 'smt').map((x) => `${x.key}:${x.bits}`).sort();
assert.deepEqual(smtKeys, ['add(13,13):26', 'add(16,16):32', 'add(17,17):34', 'add(17,17)<16,16>:32', 'ite(1,16,16):33', 'sub(16,16):32', 'ult(16,16):32']);
assert.ok(val.results.some((x) => x.key === 'ult(16,16)' && x.fromBlock));
const shapes = V.validateRaising();
assert.equal(new Set(shapes.map((x) => x.name.replace(/, [ab] constant$/, ''))).size, 12);
assert.equal(shapes.length, 32); assert.equal(shapes.reduce((n, x) => n + x.cases, 0), 4194304);
assert.ok(shapes.every((x) => x.raised === 1 && x.cases === 131072 && !x.counterexample));
// tokens: every level verifies, and moving an access past another without its tokens is caught
{
  const w = X.pipeline(P.machine, c.find((e) => e.program === 'wave' && e.blk.pc === 0x48).blk).w;
  const ops = w.body, ids = ops.map((o, i) => [o, i]).filter(([o]) => /bus|ram/.test(o.op)).map(([, i]) => i);
  // a store (it has no result) moved after the access that follows it: all its operands are still defined
  const x = ids.find((i) => ops[i].op === 'w.bus.wr'), y = ids.find((i) => i > x);
  const moved = [...ops]; const [o2] = moved.splice(x, 1); moved.splice(y, 0, o2);
  assert.throws(() => IR.verify({ ...w, body: moved }, ['w']), /takes [mt]\d+, but its chain is at/);
}
// the listing's numbering: the if and the exits take numbers too
{
  const code = { bank: 1, read: (a) => bench.crc.rom[a] };
  const g = X.pipeline(P.machine, SP.specializeBlock(P.machine, code, bench.crc.labels.nox)).g;
  const ops = [...IR.allOps(g.body)];
  assert.equal(ops.find((o) => o.id === 11).op, 'if'); assert.equal(ops.find((o) => o.id === 14).op, 'exit');
}
// origins carry the bank in the switchable bank
{
  const banked = c.filter((e) => e.program === 'banks' && e.blk.pc === 0x4005).map((e) => X.pipeline(P.machine, e.blk).w);
  const origins = banked.map((w) => [...IR.allOps(w.body)].map((o) => o.origin).find((x) => x && x.includes('4005:body')));
  assert.deepEqual(origins.map((x) => x.split(':')[0]).sort(), ['1', '2', '3']);
}
// raising changes no RV32 instruction; Chapter 3's C and the stack's differ in length in 13 blocks, each with an
// access at an address known only at run time
{
  const { execFileSync } = require('child_process');
  const C = require('../lib/host/c.js');
  const hdr = fs.readFileSync(path.join(root, 'tools/host/tiers.js'), 'utf8').match(/typedef struct \{[^}]*\} St;/)[0];
  const head = `#include <stdint.h>\n${hdr}\nextern uint8_t RAM[0x8000]; extern const uint8_t ROM[]; extern uint32_t bank;\n__attribute__((noinline)) void sync_at(uint32_t cyc);\n` +
    fs.readFileSync(path.join(root, 'tools/host/tiers.js'), 'utf8').match(/static inline uint32_t rd[\s\S]*?\n}\nstatic inline void wr[\s\S]*?\n}\n/)[0];
  const count = (src) => execFileSync('clang', ['--target=riscv32-unknown-elf', '-march=rv32im', '-O2', '-S', '-x', 'c', '-', '-o', '-'], { input: head + src.replace(/^static /, ''), encoding: 'utf8' })
    .split('\n').filter((l) => /^\t[a-z]/.test(l)).length;
  let c3 = 0, ir = 0, nr = 0, differ = 0, unknownAll = true;
  for (const { program, blk } of c.filter((e) => ['sieve', 'crc', 'banks'].includes(e.program))) {
    void program;
    const body = SP.deadCode(blk.tpl.body), temps = [...C.tempsOf(body)];
    const a = count(`uint32_t f(St *st) {\n  uint32_t cyc = 0;\n${temps.length ? `  uint32_t ${temps.map((x) => `t_${x} = 0`).join(', ')};\n` : ''}${C.stmtsC(body, { direct: P.machine })}  return cyc;\n}\n`);
    const b = count(emitC(X.pipeline(P.machine, blk).w, 'f', { origins: false }));
    const d = count(emitC(IR.dce(X.lower(X.lift(P.machine, blk, body))), 'f', { origins: false }));
    c3 += a; ir += b; nr += d;
    if (a !== b) { differ++; if (![...IR.allOps(X.pipeline(P.machine, blk).g.body)].some((o) => /g\.(load|store)/.test(o.op) && o.attrs.cls === 'unknown')) unknownAll = false; }
  }
  assert.deepEqual([c3, ir, nr], [2164, 2169, 2169]); assert.equal(differ, 13); assert.ok(unknownAll);
}
// the planted bug: a subtraction lowered without its mask
{
  const planted = V.validateLowering([...P.templates.values()], { lower: (b) => X.lower(b, { plant: 'sub-mask' }), smt: false });
  assert.deepEqual(planted.failed.map((f) => f.key), ['sub(8,8)']);
  assert.deepEqual([planted.failed[0].counterexample, planted.failed[0].g, planted.failed[0].w], [[0, 1], 255, 4294967295]);
  // the block check catches it in the blocks whose subtraction can be seen; CP's only compares with zero
  const tally = { at200: 0, at5000: 0, never: 0, cpNever: 0, wide: 0 };
  let blame = null;
  for (const { program, blk } of c) {
    const sem = SP.deadCode(blk.tpl.body), f8 = X.pipeline(P.machine, blk).f;
    const wp = IR.dce(X.lower(IR.dce(X.raiseFlags(X.lift(P.machine, blk, sem))), { plant: 'sub-mask' }));
    const has8 = [...IR.allOps(f8.body)].some((o) => o.op === 'g.sub' && o.w === 8);
    const r200 = V.blockCheck(P.machine, sem, [wp], { classOf });
    if (!has8) { if (r200.fails.length) tally.wide++; continue; }
    if (r200.fails.length) tally.at200++;
    else if (V.blockCheck(P.machine, sem, [wp], { classOf, states: 5000, seed: 99 }).fails.length) tally.at5000++;
    else { tally.never++; if (blk.instrs.some((i) => i.tpl.mnemonic === 'CP A, n8')) tally.cpNever++; }
    if (program === 'crc' && r200.fails.length && !blame) {
      const { spec, got } = r200.fails[0], loc = LOCS.find((n) => spec[n] !== got[n]);
      const ops = [...IR.allOps(wp.body)], vid = ops.filter((o) => o.op === 'exit').map((e) => e.attrs.locs[loc]).find((v) => v);
      const def = ops.find((o) => o.id === vid);
      blame = { pc: blk.pc, loc, spec: spec[loc], ir: got[loc], op: def.op, origin: def.origin, mnemonic: blk.instrs.find((i) => i.pc === parseInt(def.origin, 16)).tpl.mnemonic };
    }
  }
  assert.deepEqual(tally, { at200: 18, at5000: 6, never: 15, cpNever: 15, wide: 6 });
  assert.deepEqual(blame, { pc: 0x0165, loc: 'B', spec: 255, ir: 4294967295, op: 'w.sub', origin: '016D:body/1', mnemonic: 'DEC B' });
}

// 4.4 costs on RV32
const per = (e) => ['sieve', 'crc', 'banks'].map((n) => T[n].engines[e].perMcycle.toFixed(1));
assert.deepEqual(per('ir'), ['10.4', '7.6', '12.0']);
assert.deepEqual(per('blocks'), ['10.2', '7.6', '11.7']);
assert.ok(['sieve', 'crc', 'banks'].every((n) => T[n].engines.ir.perMcycle / T[n].engines.blocks.perMcycle < 1.03));

console.log('chapter 4: all numbers hold');
