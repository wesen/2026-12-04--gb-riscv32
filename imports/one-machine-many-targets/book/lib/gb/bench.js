'use strict';
// The guest programs of Chapter 3: CPU work with no video, each ending in HALT with interrupts off.
//   sieve  counts the primes below 2048 with a sieve in work RAM; the count goes to 0xC800 (two bytes)
//   crc    computes the CRC-16/CCITT-FALSE of 4 KB of ROM at 0x1000; the result goes to 0xC000 (two bytes)
//   banks  64 times, maps ROM banks 1, 2 and 3 in turn and calls the routine at 0x4000 in each, which adds
//          32 bytes of its own bank into HL; the sum goes to 0xC000 (two bytes)

const { assemble } = require('./asm.js');

const head = `
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $FFFE
`;

const sieve = head + `
  ld hl, $C000       ; flags[0..2047] := 1
  ld bc, 2048
fill:
  ld a, 1
  ld [hl+], a
  dec bc
  ld a, b
  or c
  jr nz, fill
  xor a
  ld [$C000], a      ; 0 and 1 are not prime
  ld [$C001], a
  ld e, 2            ; i
outer:
  ld a, e
  cp 46              ; 45 * 45 < 2048 <= 46 * 46
  jr nc, count
  ld h, $C0
  ld l, e
  ld a, [hl]
  or a
  jr z, next
  ld d, 0            ; HL := i * i, by adding DE = i, i times
  ld hl, 0
  ld b, e
square:
  add hl, de
  dec b
  jr nz, square
  ld bc, $C000
  add hl, bc
mark:                ; flags[j] := 0 for j = i * i, i * i + i, ... below 2048
  ld a, h
  cp $C8
  jr nc, next
  xor a
  ld [hl], a
  add hl, de
  jr mark
next:
  inc e
  jr outer
count:
  ld hl, $C000
  ld bc, 0
cnt:
  ld a, [hl+]
  or a
  jr z, skip
  inc bc
skip:
  ld a, h
  cp $C8
  jr nz, cnt
  ld a, c
  ld [$C800], a
  ld a, b
  ld [$C801], a
  halt
`;

// 4 KB of data for the CRC, from a fixed linear congruential sequence
const data = Array.from({ length: 4096 }, (_, i) => ((i * 1103515245 + 12345) >>> 16) & 0xff);
const crc = head + `
  ld hl, $1000
  ld de, $FFFF       ; the CRC: D high, E low
byte:
  ld a, [hl+]
  xor d
  ld d, a
  ld b, 8
bit:
  sla e
  rl d
  jr nc, nox
  ld a, d
  xor $10
  ld d, a
  ld a, e
  xor $21
  ld e, a
nox:
  dec b
  jr nz, bit
  ld a, h
  cp $20
  jr nz, byte
  ld a, e
  ld [$C000], a
  ld a, d
  ld [$C001], a
  halt
  org $1000
  db ${data.join(', ')}
`;

const bankData = (n) => Array.from({ length: 32 }, (_, i) => (n * 37 + i * 11) & 0xff);
const routine = (n) => `
  bank ${n}
  org $4000
  ld de, $4100
  ld b, 32
sum${n}:
  ld a, [de]
  inc de
  add a, l
  ld l, a
  jr nc, nc${n}
  inc h
nc${n}:
  dec b
  jr nz, sum${n}
  ret
  org $4100
  db ${bankData(n).join(', ')}
`;
const banks = head + `
  ld hl, 0
  ld c, 64
round:
  ld a, 1
  ld [$2000], a      ; MBC1: map bank 1 at 0x4000
  call $4000
  ld a, 2
  ld [$2000], a
  call $4000
  ld a, 3
  ld [$2000], a
  call $4000
  dec c
  jr nz, round
  ld a, l
  ld [$C000], a
  ld a, h
  ld [$C001], a
  halt
` + [1, 2, 3].map(routine).join('');

const sources = { sieve, crc, banks };
const bench = Object.fromEntries(Object.entries(sources).map(([k, src]) => [k, { source: src, ...assemble(src, { banks: k === 'banks' ? 4 : 2 }) }]));

// the results each program must leave, computed here in JavaScript
function crc16(bytes) {
  let c = 0xffff;
  for (const b of bytes) { c ^= b << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}
const primes = (n) => { const f = new Uint8Array(n).fill(1); f[0] = f[1] = 0; for (let i = 2; i * i < n; i++) if (f[i]) for (let j = i * i; j < n; j += i) f[j] = 0; return f.reduce((a, b) => a + b, 0); };
const expected = {
  sieve: { at: 0xc800, value: primes(2048) },
  crc: { at: 0xc000, value: crc16(data) },
  banks: { at: 0xc000, value: (64 * [1, 2, 3].reduce((s, n) => s + bankData(n).reduce((a, b) => a + b, 0), 0)) & 0xffff },
};

module.exports = { bench, sources, expected };
