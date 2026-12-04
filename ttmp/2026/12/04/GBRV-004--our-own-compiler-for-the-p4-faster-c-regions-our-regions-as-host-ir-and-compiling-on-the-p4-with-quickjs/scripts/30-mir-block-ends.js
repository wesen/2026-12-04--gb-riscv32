#!/usr/bin/env node
'use strict';
// 30-mir-block-ends.js ROM [GAME] — which machine instruction ends each block after the book's allocation, for the
// first 24 regions of GAME (default sml) as Stage 1 builds them (GBRV-004 Stage 2, T1 cold placement): a block that
// ends in a conditional branch falls through to the next block, so blocks can only be moved if none does (or the
// printer adds the jump).
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../../../../../..');
const D = require(path.join(root, 'recomp/discover.js'));
const R = require(path.join(root, 'recomp/regions.js'));
const P = require(path.join(root, 'imports/one-machine-many-targets/book/lib/hir/passes.js'));
const { regionsModule } = require(path.join(root, 'hir/ours/module.js'));
const { layoutFor } = require(path.join(root, 'hir/ours/gbt.js'));
const { cleanup } = require(path.join(root, 'hir/ours/bits.js'));
const { allocateModule } = require(path.join(root, 'hir/rv32/index.js'));
const { layout } = require(path.join(root, 'hir/asm.js'));

const rom = fs.readFileSync(process.argv[2]);
const g = process.argv[3] || 'sml';
const prof = D.emptyProfile();
const pdir = path.join(root, 'build/games', g, 'prof');
for (const f of fs.readdirSync(pdir)) D.mergeProfile(prof, D.parseProfile(fs.readFileSync(path.join(pdir, f), 'utf8')));
const list = D.blocks(D.discover(rom, prof), { maxLen: 48 });
const groups = R.groupsOf(list, prof, 32);
const byKey = new Map(list.map((b) => [R.blockKey(b), b]));
const L = { ...layoutFor('rv32'), split12: true };
let m = P.optimize(regionsModule(rom, groups.slice(0, 24), 0, byKey, L, `${g}_ours`), P.O2).m;
m = P.optimize(cleanup(m).m, ['cfg', 'gvn', 'dce']).m;
const ends = {};
let blocks = 0;
for (const mf of allocateModule(m, { layout: layout(m) }).filter(Boolean))
  for (const b of mf.blocks) {
    blocks++;
    const k = b.insts.length ? b.insts[b.insts.length - 1].op : '(empty)';
    ends[k] = (ends[k] || 0) + 1;
  }
console.log(`${blocks} blocks; last instruction:`, ends);
