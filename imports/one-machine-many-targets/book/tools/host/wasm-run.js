'use strict';
// Chapter 5's WebAssembly measurement: every program's blocks, optimized with each host's cost model, compiled to a
// WebAssembly module by lib/host/wasm.js and run inside the machine of Chapter 2 in Node. Checks that the timed trace
// and the result or picture are those of stepping, and counts the WebAssembly instructions the blocks execute. For the
// three programs of Chapter 3 it also compiles the same blocks' C to WebAssembly with clang -O2 and counts the
// instructions clang writes (llvm-objdump), for comparison of size.
//
//   node tools/host/wasm-run.js      writes checks/out/wasm.json
// (wasm-hand: the same with the hand-written rules only, for §5.3's question whether the synthesized rules pay)
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { bench, expected } = require(path.join(root, 'lib/gb/bench.js'));
const { programs } = require(path.join(root, 'lib/gb/programs.js'));
const { optimizeProgram } = require(path.join(root, 'lib/ir/opt.js'));
const { RULES } = require(path.join(root, 'lib/ir/rewrite.js'));
const E = require(path.join(root, 'lib/ir/egraph.js'));
const W = require(path.join(root, 'lib/host/wasm.js'));
const { emitC } = require(path.join(root, 'lib/ir/emitc.js'));

const run = (name, m) => { if (bench[name]) { while (m.st.MODE !== 1) m.step(); } else m.runFrames(4); return m; };
const out = {};
for (const name of ['sieve', 'crc', 'banks', 'still', 'wave', 'split']) {
  const rom = (bench[name] || programs[name]).rom;
  const blocks = run(name, new Machine(rom, { engine: 'blocks' })).blocks;
  const ref = run(name, new Machine(rom, { trace: true }));
  out[name] = {};
  // WebAssembly's cost model and RV32's, and WebAssembly's with the hand-written rules only
  for (const [label, cost, rules] of [['wasm', E.WASM], ['rv32', E.RV32], ['wasm-hand', E.WASM, RULES]]) {
    const opt = optimizeProgram(blocks, rules ? { cost, rules } : { cost });
    const names = new Map(), list = [];
    let i = 0;
    for (const [key, w] of opt.w) { const n = `b${i++}`; names.set(key, n); list.push([n, w]); }
    const mod = W.moduleOf(list);
    const m = new Machine(rom, { trace: true, engine: 'blocks' });
    const eng = W.instantiate(mod.bytes, m, names); // before the first instruction: the RAM moves into the module
    m.opts.compile = (b, key) => eng.fn(names.get(key));
    run(name, m);
    const same = JSON.stringify(ref.trace) === JSON.stringify(m.trace) && ref.stats.mcycles === m.stats.mcycles && JSON.stringify(ref.st) === JSON.stringify(m.st);
    let ok;
    if (bench[name]) { const e = expected[name]; ok = (m.read(e.at, 0) | (m.read(e.at + 1, 0) << 8)) === e.value; } else ok = m.frame.every((v, j) => v === ref.frame[j]);
    if (!same || !ok) throw new Error(`${name}/${label}: differs from stepping`);
    out[name][label] = { bytes: mod.bytes.length, funcs: mod.funcs, staticInstrs: mod.staticInstrs, executed: eng.count(), blockCycles: eng.stats.cycles, perMcycle: +(eng.count() / eng.stats.cycles).toFixed(2) };
    console.log(`${name.padEnd(6)} ${label.padEnd(9)} ${eng.count()} instructions over ${eng.stats.cycles} M-cycles in blocks: ${(eng.count() / eng.stats.cycles).toFixed(2)}`);
  }
  if (bench[name]) {
    // clang's WebAssembly for the same blocks, written as C by emitC
    const opt = optimizeProgram(blocks, { cost: E.WASM });
    let src = '#include <stdint.h>\ntypedef struct { uint8_t A, B, C, D, E, H, L, FZ, FN, FH, FC, IME, EIP, MODE, HBUG, IE, IF; uint16_t SP, PC; } St;\n' +
      'extern uint8_t RAM[0x8000];\nuint32_t bus_rd(uint32_t a, uint32_t cyc);\nvoid bus_wr(uint32_t a, uint32_t v, uint32_t cyc);\n';
    let i = 0;
    for (const w of opt.w.values()) src += emitC(w, `b${i++}`, { origins: false, busCalls: true }).replace('static uint32_t', 'uint32_t');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasm-')), c = path.join(dir, 'b.c'), o = path.join(dir, 'b.o');
    fs.writeFileSync(c, src);
    execFileSync('clang', ['--target=wasm32', '-O2', '-nostdlib', '-c', c, '-o', o]);
    const dis = execFileSync('llvm-objdump', ['-d', o], { encoding: 'utf8' });
    const ins = dis.split('\n').filter((l) => /^\s+[0-9a-f]+:\s/.test(l)).map((l) => l.replace(/^\s+[0-9a-f]+:\s+(?:[0-9a-f]{2} )+\s*/, '').trim().split(/\s/)[0]);
    out[name].clang = { staticInstrs: ins.filter((x) => x && !['end', 'else', 'block', 'loop'].includes(x)).length };
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
fs.writeFileSync(path.join(root, 'checks/out/wasm.json'), JSON.stringify(out, null, 1));
