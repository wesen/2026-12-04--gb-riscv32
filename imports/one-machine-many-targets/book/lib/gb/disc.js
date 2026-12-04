'use strict';
// The guest program of Chapter 7: code that is hard to find without running it.
//   disc  64 rounds; each round adds to a 16-bit sum at 0xC000 through five kinds of control flow:
//         1. a jump table: `jp hl` to one of four cases, chosen by the round's low two bits
//         2. a call to 0x4000 after mapping bank 1 or bank 2, which hold different routines there
//         3. a call followed by its arguments: the routine reads the bytes after the call and returns past them
//         4. overlapping instructions: one path enters `ld a, $AF` at its first byte, the other at its second,
//            which is `xor a`
//         5. a call through an address kept in RAM
//   It also has an interrupt handler at the VBlank vector that it never enables, and data in bank 3.
// `variant(n, args)` builds the same program with n rounds and other inline arguments, for differential testing.

const { assemble } = require('./asm.js');

function source(rounds = 64, args = [0xc3, 0x21]) {
  return `
  org $40            ; the VBlank vector: a handler this program never enables
  jp vblank
  org $48
  reti
  org $50
  reti
  org $58
  reti
  org $60
  reti

  org $100
  nop
  jp start

  org $150
start:
  di
  ld sp, $FFFE
  xor a
  ld [$C000], a
  ld [$C001], a
  ld hl, hidden      ; a routine whose address only RAM will hold
  ld a, l
  ld [$C004], a
  ld a, h
  ld [$C005], a
  ld b, 0
round:
  ld a, b            ; 1. the jump table
  and 3
  add a, a
  ld e, a
  ld d, 0
  ld hl, table
  add hl, de
  ld a, [hl+]
  ld h, [hl]
  ld l, a
  jp hl
table:
  dw case0, case1, case2, case3
case0:
  ld a, 1
  jr cased
case1:
  ld a, 3
  jr cased
case2:
  ld a, 5
  jr cased
case3:
  ld a, 7
cased:
  call add_a
  ld a, b            ; 2. bank 1 or 2, then the routine at 0x4000
  and 1
  inc a
  ld [$2000], a
  call $4000
  call add_a
  call inline        ; 3. a routine that passes its arguments in the code
  bit 0, b           ; 4. overlapping instructions
  jr nz, odd
  jp ovl
odd:
  jp ovl + 1
ovl:
  db $3E             ; ld a, n8, whose operand is the next byte: $AF, which is also xor a
  xor a
  call add_a
  ld a, [$C004]      ; 5. the call through RAM
  ld l, a
  ld a, [$C005]
  ld h, a
  call call_hl
  inc b
  ld a, b
  cp ${rounds}
  jr nz, round
  halt

add_a:               ; [$C000] += A, as 16 bits
  ld hl, $C000
  add a, [hl]
  ld [hl+], a
  ld a, [hl]
  adc a, 0
  ld [hl], a
  ret

inline:
  call sum_inline
  db ${args.length}, ${args.map((x) => `$${x.toString(16).toUpperCase()}`).join(', ')}
  ret

sum_inline:          ; adds the count bytes after the call, and returns past them
  pop hl
  ld c, [hl]
  inc hl
sum_next:
  ld a, [hl+]
  push hl
  call add_a
  pop hl
  dec c
  jr nz, sum_next
  push hl
  ret

call_hl:
  jp hl

vblank:
  push af
  ld a, [$C010]
  inc a
  ld [$C010], a
  pop af
  reti

hidden:
  ld a, b
  call add_a
  ret

  bank 1
  org $4000
  ld a, 11
  ret

  bank 2
  org $4000
  ld a, b
  add a, 13
  ret

  bank 3
  org $4000          ; data, never run
  db $C3, $00, $80, $18, $FE, $CD, $34, $12
`;
}

// the sum, computed as the program computes it
function reference(rounds = 64, args = [0xc3, 0x21]) {
  let s = 0;
  for (let b = 0; b < rounds; b++) {
    s += [1, 3, 5, 7][b & 3];
    s += b & 1 ? (b + 13) & 0xff : 11;
    s += args.reduce((x, y) => x + y, 0);
    s += b & 1 ? 0 : 0xaf;
    s += b;
  }
  return s & 0xffff;
}

const variant = (rounds, args) => ({ source: source(rounds, args), ...assemble(source(rounds, args), { banks: 4 }), expected: { at: 0xc000, value: reference(rounds, args) } });
const disc = variant(64, [0xc3, 0x21]);
const expected = disc.expected;

module.exports = { disc, expected, variant, reference };
