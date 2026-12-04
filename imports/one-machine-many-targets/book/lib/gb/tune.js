'use strict';
// A program written for the book in its assembler (lib/gb/asm.js) that plays a tune on all four sound channels,
// for Chapter 14 and the full machine with its APU (lib/gb/full.js with { apu: true }):
//
//   channel 1   the lead, a pulse with vibrato: its period written every frame
//   channel 2   the chords, a pulse whose period steps through the chord's three notes every frame (an arpeggio)
//   channel 3   the bass, from a triangle in wave RAM, each note cut short by its length counter
//   channel 4   the drums, noise: a kick, a snare and a hi-hat, the hi-hat cut by its length counter
//
// The tune is 64 rows of 6 frames, four bars of an A minor, F, C, G progression, and repeats. The keys play over
// it as a game's sound effects would: A a rising jump on channel 1 (its frequency sweep, which ends when the
// period overflows), B a burst of noise on channel 4 that lasts as long as its length counter, and that the
// program waits for by reading NR52; SELECT moves the channels apart in stereo (NR51); START turns the sound off
// (NR52, which clears every register) and on again. The screen shows a meter for each channel.
//
//   const { tune } = require('./tune.js');  new FullMachine(tune.rom, { apu: true })
//   tune.script, tune.train    the keys of a measured run and of a training run, frame -> [key, down]

const { assemble } = require('./asm.js');
const { common, shared, dbLines, tile } = require('./games.js');

// ------------------------------------------------------------------ the notes
// note n is n semitones above C2; its period for a pulse channel, 2048 - 131072 / f (the wave channel plays the
// same period an octave lower)
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const note = (name) => {
  const [, n, o] = name.match(/^([A-G]#?)(\d)$/);
  return NAMES.indexOf(n) + 12 * (+o - 2);
};
const NOTES = 61; // C2 to C7
const periods = Array.from({ length: NOTES }, (_, n) =>
  Math.max(0, Math.min(2047, Math.round(2048 - 131072 / (440 * 2 ** ((n - 33) / 12))))),
);

// a channel's 64 rows: 0 for nothing, else what the channel's routine takes
const rows = (bars) => {
  const out = new Array(64).fill(0);
  bars.forEach((bar, b) => { for (const [r, v] of bar) out[16 * b + r] = v; });
  return out;
};
const ROW_FRAMES = 6;
const lead = rows([
  [[0, 'E5'], [4, 'C5'], [6, 'D5'], [8, 'E5'], [12, 'A4']],
  [[0, 'F5'], [4, 'E5'], [6, 'D5'], [8, 'C5'], [12, 'A4'], [14, 'C5']],
  [[0, 'G5'], [4, 'E5'], [8, 'C5'], [10, 'D5'], [12, 'E5'], [14, 'G5']],
  [[0, 'D5'], [4, 'B4'], [8, 'G4'], [10, 'A4'], [12, 'B4'], [14, 'D5']],
].map((bar) => bar.map(([r, n]) => [r, note(n) + 1])));
// a chord: its root + 1, and 0x40 if it is minor
const chord = rows([['A4', 1], ['F4', 0], ['C5', 0], ['G4', 0]].map(([root, minor]) =>
  [0, 4, 8, 12].map((r) => [r, (note(root) + 1) | (minor ? 0x40 : 0)])));
// the bass, in eighths, the root and its octave; an octave up in the table, since the wave channel plays lower
const bass = rows(['A2', 'F2', 'C3', 'G2'].map((root) =>
  [0, 2, 4, 6, 8, 10, 12, 14].map((r, k) => [r, note(root) + 12 * (k & 1) + 12 + 1])));
const K = 1, S = 2, HAT = 3;
const beat = [[0, K], [2, HAT], [4, S], [6, HAT], [8, K], [10, HAT], [12, S], [14, HAT]];
const drums = rows([beat, beat, beat, [[0, K], [2, HAT], [4, S], [6, HAT], [8, K], [10, K], [12, S], [14, S]]]);
// a triangle, 32 samples of 4 bits, two to a byte
const triangle = Array.from({ length: 32 }, (_, k) => (k < 16 ? k : 31 - k));
const waveBytes = Array.from({ length: 16 }, (_, k) => (triangle[2 * k] << 4) | triangle[2 * k + 1]);

const BAR = ['00000000', '33333330', '33333330', '33333330', '33333330', '33333330', '33333330', '00000000'];

const source = `${common('Tune')}
NR10 equ $FF10
NR11 equ $FF11
NR12 equ $FF12
NR13 equ $FF13
NR14 equ $FF14
NR21 equ $FF16
NR22 equ $FF17
NR23 equ $FF18
NR24 equ $FF19
NR30 equ $FF1A
NR31 equ $FF1B
NR32 equ $FF1C
NR33 equ $FF1D
NR34 equ $FF1E
NR41 equ $FF20
NR42 equ $FF21
NR43 equ $FF22
NR44 equ $FF23
NR50 equ $FF24
NR51 equ $FF25
NR52 equ $FF26
BAR  equ 40
ROWLEN equ ${ROW_FRAMES}  ; frames a row
SCORE_AT equ 0

; work RAM
MAP   equ $C400         ; for the routines both games share
SEED  equ $C700
SCORE equ $C701
KEYS  equ $C703
NEWK  equ $C704
VBL   equ $C705
ROW   equ $C706         ; the tune's row, 0-63
RTIME equ $C707         ; frames left in this row
PAUSE equ $C708         ; 1 while the sound is off
PAN   equ $C709         ; 1 while the channels are apart in stereo
SFX1  equ $C70A         ; frames left of the jump, which has channel 1
SFX2  equ $C70B         ; 1 while the burst has channel 4
VIBI  equ $C70C         ; the vibrato's step, 0-7
BASE1 equ $C70D         ; the lead's period, two bytes
ROOT2 equ $C70F         ; the chord's root
MINOR equ $C710         ; nonzero for a minor chord
ARPI  equ $C711         ; the arpeggio's step, 0-2
METER equ $C712         ; four bytes, a meter for each channel, 0-15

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
  call screen
  call sound_init
  ld a, 1
  ld [RTIME], a         ; the first row at the first frame
  ldh [IE], a
  xor a
  ldh [IF], a
  ei
main:
  call wait_vbl
  call meters
  call read_keys
  call buttons
  ld a, [PAUSE]
  and a
  jr nz, main
  call music
  jr main

; ---------------------------------------------------------------- the sound
sound_init:
  ld a, $80
  ldh [NR52], a         ; on
  ld a, $77
  ldh [NR50], a         ; both sides at full volume
  ld a, $FF
  ldh [NR51], a         ; every channel to both
  xor a
  ldh [NR30], a         ; channel 3's DAC off while its wave RAM is written
  ld hl, wave
  ld c, $30
wave_loop:
  ld a, [hl+]
  ldh [c], a
  inc c
  ld a, c
  cp $40
  jr nz, wave_loop
  ret

buttons:                ; NEWK: bit 4 A, 5 B, 6 select, 7 start
  ld a, [NEWK]
  ld b, a
  bit 7, b
  jr z, btn_select
  ld a, [PAUSE]
  xor 1
  ld [PAUSE], a
  jr z, resume
  xor a
  ldh [NR52], a         ; off: every register cleared
  ld [SFX1], a
  ld [SFX2], a
  ret
resume:
  ld a, $80
  ldh [NR52], a
  ld a, $77
  ldh [NR50], a
  jp pan_set
btn_select:
  ld a, [PAUSE]
  and a
  ret nz
  bit 6, b
  jr z, btn_a
  ld a, [PAN]
  xor 1
  ld [PAN], a
  call pan_set
btn_a:
  bit 4, b              ; the jump: channel 1's sweep raises its period until it overflows
  jr z, btn_b
  ld a, 24
  ld [SFX1], a
  ld a, $16             ; a sweep step every 1/128 s, up, by 1/64 of the period
  ldh [NR10], a
  ld a, $80
  ldh [NR11], a
  ld a, $F3
  ldh [NR12], a
  xor a
  ldh [NR13], a
  ld a, $85             ; period $500, trigger
  ldh [NR14], a
  ld a, 15
  ld [METER], a
btn_b:
  bit 5, b              ; the burst: noise for 64 steps of its length counter
  ret z
  ld a, 1
  ld [SFX2], a
  xor a
  ldh [NR41], a
  ld a, $F2
  ldh [NR42], a
  ld a, $64
  ldh [NR43], a
  ld a, $C0             ; trigger, length on
  ldh [NR44], a
  ld a, 15
  ld [METER+3], a
  ret

pan_set:
  ld a, [PAN]
  and a
  ld a, $FF
  jr z, pan_put
  ld a, $DE             ; channels 1, 3 and 4 left; 2, 3 and 4 right
pan_put:
  ldh [NR51], a
  ret

music:                  ; a frame of the tune: a row's notes every ROWLEN frames, then the effects
  ld hl, RTIME
  dec [hl]
  call z, row
  jp effects

row:
  ld a, ROWLEN
  ld [RTIME], a
  ld hl, song1
  call at_row
  call nz, note1
  ld hl, song2
  call at_row
  call nz, note2
  ld hl, song3
  call at_row
  call nz, note3
  ld hl, song4
  call at_row
  call nz, note4
  ld a, [ROW]
  inc a
  and 63
  ld [ROW], a
  ret

at_row:                 ; A = the byte at HL + ROW, and the flags it sets
  ld a, [ROW]
  add a, l
  ld l, a
  ld a, h
  adc a, 0
  ld h, a
  ld a, [hl]
  and a
  ret

period:                 ; DE = the period of note A
  ld l, a
  ld h, 0
  add hl, hl
  ld de, periods
  add hl, de
  ld a, [hl+]
  ld e, a
  ld d, [hl]
  ret

note1:                  ; the lead, unless the jump has channel 1
  ld b, a
  ld a, [SFX1]
  and a
  ret nz
  ld a, b
  dec a
  call period
  ld a, e
  ld [BASE1], a
  ld a, d
  ld [BASE1+1], a
  xor a
  ld [VIBI], a
  ldh [NR10], a         ; no sweep
  ld a, $80             ; duty 50%
  ldh [NR11], a
  ld a, $A3             ; volume 10, down a step every 3/64 s
  ldh [NR12], a
  ld a, e
  ldh [NR13], a
  ld a, d
  or $80                ; trigger
  ldh [NR14], a
  ld a, 15
  ld [METER], a
  ret

note2:                  ; a chord's root, on channel 2
  ld b, a
  and $40
  ld [MINOR], a
  ld a, b
  and $3F
  dec a
  ld [ROOT2], a
  xor a
  ld [ARPI], a
  ld a, $40             ; duty 25%
  ldh [NR21], a
  ld a, $74             ; volume 7, down a step every 4/64 s
  ldh [NR22], a
  ld a, [ROOT2]
  call period
  ld a, e
  ldh [NR23], a
  ld a, d
  or $80
  ldh [NR24], a
  ld a, 15
  ld [METER+1], a
  ret

note3:                  ; a bass note on channel 3, cut after 24 steps of its length counter
  dec a
  call period
  ld a, $80
  ldh [NR30], a         ; DAC on
  ld a, $E8
  ldh [NR31], a
  ld a, $20             ; full volume
  ldh [NR32], a
  ld a, e
  ldh [NR33], a
  ld a, d
  or $C0                ; trigger, length on
  ldh [NR34], a
  ld a, 15
  ld [METER+2], a
  ret

note4:                  ; a drum on channel 4, unless the burst has it: NR41-NR44 from the drum table
  ld b, a
  ld a, [SFX2]
  and a
  ret nz
  ld a, b
  dec a
  add a, a
  add a, a
  ld l, a
  ld h, 0
  ld de, drum
  add hl, de
  ld a, [hl+]
  ldh [NR41], a
  ld a, [hl+]
  ldh [NR42], a
  ld a, [hl+]
  ldh [NR43], a
  ld a, [hl]
  ldh [NR44], a
  ld a, 15
  ld [METER+3], a
  ret

effects:                ; every frame: the jump's time or the lead's vibrato; the arpeggio; the burst's end
  ld a, [SFX1]
  and a
  jr z, vibrato
  dec a
  ld [SFX1], a
  jr nz, arp
  xor a
  ldh [NR10], a         ; the jump is over
  jr arp
vibrato:
  ld a, [VIBI]
  inc a
  and 7
  ld [VIBI], a
  ld e, a
  ld d, 0
  ld hl, vib
  add hl, de
  ld a, [BASE1]
  add a, [hl]
  ldh [NR13], a
  ld a, [BASE1+1]
  adc a, 0
  ldh [NR14], a         ; the period's high bits; no trigger
arp:
  ld a, [ARPI]
  inc a
  cp 3
  jr c, arp_put
  xor a
arp_put:
  ld [ARPI], a
  ld b, 0               ; the root
  and a
  jr z, arp_note
  ld b, 7               ; the fifth
  cp 2
  jr z, arp_note
  ld b, 4               ; the third, major
  ld a, [MINOR]
  and a
  jr z, arp_note
  ld b, 3               ; ... or minor
arp_note:
  ld a, [ROOT2]
  add a, b
  call period
  ld a, e
  ldh [NR23], a
  ld a, d
  ldh [NR24], a
  ld a, [SFX2]          ; the burst lasts while NR52 says channel 4 is on
  and a
  ret z
  ldh a, [NR52]
  bit 3, a
  ret nz
  xor a
  ld [SFX2], a
  ret

; ---------------------------------------------------------------- the screen
screen:
  call clear_screen
  ld hl, $9800 + 1 * 32 + 8
  ld de, str_title
  call print
  ld hl, $9800 + 4 * 32 + 1
  ld de, str_ch1
  call print
  ld hl, $9800 + 7 * 32 + 1
  ld de, str_ch2
  call print
  ld hl, $9800 + 10 * 32 + 1
  ld de, str_ch3
  call print
  ld hl, $9800 + 13 * 32 + 1
  ld de, str_ch4
  call print
  ld hl, $9800 + 15 * 32 + 1
  ld de, str_keys1
  call print
  ld hl, $9800 + 16 * 32 + 1
  ld de, str_keys2
  call print
  ld a, $91             ; LCD on, background on, tiles at $8000, map at $9800
  ldh [LCDC], a
  ret

meters:                 ; each meter falls by one a frame, and shows as up to 7 bars
  ld hl, METER
  ld de, $9800 + 4 * 32 + 9
  ld c, 4
meter_loop:
  ld a, [hl]
  and a
  jr z, meter_draw
  dec a
  ld [hl], a
meter_draw:
  push hl
  inc a
  srl a
  ld b, a               ; bars to draw
  ld h, d
  ld l, e
  ld a, 8
meter_tile:
  push af
  ld a, b
  and a
  ld a, BAR
  jr nz, meter_put
  xor a
meter_put:
  ld [hl+], a
  ld a, b
  and a
  jr z, meter_next
  dec b
meter_next:
  pop af
  dec a
  jr nz, meter_tile
  pop hl
  inc hl
  ld a, e
  add a, 3 * 32
  ld e, a
  ld a, d
  adc a, 0
  ld d, a
  dec c
  jr nz, meter_loop
  ret

str_title: db "TUNE", 0
str_ch1:   db "PULSE 1", 0
str_ch2:   db "PULSE 2", 0
str_ch3:   db "WAVE", 0
str_ch4:   db "NOISE", 0
str_keys1: db "A JUMP  B BURST", 0
str_keys2: db "SELECT PAN START OFF", 0

; ---------------------------------------------------------------- the data
vib:                    ; the vibrato's offsets to the period, a frame each
  db 0, 1, 2, 3, 3, 2, 1, 0
drum:                   ; NR41, NR42, NR43, NR44: kick, snare, hi-hat
  db $00, $A1, $57, $80
  db $00, $C2, $32, $80
  db $30, $71, $09, $C0
wave:                   ; a triangle
${dbLines(waveBytes)}
periods:                ; C2 to C7, a semitone apart
${periods.map((p) => `  dw ${p}`).join('\n')}
song1:                  ; the lead: note + 1
${dbLines(lead)}
song2:                  ; the chords: root + 1, and $40 if minor
${dbLines(chord)}
song3:                  ; the bass: note + 1
${dbLines(bass)}
song4:                  ; the drums: 1 kick, 2 snare, 3 hi-hat
${dbLines(drums)}
${shared}
; the program's tile, from 40 on
  ds 16 * (40 - 37)
; bar
${dbLines(tile(BAR))}
tiles_end:
`;

// frame -> [key, down], as tools/hir/hosted.js's script: the measured run's keys, and a training run's
const script = new Map([
  [90, ['a', 1]], [96, ['a', 0]],
  [200, ['b', 1]], [206, ['b', 0]],
  [300, ['select', 1]], [306, ['select', 0]],
  [400, ['start', 1]], [406, ['start', 0]],
  [440, ['start', 1]], [446, ['start', 0]],
  [520, ['a', 1]], [526, ['a', 0]],
]);
const train = new Map([
  [60, ['b', 1]], [66, ['b', 0]],
  [150, ['a', 1]], [156, ['a', 0]],
  [250, ['start', 1]], [256, ['start', 0]],
  [280, ['start', 1]], [286, ['start', 0]],
  [330, ['select', 1]], [336, ['select', 0]],
]);

const tune = { source, ...assemble(source, { banks: 2 }), script, train, rowFrames: ROW_FRAMES };

module.exports = { tune, note, periods };
