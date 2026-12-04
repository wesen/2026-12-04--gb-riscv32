'use strict';
// Two other emulators' cost on the book's games, built by clang -O2 for RV32IM
// exactly as the book's C is (tools/host/tiers.js build) and run on the same
// interpreter, with and without drawing: Peanut-GB, one header of C meant for
// microcontrollers, and gnuboy as retro-go ships it for ESP32 handhelds.
// Neither is part of the book; their sources are fetched by hand into the
// folders below (or those PEANUT_GB and GNUBOY name), and the commit of each is
// recorded with the results. Sound is off in both: Peanut-GB without
// ENABLE_SOUND, gnuboy with its sound module replaced by one that stores the
// registers and mixes nothing (gnuboy-sound.c). Each game gets the key script
// of tools/hir/hosted.js. The C they need beside their own is in this folder:
// libc.c, the headers in shim/, and a driver for each, run-peanut.c and
// run-gnuboy.c.
//
//   node tools/ppu/others.js       writes checks/out/ppu-others.json
const fs = require('fs'),
  path = require('path'),
  os = require('os'),
  { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const T = require(path.join(root, 'tools/host/tiers.js'));
const G = require(path.join(root, 'lib/gb/games.js'));
const { SCRIPT, FRAMES } = require(path.join(root, 'tools/hir/hosted.js'));

const PEANUT = process.env.PEANUT_GB || '/home/claude/thirdparty/peanut-gb/src';
const GNUBOY =
  process.env.GNUBOY ||
  '/home/claude/thirdparty/retro-go/src/retro-core/components/gnuboy';

// the frames at which each key is held, as C: a table of [frame, mask]
function keyTable(bits, script = SCRIPT, frames = FRAMES) {
  const held = new Set(),
    rows = [];
  for (let f = 0; f < frames; f++) {
    const k = script.get(f);
    if (k) k[1] ? held.add(k[0]) : held.delete(k[0]);
    rows.push([...held].reduce((a, key) => a | bits[key], 0));
  }
  return `static const uint8_t KEYS[FRAMES] = {${rows.join(',')}};`;
}

// the book's games leave the header's checksum 0, and Peanut-GB will not start
// a cartridge whose checksum is wrong: the copy given to the two has it
function withChecksum(rom) {
  const out = Uint8Array.from(rom);
  let x = 0;
  for (let a = 0x134; a <= 0x14c; a++) x = (x - out[a] - 1) & 255;
  out[0x14d] = x;
  return out;
}

// the buttons, as each of the two numbers them in its pad byte
const BITS = {
  peanut: {
    ...{ a: 0x01, b: 0x02, select: 0x04, start: 0x08 },
    ...{ right: 0x10, left: 0x20, up: 0x40, down: 0x80 },
  },
  gnuboy: {
    ...{ right: 0x01, left: 0x02, up: 0x04, down: 0x08 },
    ...{ a: 0x10, b: 0x20, select: 0x40, start: 0x80 },
  },
};

// one program: the game, its keys, and the driver for the emulator
// (tools/ppu/run-peanut.c or run-gnuboy.c), which brings in libc.c; with
// { sound: 1 }, the emulator's sound too (tools/apu/others.js)
function program(which, rom0, draw, { script = SCRIPT, frames = FRAMES, sound = 0 } = {}) {
  const rom = withChecksum(rom0);
  return [
    '#include <stdint.h>',
    `#define DRAW ${draw ? 1 : 0}`,
    `#define FRAMES ${frames}`,
    ...(sound ? [`#define SOUND ${sound}`] : []),
    `static const uint8_t ROM[${rom.length}] = {${rom.join(',')}};`,
    keyTable(BITS[which], script, frames),
    `#include "${path.join(__dirname, `run-${which}.c`)}"`,
  ].join('\n');
}

function measure(which, rom, draw, dir, opts = {}) {
  const name = `${which}-${draw}${opts.sound ? '-sound' : ''}`;
  const b = T.build(program(which, rom, draw, opts), dir, name, null, [
    `-I${path.join(__dirname, 'shim')}`,
    `-I${which === 'peanut' ? PEANUT : GNUBOY}`,
    ...(which === 'peanut' && opts.sound ? [`-I${path.join(PEANUT, 'examples/sdl2/minigb_apu')}`] : []),
    '-w',
  ]);
  const r = T.run(b);
  return { steps: r.steps, textBytes: b.textBytes };
}

const commit = (dir) =>
  execFileSync('git', ['-C', dir, 'log', '-1', '--format=%H'], {
    encoding: 'utf8',
  }).trim();

module.exports = { measure, program, commit, PEANUT, GNUBOY };

if (require.main === module) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'others-'));
  const out = {
    peanut: {
      url: 'https://github.com/deltabeard/Peanut-GB',
      commit: commit(PEANUT),
    },
    gnuboy: {
      url: 'https://github.com/ducalex/retro-go',
      commit: commit(GNUBOY),
    },
    frames: FRAMES,
    games: {},
  };
  for (const name of Object.keys(G.games)) {
    const rom = G.games[name].rom;
    out.games[name] = {};
    for (const which of ['peanut', 'gnuboy']) {
      out.games[name][which] = {
        noDraw: measure(which, rom, false, dir),
        draw: measure(which, rom, true, dir),
      };
      console.log(name, which, JSON.stringify(out.games[name][which]));
    }
  }
  fs.writeFileSync(
    path.join(root, 'checks/out/ppu-others.json'),
    JSON.stringify(out, null, 1) + '\n',
  );
}
