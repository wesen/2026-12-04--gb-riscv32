'use strict';
// Chapter 7's programs that break the analysis's assumptions, each in one way (from the newcomer read of Chapter 7).
// Each stores its result at 0xC000 and halts.
//   retpast   a callee returns one byte past its call; that byte decodes as XOR A, so the analysis would think A = 0
//   spdrift   a callee returns to the right place with SP two lower than the call left it
//   getpc     CALL NZ to the next instruction, which pops its own return address (the get-PC idiom)
//   rsbank    code in bank 1 calls a bank-0 routine that maps bank 2; the return lands at 0x4003 in bank 2
//   selfswap  code in bank 1 maps bank 2 itself; the next instruction is fetched from bank 2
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
const sources = {
  retpast: [2, head + `
  call skip1
  db $AF            ; never run: decoded, it is XOR A
  jr next           ; where skip1 really returns
  nop
next:
  ld [$C000], a
  halt
skip1:
  pop hl
  inc hl
  push hl
  ld a, 5
  ret
`],
  spdrift: [2, head + `
  ld bc, $1234
  call f
  ld hl, sp+0
  ld a, l
  ld [$C000], a
  ld a, h
  ld [$C001], a
  halt
f:
  pop hl
  push bc           ; a word left on the stack
  push hl
  ret
`],
  getpc: [2, head + `
  ld a, [$C010]     ; 0 in work RAM; the analysis does not know it
  inc a
  call nz, here     ; taken: the callee is the next instruction
here:
  pop hl
  ld hl, sp+0
  ld a, l
  ld [$C000], a
  halt
`],
  rsbank: [4, head + `
  ld a, 1
  ld [$2000], a
  call $4000
  halt
swap:
  ld a, 2
  ld [$2000], a
  ret

  bank 1
  org $4000
  call swap         ; returns to 0x4003, but in bank 2
  ld a, 11
  ld [$C000], a
  ret

  bank 2
  org $4000
  nop
  nop
  nop
  ld a, 22
  ld [$C000], a
  ret
`],
  selfswap: [4, head + `
  ld a, 1
  ld [$2000], a
  call $4005        ; makes 0x4005 in bank 1 a block
  ld a, 1
  ld [$2000], a
  call $4000
  halt

  bank 1
  org $4000
  ld a, 2
  ld [$2000], a     ; maps bank 2: the next instruction comes from bank 2
  ld a, 11
  ld [$C000], a
  ret

  bank 2
  org $4000
  nop
  nop
  nop
  nop
  nop
  ld a, 22
  ld [$C000], a
  ret
`],
};
const hard = Object.fromEntries(Object.entries(sources).map(([k, [banks, src]]) => [k, { source: src, ...assemble(src, { banks }) }]));
module.exports = { hard };
