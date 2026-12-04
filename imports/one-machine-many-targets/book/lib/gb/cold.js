'use strict';
// A second guest program of Chapter 6: much code, most of it cold.
//   cold  64 short routines, each called a different number of times: routine i is called
//         floor(4096 / (i + 1)^2) times, so four run hundreds or thousands of times and most run a few times. Each routine mixes its own constants into
//         HL. The result goes to 0xC000 (two bytes).
// A program that runs one loop millions of times rewards translating everything at once; a game spends much of
// its code on things done a few times (setting up a level, a menu, a cut scene). This program is that profile in
// miniature, and the one whose threshold matters.

const { assemble } = require('./asm.js');

const N = 64;
const calls = (i) => Math.floor(4096 / (i + 1) ** 2);
// routine i's constants, from a small linear congruential sequence so that the routines differ
const konst = (i, k) => ((i * 73 + k * 151 + 17) * 29) & 0xff;

function routine(i) {
  return `r${i}:
  ld a, l
  add a, $${konst(i, 0).toString(16).padStart(2, '0')}
  ld l, a
  ld a, h
  adc a, $${konst(i, 1).toString(16).padStart(2, '0')}
  xor $${konst(i, 2).toString(16).padStart(2, '0')}
  ld h, a
  ld a, l
  ${i % 3 === 0 ? 'rlca' : i % 3 === 1 ? 'rrca' : 'cpl'}
  ld l, a
  ret
`;
}

const source = `
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $FFFE
  ld hl, 0
${Array.from({ length: N }, (_, i) => `  ld bc, ${calls(i)}
c${i}:
  call r${i}
  dec bc
  ld a, b
  or c
  jr nz, c${i}
`).join('')}  ld a, l
  ld [$C000], a
  ld a, h
  ld [$C001], a
  halt
${Array.from({ length: N }, (_, i) => routine(i)).join('')}`;

// the result, computed the way the routines compute it
function reference() {
  let h = 0, l = 0;
  for (let i = 0; i < N; i++) {
    for (let n = 0; n < calls(i); n++) {
      let a = l + konst(i, 0); const c = a > 0xff ? 1 : 0; l = a & 0xff;
      a = (h + konst(i, 1) + c) & 0xff; a ^= konst(i, 2); h = a;
      a = l;
      if (i % 3 === 0) a = ((a << 1) | (a >> 7)) & 0xff;
      else if (i % 3 === 1) a = ((a >> 1) | (a << 7)) & 0xff;
      else a = ~a & 0xff;
      l = a;
    }
  }
  return (h << 8) | l;
}

const cold = { source, ...assemble(source, { banks: 2 }) };
const expected = { at: 0xc000, value: reference() };

module.exports = { cold, expected, calls, N };
