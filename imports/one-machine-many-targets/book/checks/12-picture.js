'use strict';
// checks/12-picture.js: the numbers Chapter 12 states. The renderers' costs come from checks/out/ppu.json
// (tools/ppu/spans.js, which has every renderer draw every span beside the full machine's PPU and stops at the first
// pixel that differs), the other emulators' from checks/out/ppu-others.json (tools/ppu/others.js), and the games' CPU
// from checks/out/hir-hosted.json (tools/hir/hosted.js). The SIMD model is run here on a few spans of its own.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'chapters/12-picture.md'), 'utf8');
const J = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'out', f), 'utf8'));
const R = J('ppu.json'), O = J('ppu-others.json'), G = J('hir-hosted.json');
const squeeze = (s) => s.replace(/ +/g, ' ');
const has = (s) => assert.ok(squeeze(md).includes(squeeze(s)), `the chapter should say: ${s}`);
const f2 = (x) => x.toFixed(2);
const PX = 160 * 144;

const NAMES = {
  ppu_span_ref: 'a pixel at a time',
  ppu_span: 'a tile row at a time',
  ppu_span_packed: 'four pixels to a word, through a line buffer',
  ppu_span_words: 'four pixels to a word, straight into the frame buffer',
  ppu_span_vec: 'sixteen pixels to a register, modelled',
};
const per = (g, r) => R[g][r].perPixel;
// every renderer drew the same pixels, 600 frames of each game
for (const g of ['snake', 'breakout'])
  for (const r of Object.keys(NAMES)) {
    assert.equal(R[g][r].frames, 600);
    assert.equal(R[g][r].pixels, R[g].ppu_span_ref.pixels);
  }
// each section's row, and the summary table with instructions a second for breakout
for (const [r, name] of Object.entries(NAMES)) {
  has(`| ${name} | ${f2(per('snake', r))} | ${f2(per('breakout', r))} |`);
  const mps = ((per('breakout', r) * PX * 60) / 1e6).toFixed(1);
  has(`| ${name} | ${f2(per('snake', r))} | ${f2(per('breakout', r))} | ${mps} million |`);
}
// 12.1: the picture against the program
{
  const cpu = (g) => G[g].O2.per * 1048576, pic = (g) => per(g, 'ppu_span_ref') * PX * 60;
  const ratios = ['snake', 'breakout'].map((g) => pic(g) / cpu(g));
  assert.ok(Math.min(...ratios) > 70 && Math.max(...ratios) < 150, ratios);
  has('between seventy and a hundred and fifty times the program');
  has(`costs ${f2(G.snake.O2.per)} and ${f2(G.breakout.O2.per)} instructions per M-cycle`);
  assert.ok(Math.abs(cpu('snake') / 1e6 - 0.5) < 0.1 && Math.abs(cpu('breakout') / 1e6 - 1) < 0.1);
  has(`At sixty frames a second, ${Math.floor(per('snake', 'ppu_span_ref'))} instructions per pixel is ${Math.round((per('snake', 'ppu_span_ref') * PX * 60) / 1e6)} million instructions a second`);
}
// 12.3 and 12.4: the background and the rest
{
  const w = (g, r, k) => R[g][r].where[k];
  assert.equal(w('snake', 'ppu_span_words', 'row_words'), w('breakout', 'ppu_span_words', 'row_words'));
  has(`the background costs ${f2(w('snake', 'ppu_span_words', 'row_words'))} instructions per pixel and everything else ${f2(w('snake', 'ppu_span_words', 'ppu_span_words'))}`);
  has(`the rest ${f2(w('breakout', 'ppu_span_words', 'ppu_span_words'))}`);
  assert.equal(w('snake', 'ppu_span_vec', 'row_vec'), w('breakout', 'ppu_span_vec', 'row_vec'));
  has(`The background costs ${f2(w('snake', 'ppu_span_vec', 'row_vec'))} instructions per pixel in either game, against ${f2(w('snake', 'ppu_span_words', 'row_words'))}`);
  const rest = w('breakout', 'ppu_span_vec', 'ppu_span_vec'), bg = w('breakout', 'ppu_span_vec', 'row_vec');
  assert.ok(Math.abs(rest - bg) / bg < 0.1);
  // the model's gain over the word renderer: a quarter to two fifths
  const cut = ['snake', 'breakout'].map((g) => 1 - per(g, 'ppu_span_vec') / per(g, 'ppu_span_words'));
  assert.ok(Math.min(...cut) > 0.25 && Math.max(...cut) < 0.4, cut);
  has('takes the background from 6.75 to 3.87 instructions per pixel');
}
// 12.5: the other emulators, and the share of a 400 MHz core
{
  for (const w of ['peanut', 'gnuboy']) {
    const row = ['snake', 'breakout'].map((g) => f2((O.games[g][w].draw.steps - O.games[g][w].noDraw.steps) / R[g].ppu_span.pixels));
    has(`| ${w === 'peanut' ? 'Peanut-GB' : 'gnuboy'} | ${row.join(' | ')} |`);
  }
  const all = ['snake', 'breakout'].flatMap((g) => ['peanut', 'gnuboy'].map((w) => (O.games[g][w].draw.steps - O.games[g][w].noDraw.steps) / R[g].ppu_span.pixels));
  has(`draw the same games at ${Math.floor(Math.min(...all))} to ${Math.round(Math.max(...all))} instructions per pixel`);
  for (const x of all) assert.ok(x > per('snake', 'ppu_span') && x < per('breakout', 'ppu_span_ref'));
  const share = (r) => Math.round((100 * per('breakout', r) * PX * 60) / 400e6);
  assert.equal(share('ppu_span_words'), 4); assert.equal(share('ppu_span_vec'), 3); assert.equal(share('ppu_span_ref'), 18);
  assert.equal(O.frames, 600);
}
// 12.4: the SIMD model itself, on spans of a frame buffer filled by hand
{
  const { build } = require('../tools/ppu/spans.js');
  const vm = require('vm');
  if (!globalThis.typedRv32Interp) vm.runInThisContext(fs.readFileSync(path.join(root, 'tools/host/rv32-interp.js'), 'utf8'));
  const RV = globalThis.typedRv32Interp;
  const b = build(), mem = new Uint8Array((0x100000 + b.data.length + 0x10000 + 15) & ~15);
  mem.set(b.data, 0x100000);
  const dv = new DataView(mem.buffer);
  const off = (k) => dv.getUint32(b.syms.PPU_OFFSETS + 4 * k, true);
  const P = b.syms.P, prog = { image: new Uint8Array(b.text), entries: { ref: b.syms.ppu_span_ref, vec: b.syms.ppu_span_vec }, relocations: [] };
  // a VRAM of pseudo-random bytes, scrolled, with the window on part of the screen
  let s = 1;
  for (let i = 0; i < 0x2000; i++) { s = (s * 1103515245 + 12345) >>> 0; mem[P + off(0) + i] = s >>> 24; }
  const regs = { 2: 0xf1, 3: 37, 4: 101, 5: 0xe4, 8: 70, 9: 47 }; // lcdc (window, bg, 0x8000 tiles), scy, scx, bgp, wy, wx
  for (const [k, v] of Object.entries(regs)) mem[P + off(+k)] = v;
  dv.setInt16(P + off(11), -1, true);
  const fb = P + off(10);
  for (const [y, p0, p1] of [[3, 0, 160], [80, 5, 77], [80, 77, 160], [100, 33, 34], [143, 0, 160]]) {
    mem.fill(9, fb + y * 160, fb + y * 160 + 160);
    RV.run(prog, 'ref', [P, y, p0, p1], mem, { memory: mem, vector: true, checks: false });
    const want = mem.slice(fb + y * 160, fb + y * 160 + 160);
    mem.fill(9, fb + y * 160, fb + y * 160 + 160);
    RV.run(prog, 'vec', [P, y, p0, p1], mem, { memory: mem, vector: true, checks: false });
    assert.deepEqual(mem.slice(fb + y * 160, fb + y * 160 + 160), want, `line ${y}, ${p0}-${p1}`);
  }
}
console.log('checks/12-picture.js: ok');
