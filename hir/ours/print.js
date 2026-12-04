'use strict';
// hir/ours/print.js — a Stage 0 module as C, through the book's own printer (lib/hir/c.js toC), for gcc
// (GBRV-004 Track B Stage 0). toC prints every function `static` and a host function with its stand-in body; the
// edits below, made on toC's text and checked (each expected string must occur exactly once, as hir/c32.js does):
//   - rd_slow / wr_slow become inline forwarders to our runtime's gb_read_slow / gb_write_slow;
//   - the region functions gbrv_<name>_r<i> lose `static`, so the bank tables (written by recomp/emit.js
//     emitProgram, which declares them `uint16_t f(gb_t *, unsigned)`) can reach them. toC defines them as
//     `uint32_t f(uint32_t, uint32_t)`: the same calling convention on RV32, and on x86-64 as long as the gb_t
//     pointer fits in 32 bits (the host build guarantees it: hir/ours/lowmem.c, non-PIE).
//
//   - the stand-ins tail_<sym> of chained regions (GBRV-004 Stage 2, hir/ours/module.js chainExits) are removed and
//     every use of the name becomes <sym>, declared `uint32_t <sym>(uint32_t, uint32_t)` (a region of this or another
//     file, or a helper of hir/ours/chain.js, which returns uint16_t: the region returns the value to the dispatcher,
//     which reads 16 bits). gcc compiles `return ((f)p)(g, x);` as a sibling call;
//   - with `narrow` (a map local name -> C type, for a module printed without the SSA pass, whose locals toC
//     declares `uint32_t l_<name> = 0`): those locals get the narrower type. Our lowering masks every value to its
//     width before it is stored in a local, so this changes no value; it tells gcc the range, which it cannot prove
//     across the hundreds of edges into a region's exits (GBRV-004 diary log/02 Step 7).
//
//   printC(m, { header, narrow }) -> C text
const path = require('path');
const { toC } = require(path.join(__dirname, '..', '..', 'imports', 'one-machine-many-targets', 'book', 'lib', 'hir', 'c.js'));

const FORWARD = {
  rd_slow: { sig: 'uint32_t rd_slow(uint32_t p0, uint32_t p1, uint32_t p2)', body: 'return gb_read_slow((struct gb *)(uintptr_t)p0, (uint16_t)p1, p2);' },
  wr_slow: { sig: 'void wr_slow(uint32_t p0, uint32_t p1, uint32_t p2, uint32_t p3)', body: 'gb_write_slow((struct gb *)(uintptr_t)p0, (uint16_t)p1, (uint8_t)p2, p3);' },
};

function replaceOnce(s, from, to, what) {
  const i = s.indexOf(from);
  if (i < 0 || s.indexOf(from, i + 1) >= 0) throw new Error(`hir/ours/print: expected exactly one ${what}: ${from.trim()}`);
  return s.slice(0, i) + to + s.slice(i + from.length);
}

function printC(m, { header = '', narrow = null } = {}) {
  let c = toC(m);
  if (narrow) {
    for (const f of m.funcs.filter((f) => f.locals && f.locals.length)) {
      const decl = `  uint32_t ${f.locals.map((l) => `l_${l} = 0`).join(', ')};\n`;
      const by = new Map();
      for (const l of f.locals) {
        const t = narrow[l] || 'uint32_t';
        if (!by.has(t)) by.set(t, []);
        by.get(t).push(`l_${l} = 0`);
      }
      const head = `\n${f.name === 'run' ? '' : 'static '}`;
      const at = c.indexOf(decl, c.indexOf(`${f.name}(`));
      if (at < 0) throw new Error(`hir/ours/print: no declaration of the locals of ${f.name}`);
      c = c.slice(0, at) + [...by].map(([t, ls]) => `  ${t} ${ls.join(', ')};\n`).join('') + c.slice(at + decl.length);
      void head;
    }
  }
  for (const f of m.funcs) {
    const tail = f.host && /^tail_(gbrv_\w+)$/.exec(f.name);
    if (tail) {
      const sig = `uint32_t ${f.name}(uint32_t p0, uint32_t p1)`;
      c = replaceOnce(c, `\nstatic __attribute__((noinline)) ${sig};\n`, `\nuint32_t ${tail[1]}(uint32_t p0, uint32_t p1);\n`, `declaration of ${f.name}`);
      const head = `\nstatic ${sig} {\n`;
      const at = c.indexOf(head), end = c.indexOf('\n}\n', at);
      if (at < 0 || end < 0 || c.indexOf(head, at + 1) >= 0) throw new Error(`hir/ours/print: no single definition of ${f.name}`);
      c = c.slice(0, at) + c.slice(end + 2);
      c = c.replace(new RegExp(`\\b${f.name}\\b`, 'g'), tail[1]);
    } else if (f.host) {
      const fw = FORWARD[f.name];
      if (!fw) throw new Error(`hir/ours/print: no forwarder for host function ${f.name}`);
      c = replaceOnce(c, `\nstatic __attribute__((noinline)) ${fw.sig};\n`, `\nstatic inline ${fw.sig};\n`, `declaration of ${f.name}`);
      const head = `\nstatic ${fw.sig} {\n`;
      const at = c.indexOf(head), end = c.indexOf('\n}\n', at);
      if (at < 0 || end < 0 || c.indexOf(head, at + 1) >= 0) throw new Error(`hir/ours/print: no single definition of ${f.name}`);
      c = `${c.slice(0, at)}\nstatic inline ${fw.sig} {\n  ${fw.body}${c.slice(end)}`;
    } else if (/^gbrv_\w+_r\d+$/.test(f.name)) {
      const sig = `uint32_t ${f.name}(${f.params.map((v, i) => `uint32_t p${i}`).join(', ')})`;
      c = replaceOnce(c, `\nstatic ${sig};\n`, `\n${sig};\n`, `declaration of ${f.name}`);
      c = replaceOnce(c, `\nstatic ${sig} {\n`, `\n${sig} {\n`, `definition of ${f.name}`);
    }
  }
  c = replaceOnce(
    c,
    '#include <stdint.h>\n',
    `#include <stdint.h>
struct gb;
uint8_t gb_read_slow(struct gb *g, uint16_t a, uint32_t cyc);
void gb_write_slow(struct gb *g, uint16_t a, uint8_t v, uint32_t cyc);
`,
    'include',
  );
  return `${header}${c}`;
}

module.exports = { printC };
