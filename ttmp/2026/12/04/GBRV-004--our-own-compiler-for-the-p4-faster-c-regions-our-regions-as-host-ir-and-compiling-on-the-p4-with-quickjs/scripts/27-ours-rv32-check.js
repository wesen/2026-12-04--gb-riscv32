#!/usr/bin/env node
'use strict';
// 27-ours-rv32-check.js GAME VARIANT [FRAMES] — run 26-ours-rv32-elf.sh's program (our whole emulator, RV32IM) in the
// book's RV32 interpreter (tools/host/rv32-interp.js, its calling-convention checks on) and compare every frame's hash
// line with our reference list (GBRV-004 B1.2). VARIANT: ours (Stage 1), c (the C path) or interp; FRAMES default 300.
//
// The run: the ROM and each frame's joypad byte (25-keys-dump.c: the standard input, keys plus --monkey 77:500) are
// written into the program's memory, rv_main(FRAMES, no_blocks) runs all frames, and rv_out holds the hash lines,
// formatted here as host/main.c prints them and compared with build/hir/ref/GAME-{compiled,interp}.txt.
// Also reports executed RV32 instructions per frame, by part of the program (the interpreter's per-word counts summed
// over each function's symbol): the regions, the slow paths, the dispatcher, the interpreter, the PPU, the rest.
// With a fourth argument `mix`, also the dynamic instruction mix of the regions (objdump's mnemonic of each word times
// its count), into summary.json and the 16 most executed mnemonics on stdout.
// Writes build/ours/rv32elf/GAME-VARIANT/summary.json. Exit status 1 on any difference.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const root = path.resolve(__dirname, '../../../../../..');
const BOOK = path.join(root, 'imports/one-machine-many-targets/book');
vm.runInThisContext(fs.readFileSync(path.join(BOOK, 'tools/host/rv32-interp.js'), 'utf8'));
const RV = globalThis.typedRv32Interp;

const [g, v, nf = '300', mixArg] = process.argv.slice(2);
const frames = +nf;
const GAMES = {
  sml: ['Super Mario Land (World) (Rev 1).gb', '100:start:5'],
  metroid2: ['Metroid II - Return of Samus (World).gb', '300:start:5,400:start:5'],
  sml2: ['Super Mario Land 2 - 6 Golden Coins (USA, Europe) (Rev 2).gb', '200:start:5,300:a:5,400:start:5'],
};
if (!GAMES[g] || !['ours', 'c', 'interp'].includes(v)) throw new Error('usage: 27-ours-rv32-check.js sml|metroid2|sml2 ours|c|interp [FRAMES]');
const dir = path.join(root, 'build/ours/rv32elf', `${g}-${v}`);

// the joypad bytes, from the runtime's own script code run natively
const kd = path.join(root, 'build/ours/keys-dump');
if (!fs.existsSync(kd))
  execFileSync('cc', ['-O2', '-Iruntime', path.join(__dirname, '25-keys-dump.c'), 'runtime/gb_script.c', '-o', kd], { cwd: root });
const keys = execFileSync(kd, [GAMES[g][1], '77', '500', String(frames)], { maxBuffer: 1 << 24 });

// the program: text in the interpreter's code space, data and bss in its memory
const lay = {};
for (const l of fs.readFileSync(path.join(dir, 'layout.txt'), 'utf8').trim().split('\n')) {
  const [n, at, size] = l.split(' ');
  lay[n] = { at: +at, size: +size };
}
const syms = [];
const sym = {};
for (const l of fs.readFileSync(path.join(dir, 'syms.txt'), 'utf8').trim().split('\n')) {
  const p = l.trim().split(/\s+/);
  const e = p.length === 4 ? { at: parseInt(p[0], 16), size: parseInt(p[1], 16), type: p[2], name: p[3] } : { at: parseInt(p[0], 16), size: 0, type: p[1], name: p[2] };
  syms.push(e);
  sym[e.name] = e.at;
}
const image = new Uint8Array((lay['.text'].at + lay['.text'].size + 3) & ~3);
image.set(fs.readFileSync(path.join(dir, 'text.bin')), lay['.text'].at);
const STACK = 1 << 16;
const mem = new Uint8Array((lay['.bss'].at + lay['.bss'].size + STACK + 15) & ~15);
mem.set(fs.readFileSync(path.join(dir, 'data.bin')), lay['.data'].at);
const dv = new DataView(mem.buffer);
const rom = fs.readFileSync(path.join(root, 'roms', GAMES[g][0]));
mem.set(rom, sym.rv_rom);
dv.setUint32(sym.rv_rom_size, rom.length, true);
mem.set(keys, sym.rv_keys);

const counts = new Uint32Array(image.length >>> 2);
const t0 = Date.now();
const r = RV.run({ image, entries: { rv_main: sym.rv_main } }, 'rv_main', [frames, v === 'interp' ? 1 : 0], mem, {
  memory: mem,
  limit: 1e12,
  counts,
  checks: true,
});
const ms = Date.now() - t0;
if (r.trap) throw new Error(`trap (ebreak) at 0x${r.at.toString(16)}`);
if (r.result !== frames) throw new Error(`rv_main returned ${r.result}`);

// the hash lines against the reference
const ref = fs.readFileSync(path.join(root, 'build/hir/ref', `${g}-${v === 'interp' ? 'interp' : 'compiled'}.txt`), 'utf8').split('\n');
const hex = (x, n) => (x >>> 0).toString(16).padStart(n, '0');
let first = 0;
for (let f = 1; f <= frames; f++) {
  const o = sym.rv_out + 20 * f, w = (k) => dv.getUint32(o + 4 * k, true);
  const line = `{"frame":${f},"hash":"${hex(w(0), 8)}","cyc":${w(1)},"pc":"${hex(w(2), 4)}","bank":${w(3)},"lcd":${w(4)}}`;
  if (line !== ref[f - 1] && !first) {
    first = f;
    console.log(`frame ${f} differs:\n  rv32 ${line}\n  ref  ${ref[f - 1]}`);
  }
}

// executed instructions by part of the program
const part = (n) =>
  /^gbrv_\w+_r\d+$/.test(n) ? 'regions'
  : /^gbrv_\w+_(chain_\w+|enter)$/.test(n) ? 'chain'
  : /^gb_(read|write)_slow$/.test(n) ? 'slow'
  : n === 'gb_frame_hash' ? 'hash'
  : /^mem(cpy|set|move|cmp)$/.test(n) ? 'libc'
  : n === 'gb_run_frame' ? 'dispatcher'
  : /interp/.test(n) ? 'interp'
  : /ppu|span/.test(n) ? 'ppu'
  : 'other';
const by = {};
let total = 0;
for (const s of syms) {
  if (!/^[Tt]$/.test(s.type) || !s.size) continue;
  let n = 0;
  for (let a = s.at; a < s.at + s.size; a += 4) n += counts[a >>> 2];
  by[part(s.name)] = (by[part(s.name)] || 0) + n;
  total += n;
}
const perFrame = Object.fromEntries(Object.entries(by).map(([k, n]) => [k, Math.round(n / frames)]));
let mix = null;
if (mixArg === 'mix') {
  const TC = process.env.TC || path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
  const dis = execFileSync(path.join(TC, 'riscv32-esp-elf-objdump'), ['-d', '--no-show-raw-insn', path.join(dir, 'prog.elf')], { maxBuffer: 1 << 30, encoding: 'utf8' });
  const regionAt = new Set();
  for (const s of syms) if (/^gbrv_\w+_r\d+$/.test(s.name)) for (let a = s.at; a < s.at + s.size; a += 4) regionAt.add(a);
  mix = {};
  for (const l of dis.split('\n')) {
    const m = /^ +([0-9a-f]+):\t(\S+)(?:\t(.*))?$/.exec(l);
    if (!m) continue;
    const a = parseInt(m[1], 16);
    if (!regionAt.has(a)) continue;
    let k = m[2];
    if (k === 'andi' && /, 255$/.test(m[3] || '')) k = 'andi255';
    mix[k] = (mix[k] || 0) + counts[a >>> 2];
  }
  for (const k of Object.keys(mix)) mix[k] = Math.round(mix[k] / frames);
  console.log('region instructions per frame by mnemonic: ' + Object.entries(mix).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, n]) => `${k} ${n}`).join(', '));
}
const summary = { mix, game: g, variant: v, frames, identical: !first, firstDiff: first || null, steps: r.steps, perFrame: { total: Math.round(r.steps / frames), ...perFrame }, regionBlocks: dv.getUint32(sym.rv_stats + 4, true), text: lay['.text'].size, ms };
fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 1) + '\n');
console.log(`${g} ${v}: ${frames} frames ${first ? 'DIFFER' : 'identical'} to the reference; ${r.steps} RV32 instructions (${summary.perFrame.total}/frame: ${Object.entries(perFrame).map(([k, n]) => `${k} ${n}`).join(', ')}); ${ms} ms`);
if (total !== r.steps) console.log(`  (instructions outside function symbols: ${r.steps - total})`);
process.exit(first ? 1 : 0);
