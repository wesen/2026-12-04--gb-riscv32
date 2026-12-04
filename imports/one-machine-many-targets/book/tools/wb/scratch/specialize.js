// Chapter 3 in a few lines: specialize the block that starts at crc's bit loop, and print its residual program.
// Change lib/sem/specialize.js in Code and run this again: lab.require loads the file as it now stands.
const SPEC = lab.require('lib/sem/specialize.js');
const P = lab.require('lib/sm83/spec.js');
const { bench } = lab.require('lib/gb/bench.js');
const rom = bench.crc.rom, pc = bench.crc.labels.bit;
const block = SPEC.specializeBlock(P.machine, { bank: 1, read: (a) => rom[a] }, pc);
log(`${block.instrs.length} instructions from ${hex(pc, 4)}, ${block.cycles.min} to ${block.cycles.max} M-cycles:`);
log(block.instrs.map((i) => `  ${hex(i.pc, 4)}  ${i.tpl.mnemonic}`).join('\n'));
log('the residual program, dead code removed:');
log(SPEC.showResidual(SPEC.deadCode(block.tpl.body)).join('\n'));
