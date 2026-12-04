#!/usr/bin/env node
'use strict';
// hir/p4/records.js — the whole-ROM half of GBRV-004 Stage 3, on the host: the region records the P4 compiles from.
//
// The P4 cannot run discovery (137 MB of JS heap for SML under QuickJS, design doc 01 §7.4.3), so the host runs it
// once per game, exactly as hir/ours/build.js does (recomp/discover.js, blocks of at most 48 instructions,
// recomp/regions.js groups with the same cap), and writes what the device needs to rebuild each region from the ROM:
//
//   { "v": 1, "name": "sml", "crc32": "...", "nbanks": 4, "cap": 32, "blocks": 1602,
//     "regions": [ [[bank, pc, n], ...], ... ] }       region k: its blocks, in group order; n = instruction count
//
// No ROM bytes: a block is (bank, start pc, how many instructions); the device decodes them again from its own copy of
// the ROM (hir/p4/compile.js blocksOf). Region k is hir/ours/build.js's region k (gbrv_<tag>_r<k>), so the device's
// code for it can be compared with the AOT engines' code for it. The records are derived from the ROM: build output,
// never committed.
//
//   node hir/p4/records.js --rom ROM --name GAME [--profiles build/games/GAME/prof] [--cap 32]
//                          [--out build/games/GAME/p4/regions.json]
//   recordsOf(rom, profile, cap) -> { regions, blocks, groups }      (for tests: the blocks and groups as well)
const D = require('../../recomp/discover.js');
const R = require('../../recomp/regions.js');

function recordsOf(rom, profile, cap = 32) {
  const found = D.discover(rom, profile);
  const blocks = D.blocks(found, { maxLen: 48 });
  const groups = R.groupsOf(blocks, profile, cap);
  const regions = groups.map((g) => g.map((b) => [b.bank, b.pc, b.insns.length]));
  return { regions, blocks, groups };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const argv = process.argv.slice(2);
  const opt = { cap: 32 };
  for (let i = 0; i < argv.length; i++) opt[argv[i].slice(2)] = argv[++i];
  if (!opt.rom || !opt.name) throw new Error('usage: hir/p4/records.js --rom ROM --name GAME');
  const name = opt.name.replace(/\W/g, '_');
  const profDir = opt.profiles || `build/games/${name}/prof`;
  const out = path.resolve(opt.out || `build/games/${name}/p4/regions.json`);
  const rom = fs.readFileSync(opt.rom);
  const profile = D.emptyProfile();
  for (const f of fs.readdirSync(profDir).filter((f) => f.endsWith('.txt')).sort())
    D.mergeProfile(profile, D.parseProfile(fs.readFileSync(path.join(profDir, f), 'utf8')));
  const { regions, blocks } = recordsOf(rom, profile, +opt.cap);
  const rec = { v: 1, name, crc32: crc32(rom).toString(16).padStart(8, '0'), nbanks: rom.length / 0x4000, cap: +opt.cap, blocks: blocks.length, regions };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // one region per line: small, and a diff shows which regions changed
  fs.writeFileSync(out, JSON.stringify({ ...rec, regions: [] }).replace(/\[\]\}$/, '[\n') + regions.map((r) => JSON.stringify(r)).join(',\n') + '\n]}\n');
  console.error(`[p4 records ${name}] ${blocks.length} blocks, ${regions.length} regions -> ${path.relative(process.cwd(), out)}`);
}

module.exports = { recordsOf, crc32 };
