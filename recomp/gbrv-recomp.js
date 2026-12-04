#!/usr/bin/env node
'use strict';
// gbrv-recomp.js — recompile a Game Boy ROM into C blocks for the gb-riscv32 runtime.
//
//   node recomp/gbrv-recomp.js --rom ROM --name NAME --out DIR [--profile FILE ...] [--max-len N] [--region-cap N]
//
// Reads the ROM and one or more profiles (gbrv-host-profile --profile, or --misses lists), discovers the code
// (recomp/discover.js), cuts it into blocks, groups the blocks into regions of at most --region-cap blocks (default
// 32; recomp/regions.js) and writes DIR/regions.h, DIR/rgnNNN.c, DIR/bankNN.c, DIR/program.c and DIR/stats.json.
// The output is derived from the ROM: it lives under build/ and is never committed.

const fs = require('fs'), path = require('path');
const D = require('./discover.js');
const E = require('./emit.js');
const R = require('./regions.js');

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return (c ^ 0xffffffff) >>> 0;
}

function main(argv) {
  const opt = { profiles: [], maxLen: 48, cap: 32 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === '--rom') { opt.rom = v; i++; }
    else if (a === '--name') { opt.name = v; i++; }
    else if (a === '--out') { opt.out = v; i++; }
    else if (a === '--profile') { opt.profiles.push(v); i++; }
    else if (a === '--max-len') { opt.maxLen = +v; i++; }
    else if (a === '--region-cap') { opt.cap = +v; i++; }
    else throw new Error(`unknown option ${a}`);
  }
  if (!opt.rom || !opt.name || !opt.out) throw new Error('usage: gbrv-recomp.js --rom ROM --name NAME --out DIR [--profile F ...]');
  const rom = fs.readFileSync(opt.rom);
  const nbanks = rom.length / 0x4000;
  const profile = D.emptyProfile();
  for (const p of opt.profiles) {
    if (!fs.existsSync(p)) continue;
    D.mergeProfile(profile, D.parseProfile(fs.readFileSync(p, 'utf8')));
  }
  const t0 = Date.now();
  const found = D.discover(rom, profile);
  const list = D.blocks(found, { maxLen: opt.maxLen });
  const groups = R.groupsOf(list, profile, opt.cap);
  const files = E.emitProgram(opt.name, crc32(rom), nbanks, list, groups);
  fs.mkdirSync(opt.out, { recursive: true });
  for (const f of fs.readdirSync(opt.out)) if (/^bank[0-9a-f]+\.c$|^rgn[0-9]+\.c$|^regions\.h$|^program\.c$/.test(f)) fs.unlinkSync(path.join(opt.out, f));
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(opt.out, f), text);
  const covered = [...profile.executed].filter((k) => found.insns.has(k)).length;
  const insnsPerBank = new Array(nbanks).fill(0);
  for (const d of found.insns.values()) insnsPerBank[d.pc < 0x4000 ? 0 : d.bank]++;
  const stats = {
    name: opt.name, rom: path.basename(opt.rom), crc32: crc32(rom).toString(16).padStart(8, '0'), banks: nbanks,
    profileInstructions: profile.executed.size, profileLeaders: profile.leaders.size, profileCovered: covered,
    instructions: found.insns.size, leaders: found.leaders.size, blocks: list.length,
    meanBlockLength: +(list.reduce((s, b) => s + b.insns.length, 0) / Math.max(1, list.length)).toFixed(2),
    regionCap: opt.cap, regions: groups.length, largestRegion: Math.max(...groups.map((g) => g.length)),
    regionsOfOne: groups.filter((g) => g.length === 1).length,
    discovery: found.stats, insnsPerBank, cBytes: Object.values(files).reduce((s, t) => s + t.length, 0),
    ms: Date.now() - t0,
  };
  fs.writeFileSync(path.join(opt.out, 'stats.json'), JSON.stringify(stats, null, 1) + '\n');
  console.log(JSON.stringify(stats));
}

main(process.argv.slice(2));
