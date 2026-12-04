'use strict';
// Figure 6.3: the stencil of ADD A, n8 as clang compiled it (tools/host/stencils.js, disassembled by llvm-objdump
// with its relocations), and the copy the translator makes of it for the instruction ADD A, $ED at 0x0421 in the
// cold program. Holes are red: in the stencil, the relocation names the hole; in the copy, the value written there.
const { rect, text, line, svg } = require('./svg.js');
const path = require('path');
const ST = require(path.join(__dirname, '..', 'tools', 'host', 'stencils.js'));
const { cold } = require(path.join(__dirname, '..', 'lib', 'gb', 'cold.js'));

const PC = 0x0421, B1 = cold.rom[PC + 1];
const s = ST.stencils({ listing: true }).get('s_op_C6');
// llvm-objdump puts each relocation on the line after its instruction: fold it into the instruction
const ins = [];
for (const l of s.listing) {
  const m = l.match(/^R_RISCV_(\w+) (\w+)(?:\+0x([0-9a-f]+))?$/);
  if (m) { const last = ins[ins.length - 1]; last.rel = { type: m[1], sym: m[2].replace(/^HOLE_/, ''), add: m[3] ? parseInt(m[3], 16) : 0 }; } else ins.push({ text: l.replace(/ <[^>]*>$/, '') });
}
const val = { B1, PC };
const hex = (v) => `0x${v.toString(16)}`;
const shown = ins.map((x, i) => {
  const r = x.rel;
  if (!r) return { a: x.text, b: x.text };
  const name = `${r.sym}${r.add ? `+${r.add}` : ''}`, v = r.sym in val ? val[r.sym] + r.add : null;
  const hi = v === null ? null : (v + 0x800) >>> 12, lo = v === null ? null : v - (hi << 12);
  let m;
  if (r.type === 'HI20' && (m = x.text.match(/^lui (\w+), /))) return { a: `lui ${m[1]}, %hi(${name})`, b: `lui ${m[1]}, ${hex(hi)}`, hole: true };
  if (r.type === 'LO12_I' && (m = x.text.match(/^mv (\w+), (\w+)$/))) return { a: `addi ${m[1]}, ${m[2]}, %lo(${name})`, b: `addi ${m[1]}, ${m[2]}, ${hex(lo)}`, hole: true };
  if (r.type === 'CALL_PLT') return { a: `auipc t1, %pcrel(${name})`, b: null, hole: true, call: true };
  return { a: `${x.text}  ; ${r.type} ${name}`, b: x.text, hole: true };
});
// the jump to the next stencil is the stencil's last two instructions: the copy drops them
const last = shown.length - 1;
shown[last].b = null;

const L = 15, X1 = 16, X2 = 360, Y0 = 46;
const body = [];
body.push(text(X1, 14, 's_op_C6, as clang compiled it', { class: 'b' }));
body.push(text(X1, 30, `${s.code.length} bytes, ${s.holes.length} holes`, { class: 'mut', 'font-size': 10 }));
body.push(text(X2, 14, `the copy for ADD A, $${B1.toString(16).toUpperCase()} at 0x${PC.toString(16).toUpperCase().padStart(4, '0')}`, { class: 'b' }));
body.push(text(X2, 30, `${s.code.length - 8} bytes: the jump to the next stencil is dropped`, { class: 'mut', 'font-size': 10 }));
shown.forEach((x, i) => {
  const y = Y0 + i * L;
  if (x.hole) body.push(rect(X1 - 4, y - 11, 300, L - 1, { class: 'f-fill' }));
  body.push(text(X1, y, x.a, { 'font-family': 'monospace', 'font-size': 10.5, class: x.hole ? 'f-acc' : undefined }));
  if (x.b !== null) {
    if (x.hole) body.push(rect(X2 - 4, y - 11, 300, L - 1, { class: 'f-fill' }));
    body.push(text(X2, y, x.b, { 'font-family': 'monospace', 'font-size': 10.5, class: x.hole ? 'f-acc' : undefined }));
  } else body.push(line(X2, y - 4, X2 + 140, y - 4, { class: 'mut dash' }));
});
const ly = Y0 + shown.length * L + 4;
body.push(text(X1, ly + 6, 'a0: the guest state; a1: the M-cycles so far; 0x0(a0): A; 0x14(a0): PC; 0x7(a0) to 0xa(a0): the four flags', { class: 'mut', 'font-size': 10 }));
const out = svg(ly + 14, body);
if (require.main === module) process.stdout.write(out); else module.exports = () => out;
