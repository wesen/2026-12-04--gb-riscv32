'use strict';
// hir/ours/gbt.js — the layout of our gb_t (runtime/gb.h) as the Stage 0 module sees it (GBRV-004 Track B).
//
// The module reaches the machine through its first parameter %g and reads every field at a constant offset. gb_t is
// not changed for this: the offsets are asked of the C compiler for the target the module is printed for, so they
// are right on x86-64 (host checks) and on RV32 (the P4) although pointers make the two layouts differ.
//
//   layoutFor(target = 'host' | 'rv32', { root, cc, tc, defines }) -> { a, b, ..., rmap, wmap, region_blocks, ptr }
//   layoutCheck(L, { defines }) -> C text: _Static_assert of every offset, for the build that links the module (a
//                                 firmware compiled with other definitions, e.g. GB_HRAM_ALIGN, then fails to build)
// defines: preprocessor definitions the build that links the module uses (["GB_HRAM_ALIGN=4"]); the layout differs.
//
// host: a small C program is compiled with the host cc and run; rv32: the same program is compiled with ESP-IDF's
// riscv32-esp-elf-gcc to assembler, and the table is read from its .word lines. Both write into build/ours/.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// name -> the C member designator (offsetof(gb_t, X))
const FIELDS = {
  a: 'a', b: 'b', c: 'c', d: 'd', e: 'e', h: 'h', l: 'l',
  fz: 'fz', fn: 'fn', fh: 'fh', fc: 'fc', sp: 'sp', pc: 'pc',
  ime: 'ime', ei_pending: 'ei_pending', halted: 'halted', stopped: 'stopped',
  cyc: 'cyc', horizon: 'horizon', resync: 'resync', if_: 'if_',
  hram: 'hram', wram: 'wram', rom_bank: 'rom_bank', rmap: 'rmap', wmap: 'wmap',
  region_blocks: 'stats.region_blocks',
};
const NAMES = Object.keys(FIELDS);

function source() {
  return `/* written by hir/ours/gbt.js: offsets of gb_t fields for the Stage 0 module */
#include <stddef.h>
#include <stdio.h>
#include "gb.h"
const unsigned gbt_layout[] = {
${NAMES.map((n) => `  (unsigned)offsetof(gb_t, ${FIELDS[n]}), /* ${n} */`).join('\n')}
  (unsigned)sizeof(void *), /* ptr */
  (unsigned)GB_RESYNC_ALL, /* resync_all: the resync bit every engine stops for (GBRV-004 A1) */
  (unsigned)sizeof(((gb_t *)0)->hram), (unsigned)sizeof(((gb_t *)0)->wram), /* sizes, checked below */
};
#ifdef GBT_MAIN
int main(void) {
  for (unsigned i = 0; i < sizeof gbt_layout / sizeof gbt_layout[0]; i++) printf("%u\\n", gbt_layout[i]);
  return 0;
}
#endif
`;
}

function parse(values) {
  const L = {};
  NAMES.forEach((n, i) => (L[n] = values[i]));
  L.ptr = values[NAMES.length];
  L.resync_all = values[NAMES.length + 1];
  if (values[NAMES.length + 2] !== 0x80 || values[NAMES.length + 3] !== 0x2000)
    throw new Error(`gbt: hram/wram sizes changed (${values.slice(NAMES.length + 2)})`);
  if (L.ptr !== 4 && L.ptr !== 8) throw new Error(`gbt: pointer size ${L.ptr}`);
  return L;
}

function layoutFor(target = 'host', opts = {}) {
  const root = opts.root || path.join(__dirname, '..', '..');
  const dir = path.join(root, 'build', 'ours');
  fs.mkdirSync(dir, { recursive: true });
  const defs = (opts.defines || []).map((d) => `-D${d}`);
  const src = path.join(dir, `gbt-layout-${target}${defs.length ? '-' + defs.join('_').replace(/\W/g, '') : ''}.c`);
  fs.writeFileSync(src, source());
  const inc = ['-I', path.join(root, 'runtime')];
  if (target === 'host') {
    const bin = path.join(dir, 'gbt-layout-host');
    execFileSync(opts.cc || 'cc', ['-std=gnu11', '-DGBT_MAIN', ...defs, ...inc, src, '-o', bin]);
    return parse(execFileSync(bin, { encoding: 'utf8' }).trim().split('\n').map(Number));
  }
  if (target === 'rv32') {
    const tc = opts.tc || path.join(process.env.HOME, '.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf/bin');
    const s = execFileSync(path.join(tc, 'riscv32-esp-elf-gcc'),
      ['-std=gnu11', '-O2', '-march=rv32imafc_zicsr_zifencei', '-mabi=ilp32f', ...defs, ...inc, '-S', '-o', '-', src], { encoding: 'utf8' });
    const at = s.indexOf('gbt_layout:');
    if (at < 0) throw new Error('gbt: no gbt_layout in the RV32 assembler');
    const words = [...s.slice(at).matchAll(/^\s*\.word\s+(\d+)/gm)].map((m) => +m[1]);
    return parse(words);
  }
  throw new Error(`gbt: unknown target ${target}`);
}

function layoutCheck(L, { defines = [], what = 'a Stage 0/1 module' } = {}) {
  const lines = NAMES.map((n) => `_Static_assert(offsetof(gb_t, ${FIELDS[n]}) == ${L[n]}u, "gb_t.${FIELDS[n]} moved: regenerate ${what}");`);
  lines.push(`_Static_assert(sizeof(void *) == ${L.ptr}u, "pointer size: regenerate ${what} for this target");`);
  lines.push(`_Static_assert(GB_RESYNC_ALL == ${L.resync_all}u, "GB_RESYNC_ALL changed: regenerate ${what}");`);
  return `/* written by hir/ours/gbt.js: the gb_t layout ${what} was generated for${defines.length ? ` (with ${defines.join(' ')})` : ''} */
#include <stddef.h>
#include "gb.h"
${lines.join('\n')}
`;
}

module.exports = { layoutFor, layoutCheck, FIELDS };
