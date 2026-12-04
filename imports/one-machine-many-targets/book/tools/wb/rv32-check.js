'use strict';
// Check the WebAssembly RV32 interpreter (lib/host/rv32.c) against the reference (tools/host/rv32-interp.js) on
// the book's engines: the same instructions retired, the same per-word counts, the same memory at the end.
//   node tools/wb/rv32-check.js
const fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
vm.runInThisContext(fs.readFileSync(path.join(root, 'tools/host/rv32-interp.js'), 'utf8'));
const RV = globalThis.typedRv32Interp;
const T = require(path.join(root, 'tools/host/tiers.js')), J = require(path.join(root, 'tools/host/jit.js')), ST = require(path.join(root, 'tools/host/stencils.js'));
const { Rv32 } = require(path.join(root, 'lib/host/rv32wasm.js'));
const { bench } = require(path.join(root, 'lib/gb/bench.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { execFileSync } = require('child_process');
execFileSync(path.join(root, 'tools/wb/rv32wasm.sh'));
const wasm = Rv32.createSync(fs.readFileSync(path.join(root, 'out/wb/rv32.wasm')));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv32w-'));
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
let n = 0;
const TABLE = ST.tableC(ST.stencils());
function compare(label, b, args, exec) {
  const mem = new Uint8Array(0x100000 + b.data.length); mem.set(b.data, 0x100000);
  const t0 = Date.now();
  const r = RV.run({ image: new Uint8Array(b.text), entries: { run: b.syms.run }, relocations: [] }, 'run', args, mem, { limit: 4e9, exec });
  const t1 = Date.now();
  wasm.load({ text: new Uint8Array(b.text), data: new Uint8Array(b.data), entry: b.syms.run, args, exec });
  const s = wasm.run();
  const t2 = Date.now();
  if (s !== 'done') throw new Error(`${label}: ${s} ${JSON.stringify(wasm.fault)}`);
  if (wasm.steps !== r.steps) throw new Error(`${label}: ${wasm.steps} steps, reference ${r.steps}`);
  if ((wasm.result >>> 0) !== (r.result >>> 0)) throw new Error(`${label}: result`);
  if (!same(wasm.bytes, r.bytes)) throw new Error(`${label}: memory differs`);
  if (!same(wasm.counts, r.counts)) throw new Error(`${label}: counts differ`);
  if (exec && !same(wasm.execCounts, r.execCounts)) throw new Error(`${label}: exec counts differ`);
  n++;
  console.log(`${label.padEnd(22)} ${String(r.steps).padStart(11)} steps  reference ${t1 - t0} ms, WebAssembly ${t2 - t1} ms`);
}
for (const name of ['sieve', 'crc', 'banks']) {
  const rom = bench[name].rom;
  const m = new Machine(rom, { engine: 'blocks' }); while (m.st.MODE !== 1) m.step();
  for (const [e, src] of [['eval', T.engineEval(rom)], ['templates', T.engineTemplates(rom)], ['predecoded', T.enginePredecoded(rom)], ['blocks', T.engineBlocks(rom, m.blocks, rom.length / 0x4000, true)]]) {
    compare(`${name}/${e}`, T.build(src, dir, `${name}-${e}`), []);
  }
  const jb = J.build(J.source(rom, TABLE), dir, `${name}-jit`);
  for (const th of [0, 1, 16]) compare(`${name}/jit@${th}`, jb, [th, 2], { base: jb.syms.CODE, size: 32768 * 4 });
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${n} runs: the WebAssembly interpreter agrees with the reference`);
