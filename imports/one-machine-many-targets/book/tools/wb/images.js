'use strict';
// The RV32 images the workbench runs in its WebAssembly interpreter, written to out/wb/images.json.
//
// Engines that read the ROM at run time (the evaluator, the template and predecoded interpreters, and the JIT) are
// built once with a 64 KB ROM of zeros: the page copies any program into that slot (ROM, at romAt in the data
// image) before it runs. Engines made from one program's blocks (Chapters 3 to 5, and Chapter 7's recompiled
// programs) are built for each of the book's programs.
//
// Each image: { engine, program (null for any), chapter, text, data (base64), dataAt, entry, args, exec, romAt,
// ramAt, funcs: { name: address }, textBytes }. Every built image is run here once, by the WebAssembly
// interpreter, and checked against the JavaScript machine: the program's result and its M-cycles.
//   node tools/wb/images.js
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const T = require(path.join(root, 'tools/host/tiers.js')), J = require(path.join(root, 'tools/host/jit.js'));
const STN = require(path.join(root, 'tools/host/stencils.js'));
const { Rv32 } = require(path.join(root, 'lib/host/rv32wasm.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));
const { bench, expected } = require(path.join(root, 'lib/gb/bench.js'));
const SMC = require(path.join(root, 'lib/gb/smc.js')), COLD = require(path.join(root, 'lib/gb/cold.js')), DISC = require(path.join(root, 'lib/gb/disc.js'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-images-'));
const vm = Rv32.createSync(fs.readFileSync(path.join(root, 'out/wb/rv32.wasm')));
const PROGRAMS = {
  sieve: { rom: bench.sieve.rom, exp: expected.sieve }, crc: { rom: bench.crc.rom, exp: expected.crc }, banks: { rom: bench.banks.rom, exp: expected.banks },
  smc: { rom: SMC.smc.rom, exp: SMC.expected }, cold: { rom: COLD.cold.rom, exp: COLD.expected }, disc: { rom: DISC.disc.rom, exp: DISC.expected },
};
const b64 = (u8) => Buffer.from(u8).toString('base64');

// the data image without its long runs of zeros: [length, [offset, base64], ...]
function sparse(u8) {
  const runs = [];
  let i = 0;
  while (i < u8.length) {
    while (i < u8.length && u8[i] === 0) i++;
    if (i >= u8.length) break;
    let j = i, zeros = 0;
    while (j < u8.length && zeros < 64) { zeros = u8[j] === 0 ? zeros + 1 : 0; j++; }
    const end = j - zeros;
    runs.push([i, b64(u8.subarray(i, end))]);
    i = end;
  }
  return [u8.length, ...runs];
}
const unsparse = ([n, ...runs]) => { const u8 = new Uint8Array(n); for (const [o, s] of runs) u8.set(Buffer.from(s, 'base64'), o); return u8; };
function image(engine, chapter, program, b, { args = [], exec = null } = {}) {
  return { engine, chapter, program, text: b64(b.text), data: sparse(b.data), dataAt: 0x100000, entry: b.syms.run, args, exec,
    romAt: b.syms.ROM, ramAt: b.syms.RAM, funcs: b.funcs, textBytes: b.text.length };
}
// run an image on a program here, as the page will, and check it against the JavaScript machine
function check(img, name) {
  const { rom, exp } = PROGRAMS[name];
  const data = unsparse(img.data);
  if (img.program === null) data.set(rom, img.romAt - img.dataAt);
  vm.load({ text: Buffer.from(img.text, 'base64'), data, dataAt: img.dataAt, entry: img.entry, args: img.args, exec: img.exec });
  if (vm.run(4e9) !== 'done') throw new Error(`${img.engine}/${name}: ${vm.status} ${JSON.stringify(vm.fault)}`);
  const ram = vm.memory, at = img.ramAt + exp.at - 0x8000, value = ram[at] | (ram[at + 1] << 8);
  const ref = new Machine(rom, {}); let n = 0; while (ref.st.MODE !== 1 && n++ < 5e6) ref.step();
  if (value !== exp.value) throw new Error(`${img.engine}/${name}: result ${value}, expected ${exp.value}`);
  if ((vm.result >>> 0) !== ref.stats.mcycles) throw new Error(`${img.engine}/${name}: ${vm.result >>> 0} M-cycles, expected ${ref.stats.mcycles}`);
  return { steps: vm.steps, mcycles: ref.stats.mcycles };
}

const images = [], measured = {};
const record = (img) => { images.push(img); console.log(`${img.engine.padEnd(14)} ${(img.program || 'any').padEnd(6)} ${String(img.textBytes).padStart(7)} bytes of code`); return img; };
// every image is compiled from tools/wb/sources.js, which the workbench also runs to show the C
const SRC = require(path.join(root, 'tools/wb/sources.js'));
const table = STN.tableC(STN.stencils());
const first = (engine, rom) => SRC.sourceOf(engine, rom, { table }).files;
// Every image is compiled with line tables (-gline-tables-only, which leaves the code as it is: every image here
// was compared, byte for byte, with one built without them), so that the page can say which line of the C an RV32 instruction came
// from: lines[engine/program] = [file, address step, line step, ...] over the rows of the table, the address step in
// words; file 0 is the C, 1 the assembly beside it (ir-sel), -1 anything else, and line 0 is code with no line.
const G = ['-gline-tables-only'], lines = {};
function lineTable(name) {
  const out = execFileSync('llvm-dwarfdump', ['--debug-line', path.join(dir, `${name}.elf`)], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const rows = []; let names = {};
  for (const l of out.split('\n')) {
    if (l.startsWith('debug_line[')) names = {};
    let m = /^file_names\[\s*(\d+)\]:/.exec(l); if (m) { names.cur = +m[1]; continue; }
    m = /^\s+name: "(.*)"/.exec(l); if (m && names.cur !== undefined) { names[names.cur] = m[1]; delete names.cur; continue; }
    m = /^0x([0-9a-f]+)\s+(\d+)\s+\d+\s+(\d+)\s.*?(end_sequence)?\s*$/.exec(l);
    if (m) { const f = names[m[3]] || ''; rows.push([parseInt(m[1], 16), m[4] ? 0 : +m[2], m[4] ? -1 : f.endsWith('.c') ? 0 : f.endsWith('.s') ? 1 : -1]); }
  }
  rows.sort((a, b) => a[0] - b[0]);
  const flat = []; let pa = 0, pl = 0, pf = null;
  for (const [a, l, f] of rows) {
    if (pf !== null && l === pl && f === pf) continue;
    flat.push(f, (a - pa) >> 2, l - pl); pa = a; pl = l; pf = f;
  }
  return flat;
}
const built = (key, b, name) => { lines[key] = lineTable(name); return b; };
// engines that take any ROM
for (const e of ['eval', 'templates', 'predecoded']) record(image(e, 3, null, built(e, T.build(first(e, null)[0].text, dir, e, undefined, G), e)));
const jb = built('jit', J.build(first('jit', null)[0].text, dir, 'jit', G), 'jit');
record(image('jit', 6, null, jb, { args: [1, 2], exec: { base: jb.syms.CODE, size: 32768 * 4 } }));
// engines made from one program's blocks
for (const name of ['sieve', 'crc', 'banks']) {
  const { rom } = PROGRAMS[name];
  for (const [e, ch] of [['blocks', 3], ['ir-opt', 5], ['ir-sel', 5]]) {
    const fs_ = first(e, rom);
    record(image(e, ch, name, built(`${e}/${name}`, T.build(fs_[0].text, dir, `${name}-${e}`, fs_[1] ? fs_[1].text : undefined, G), `${name}-${e}`)));
  }
}
for (const name of Object.keys(PROGRAMS)) record(image('static', 7, name, built(`static/${name}`, T.build(first('static', PROGRAMS[name].rom)[0].text, dir, `${name}-static`, undefined, G), `${name}-static`)));
// check every image on every program it can run
for (const img of images) for (const name of img.program ? [img.program] : Object.keys(PROGRAMS)) {
  const r = check(img, name);
  (measured[name] = measured[name] || {})[img.engine] = +(r.steps / r.mcycles).toFixed(2);
}
fs.rmSync(dir, { recursive: true, force: true });
const programs = Object.fromEntries(Object.entries(PROGRAMS).map(([k, { rom, exp }]) => [k, { rom: b64(rom), result: exp }]));
// stencilTable: the JIT's table of stencil code, which the page needs to show jit.c (it cannot run clang)
fs.writeFileSync(path.join(root, 'out/wb/images.json'), JSON.stringify({ images, programs, measured, stencilTable: table }));
fs.writeFileSync(path.join(root, 'out/wb/lines.json'), JSON.stringify(lines));
console.log(JSON.stringify(measured));
console.log(`${images.length} images, ${(fs.statSync(path.join(root, 'out/wb/images.json')).size / 1024).toFixed(0)} KB; line tables ${(fs.statSync(path.join(root, 'out/wb/lines.json')).size / 1024).toFixed(0)} KB`);
