'use strict';
// Chapter 8: the structured program of lib/targets/structure.js as a WebAssembly module, encoded here byte by byte,
// so that a real WebAssembly engine validates its br indices and runs its control flow.
//
//   encode(prog, keys)       the module's bytes. It imports three functions from "env":
//                              block(i) -> i32   run block keys[i]; return the PC it leaves at, or -1 if the CPU stopped
//                              entry() -> i32    the br_table index of the block at PC; any larger value means none
//                              interpret() -> i32  run one instruction in the fallback; return 1 if the CPU stopped
//                            and exports run(), the whole program as one function with one local, the PC.
//   run(s, g, m)             for s = structure(g): instantiate the module with imports that run g's blocks on machine m, checking at each
//                            call that the machine is at that block, and call run() until the CPU halts.
//
// Only the control flow is WebAssembly; each block's own code is the JavaScript function Chapter 3 compiles. A
// translator that also lowered the residual programs would put their code where the calls are.

const u32 = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const s32 = (n) => {
  const out = [];
  for (;;) {
    const b = n & 0x7f; n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && (b & 0x40))) { out.push(b); return out; }
    out.push(b | 0x80);
  }
};
const str = (s) => [...u32(s.length), ...Buffer.from(s, 'utf8')];
const vec = (items) => [...u32(items.length), ...items.flat()];
const section = (id, bytes) => [id, ...u32(bytes.length), ...bytes];

const OP = { unreachable: 0x00, block: 0x02, loop: 0x03, if: 0x04, else: 0x05, end: 0x0b, br: 0x0c, br_table: 0x0e,
  return: 0x0f, call: 0x10, 'local.get': 0x20, 'local.tee': 0x22, 'i32.const': 0x41, 'i32.eq': 0x46 };
const EMPTY = 0x40, I32 = 0x7f;
const F = { block: 0, entry: 1, interpret: 2 };   // imported functions; run() is function 3

function body(prog, index) {
  const out = [];
  const emit = (items) => {
    for (const it of items) {
      if (it.loop) { out.push(OP.loop, EMPTY); emit(it.body); out.push(OP.end); }
      else if (it.block) { out.push(OP.block, EMPTY); emit(it.body); out.push(OP.end); }
      else if (it.if) {
        out.push(OP['local.get'], 0, OP['i32.const'], ...s32(it.pc), OP['i32.eq'], OP.if, EMPTY);
        emit(it.then); out.push(OP.else); emit(it.else); out.push(OP.end);
      }
      else if (it.br !== undefined) out.push(OP.br, ...u32(it.br));
      else if (it.br_table) out.push(OP.call, F.entry, OP.br_table, ...vec(it.depths.map(u32)), ...u32(it.default));
      else if (it.fallback) out.push(OP.call, F.interpret, OP.if, EMPTY, OP.return, OP.end);
      else if (it.node) {
        // pc = block(i); if pc = -1, return
        out.push(OP['i32.const'], ...s32(index.get(it.key)), OP.call, F.block, OP['local.tee'], 0,
          OP['i32.const'], ...s32(-1), OP['i32.eq'], OP.if, EMPTY, OP.return, OP.end);
      }
      else throw new Error('unknown item');
    }
  };
  emit(prog);
  return [...vec([[...u32(1), I32]]), ...out, OP.end];
}

function encode(prog, keys) {
  const index = new Map(keys.map((k, i) => [k, i]));
  const types = vec([[0x60, ...vec([[I32]]), ...vec([[I32]])], [0x60, ...vec([]), ...vec([[I32]])], [0x60, ...vec([]), ...vec([])]]);
  const imports = vec([[...str('env'), ...str('block'), 0x00, 0], [...str('env'), ...str('entry'), 0x00, 1], [...str('env'), ...str('interpret'), 0x00, 1]]);
  const code = body(prog, index);
  return Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, types), ...section(2, imports), ...section(3, vec([[2]])),
    ...section(7, vec([[...str('run'), 0x00, 3]])), ...section(10, vec([[...u32(code.length), ...code]]))]);
}

const { keyAt } = require('./structure.js');
function run(s, g, m) {
  const keys = [...g.blocks.keys()], bytes = encode(s.prog, keys), dispatchKeys = s.entries;
  const count = { calls: 0, entries: 0, interpreted: 0, bytes: bytes.length };
  const env = {
    block(i) {
      const k = keyAt(g, m);
      if (k !== keys[i]) throw new Error(`module calls ${keys[i]}, machine at ${k}`);
      count.calls++;
      m.after(g.blocks.get(k).fn(m.st, m.io, 0, [], 0), 'block');
      return m.st.MODE !== 0 ? -1 : m.st.PC;
    },
    entry() { count.entries++; const i = dispatchKeys.indexOf(keyAt(g, m)); return i < 0 ? dispatchKeys.length : i; },
    interpret() { count.interpreted++; m.step(); return m.st.MODE !== 0 ? 1 : 0; },
  };
  const mod = new WebAssembly.Module(bytes);        // validation: every br must name an enclosing frame
  new WebAssembly.Instance(mod, { env }).exports.run();
  return count;
}

module.exports = { encode, run, u32, s32 };
