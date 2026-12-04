'use strict';
// Chapter 8's guest for high-level emulation with interrupts: crc (lib/gb/bench.js) with the VBlank interrupt enabled.
// Its handler counts frames in 0xC002 while the CRC is computed; at the end the program disables interrupts and
// halts. The CRC goes to 0xC000 as in crc.
const { assemble } = require('./asm.js');
const { bench } = require('./bench.js');

const swap = (src, a, b) => { if (!src.includes(a)) throw new Error(`crc changed: ${a}`); return src.replace(a, b); };
let source = bench.crc.source;
source = swap(source, '  org $100\n', '  org $40\n  jp vblank\n  org $100\n');
source = swap(source, '  ld sp, $FFFE\n', '  ld sp, $FFFE\n  xor a\n  ld [$C002], a\n  ld a, $01          ; VBlank only\n  ld [$FFFF], a\n  ei\n');
source = swap(source, '  ld [$C001], a\n  halt\n', '  ld [$C001], a\n  di\n  halt\nvblank:              ; count the frames\n  push af\n  ld a, [$C002]\n  inc a\n  ld [$C002], a\n  pop af\n  reti\n');
const crcirq = { source, ...assemble(source, { banks: 2 }) };
module.exports = { crcirq };
