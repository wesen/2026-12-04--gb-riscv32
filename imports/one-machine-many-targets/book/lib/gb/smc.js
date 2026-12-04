'use strict';
// The guest program of Chapter 6: code that rewrites itself.
//   smc  copies a short routine from ROM to work RAM at 0xC100 and calls it 1,024 times. Before every fourth call
//        it rewrites the routine's immediate operand, the byte at 0xC101, with the round's number, so the routine
//        adds 0, 0, 0, 0, 1, 1, 1, 1, ... 255 into HL. The sum goes to 0xC000 (two bytes).
// It is kept apart from the programs of Chapter 3, whose blocks are the corpus of Chapters 4 and 5.

const { assemble } = require('./asm.js');

const source = `
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $FFFE
  ld hl, proto       ; copy the routine into work RAM
  ld de, $C100
  ld b, 8
copy:
  ld a, [hl+]
  ld [de], a
  inc de
  dec b
  jr nz, copy
  ld hl, 0
  ld c, 0
round:
  ld a, c
  ld [$C101], a      ; rewrite the routine's immediate operand
  call $C100
  call $C100
  call $C100
  call $C100
  inc c
  jr nz, round
  ld a, l
  ld [$C000], a
  ld a, h
  ld [$C001], a
  halt
proto:               ; 8 bytes, run from 0xC100
  ld a, 0
  add a, l
  ld l, a
  jr nc, done
  inc h
done:
  ret
`;

const smc = { source, ...assemble(source, { banks: 2 }) };
const expected = { at: 0xc000, value: (4 * (255 * 256) / 2) & 0xffff };

// Five small programs, each a way to rewrite code that a JIT's invalidation must notice. Each leaves a 16-bit
// result at 0xC000; `value` is what a correct engine computes. (After a newcomer's review of Chapter 6.)
const head = `  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $DFF0
`;
const tail = `  ld [$C000], a
  xor a
  ld [$C001], a
  halt
`;
const testSources = {
  // a routine copied to high RAM, called, its operand patched with LDH, called again: 1 + 7
  hram: [8, head + `  ld hl, proto
  ld de, $FF80
  ld b, 3
copy:
  ld a, [hl+]
  ld [de], a
  inc de
  dec b
  jr nz, copy
  call $FF80
  ld c, a
  ld a, 7
  ldh [$81], a
  call $FF80
  add a, c
` + tail + `proto:
  ld a, 1
  ret
`],
  // routines on two pages, both patched by one block: 5 + 9
  twopage: [14, head + `  ld a, $3E
  ld [$C0F0], a
  ld [$C100], a
  ld a, 1
  ld [$C0F1], a
  ld a, 2
  ld [$C101], a
  ld a, $C9
  ld [$C0F2], a
  ld [$C102], a
  call $C0F0
  call $C100
  call $C0F0
  call $C100
  ld a, 5
  ld [$C0F1], a
  ld a, 9
  ld [$C101], a
  call $C0F0
  ld c, a
  call $C100
  add a, c
` + tail],
  // a JP at 0xC1FF whose target's low byte is on the next page; patching that byte changes the target: 1 + 2
  straddle: [3, head + `  ld a, $C3
  ld [$C1FF], a
  ld a, $00
  ld [$C200], a
  ld a, $C3
  ld [$C201], a
  ld a, $3E
  ld [$C300], a
  ld [$C310], a
  ld a, 1
  ld [$C301], a
  ld a, 2
  ld [$C311], a
  ld a, $C9
  ld [$C302], a
  ld [$C312], a
  call $C1FF
  ld c, a
  ld a, $10
  ld [$C200], a
  call $C1FF
  add a, c
` + tail],
  // one PUSH writes code on two pages: the routine at 0xC100 becomes LD B, 1 and leaves A at 0: 0 + 1
  push: [1, head + `  ld a, $3E
  ld [$C0F0], a
  ld [$C100], a
  ld a, 1
  ld [$C0F1], a
  ld [$C101], a
  ld a, $C9
  ld [$C0F2], a
  ld [$C102], a
  call $C0F0
  call $C100
  ld bc, $0600
  ld sp, $C101
  push bc
  ld sp, $DFF0
  xor a
  call $C100
  ld c, a
  call $C0F0
  add a, c
` + tail],
  // code in work RAM patched through its mirror, echo RAM: 1 + 7
  echo: [8, head + `  ld a, $3E
  ld [$C100], a
  ld a, 1
  ld [$C101], a
  ld a, $C9
  ld [$C102], a
  call $C100
  ld c, a
  ld a, 7
  ld [$E101], a
  call $C100
  add a, c
` + tail],
};
const tests = Object.fromEntries(Object.entries(testSources).map(([k, [value, src]]) => [k, { source: src, ...assemble(src, { banks: 2 }), expected: { at: 0xc000, value } }]));

module.exports = { smc, expected, tests };
