'use strict';
// Chapter 8: content-addressed translation. A translation's code depends only on the residual program it was made
// from, so its key can be a hash of that program instead of the bank and address where it was found. Two blocks with
// the same residual program, in two banks, two programs or two runs, share one translation's code. Its guard and its
// links to other blocks depend on where it runs, and stay keyed by bank and address.
//
//   residualText(blk)   the block's residual program, dead code removed, as text: its temporaries are numbered in
//                       order of definition by the specializer, so equal programs have equal text
//   contentKey(blk)     a 64-bit FNV-1a hash of that text, as 16 hex digits
//   share(lists)        given lists of blocks (one per program or run, in order), how many translations a cache
//                       keyed by address would make (one cache per program), how many a cache shared by all of them
//                       and keyed by bank, address and the instructions' bytes would make, and how many a cache
//                       keyed by content would
const SPEC = require('../sem/specialize.js');

const residualText = (blk) => SPEC.showResidual(SPEC.deadCode(blk.tpl.body)).join('\n');
function fnv64(s) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) { h ^= BigInt(s.charCodeAt(i)); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, '0');
}
const contentKey = (blk) => fnv64(residualText(blk));

// lists: [[name, Map(key -> blk)], ...]. A cache that lives across the lists translates a block when its key is new.
function share(lists) {
  const byAddr = new Set(), byBytes = new Set(), byContent = new Set(), out = [];
  for (const [name, blocks] of lists) {
    let addr = 0, bytes = 0, content = 0;
    for (const [k, blk] of blocks) {
      const ck = contentKey(blk), bk = `${k}/${blk.instrs.map((i) => i.bytes.join(',')).join(';')}`;
      if (!byAddr.has(`${name}/${k}`)) { byAddr.add(`${name}/${k}`); addr++; }
      if (!byBytes.has(bk)) { byBytes.add(bk); bytes++; }
      if (!byContent.has(ck)) { byContent.add(ck); content++; }
    }
    out.push({ name, blocks: blocks.size, newByContent: content, newByBytes: bytes, newByAddress: addr });
  }
  return out;
}

module.exports = { residualText, fnv64, contentKey, share };
