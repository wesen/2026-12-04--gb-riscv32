#!/usr/bin/env node
'use strict';
// 01-coverage-blocks.js ROM OUT PROFILE... — the block map the coverage dispatcher (02-coverage-run.c) needs.
//
// Runs the recompiler's own discovery and block cutting (recomp/discover.js, the options of recomp/gbrv-recomp.js:
// maxLen 48) over the same profiles, and writes one line per block:
//   B bank pc0 pc1 ... pcN      the block's instruction addresses (hex), first = the block's start
// so the C side can tell a block start, a block's interior and an address in no block apart. The output holds
// addresses only (no ROM bytes) and goes under build/.
const fs = require('fs');
const path = require('path');
const D = require(path.join(__dirname, '../../../../../../recomp/discover.js'));

const [rom, out, ...profiles] = process.argv.slice(2);
if (!rom || !out) throw new Error('usage: 01-coverage-blocks.js ROM OUT PROFILE...');
const bytes = fs.readFileSync(rom);
const prof = D.emptyProfile();
for (const p of profiles) D.mergeProfile(prof, D.parseProfile(fs.readFileSync(p, 'utf8')));
const found = D.discover(bytes, prof);
const list = D.blocks(found, { maxLen: 48 });
const lines = list.map((b) => `B ${b.bank} ${b.insns.map((d) => d.pc.toString(16)).join(' ')}`);
fs.writeFileSync(out, lines.join('\n') + '\n');
console.error(`[01-coverage-blocks] ${list.length} blocks, ${found.insns.size} instructions -> ${out}`);
