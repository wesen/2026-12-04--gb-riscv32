'use strict';
// The guest programs of Chapter 2, written for this book and assembled by lib/gb/asm.js. Each draws the same
// checkerboard and differs only in when it writes the video registers:
//   still  scrolls the picture by one line per frame, writing SCY only during VBlank
//   wave   sets SCX for the next line in every line's HBlank, from a sine table: a picture that bends
//   split  inverts the palette in the middle of line 48 and restores it in the middle of line 96

const { assemble } = require('./asm.js');

const common = (setup, handlers) => `
LCDC equ $FF40
STAT equ $FF41
SCY equ $FF42
SCX equ $FF43
LY equ $FF44
LYC equ $FF45
BGP equ $FF47
IE equ $FFFF
IF equ $FF0F
phase equ $FF80

  org $40
  jp on_vblank
  org $48
  jp on_stat
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $FFFE
wait:                ; the LCD may only be switched off during VBlank
  ldh a, [LY]
  cp 144
  jr nz, wait
  xor a
  ldh [LCDC], a
  ld hl, $8000       ; three tiles: 0 colour 0, 1 colour 3, 2 colour 1
  ld bc, tiles
  ld d, 48
copy:
  ld a, [bc]
  ld [hl+], a
  inc bc
  dec d
  jr nz, copy
  ld hl, $9800       ; the map: a 32 x 32 checkerboard of tiles 1 and 2
  ld e, 0
row:
  ld d, 32
  ld a, e
  and 1
  inc a
col:
  ld [hl+], a
  xor 3
  dec d
  jr nz, col
  inc e
  ld a, e
  cp 32
  jr nz, row
  ld a, $E4          ; the identity palette: colour n is shade n
  ldh [BGP], a
  xor a
  ldh [SCX], a
  ldh [SCY], a
  ldh [IF], a
  ldh [phase], a
${setup}
  ld a, $91          ; LCD on, tiles at $8000, map at $9800, background on
  ldh [LCDC], a
  ei
main:
  halt
  nop
  jr main
${handlers}
tiles:
  ds 16, 0
  ds 16, $FF
  db $FF, 0, $FF, 0, $FF, 0, $FF, 0, $FF, 0, $FF, 0, $FF, 0, $FF, 0
`;

const still = common(`
  ld a, $01          ; VBlank interrupt only
  ldh [IE], a`, `
on_vblank:
  push af
  ldh a, [SCY]
  inc a
  ldh [SCY], a
  pop af
  reti
on_stat:
  reti`);

const sine = Array.from({ length: 256 }, (_, i) => Math.round(8 + 7.5 * Math.sin((2 * Math.PI * i) / 48)) & 0xff);
const wave = common(`
  ld a, $08          ; STAT interrupt on mode 0 (HBlank)
  ldh [STAT], a
  ld a, $03          ; VBlank and STAT
  ldh [IE], a`, `
on_stat:             ; in line y's HBlank, set SCX for line y + 1
  push af
  push hl
  ldh a, [LY]
  inc a
  ld hl, phase
  add a, [hl]
  ld l, a
  ld h, $04
  ld a, [hl]
  ldh [SCX], a
  pop hl
  pop af
  reti
on_vblank:           ; advance the wave and set SCX for line 0
  push af
  push hl
  ld hl, phase
  inc [hl]
  ld a, [hl]
  ld l, a
  ld h, $04
  ld a, [hl]
  ldh [SCX], a
  pop hl
  pop af
  reti
  org $400
sine:
  db ${sine.join(', ')}`);

const split = common(`
  ld a, 48
  ldh [LYC], a
  ld a, $40          ; STAT interrupt on LY = LYC
  ldh [STAT], a
  ld a, $03
  ldh [IE], a`, `
on_stat:
  push af
  ldh a, [LY]
  cp 48
  jr nz, back
  ld a, 5            ; wait, then invert the palette in mid-line
w1:
  dec a
  jr nz, w1
  ld a, $1B
  ldh [BGP], a       ; three M-cycles; the store is in the last
  ld a, 96
  ldh [LYC], a
  pop af
  reti
back:
  ld a, 4
w2:
  dec a
  jr nz, w2
  ld a, $E4
  ld [$FF47], a      ; four M-cycles; the store is in the last
  ld a, 48
  ldh [LYC], a
  pop af
  reti
on_vblank:
  reti`);

const sources = { still, wave, split };
const programs = Object.fromEntries(Object.entries(sources).map(([k, src]) => [k, { source: src, ...assemble(src) }]));

module.exports = { programs, sources, sine };
