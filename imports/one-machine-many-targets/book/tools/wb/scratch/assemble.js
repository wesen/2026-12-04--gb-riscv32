// Write a program, assemble it with the book's assembler, and run it twice: on the Game Boy, and on the book's
// evaluator compiled to RV32 (any engine that reads its ROM at run time can run it).
const source = `
  org $100
  nop
  jp start
  org $150
start:
  ld hl, $C000      ; sum 1 + 2 + ... + 200 into $C000 (16 bits)
  ld bc, 0
  ld a, 200
loop:
  push af
  add a, c
  ld c, a
  ld a, b
  adc a, 0
  ld b, a
  pop af
  dec a
  jr nz, loop
  ld [hl], c
  inc hl
  ld [hl], b
  halt
`;
const { rom } = lab.gb.assemble(source);
lab.files.write('asm/sum.asm', source);          // now a program in the Screen's list and the RV32 view's
lab.gb.load(rom, 'sum');
lab.gb.frames(2);
const m = lab.gb.machine();
const onGameBoy = m.wram[0] | (m.wram[1] << 8);
const r = await lab.rv32.run('templates', 'sum');
return { onGameBoy, expected: 200 * 201 / 2, rv32: { perMcycle: r.perMcycle, mcycles: r.mcycles, agrees: r.agrees } };
