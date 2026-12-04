'use strict';
// The RV32IM interpreter of lib/host/rv32.c, compiled to WebAssembly (tools/wb/rv32wasm.sh), behind the same
// layout as the reference interpreter's run(): the image's text is its own address space, the data image is
// placed at `dataAt` in guest memory, and the stack sits above it.
//
//   const vm = await Rv32.create(wasmBytes);
//   vm.load({ text, data, dataAt: 0x100000, entry, args: [threshold, kills], exec: { base, size } });
//   vm.run(1e9)           -> 'done' | 'running' | 'ebreak' | 'fault' | 'break'
//   vm.steps, vm.pc, vm.regs (Int32Array view), vm.memory (Uint8Array view of guest memory), vm.counts,
//   vm.execCounts, vm.fault ({ code, at, why })
// The same object runs in Node and in a page.

const FAULTS = ['', 'instruction address outside program', 'unaligned instruction address', 'load outside guest memory',
  'store outside guest memory', 'illegal or unsupported instruction'];
const STATUS = ['running', 'done', 'ebreak', 'fault', 'break'];

class Rv32 {
  static async create(bytes) {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new Rv32(instance);
  }
  static createSync(bytes) { return new Rv32(new WebAssembly.Instance(new WebAssembly.Module(bytes), {})); }
  constructor(instance) { this.ex = instance.exports; }
  get buf() { return this.ex.memory.buffer; }
  load({ text, data = new Uint8Array(0), dataAt = 0x100000, entry = 0, args = [], exec = null, stackBytes = 65536, counts = true }) {
    const e = this.ex;
    e.wb_reset_heap();
    const memLen = dataAt + data.length, size = (memLen + stackBytes + 15) & -16;
    const words = text.length >>> 2, ewords = exec ? exec.size >>> 2 : 0;
    const pImg = e.wb_alloc(text.length), pMem = e.wb_alloc(size);
    const pCnt = counts ? e.wb_alloc(words * 4) : 0, pEcnt = counts && exec ? e.wb_alloc(ewords * 4) : 0;
    if (!pImg || !pMem) throw new Error('out of WebAssembly memory');
    new Uint8Array(this.buf, pImg, text.length).set(text);
    const m = new Uint8Array(this.buf, pMem, size); m.fill(0); m.set(data, dataAt);
    if (pCnt) new Uint32Array(this.buf, pCnt, words).fill(0);
    if (pEcnt) new Uint32Array(this.buf, pEcnt, ewords).fill(0);
    const a = [0, 1, 2, 3].map((i) => args[i] | 0);
    e.wb_setup(pImg, text.length, pMem, size, exec ? exec.base : 0, exec ? exec.size : 0, pCnt, pEcnt, entry, a[0], a[1], a[2], a[3]);
    this.layout = { pImg, pMem, size, pCnt, pEcnt, words, ewords, dataAt, memLen, text: text.length };
    this.status = 'running';
    return this;
  }
  // retire up to n instructions; returns the status
  run(n = 2e9) {
    let left = n;
    while (left > 0) {
      const k = Math.min(left, 0x40000000);
      const s = STATUS[this.ex.wb_run(k)];
      left -= k;
      this.status = s;
      if (s !== 'running') break;
    }
    return this.status;
  }
  step() { return this.run(1); }
  breakAt(pc) { this.ex.wb_break_at(pc); }
  get steps() { return this.ex.wb_steps(); }
  get pc() { return this.ex.wb_pc(); }
  get regs() { return new Int32Array(this.buf, this.ex.wb_regs(), 32); }
  // guest memory up to the stack, as the reference interpreter returns it (bytes)
  get memory() { return new Uint8Array(this.buf, this.layout.pMem, this.layout.size); }
  get bytes() { return new Uint8Array(this.buf, this.layout.pMem, this.layout.memLen); }
  get counts() { return this.layout.pCnt ? new Uint32Array(this.buf, this.layout.pCnt, this.layout.words) : null; }
  get execCounts() { return this.layout.pEcnt ? new Uint32Array(this.buf, this.layout.pEcnt, this.layout.ewords) : null; }
  get result() { return this.regs[10]; }
  get fault() { const c = this.ex.wb_fault_code(); return c ? { code: c, at: this.ex.wb_fault_at() >>> 0, why: FAULTS[c] } : null; }
}

// RV32IM disassembly of one word, for the stepper
const REG = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7',
  's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'];
function disasm(w, pc = 0) {
  const op = w & 0x7f, rd = REG[(w >>> 7) & 31], f3 = (w >>> 12) & 7, f7 = w >>> 25, rs1 = REG[(w >>> 15) & 31], rs2 = REG[(w >>> 20) & 31];
  const imm = w >> 20, hex = (v) => `0x${(v >>> 0).toString(16)}`;
  switch (op) {
    case 0x03: return `${['lb', 'lh', 'lw', '?', 'lbu', 'lhu'][f3] || '?'} ${rd}, ${imm}(${rs1})`;
    case 0x23: return `${['sb', 'sh', 'sw'][f3] || '?'} ${rs2}, ${(((f7 << 5) | ((w >>> 7) & 31)) << 20) >> 20}(${rs1})`;
    case 0x13: {
      if (f3 === 0 && ((w >>> 15) & 31) === 0) return w === 0x13 ? 'nop' : `li ${rd}, ${imm}`;
      if (f3 === 0 && imm === 0) return `mv ${rd}, ${rs1}`;
      if (f3 === 1) return `slli ${rd}, ${rs1}, ${imm & 31}`;
      if (f3 === 5) return `${f7 & 0x20 ? 'srai' : 'srli'} ${rd}, ${rs1}, ${imm & 31}`;
      return `${['addi', '', 'slti', 'sltiu', 'xori', '', 'ori', 'andi'][f3]} ${rd}, ${rs1}, ${imm}`;
    }
    case 0x33: {
      const n = f7 === 1 ? ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'][f3]
        : f7 === 0x20 ? (f3 === 0 ? 'sub' : f3 === 5 ? 'sra' : '?') : ['add', 'sll', 'slt', 'sltu', 'xor', 'srl', 'or', 'and'][f3];
      return `${n} ${rd}, ${rs1}, ${rs2}`;
    }
    case 0x37: return `lui ${rd}, ${hex(w >>> 12)}`;
    case 0x17: return `auipc ${rd}, ${hex(w >>> 12)}`;
    case 0x6f: {
      const off = ((w >> 31) << 20) | (((w >>> 12) & 0xff) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 0x3ff) << 1);
      return rd === 'zero' ? `j ${hex(pc + off)}` : `jal ${rd}, ${hex(pc + off)}`;
    }
    case 0x67: return w === 0x8067 ? 'ret' : `jalr ${rd}, ${imm}(${rs1})`;
    case 0x63: {
      const off = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 0x3f) << 5) | (((w >>> 8) & 0xf) << 1);
      return `${['beq', 'bne', '?', '?', 'blt', 'bge', 'bltu', 'bgeu'][f3]} ${rs1}, ${rs2}, ${hex(pc + off)}`;
    }
    case 0x0f: return 'fence';
    case 0x73: return w === 0x00100073 ? 'ebreak' : 'system';
  }
  return `.word ${hex(w)}`;
}

// where the instructions of a run went, by function: entries maps function name -> start address in the image
function profile(counts, entries, textLength) {
  const starts = Object.entries(entries).sort((a, b) => a[1] - b[1]);
  const out = [];
  for (let i = 0; i < starts.length; i++) {
    const [name, at] = starts[i], end = i + 1 < starts.length ? starts[i + 1][1] : textLength;
    let n = 0;
    for (let a = at; a < end; a += 4) n += counts[a >>> 2];
    if (n) out.push({ name, steps: n });
  }
  return out.sort((a, b) => b.steps - a.steps);
}

module.exports = { Rv32, disasm, profile, REG };
