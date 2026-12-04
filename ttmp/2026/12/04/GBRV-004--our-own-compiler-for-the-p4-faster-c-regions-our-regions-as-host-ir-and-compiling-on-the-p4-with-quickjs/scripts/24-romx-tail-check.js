#!/usr/bin/env node
'use strict';
// 24-romx-tail-check.js [GAMES] — does any region have a direct jump that Track A's single horizon test lets through
// after a switch of the ROMX bank? (GBRV-004, review of A1/A2.)
//
// Since A2 the check before a direct jump between blocks is BEFORE(g->horizon, cyc + MAXCYC) alone. GB_RESYNC_ALL
// clamps the horizon, GB_RESYNC_ROMX does not. Code outside bank 0 must stop after any write that may switch banks;
// emit.js tests resync after such a write only when it is not the block's last instruction. A block that ENDS with
// such a write (cut before a leader or at the length limit) and falls through to a known successor in its region
// would therefore run on in the old bank's code. This lists those blocks (pc, bank, the write, the successor), counting
// only writes that can reach 0x0000-0x7FFF, where the MBC is: through HL, DE or BC, or to a constant below 0x8000
// (LDH and LD [C] write 0xFF00-0xFFFF: IO can set only GB_RESYNC_ALL, which clamps the horizon).
// Reads the profiles and ROMs as recomp/gbrv-recomp.js does (cap 32, max block length 48).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..', '..', '..', '..', '..');
const D = require(path.join(root, 'recomp', 'discover.js'));
const R = require(path.join(root, 'recomp', 'regions.js'));
const S = require(path.join(root, 'recomp', 'sm83.js'));
const ROMS = {
  sml: 'Super Mario Land (World) (Rev 1).gb',
  metroid2: 'Metroid II - Return of Samus (World).gb',
  sml2: 'Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb',
};
const games = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(ROMS);
for (const g of games) {
  const rom = fs.readFileSync(path.join(root, 'roms', ROMS[g]));
  const profile = D.emptyProfile();
  const pdir = path.join(root, 'build', 'games', g, 'prof');
  for (const f of fs.readdirSync(pdir).filter((f) => f.endsWith('.txt')).sort())
    D.mergeProfile(profile, D.parseProfile(fs.readFileSync(path.join(pdir, f), 'utf8')));
  const list = D.blocks(D.discover(rom, profile), { maxLen: 48 });
  const groups = R.groupsOf(list, profile, 32);
  const byKey = new Map(list.map((b) => [R.blockKey(b), b]));
  const inBank0 = (b) => b.insns.every((d) => d.next <= 0x4000 && d.pc < 0x4000);
  const mayMbc = (d) => ['hl', 'de', 'bc'].includes(d.e.writes) || (d.e.writes === 'n16' && d.n16 < 0x8000);
  let tails = 0, inside = 0;
  const shown = [];
  for (const group of groups) {
    const keys = new Set(group.map((b) => R.blockKey(b)));
    for (const b of group) {
      const last = b.insns[b.insns.length - 1];
      if (inBank0(b) || !mayMbc(last)) continue;
      tails++;
      const succ = R.successorsOf(b, byKey).filter((k) => keys.has(k));
      if (!succ.length) continue;
      inside++;
      if (shown.length < 5) shown.push(`${b.bank}:${b.pc.toString(16)} ends with ${S.mnemonic(last)} -> ${succ.join(' ')}`);
    }
  }
  console.log(`${g}: ${list.length} blocks; ${tails} banked blocks end with a write that may reach the MBC; ${inside} of them fall through to a block of their own region`);
  for (const s of shown) console.log(`  ${s}`);
}
