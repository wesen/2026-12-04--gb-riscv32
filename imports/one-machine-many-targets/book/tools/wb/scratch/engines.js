// Every RV32 engine on one program, in the book's unit: host instructions per guest M-cycle.
// The numbers come from running the engines here, in the WebAssembly RV32 interpreter; 'book' is the figure
// the book measured with the reference interpreter. They should be equal.
const program = 'crc';
const rows = [];
for (const e of await lab.rv32.engines()) {
  if (e.program !== 'any' && e.program !== program) continue;
  const r = await lab.rv32.run(e.engine, program);
  rows.push(`${e.engine.padEnd(11)} ${String(r.perMcycle).padStart(7)}  book ${String(r.book).padStart(7)}  ${r.agrees ? 'agrees' : 'DIFFERS'}  ${r.ms} ms`);
}
log(rows.join('\n'));
