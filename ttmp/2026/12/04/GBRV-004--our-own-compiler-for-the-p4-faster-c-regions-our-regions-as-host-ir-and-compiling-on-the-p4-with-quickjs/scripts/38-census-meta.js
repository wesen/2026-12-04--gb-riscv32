#!/usr/bin/env node
'use strict';
// 38-census-meta.js ROM OUT PROFILE... — GBRV-004 Stage 2 census: the regions of a game's C path, as metadata for the
// instrumented dispatcher (38-census-run.c).
//
// Reproduces recomp/gbrv-recomp.js's discovery, blocks and groups with its own modules and options (block maxLen 48,
// region cap 32, the profiles in the order given) and writes one line per region and per block:
//   R gi nblocks                      region gi (the function gbrv_GAME_r<gi>) has nblocks blocks
//   B gi i bank pc kind next target   block i of region gi (its entry index): bank (0 for 0x0000-0x3FFF), start pc,
//                                     the kind of its last instruction (sm83.js: seq, jp, jr, jpcc, jrcc, call, callcc,
//                                     rst, ret, retcc, reti, jphl, halt, stop, ei, illegal), that instruction's
//                                     fall-through pc and constant target (- if none); pcs in hex
// 38-census-run.c checks every bank table entry of the generated C against these lines (pc, entry index, one function
// per region), so a mismatch between this file and the C it measures stops the run.
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../../../../../..');
const D = require(path.join(ROOT, 'recomp/discover.js'));
const R = require(path.join(ROOT, 'recomp/regions.js'));

const [romPath, outPath, ...profiles] = process.argv.slice(2);
if (!romPath || !outPath || !profiles.length) throw new Error('usage: 38-census-meta.js ROM OUT PROFILE...');
const rom = fs.readFileSync(romPath);
const profile = D.emptyProfile();
for (const p of profiles) D.mergeProfile(profile, D.parseProfile(fs.readFileSync(p, 'utf8')));
const found = D.discover(rom, profile);
const list = D.blocks(found, { maxLen: 48 });
const groups = R.groupsOf(list, profile, 32);
const hex = (v) => v.toString(16).padStart(4, '0');
const out = [`# 38-census-meta.js ${path.basename(romPath)}: ${groups.length} regions, ${list.length} blocks`];
groups.forEach((g, gi) => {
  out.push(`R ${gi} ${g.length}`);
  g.forEach((b, i) => {
    const last = b.insns[b.insns.length - 1];
    out.push(`B ${gi} ${i} ${b.bank} ${hex(b.pc)} ${last.e.kind} ${hex(last.next)} ${last.target === undefined ? '-' : hex(last.target)}`);
  });
});
fs.writeFileSync(outPath, out.join('\n') + '\n');
console.log(`${path.basename(outPath)}: ${groups.length} regions, ${list.length} blocks`);
