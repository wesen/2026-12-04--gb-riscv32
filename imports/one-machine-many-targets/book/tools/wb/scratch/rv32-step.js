// Follow Chapter 6's JIT on sieve, RV32 instruction by instruction, until it translates its first block, and
// read the line of jit.c that instruction came from (the compiler's line table says). The same run, with a
// stepper and the C beside it, is in the RV32 view.
await lab.rv32.load('jit', 'sieve');
const vm = lab.rv32.vm();
let s;
for (let i = 0; i < 2e6; i++) {
  s = lab.rv32.step(1);
  if (s.in.startsWith('translate+')) break;
  if (s.status !== 'running') break;
}
const at = await lab.rv32.line();
return { reached: s.in, after: s.steps, next: s.next, cLine: `jit.c:${at.line}  ${(at.text || '').trim()}`,
  registers: Array.from(vm.regs.slice(10, 14), (r) => hex(r, 8)) };
