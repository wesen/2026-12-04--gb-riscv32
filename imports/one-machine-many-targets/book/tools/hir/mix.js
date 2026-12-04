'use strict';
// The instructions a run retired, by kind: where an image's host instructions
// go. Reads the per-word execution counts of the reference interpreter
// (tools/host/tiers.js run()).
//
//   mix(image, counts, {from, to}) -> { total, mv, li, spillLoad, spillStore,
//   load, store, alu, mul, branch, jump,
//                                       call, ret, other }
// A move is addi rd, rs, 0; a constant is addi rd, x0, k or lui; a load or
// store with sp as its base is counted as spill code (our backend and clang
// both address their frames only from sp).
function mix(text, counts, { from = 0, to = text.length } = {}) {
  const view = new DataView(text.buffer, text.byteOffset, text.byteLength);
  const m = {
    total: 0,
    mv: 0,
    li: 0,
    spillLoad: 0,
    spillStore: 0,
    load: 0,
    store: 0,
    alu: 0,
    mul: 0,
    branch: 0,
    jump: 0,
    call: 0,
    ret: 0,
    other: 0,
  };
  for (let at = from; at < to; at += 4) {
    const n = counts[at >>> 2];
    if (!n) continue;
    const w = view.getUint32(at, true),
      op = w & 0x7f,
      rd = (w >> 7) & 31,
      f3 = (w >> 12) & 7,
      rs1 = (w >> 15) & 31,
      imm = w >> 20;
    let k = 'other';
    if (op === 0x13)
      k =
        f3 === 0 && imm === 0 && rs1 !== 0
          ? 'mv'
          : f3 === 0 && rs1 === 0
            ? 'li'
            : 'alu';
    else if (op === 0x37) k = 'li';
    else if (op === 0x17) k = 'alu';
    else if (op === 0x33) k = w >>> 25 === 1 ? 'mul' : 'alu';
    else if (op === 0x03) k = rs1 === 2 ? 'spillLoad' : 'load';
    else if (op === 0x23) k = rs1 === 2 ? 'spillStore' : 'store';
    else if (op === 0x63) k = 'branch';
    else if (op === 0x6f) k = rd === 1 ? 'call' : 'jump';
    else if (op === 0x67)
      k = rd === 1 ? 'call' : rs1 === 1 && rd === 0 ? 'ret' : 'jump';
    m[k] += n;
    m.total += n;
  }
  return m;
}
module.exports = { mix };
