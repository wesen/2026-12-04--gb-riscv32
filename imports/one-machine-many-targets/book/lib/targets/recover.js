'use strict';
// Chapter 8: from a ROM back to source. A disassembly that assembles to the same bytes is a matching disassembly. It
// is easy to match: every byte can be written as `db`. It is hard to make it source, text that still works when
// changed, because every number that is an address must become a name. Which numbers are addresses is type
// recovery. The test of it here: insert one byte before the code and assemble again; if every address became a
// name, the program still computes what it did.
//
//   typeFacts(rom, res, { run })    which 16-bit numbers in the ROM are addresses, from the evidence of Chapter 7's
//                                   analysis (res = discover(rom)) and, with run, from a run of the machine:
//                                   control   the operands of jumps and calls (every one is an address)
//                                   tables    data words whose value a computed jump the analysis resolved goes to,
//                                             at an address one of its loads reads
//                                   data      immediates loaded into BC, DE or HL whose value, or a value computed
//                                             from it, gives the address of a load; and the operand of a load from
//                                             a constant address in ROM, LD A, [n16]
//                                   dynamic   immediates whose value a computed jump went to in the run
//                                   entries   where the run's computed jumps went that discovery did not find:
//                                             entry points for a second discovery, as in Chapter 7's hybrid pass
//   disassemble(rom, res, facts, { shift })   source text for lib/gb/asm.js; with shift, that many NOPs are inserted
//                                   at 0x0150, and bank 0's last run of zeros is that much shorter
const D = require('../static/discover.js');

const hex4 = (a) => a.toString(16).toUpperCase().padStart(4, '0');
const hex2 = (a) => a.toString(16).toUpperCase().padStart(2, '0');
const region = (bank) => (bank ? [0x4000, 0x8000] : [0, 0x4000]);
const off = (bank, a) => (a < 0x4000 ? a : bank * 0x4000 + (a & 0x3fff));
const isCall = (m) => /^(CALL|JP|JR)/.test(m) && !/HL/.test(m);

// For each register a template writes, the registers its new value is computed from. A loaded byte is computed from
// memory, not from the registers that gave its address. Also the registers any load's address is computed from (the
// operand fetches, through PC, left out).
const REGS = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'SP'];
const flowMemo = new Map();
function flowOf(tpl) {
  if (flowMemo.has(tpl.id)) return flowMemo.get(tpl.id);
  const tmp = new Map(), out = new Map(), addr = new Set();
  const ex = (e, acc) => { if (e.k === 'loc') acc.add(e.name); else if (e.k === 'tmp') for (const l of tmp.get(e.name) || []) acc.add(l); else if (e.k === 'op') e.a.forEach((x) => ex(x, acc)); return acc; };
  const walk = (ss) => {
    for (const st of ss) {
      if (st.s === 'let') tmp.set(st.t, ex(st.e, new Set()));
      if (st.s === 'load') { const a = ex(st.a, new Set()); if (!a.has('PC')) a.forEach((l) => addr.add(l)); tmp.set(st.t, new Set()); }
      if (st.s === 'set' && REGS.includes(st.name)) { const o = out.get(st.name) || new Set(); ex(st.e, o); out.set(st.name, o); }
      if (st.s === 'if') { walk(st.then); walk(st.else); }
    }
  };
  walk(tpl.body);
  const r = { out, addr };
  flowMemo.set(tpl.id, r);
  return r;
}
// Does the value an instruction at k puts in a register pair reach the address of a load? The value is followed
// through the instructions discovery found, from k's successors, into every register computed from it (an address
// plus an offset is still the address), until no register holds it.
function reachesLoad(res, k, pair) {
  const succ = (key) => {
    const [bank, pc] = key.split(':').map(Number), d = res.found.get(key), c = D.controlOf(d.tpl, pc, d.bytes), out = [];
    if (c.fall) out.push(D.keyOf(bank, (pc + d.len) & 0xffff));
    for (const t of c.targets) out.push(D.keyOf(bank, t));
    return out;
  };
  const seen = new Set(), work = succ(k).map((key) => [key, pair]);
  while (work.length) {
    const [key, held] = work.pop(), id = `${key}|${held.join('')}`;
    if (seen.has(id) || !res.found.has(key)) continue;
    seen.add(id);
    const f = flowOf(res.found.get(key).tpl);
    if (held.some((l) => f.addr.has(l))) return true;
    const next = REGS.filter((l) => (f.out.has(l) ? [...f.out.get(l)].some((x) => held.includes(x)) : held.includes(l)));
    if (next.length) for (const s2 of succ(key)) work.push([s2, next]);
  }
  return false;
}

function typeFacts(rom, res, { run = null } = {}) {
  const read = D.readROM(rom), facts = { control: new Set(), tables: new Set(), data: new Set(), dynamic: new Set() };
  const acc = D.accesses(rom, res), loads = new Set();
  for (const slots of acc.values()) for (const s of slots) if (s.kind === 'load' && s.addrs !== D.TOP) for (const a of s.addrs) if (a < 0x8000) loads.add(a);
  // the targets of computed jumps the analysis resolved
  const targets = new Set();
  for (const [k, d] of res.found) if (d.tpl.mnemonic === 'JP HL') {
    const st = res.states.get(k);
    if (st.H !== D.TOP && st.L !== D.TOP) for (const h of st.H) for (const l of st.L) targets.add((h << 8) | l);
  }
  for (const [k, d] of res.found) {
    const [, pc] = k.split(':').map(Number), m = d.tpl.mnemonic;
    if (isCall(m) && (m.includes('n16') || m.includes('e8'))) facts.control.add(k);
    // only an address in ROM can move when a byte is inserted
    const pair = /^LD (BC|DE|HL), n16$/.exec(m), v = d.bytes[1] | (d.bytes[2] << 8);
    if (pair && v < 0x8000 && reachesLoad(res, k, [...pair[1]])) facts.data.add(k);
    if (m === 'LD A, [n16]' && v < 0x8000) facts.data.add(k);
  }
  for (const a of loads) if (loads.has(a + 1) && targets.has(read(0, a) | (read(0, a + 1) << 8)) && !res.found.has(`0:${a}`)) facts.tables.add(`0:${a}`);
  if (run) {
    // the places computed jumps went to in a run, and the immediates equal to one
    const went = new Set();
    const { Machine } = require('../gb/machine.js');
    const m = new Machine(rom, {}), step = m.step.bind(m);
    m.step = () => { const jp = m.st.MODE === 0 && m.read(m.st.PC, m.t) === 0xe9; const r = step(); if (jp) went.add(m.st.PC); return r; };
    run(m);
    for (const [k, d] of res.found) if (/^LD (BC|DE|HL), n16$/.test(d.tpl.mnemonic) && went.has(d.bytes[1] | (d.bytes[2] << 8))) facts.dynamic.add(k);
    // and code the analysis did not find, for a second discovery that starts there (Chapter 7's hybrid pass)
    facts.entries = [...went].filter((pc) => pc < 0x8000 && !res.found.has(D.keyOf(1, pc))).map((pc) => [0, pc]);
  }
  return facts;
}

function disassemble(rom, res, facts, { shift = 0, use = ['control', 'tables', 'data', 'dynamic'] } = {}) {
  const read = D.readROM(rom), nbanks = rom.length / 0x4000;
  const on = (kind, k) => use.includes(kind) && facts[kind].has(k);
  // the instructions to write, per bank: those discovery found, in address order, skipping any that starts inside one
  // already written (the second of two overlapping instructions becomes a name for an address inside the first)
  const items = [];
  for (let bank = 0; bank < nbanks; bank++) {
    const [lo, hi] = region(bank), starts = [...res.found.keys()].map((k) => k.split(':').map(Number)).filter(([b]) => b === bank).map(([, p]) => p).sort((a, b) => a - b);
    let cursor = lo;
    const list = [];
    for (const pc of starts) { if (pc < cursor || pc < lo || pc >= hi) continue; const d = res.found.get(`${bank}:${pc}`); list.push({ pc, d }); cursor = pc + d.len; }
    items.push(list);
  }
  // where each address of a bank is: in an instruction written (its start and the offset), or in data
  const home = (bank, a) => {
    const list = items[bank === 0 || a < 0x4000 ? 0 : bank];
    for (const it of list) if (a >= it.pc && a < it.pc + it.d.len) return { at: it.pc, k: a - it.pc };
    return { at: a, k: 0 };
  };
  const names = new Set();
  const ref = (bank, a) => {
    const b = a < 0x4000 ? 0 : bank, h = home(b, a), name = `L${b ? b : ''}_${hex4(h.at)}`;
    names.add(`${b}:${h.at}`);
    return h.k ? `${name} + ${h.k}` : name;
  };
  // the operand of an instruction, as a name where the facts say it is an address
  const operand = (bank, pc, d) => {
    const m = d.tpl.mnemonic, b = d.bytes, k = `${pc >= 0x4000 ? bank : 0}:${pc}`;
    let text = m.replace(/^RST (\w\w)h$/, (x, v) => `RST $${v}`);
    if (m.includes('n16')) {
      const v = b[1] | (b[2] << 8), sym = (on('control', k) || on('data', k) || on('dynamic', k)) && (v < 0x4000 || (bank && v < 0x8000));
      text = text.replace('n16', sym ? ref(bank, v) : `$${hex4(v)}`);
    } else if (m.includes('SP+e8')) text = text.replace('SP+e8', `SP + ${(b[1] << 24) >> 24}`);
    else if (m.includes('e8') && m.startsWith('JR')) {
      const t = (pc + 2 + ((b[1] << 24) >> 24)) & 0xffff;
      text = text.replace('e8', on('control', k) ? ref(bank, t) : `$${hex4(t)}`);
    } else if (m.includes('e8')) text = text.replace('e8', String((b[1] << 24) >> 24));
    else if (m.includes('n8')) text = text.replace('n8', `$${hex2(b[1])}`);
    return text;
  };
  // data words that are addresses
  const words = new Set();
  for (const k of facts.tables) if (use.includes('tables')) words.add(+k.split(':')[1]);
  // first pass to collect the names used; second to write the text with labels where they are defined
  const write = () => {
    const out = [];
    for (let bank = 0; bank < nbanks; bank++) {
      const [lo, hi] = region(bank), list = items[bank];
      out.push(bank ? `  bank ${bank}` : '', `  org $${hex4(lo)}`);
      let a = lo, i = 0, data = [];
      const flush = () => {
        // runs of zeros as ds; bank 0's last run gives up the bytes the shift inserted
        while (data.length) {
          let z = 0;
          while (z < data.length && data[z] === 0) z++;
          if (z >= 8) { const last = bank === 0 && z === data.length && a === hi; out.push(`  ds ${z - (last ? shift : 0)}`); data = data.slice(z); continue; }
          let n = 0;
          while (n < data.length && n < 16 && !(data.slice(n, n + 8).length === 8 && data.slice(n, n + 8).every((x) => x === 0))) n++;
          n = Math.max(n, 1);
          out.push(`  db ${data.slice(0, n).map((x) => `$${hex2(x)}`).join(', ')}`); data = data.slice(n);
        }
      };
      while (a < hi) {
        const label = names.has(`${bank}:${a}`) ? `L${bank || ''}_${hex4(a)}:` : null;
        if (label || (list[i] && list[i].pc === a) || words.has(a) || (bank === 0 && a === 0x150)) { flush(); if (label) out.push(label); }
        if (bank === 0 && a === 0x150 && shift) out.push(...Array(shift).fill('  nop ; inserted'));
        if (list[i] && list[i].pc === a) { out.push(`  ${operand(bank, a, list[i].d)}`); a += list[i].d.len; i++; continue; }
        if (bank === 0 && words.has(a)) { const v = read(0, a) | (read(0, a + 1) << 8); out.push(`  dw ${ref(0, v)}`); a += 2; continue; }
        data.push(rom[off(bank, a)]); a++;
      }
      flush();
    }
    return out.join('\n');
  };
  write();
  return write();
}

module.exports = { typeFacts, disassemble };
