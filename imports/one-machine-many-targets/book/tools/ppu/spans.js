'use strict';
// Chapter 12's renderers on the book's RV32 interpreter, beside the full
// machine's own PPU: each span the machine's PPU draws, a C renderer
// (lib/ppu/span.c, compiled by clang -O2 for RV32IM) draws too, from the same
// VRAM, OAM and registers, and the pixels must be the same. The cost is the
// RV32 instructions the renderer retires per pixel drawn.
//
//   node tools/ppu/spans.js            the book's games: checks/out/ppu.json
//   node tools/ppu/spans.js game.gb    one cartridge, nothing written
const fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  os = require('os');
const root = path.join(__dirname, '..', '..');
const T = require(path.join(root, 'tools/host/tiers.js'));
const G = require(path.join(root, 'lib/gb/games.js'));
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));
if (!globalThis.typedRv32Interp)
  vm.runInThisContext(
    fs.readFileSync(path.join(root, 'tools/host/rv32-interp.js'), 'utf8'),
  );
const RV = globalThis.typedRv32Interp;
const W = 160,
  H = 144;
const SCRIPT = require(path.join(root, 'tools/hir/hosted.js')).SCRIPT;

const SRC = fs.readFileSync(path.join(root, 'lib/ppu/span.c'), 'utf8');
let built = null;
function build() {
  if (built) return built;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppu-'));
  const src = `${SRC}\nstruct ppu P;\nvoid run(void) {}\n`;
  built = T.build(src, dir, 'span', null, ['-w']);
  return built;
}

// run a cartridge on the full machine for `frames` frames, with renderer `fn`
// drawing every span beside the machine's own draw
function play(rom, fn, { frames = 600, script = SCRIPT } = {}) {
  const b = build();
  const size = (0x100000 + b.data.length + 0x10000 + 15) & ~15;
  const mem = new Uint8Array(size);
  mem.set(b.data, 0x100000);
  const dv = new DataView(mem.buffer);
  const offs = [];
  for (let k = 0; k < 13; k++)
    offs.push(dv.getUint32(b.syms.PPU_OFFSETS + 4 * k, true));
  const [
    oV,
    oO,
    oLcdc,
    oScy,
    oScx,
    oBgp,
    oObp0,
    oObp1,
    oWy,
    oWx,
    oFb,
    oLineOf,
  ] = offs;
  const P = b.syms.P;
  const program = {
    image: new Uint8Array(b.text),
    entries: { [fn]: b.syms[fn], frame: b.syms.ppu_frame_start },
    relocations: [],
  };
  const counts = new Uint32Array(b.text.length >>> 2);
  const m = new FullMachine(rom, { engine: 'blocks' });
  // the machine's VRAM and OAM are the renderer's: one copy
  m.vram = mem.subarray(P + oV, P + oV + 0x2000);
  m.oam = mem.subarray(P + oO, P + oO + 0xa0);
  dv.setInt16(P + oLineOf, -1, true);
  const ppu = m.ppu;
  let steps = 0,
    pixels = 0,
    spans = 0,
    bad = null;
  const call = (entry, args) => {
    const r = RV.run(program, entry, args, mem, {
      memory: mem,
      counts,
      limit: 1e9,
      checks: false,
      vector: true,
    });
    if (r.trap) throw new Error(`trap in ${entry}`);
    return r.steps;
  };
  const lineStart = ppu.lineStart.bind(ppu);
  ppu.lineStart = (y, Tt) => {
    if (y === 0) call('frame', [P]);
    lineStart(y, Tt);
  };
  const draw = ppu.draw.bind(ppu);
  ppu.draw = (y, p0, p1) => {
    const regs = [
      [oLcdc, ppu.lcdc],
      [oScy, ppu.scy],
      [oScx, ppu.scx],
      [oBgp, ppu.bgp],
      [oObp0, ppu.obp0],
      [oObp1, ppu.obp1],
      [oWy, ppu.wy],
      [oWx, ppu.wx],
    ];
    for (const [o, v] of regs) mem[P + o] = v;
    steps += call(fn, [P, y, p0, p1]);
    pixels += p1 - p0;
    spans++;
    draw(y, p0, p1);
    if (!bad)
      for (let x = p0; x < p1; x++)
        if (mem[P + oFb + y * W + x] !== ppu.fb[y * W + x]) {
          bad = { y, x, frame: ppu.frames };
          break;
        }
  };
  for (let f = 0; f < frames; f++) {
    const k = script.get(f);
    if (k) m.press(k[0], !!k[1]);
    m.runFrames(1);
    if (bad)
      throw new Error(
        `${fn}: pixel ${bad.x},${bad.y} of frame ${bad.frame} differs`,
      );
  }
  const prof = RV.profile(
    { image: new Uint8Array(b.text), entries: b.funcs },
    counts,
  );
  const where = Object.fromEntries(
    prof
      .filter((r) => r.steps)
      .map((r) => [r.name, +(r.steps / pixels).toFixed(2)]),
  );
  return {
    frames,
    where,
    spans,
    pixels,
    steps,
    perPixel: +(steps / pixels).toFixed(2),
    pixelsPerSpan: +(pixels / spans).toFixed(1),
    textBytes: b.textBytes,
  };
}

if (require.main === module) {
  const file = process.argv[2];
  if (file) {
    const rom = new Uint8Array(fs.readFileSync(file));
    const script = new Map([
      [250, ['start', 1]],
      [256, ['start', 0]],
      [330, ['start', 1]],
      [336, ['start', 0]],
    ]);
    for (const fn of [
      'ppu_span_ref',
      'ppu_span',
      'ppu_span_packed',
      'ppu_span_words',
      'ppu_span_vec',
    ])
      console.log(fn, JSON.stringify(play(rom, fn, { frames: 700, script })));
  } else {
    const out = {};
    for (const name of Object.keys(G.games)) {
      out[name] = {};
      for (const fn of [
        'ppu_span_ref',
        'ppu_span',
        'ppu_span_packed',
        'ppu_span_words',
        'ppu_span_vec',
      ])
        out[name][fn] = play(G.games[name].rom, fn);
      console.log(name, JSON.stringify(out[name]));
    }
    fs.writeFileSync(
      path.join(root, 'checks/out/ppu.json'),
      JSON.stringify(out, null, 1) + '\n',
    );
  }
}

// a renderer for another machine's host (lib/hir/devices.js's machineHost):
// draw(ppu, y, p0, p1) draws the span with C renderer `fn` from ppu's
// registers, VRAM and OAM, checks its pixels against ppu's own, and returns
// the RV32 instructions it took
function renderer(fn) {
  const b = build();
  const size = (0x100000 + b.data.length + 0x10000 + 15) & ~15;
  const mem = new Uint8Array(size);
  mem.set(b.data, 0x100000);
  const dv = new DataView(mem.buffer);
  const offs = [];
  for (let k = 0; k < 13; k++)
    offs.push(dv.getUint32(b.syms.PPU_OFFSETS + 4 * k, true));
  const [oV, oO, oLcdc, oScy, oScx, oBgp, oObp0, oObp1, oWy, oWx, oFb, oLine] =
    offs;
  const P = b.syms.P;
  dv.setInt16(P + oLine, -1, true);
  const program = {
    image: new Uint8Array(b.text),
    entries: { [fn]: b.syms[fn], frame: b.syms.ppu_frame_start },
    relocations: [],
  };
  const call = (entry, args) => {
    const r = RV.run(program, entry, args, mem, {
      memory: mem,
      limit: 1e9,
      checks: false,
      vector: true,
    });
    if (r.trap) throw new Error(`trap in ${entry}`);
    return r.steps;
  };
  return (ppu, y, p0, p1) => {
    let steps = 0;
    if (y === 0 && p0 === 0) steps += call('frame', [P]);
    mem.set(ppu.m.vram, P + oV);
    mem.set(ppu.m.oam, P + oO);
    const regs = [
      [oLcdc, ppu.lcdc],
      [oScy, ppu.scy],
      [oScx, ppu.scx],
      [oBgp, ppu.bgp],
      [oObp0, ppu.obp0],
      [oObp1, ppu.obp1],
      [oWy, ppu.wy],
      [oWx, ppu.wx],
    ];
    for (const [o, v] of regs) mem[P + o] = v;
    steps += call(fn, [P, y, p0, p1]);
    for (let x = p0; x < p1; x++)
      if (mem[P + oFb + y * W + x] !== ppu.fb[y * W + x])
        throw new Error(`${fn}: pixel ${x},${y} differs`);
    return steps;
  };
}

module.exports = { play, build, renderer };
