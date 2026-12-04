'use strict';
// Two small games written for the book in its assembler (lib/gb/asm.js), for the full machine (lib/gb/full.js):
//
//   snake     the background only: steer with the arrows, eat, grow; START begins
//   breakout  sprites for the ball and the paddle, bricks in the background; A launches, the arrows move
//
// The tile pictures and the font are drawn below as rows of shades and turned into `db` lines, so each game's
// source is one assembly file that the workbench shows and can assemble again.

const { assemble } = require('./asm.js');

// ------------------------------------------------------------------ pictures
// a tile: 8 rows of 8 shades 0-3 -> 16 bytes, low plane then high plane per row
const tile = (rows) => rows.flatMap((r) => {
  let lo = 0, hi = 0;
  for (let i = 0; i < 8; i++) { const s = +r[i] || 0; lo |= (s & 1) << (7 - i); hi |= (s >> 1) << (7 - i); }
  return [lo, hi];
});
// a 5 x 7 glyph, drawn in shade 3 inside an 8 x 8 tile
const glyph = (rows) => tile(['00000000', ...rows.map((r) => `0${r.replace(/#/g, '3').replace(/\./g, '0')}00`), '00000000'].slice(0, 8));
const FONT = {
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], 3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
};
// tile 0 is blank; 1-10 are the digits; 11-36 the letters; the games' own tiles start at 40
const fontTiles = () => [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => glyph(FONT[c]));
const dbLines = (bytes) => { const out = []; for (let i = 0; i < bytes.length; i += 16) out.push(`  db ${bytes.slice(i, i + 16).map((b) => `$${b.toString(16).padStart(2, '0')}`).join(', ')}`); return out.join('\n'); };

const PICTURES = {
  body: ['33333333', '32222223', '32222223', '32222223', '32222223', '32222223', '32222223', '33333333'],
  head: ['33333333', '33222233', '32322323', '32222223', '32222223', '32333323', '33222233', '33333333'],
  food: ['00000000', '00033000', '00333300', '03333330', '03311330', '00333300', '00033000', '00000000'],
  wall: ['21212121', '12121212', '21212121', '12121212', '21212121', '12121212', '21212121', '12121212'],
  brick: ['33333333', '31111113', '31222213', '31222213', '31222213', '31222213', '31111113', '33333333'],
  ball: ['0330', '3223', '3223', '0330', '0000', '0000', '0000', '0000'].map((r) => r.padEnd(8, '0')),
  padl: ['00000000', '00000000', '00000000', '03333333', '32222222', '32222222', '03333333', '00000000'],
  padm: ['00000000', '00000000', '00000000', '33333333', '22222222', '22222222', '33333333', '00000000'],
  padr: ['00000000', '00000000', '00000000', '33333330', '22222223', '22222223', '33333330', '00000000'],
};

// ------------------------------------------------------------------ what both games share
const common = (title) => `; ${title}, written for "One Machine, Many Targets" in the book's assembler (lib/gb/asm.js)
LCDC equ $FF40
LY   equ $FF44
BGP  equ $FF47
OBP0 equ $FF48
P1   equ $FF00
DIV  equ $FF04
IF   equ $FF0F
IE   equ $FFFF

; tiles: 0 blank, 1-10 the digits, 11-36 the letters, then the game's own
DIGIT equ 1
`;
const shared = `
; ---------------------------------------------------------------- routines both games use
vblank:                 ; the VBlank handler only says that it ran
  push af
  ld a, 1
  ld [VBL], a
  pop af
  reti

wait_vbl:               ; sleep until the next VBlank
  halt
  ld a, [VBL]
  and a
  jr z, wait_vbl
  xor a
  ld [VBL], a
  ret

read_keys:              ; KEYS: bit 0 right, 1 left, 2 up, 3 down, 4 A, 5 B, 6 select, 7 start; NEWK: just pressed
  ld a, $20
  ldh [P1], a
  ldh a, [P1]
  ldh a, [P1]
  cpl
  and $0F
  ld b, a
  ld a, $10
  ldh [P1], a
  ldh a, [P1]
  ldh a, [P1]
  cpl
  and $0F
  swap a
  or b
  ld b, a
  ld a, $30
  ldh [P1], a
  ld a, [KEYS]
  cpl
  and b
  ld [NEWK], a
  ld a, b
  ld [KEYS], a
  ret

rand:                   ; A = a new pseudo-random byte, mixed with the divider
  push bc
  ld a, [SEED]
  ld b, a
  add a, a
  add a, a
  add a, b
  inc a
  ld b, a
  ldh a, [DIV]
  xor b
  ld [SEED], a
  pop bc
  ret

lcd_off:                ; switch the LCD off, in VBlank as the hardware requires
  ldh a, [LCDC]
  bit 7, a
  ret z
lcd_wait:
  ldh a, [LY]
  cp 144
  jr c, lcd_wait
  ldh a, [LCDC]
  res 7, a
  ldh [LCDC], a
  ret

fill:                   ; BC bytes of A from HL
  ld d, a
fill_loop:
  ld a, d
  ld [hl+], a
  dec bc
  ld a, b
  or c
  jr nz, fill_loop
  ret

copy:                   ; BC bytes from HL to DE
  ld a, [hl+]
  ld [de], a
  inc de
  dec bc
  ld a, b
  or c
  jr nz, copy
  ret

print:                  ; the text at DE (ends with 0) into the map at HL: digits, capitals and spaces
  ld a, [de]
  and a
  ret z
  cp 32
  jr z, print_space
  cp 65
  jr nc, print_letter
  sub 47
  jr print_put
print_letter:
  sub 54
  jr print_put
print_space:
  xor a
print_put:
  ld [hl+], a
  inc de
  jr print

offset:                 ; B = x, C = y -> HL = y * 32 + x
  ld h, 0
  ld l, c
  add hl, hl
  add hl, hl
  add hl, hl
  add hl, hl
  add hl, hl
  ld a, l
  add a, b
  ld l, a
  ld a, h
  adc a, 0
  ld h, a
  ret

settile:                ; tile A at x = B, y = C, in the map and in its copy in work RAM
  push af
  call offset
  pop af
  push hl
  ld de, $9800
  add hl, de
  ld [hl], a
  pop hl
  ld de, MAP
  add hl, de
  ld [hl], a
  ret

gettile:                ; A = the tile at x = B, y = C, from the copy
  call offset
  ld de, MAP
  add hl, de
  ld a, [hl]
  ret

add_score:              ; SCORE += 1, in binary-coded decimal, and draw it
  ld a, [SCORE]
  add a, 1
  daa
  ld [SCORE], a
  ld a, [SCORE+1]
  adc a, 0
  daa
  ld [SCORE+1], a
draw_score:
  ld hl, $9800 + SCORE_AT
  ld a, [SCORE+1]
  call put_bcd
  ld a, [SCORE]
put_bcd:                ; the two decimal digits in A, at HL
  ld b, a
  swap a
  and $0F
  inc a
  ld [hl+], a
  ld a, b
  and $0F
  inc a
  ld [hl+], a
  ret

clear_screen:           ; LCD off; blank map and its copy; the font and the game's tiles loaded
  call lcd_off
  ld hl, $9800
  ld bc, $0400
  xor a
  call fill
  ld hl, MAP
  ld bc, 32 * 18
  xor a
  call fill
  ld hl, font
  ld de, $8000 + 16
  ld bc, tiles_end - font
  call copy
  ret

font:
${dbLines(fontTiles().flat())}
`;
const gameTiles = (names) => `; the game's tiles, from 40 on
  ds 16 * (40 - 37)
${names.map((n) => `; ${n}\n${dbLines(tile(PICTURES[n]))}`).join('\n')}
tiles_end:
`;

// ------------------------------------------------------------------ snake
const snakeSource = `${common('Snake')}
BODY equ 40
HEAD equ 41
FOOD equ 42
WALL equ 43
SCORE_AT equ 7          ; where the score is drawn in the top row

; work RAM
SX    equ $C100         ; the snake's cells, a ring of 256: x
SY    equ $C200         ; ... and y
MAP   equ $C400         ; a copy of the map, 32 x 18, to look at without reading video RAM
HEADI equ $C700         ; ring index of the head
TAILI equ $C701         ; ring index of the tail
DIR   equ $C702         ; 0 right, 1 left, 2 up, 3 down
NDIR  equ $C703         ; the direction asked for, taken at the next move
TICK  equ $C704
SEED  equ $C705
SCORE equ $C706         ; two bytes, binary-coded decimal
STATE equ $C708         ; 0 title, 1 playing, 2 over
KEYS  equ $C709
NEWK  equ $C70A
SPEED equ $C70B         ; frames per move
VBL   equ $C70C
BITES equ $C70D

  org $40
  jp vblank
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $E000
  ld hl, $C000
  ld bc, $1000
  xor a
  call fill
  ld a, %11100100
  ldh [BGP], a
  call title
  ld a, 1
  ldh [IE], a
  xor a
  ldh [IF], a
  ei
main:
  call wait_vbl
  call read_keys
  ld a, [STATE]
  cp 1
  jp z, play
  ld a, [NEWK]
  bit 7, a              ; START
  jr z, main
  ldh a, [DIV]
  ld [SEED], a
  call new_game
  jr main

title:
  call clear_screen
  ld hl, $9800 + 6 * 32 + 7
  ld de, str_title
  call print
  ld hl, $9800 + 10 * 32 + 4
  ld de, str_start
  call print
  ld a, $91             ; LCD on, background on, tiles at $8000, map at $9800
  ldh [LCDC], a
  ret

new_game:
  call clear_screen
  ; walls: rows 1 and 17, columns 0 and 19
  ld b, 0
walls_h:
  ld c, 1
  ld a, WALL
  push bc
  call settile
  pop bc
  ld c, 17
  ld a, WALL
  push bc
  call settile
  pop bc
  inc b
  ld a, b
  cp 20
  jr nz, walls_h
  ld c, 2
walls_v:
  ld b, 0
  ld a, WALL
  push bc
  call settile
  pop bc
  ld b, 19
  ld a, WALL
  push bc
  call settile
  pop bc
  inc c
  ld a, c
  cp 17
  jr nz, walls_v
  ld hl, $9800 + 1
  ld de, str_score
  call print
  xor a
  ld [SCORE], a
  ld [SCORE+1], a
  call draw_score
  ; a snake of three cells at (5, 9), (6, 9), (7, 9), heading right
  xor a
  ld [BITES], a
  ld [TAILI], a
  ld [DIR], a
  ld [NDIR], a
  ld [TICK], a
  ld a, 2
  ld [HEADI], a
  ld a, 8
  ld [SPEED], a
  ld hl, SX
  ld a, 5
  ld [hl+], a
  inc a
  ld [hl+], a
  inc a
  ld [hl], a
  ld hl, SY
  ld a, 9
  ld [hl+], a
  ld [hl+], a
  ld [hl], a
  ld bc, $0509
  ld a, BODY
  call settile
  ld bc, $0609
  ld a, BODY
  call settile
  ld bc, $0709
  ld a, HEAD
  call settile
  call place_food
  ld a, 1
  ld [STATE], a
  ld a, $91
  ldh [LCDC], a
  ret

play:
  call steer
  ld a, [TICK]
  inc a
  ld [TICK], a
  ld b, a
  ld a, [SPEED]
  cp b
  jp nz, main
  xor a
  ld [TICK], a
  ld a, [NDIR]
  ld [DIR], a
  ; the head's cell: B = x, C = y
  ld a, [HEADI]
  ld l, a
  ld h, high(SX)
  ld b, [hl]
  inc h
  ld c, [hl]
  ; the old head becomes body
  push bc
  ld a, BODY
  call settile
  pop bc
  ld a, [DIR]
  and a
  jr nz, not_right
  inc b
  jr moved
not_right:
  cp 1
  jr nz, not_left
  dec b
  jr moved
not_left:
  cp 2
  jr nz, not_up
  dec c
  jr moved
not_up:
  inc c
moved:
  push bc
  call gettile
  pop bc
  cp FOOD
  jr z, eat
  and a
  jp nz, die
  ; no food: the tail moves on
  push bc
  ld a, [TAILI]
  ld l, a
  ld h, high(SX)
  ld b, [hl]
  inc h
  ld c, [hl]
  xor a
  call settile
  ld a, [TAILI]
  inc a
  ld [TAILI], a
  pop bc
  call advance
  jp main
eat:
  call advance
  call add_score
  call place_food
  ld a, [BITES]
  inc a
  ld [BITES], a
  and $03               ; every fourth bite, one frame faster, down to 3
  jp nz, main
  ld a, [SPEED]
  cp 4
  jp c, main
  dec a
  ld [SPEED], a
  jp main

advance:                ; the head moves to B, C
  ld a, [HEADI]
  inc a
  ld [HEADI], a
  ld l, a
  ld h, high(SX)
  ld [hl], b
  inc h
  ld [hl], c
  ld a, HEAD
  jp settile

die:
  ld a, 2
  ld [STATE], a
  ld hl, $9800 + 8 * 32 + 5
  ld de, str_over
  call print
  jp main

steer:                  ; an arrow turns the snake, but never straight back
  ld a, [KEYS]
  ld b, a
  ld a, [DIR]
  ld c, a
  bit 0, b
  jr z, steer_l
  ld a, c
  cp 1
  jr z, steer_l
  xor a
  ld [NDIR], a
steer_l:
  bit 1, b
  jr z, steer_u
  ld a, c
  and a
  jr z, steer_u
  ld a, 1
  ld [NDIR], a
steer_u:
  bit 2, b
  jr z, steer_d
  ld a, c
  cp 3
  jr z, steer_d
  ld a, 2
  ld [NDIR], a
steer_d:
  bit 3, b
  ret z
  ld a, c
  cp 2
  ret z
  ld a, 3
  ld [NDIR], a
  ret

place_food:             ; on a free cell: x 1-18, y 2-16
  call rand
  and 31
  cp 18
  jr nc, place_food
  inc a
  ld b, a
food_y:
  call rand
  and 15
  cp 15
  jr nc, food_y
  add a, 2
  ld c, a
  push bc
  call gettile
  pop bc
  and a
  jr nz, place_food
  ld a, FOOD
  jp settile

str_title: db "SNAKE", 0
str_start: db "PRESS START", 0
str_score: db "SCORE", 0
str_over:  db "GAME OVER", 0
${shared}
${gameTiles(['body', 'head', 'food', 'wall'])}`;

// ------------------------------------------------------------------ breakout
const breakoutSource = `${common('Breakout')}
BRICK equ 40
WALL  equ 41
BALLT equ 42            ; sprite tiles
PADL  equ 43
PADM  equ 44
PADR  equ 45
SCORE_AT equ 6
PADY  equ 136           ; the paddle's top, in screen pixels

OAM   equ $C000         ; the sprites, copied to OAM by DMA each frame
MAP   equ $C400
BX    equ $C700         ; the ball's top left, in screen pixels
BY    equ $C701
DX    equ $C702         ; its velocity, signed
DY    equ $C703
PX    equ $C704         ; the paddle's left edge
STUCK equ $C705         ; 1 while the ball rides the paddle
LIVES equ $C706
LEFT  equ $C707         ; bricks left
SEED  equ $C708
SCORE equ $C709         ; two bytes, binary-coded decimal
STATE equ $C70B         ; 0 title, 1 playing, 2 over
KEYS  equ $C70C
NEWK  equ $C70D
VBL   equ $C70E
DMA_HRAM equ $FF80

  org $40
  jp vblank
  org $100
  nop
  jp start
  org $150
start:
  di
  ld sp, $E000
  ld hl, $C000
  ld bc, $1000
  xor a
  call fill
  ; the DMA routine must run from high RAM
  ld hl, dma_src
  ld de, DMA_HRAM
  ld bc, dma_end - dma_src
  call copy
  ld a, %11100100
  ldh [BGP], a
  ldh [OBP0], a
  call title
  ld a, 1
  ldh [IE], a
  xor a
  ldh [IF], a
  ei
main:
  call wait_vbl
  call DMA_HRAM
  call read_keys
  ld a, [STATE]
  cp 1
  jp z, play
  ld a, [NEWK]
  bit 7, a
  jr z, main
  ldh a, [DIV]
  ld [SEED], a
  call new_game
  jr main

dma_src:
  ld a, high(OAM)
  ldh [$46], a
  ld a, 40
dma_wait:
  dec a
  jr nz, dma_wait
  ret
dma_end:

title:
  call clear_screen
  ld hl, OAM
  ld bc, 160
  xor a
  call fill
  ld hl, $9800 + 6 * 32 + 6
  ld de, str_title
  call print
  ld hl, $9800 + 10 * 32 + 4
  ld de, str_start
  call print
  ld a, $93             ; LCD on, sprites on, background on
  ldh [LCDC], a
  ret

new_game:
  ld a, 3
  ld [LIVES], a
  xor a
  ld [SCORE], a
  ld [SCORE+1], a
new_level:
  call clear_screen
  ; walls: row 1 and columns 0 and 19
  ld b, 0
walls_h:
  ld c, 1
  ld a, WALL
  push bc
  call settile
  pop bc
  inc b
  ld a, b
  cp 20
  jr nz, walls_h
  ld c, 2
walls_v:
  ld b, 0
  ld a, WALL
  push bc
  call settile
  pop bc
  ld b, 19
  ld a, WALL
  push bc
  call settile
  pop bc
  inc c
  ld a, c
  cp 18
  jr nz, walls_v
  ; bricks: rows 3 to 7, columns 1 to 18
  ld c, 3
bricks_y:
  ld b, 1
bricks_x:
  ld a, BRICK
  push bc
  call settile
  pop bc
  inc b
  ld a, b
  cp 19
  jr nz, bricks_x
  inc c
  ld a, c
  cp 8
  jr nz, bricks_y
  ld a, 90
  ld [LEFT], a
  ld hl, $9800
  ld de, str_score
  call print
  call draw_score
  ld hl, $9800 + 13
  ld de, str_balls
  call print
  call draw_lives
  ld a, 68
  ld [PX], a
  call serve
  ld a, 1
  ld [STATE], a
  ld a, $93
  ldh [LCDC], a
  ret

serve:                  ; the ball rides the paddle until A
  ld a, 1
  ld [STUCK], a
  ld a, 1
  ld [DX], a
  ld a, -2
  ld [DY], a
  ret

draw_lives:
  ld a, [LIVES]
  inc a
  ld [$9800 + 19], a
  ret

play:
  ld a, [KEYS]
  ld b, a
  ld a, [PX]
  bit 1, b              ; left
  jr z, pad_r
  sub 2
  cp 8
  jr nc, pad_r
  ld a, 8
pad_r:
  bit 0, b              ; right
  jr z, pad_done
  add a, 2
  cp 129
  jr c, pad_done
  ld a, 128
pad_done:
  ld [PX], a
  ld a, [STUCK]
  and a
  jr z, ball_free
  ld a, [PX]
  add a, 10
  ld [BX], a
  ld a, PADY - 4
  ld [BY], a
  ld a, [NEWK]
  bit 4, a              ; A
  jp z, sprites
  xor a
  ld [STUCK], a
  jp sprites
ball_free:
  ; x: move, and bounce off the side walls
  ld a, [DX]
  ld b, a
  ld a, [BX]
  add a, b
  cp 8
  jr nc, bx_lo
  ld a, 8
  call flip_dx
bx_lo:
  cp 149
  jr c, bx_ok
  ld a, 148
  call flip_dx
bx_ok:
  ld [BX], a
  ; y: move, and bounce off the top wall
  ld a, [DY]
  ld b, a
  ld a, [BY]
  add a, b
  cp 16
  jr nc, by_top
  ld a, 16
  ld b, a
  ld a, 2
  ld [DY], a
  ld a, b
by_top:
  ld [BY], a
  cp 145
  jp nc, lost
  call hit_paddle
  call hit_brick
  jp sprites

flip_dx:                ; DX = -DX, keeping A
  ld c, a
  ld a, [DX]
  cpl
  inc a
  ld [DX], a
  ld a, c
  ret

hit_paddle:             ; falling, and the ball's bottom inside the paddle's top
  ld a, [DY]
  bit 7, a
  ret nz
  ld a, [BY]
  add a, 4
  cp PADY
  ret c
  cp PADY + 5
  ret nc
  ld a, [PX]
  ld b, a
  ld a, [BX]
  add a, 4
  sub b
  ret c                 ; left of the paddle
  cp 28
  ret nc                ; right of it
  ; the further from the middle it lands, the steeper it leaves
  ld b, -2
  cp 7
  jr c, hp_set
  ld b, -1
  cp 14
  jr c, hp_set
  ld b, 1
  cp 21
  jr c, hp_set
  ld b, 2
hp_set:
  ld a, b
  ld [DX], a
  ld a, -2
  ld [DY], a
  ret

hit_brick:              ; the tile under the ball's centre
  ld a, [BX]
  add a, 2
  srl a
  srl a
  srl a
  ld b, a
  ld a, [BY]
  add a, 2
  srl a
  srl a
  srl a
  ld c, a
  push bc
  call gettile
  pop bc
  cp BRICK
  ret nz
  xor a
  call settile
  ld a, [DY]
  cpl
  inc a
  ld [DY], a
  call add_score
  ld a, [LEFT]
  dec a
  ld [LEFT], a
  ret nz
  ; a cleared wall: the next one
  call new_level
  ret

lost:
  ld a, [LIVES]
  dec a
  ld [LIVES], a
  push af
  call draw_lives
  pop af
  jr z, over
  call serve
  jp sprites
over:
  ld a, 2
  ld [STATE], a
  ld hl, OAM
  ld bc, 16
  xor a
  call fill
  ld hl, $9800 + 10 * 32 + 5
  ld de, str_over
  call print
  jp main

sprites:                ; sprite 0 the ball, 1-3 the paddle; OAM y and x are 16 and 8 more than the screen's
  ld hl, OAM
  ld a, [BY]
  add a, 16
  ld [hl+], a
  ld a, [BX]
  add a, 8
  ld [hl+], a
  ld a, BALLT
  ld [hl+], a
  xor a
  ld [hl+], a
  ld a, [PX]
  add a, 8
  ld b, a
  ld c, PADL
  ld d, 3
spr_pad:
  ld a, PADY + 16 - 3
  ld [hl+], a
  ld a, b
  ld [hl+], a
  add a, 8
  ld b, a
  ld a, c
  ld [hl+], a
  inc c
  xor a
  ld [hl+], a
  dec d
  jr nz, spr_pad
  jp main

str_title: db "BREAKOUT", 0
str_start: db "PRESS START", 0
str_score: db "SCORE", 0
str_balls: db "BALLS", 0
str_over:  db "GAME OVER", 0
${shared}
${gameTiles(['brick', 'wall', 'ball', 'padl', 'padm', 'padr'])}`;

const sources = { snake: snakeSource, breakout: breakoutSource };
const games = Object.fromEntries(Object.entries(sources).map(([k, src]) => [k, { source: src, ...assemble(src, { banks: 2 }) }]));

module.exports = { games, sources, tile, FONT, PICTURES, common, shared, dbLines };
