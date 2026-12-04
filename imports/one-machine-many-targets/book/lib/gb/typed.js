'use strict';
// Chapter 8's two small programs for type recovery (from the newcomer read of Chapter 8). Each stores a 16-bit
// result at 0xC000 and halts, and each has a byte at `table`, 0x0200, that only an address finds.
//   count    loads through HL = table, and also loads 0x0200 into BC as a loop count: equal to the address, but
//            never an address
//   absload  loads from table by a constant address, LD A, [n16]
const { assemble } = require('./asm.js');

const head = `
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $DFF0
`;
const tail = `
  org $200
table:
  db $42
`;
const sources = {
  count: head + `
  ld hl, table
  ld a, [hl]
  ld e, a
  ld d, 0
  ld bc, $0200      ; a count, not an address
loop:
  inc de
  dec bc
  ld a, b
  or c
  jr nz, loop
  ld a, e
  ld [$C000], a
  ld a, d
  ld [$C001], a
  halt
` + tail,
  absload: head + `
  ld a, [table]
  ld [$C000], a
  xor a
  ld [$C001], a
  halt
` + tail,
};
const typed = Object.fromEntries(Object.entries(sources).map(([n, src]) => [n, { src, rom: assemble(src, { banks: 2 }).rom }]));
module.exports = { typed, expected: { count: 0x242, absload: 0x42 } };
