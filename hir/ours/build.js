#!/usr/bin/env node
'use strict';
// hir/ours/build.js — one game through Track B Stage 0 (GBRV-004): our regions as Host IR, the book's O2 passes, the
// book's toC, for gcc.
//
//   node hir/ours/build.js --rom ROM --name GAME [--out build/games/GAME/ours] [--profiles build/games/GAME/prof]
//                          [--cap 32] [--target host|rv32] [--per-file 24] [--only N] [--hir] [--opt O2|O1|none]
//                          [--backend c|book] [--norvc] [--post thread,fold,bits,sink|none] [--tag T] [--defines D1,D2]
//                          [--split12 off] [--ra JSON] [--cold] [--chain] [--enter] [--farcall]
//
// The blocks and groups are recomp/gbrv-recomp.js's (recomp/discover.js, recomp/regions.js, max block length 48), so
// the program has the same regions, entry indices and bank tables as the C path. Output (derived from the ROM: never
// commit), with the symbols of a program named GAME_ours:
//   oursNNN.c     PER_FILE region functions per file, printed by hir/ours/print.js
//   bankNN.c, program.c, regions.h   the tables, written by recomp/emit.js emitProgram
//   registry.c    gbrv_programs[] = { &gbrv_program_GAME_ours }
//   oursNNN.hir   (--hir) the optimised Host IR text, for reading
//   stats.json
// --target picks the gb_t layout (hir/ours/gbt.js): host for the x86 checks, rv32 for the P4. --only N builds only the
// first N files (for quick looks). --opt: the book's pass list before printing (default O2; none prints the module as
// built, its registers as C locals of their own widths, uint8_t and uint16_t, and leaves every optimisation to gcc).
// --backend book (Stage 1): no C; each file is printed as RV32 assembler, oursNNN.S, by the book's backend
// (hir/ours/asm.js), for the P4's layout (implies --target rv32); --norvc prints it without compressed instructions
// and relaxation, for the book's RV32 interpreter. --post: hir/ours/bits.js after O2 (fold: constant add chains;
// bits: masks known bits make copies; sink: values used only on one successor move there; thread: edges whose
// constant arguments decide the next block's branch go past it), then the book's cfg, gvn and dce; default
// thread,fold,bits,sink for --backend book, else none.
// --tag: the program's name (default GAME_ours): its symbols are gbrv_T_r<i> and gbrv_program_T, so two variants can be
// linked into one firmware. --defines: the preprocessor definitions of the build that links the output (the gb_t
// layout depends on them, e.g. GB_HRAM_ALIGN=4); layout_check.c (written beside the tables) asserts that layout.
// --split12 off: for the book backend, build large gb_t offsets at each access as before (hir/ours/module.js at()).
// --ra: options for the book's register allocator, as JSON (lib/hir/rv32/regalloc.js: callSaves, shrinkWrap, ...).
// --cold: print each region's cold blocks (slow paths, exits) after its hot ones (hir/ours/asm.js).
// --chain: enter a known successor in another region by a tail call, not through the dispatcher (hir/ours/module.js
//          regionsModule's chain; with the C printer too, for the host's lockstep check).
// --enter: with --chain and the book backend: regions save no callee-saved register; one entry routine per dispatcher
//          call does (hir/ours/asm.js stripSaves, hir/ours/chain.js chainS).
// --farcall: calls of the slow paths through t1, not ra (hir/ours/asm.js).
const fs = require('fs');
const path = require('path');
const D = require('../../recomp/discover.js');
const R = require('../../recomp/regions.js');
const E = require('../../recomp/emit.js');
const BOOK = path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book');
const IR = require(path.join(BOOK, 'lib/hir/ir.js'));
const TX = require(path.join(BOOK, 'lib/hir/text.js'));
const P = require(path.join(BOOK, 'lib/hir/passes.js'));
const { layoutFor, layoutCheck } = require('./gbt.js');
const { regionsModule, REGS } = require('./module.js');
const { printC } = require('./print.js');
const { toAsmOurs } = require('./asm.js');
const { cleanup } = require('./bits.js');
const { chainC, chainS } = require('./chain.js');

const argv = process.argv.slice(2);
const opt = { cap: 32, target: 'host', 'per-file': 24, hir: false, opt: 'O2', backend: 'c', norvc: false, post: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--hir' || a === '--norvc' || a === '--cold' || a === '--chain' || a === '--enter' || a === '--farcall') opt[a.slice(2)] = true;
  else opt[a.slice(2)] = argv[++i];
}
if (opt.backend === 'book') opt.target = 'rv32';
if (opt.post === null) opt.post = opt.backend === 'book' ? 'thread,fold,bits,sink' : 'none';
if (opt.backend === 'book' && opt.opt === 'none') throw new Error('hir/ours: the book backend needs SSA (--opt O1 or O2)');
if (!opt.rom || !opt.name) throw new Error('usage: hir/ours/build.js --rom ROM --name GAME [--target host|rv32]');
const name = opt.name.replace(/\W/g, '_');
const tag = (opt.tag || `${name}_ours`).replace(/\W/g, '_');
const defines = opt.defines ? opt.defines.split(',').filter(Boolean) : [];
const out = path.resolve(opt.out || `build/games/${name}/ours`);
const profDir = opt.profiles || `build/games/${name}/prof`;
const perFile = +opt['per-file'];
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (/\.(c|h|hir|S)$/.test(f)) fs.unlinkSync(path.join(out, f));

const rom = fs.readFileSync(opt.rom);
const nbanks = rom.length / 0x4000;
// constant reads of 0x0000-0x3FFF are folded with bank 0: right while MBC1 mode 1 cannot remap it (ROMs of at most
// 32 banks, where the mode-1 bank there is (mbc_hi << 5) & 31 = 0; runtime/gb_core.c mbc_write)
if (nbanks > 32) throw new Error(`hir/ours: ${nbanks} banks; bank 0 could be remapped (MBC1 mode 1), not supported`);

const t0 = Date.now();
const profile = D.emptyProfile();
for (const f of fs.readdirSync(profDir).filter((f) => f.endsWith('.txt')).sort())
  D.mergeProfile(profile, D.parseProfile(fs.readFileSync(path.join(profDir, f), 'utf8')));
const found = D.discover(rom, profile);
const list = D.blocks(found, { maxLen: 48 });
const groups = R.groupsOf(list, profile, +opt.cap);
const byKey = new Map(list.map((b) => [R.blockKey(b), b]));
const L = { ...layoutFor(opt.target, { defines }), split12: opt.backend === 'book' && opt.split12 !== 'off' };
if (opt.enter && !(opt.chain && opt.backend === 'book')) throw new Error('hir/ours: --enter needs --chain and the book backend');
// every block's region function and entry index, as recomp/emit.js emitProgram's tables have them
const chain = opt.chain ? new Map() : null;
if (chain) groups.forEach((gr, gi) => gr.forEach((b, i) => chain.set(R.blockKey(b), { sym: `gbrv_${tag}_r${gi}`, entry: i, maxcyc: b.maxcyc })));
const log = (...a) => console.error(`[hir/ours ${name}]`, ...a);
log(`${list.length} blocks, ${groups.length} regions, target ${opt.target} (ptr ${L.ptr})`);

const NARROW = { npc: 'uint16_t' };
for (const [n, [, w]] of Object.entries(REGS)) NARROW[n] = w === 8 ? 'uint8_t' : 'uint16_t';
const count = (m) => m.funcs.reduce((a, f) => a + f.blocks.reduce((x, b) => x + b.insts.length + 1, 0), 0);
if (opt.opt !== 'none' && !Array.isArray(P[opt.opt])) throw new Error(`hir/ours: no pass list ${opt.opt}`);
const stats = { name, tag, target: opt.target, opt: opt.opt, post: opt.post, backend: opt.backend, blocks: list.length, regions: groups.length, files: 0, hirBefore: 0, hirAfter: 0, buildMs: 0, o2Ms: 0, printMs: 0, cBytes: 0 };
const nfiles = Math.ceil(groups.length / perFile);
const only = opt.only ? Math.min(+opt.only, nfiles) : nfiles;
for (let f = 0; f < only; f++) {
  const chunk = groups.slice(f * perFile, (f + 1) * perFile);
  let t = Date.now();
  const m = regionsModule(rom, chunk, f * perFile, byKey, L, tag, { chain });
  IR.verify(m);
  stats.hirBefore += count(m);
  stats.buildMs += Date.now() - t;
  t = Date.now();
  let o = opt.opt === 'none' ? m : P.optimize(m, P[opt.opt]).m;
  IR.verify(o);
  if (opt.post !== 'none') {
    if (opt.opt === 'none') throw new Error('hir/ours: --post needs SSA (--opt O1 or O2)');
    const want = new Set(opt.post.split(','));
    const r = cleanup(o, { fold: want.has('fold'), bits: want.has('bits'), sink: want.has('sink'), thread: want.has('thread') });
    for (const [k, n] of Object.entries(r.stats)) stats[k] = (stats[k] || 0) + n;
    o = P.optimize(r.m, ['cfg', 'gvn', 'dce']).m;
    IR.verify(o);
  }
  stats.hirAfter += count(o);
  stats.o2Ms += Date.now() - t;
  t = Date.now();
  const tagf = String(f).padStart(3, '0');
  let c;
  if (opt.backend === 'book') {
    const r = toAsmOurs(o, { file: `${tag}${tagf}`, rvc: !opt.norvc, ra: opt.ra ? JSON.parse(opt.ra) : {}, cold: !!opt.cold, enter: opt.enter ? tag : null, farcall: !!opt.farcall });
    c = r.S;
    for (const k of ['machineInsts', 'hostCalls', 'jumpTables', 'andi255', 'coldBlocks', 'tailCalls', 'savesStripped']) stats[k] = (stats[k] || 0) + r.stats[k];
    fs.writeFileSync(path.join(out, `ours${tagf}.S`), c);
  } else {
    c = printC(o, { header: `/* generated by hir/ours/build.js (GBRV-004 Stage 0) from a Game Boy ROM: never commit */\n`, narrow: opt.opt === 'none' ? NARROW : null });
    fs.writeFileSync(path.join(out, `ours${tagf}.c`), c);
  }
  if (opt.hir) fs.writeFileSync(path.join(out, `ours${tagf}.hir`), TX.print(o));
  stats.printMs += Date.now() - t;
  stats.cBytes += c.length;
  stats.files++;
  if (f % 4 === 3 || f === only - 1) log(`file ${f + 1}/${only}`);
}

// the tables: recomp/emit.js's, for the same groups (its region C files are not used)
const files = E.emitProgram(tag, crc32(rom), nbanks, list, groups);
for (const [f, text] of Object.entries(files)) if (!/^rgn\d+\.c$/.test(f)) fs.writeFileSync(path.join(out, f), text);
if (chain && opt.enter) fs.writeFileSync(path.join(out, 'ours_chain.S'), chainS(tag, L, { rvc: !opt.norvc }));
else if (chain) fs.writeFileSync(path.join(out, 'ours_chain.c'), chainC(tag));
fs.writeFileSync(path.join(out, 'layout_check.c'), layoutCheck(L, { defines, what: `build/games/${name}/${path.basename(out)} (hir/ours/build.js)` }));
fs.writeFileSync(
  path.join(out, 'registry.c'),
  `#include "gb.h"\nextern const gb_program gbrv_program_${tag};\nconst gb_program *const gbrv_programs[] = {&gbrv_program_${tag}, 0};\n`,
);
stats.ms = Date.now() - t0;
fs.writeFileSync(path.join(out, 'stats.json'), JSON.stringify(stats, null, 1) + '\n');
log(JSON.stringify(stats));

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
