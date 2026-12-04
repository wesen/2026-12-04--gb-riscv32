'use strict';
// The book's two games on the compiled templates engine with the full machine's
// devices (lib/hir/hosted.js, lib/hir/host.js), against the full machine
// itself: every frame's picture and every frame's T must be the same. Each game
// plays the same script of keys on both sides. The cost is RV32 instructions
// per guest M-cycle, over all M-cycles and over those the CPU was awake (a
// halted CPU costs the compiled code nothing: the host skips to the next device
// event).
//
//   node tools/hir/hosted.js            writes checks/out/hir-hosted.json
//   node tools/hir/hosted.js game.gb    one cartridge, nothing written
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const root = path.join(__dirname, '..', '..');
const G = require(path.join(root, 'lib/gb/games.js'));
const { hosted } = require(path.join(root, 'lib/hir/hosted.js'));
const { host } = require(path.join(root, 'lib/hir/host.js'));
const P = require(path.join(root, 'lib/hir/passes.js'));
const { compile } = require(path.join(root, 'lib/hir/rv32/index.js'));
const { FullMachine } = require(path.join(root, 'lib/gb/full.js'));

const FRAMES = 600;
// frame -> [key, down]: START, then a few turns and a button
const SCRIPT = new Map([
  [60, ['start', 1]],
  [66, ['start', 0]],
  [200, ['up', 1]],
  [210, ['up', 0]],
  [300, ['left', 1]],
  [310, ['left', 0]],
  [400, ['down', 1]],
  [410, ['down', 0]],
  [450, ['a', 1]],
  [456, ['a', 0]],
  [500, ['right', 1]],
  [530, ['right', 0]],
]);
const hash = (fr) => crypto.createHash('md5').update(fr).digest('hex');

function play(rom, pipeline, frames = FRAMES) {
  let m = hosted(rom);
  if (pipeline.length) m = P.optimize(m, pipeline).m;
  const img = compile(m),
    h = host(rom, img),
    ref = new FullMachine(rom, { engine: 'step' });
  for (let f = 0; f < frames; f++) {
    const k = SCRIPT.get(f);
    if (k) {
      h.press(k[0], !!k[1]);
      ref.press(k[0], !!k[1]);
    }
    h.runFrames(1);
    ref.runFrames(1);
    if (hash(h.frame) !== hash(ref.frame) || h.m.t !== ref.t)
      throw new Error(`frame ${f} differs from the machine's`);
  }
  const awake = h.mcycles - h.halted;
  return {
    frames,
    mcycles: h.mcycles,
    awake: +(awake / h.mcycles).toFixed(4),
    per: +(h.steps / h.mcycles).toFixed(2),
    perAwake: +(h.steps / awake).toFixed(2),
    slices: h.slices,
    hostSteps: h.hostSteps,
    textBytes: img.textBytes,
  };
}

if (require.main === module) {
  const file = process.argv[2];
  if (file) {
    const rom = new Uint8Array(fs.readFileSync(file));
    for (const [label, pipe] of [
      ['none', []],
      ['O2', P.O2],
    ])
      console.log(label, JSON.stringify(play(rom, pipe, 1500)));
  } else {
    const out = {};
    for (const name of Object.keys(G.games)) {
      out[name] = {
        none: play(G.games[name].rom, []),
        O2: play(G.games[name].rom, P.O2),
      };
      console.log(name, JSON.stringify(out[name]));
    }
    fs.writeFileSync(
      path.join(root, 'checks/out/hir-hosted.json'),
      JSON.stringify(out, null, 1) + '\n',
    );
  }
}

module.exports = { play, SCRIPT, FRAMES };
