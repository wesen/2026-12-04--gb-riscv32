'use strict';
// Chapter 7's static recompiler. It finds a ROM's code without running it (lib/static/discover.js), specializes a block
// at every leader under each bank the analysis found for it (Chapter 3's specializer), and emits one C program: the
// blocks, Chapter 3's runtime, and a fallback that interprets whatever discovery missed. The program is compiled
// for RV32 and run on the interpreter of §P.5, and its final state, work and high RAM, M-cycles and bank-register
// writes (with the M-cycle of each) are compared with the JavaScript machine's: differential testing.
//
// Two linkages of the same blocks:
//   table  each block a function, found by a table indexed by bank and address (Chapter 3's dispatcher)
//   goto   all blocks in one function, as labels; a block whose successor is known jumps straight to it
// The fallback logs where it ran. A second pass adds those places to discovery's entry points: hybrid recompilation.
//
//   node tools/host/static.js      writes checks/out/static.json

const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', '..');
const P = require(path.join(root, 'lib/sm83/spec.js'));
const C = require(path.join(root, 'lib/host/c.js'));
const SPEC = require(path.join(root, 'lib/sem/specialize.js'));
const D = require(path.join(root, 'lib/static/discover.js'));
const RV = require(path.join(root, 'lib/host/rv32sel.js'));
const TI = require(path.join(__dirname, 'tiers.js'));
const { emitC } = require(path.join(root, 'lib/ir/emitc.js'));
const { optimizeProgram } = require(path.join(root, 'lib/ir/opt.js'));
const { Machine } = require(path.join(root, 'lib/gb/machine.js'));

// ------------------------------------------------------------------ blocks from discovery
// the constant PCs a residual program's exits set
function exitsOf(body, out = new Set()) {
  for (const s of body) {
    if (s.s === 'set' && s.name === 'PC' && s.e.k === 'const') out.add(s.e.v);
    if (s.s === 'if') { exitsOf(s.then, out); exitsOf(s.else, out); }
  }
  return out;
}
// The registers the analysis found to hold one value at a block's start, given to the specializer as known (§3.2).
// Only when discovery resolved every transfer: a path it did not see could reach the block with other values.
// known: true for these registers, or a list of them. Each block checks them when it starts (gotoProgram), so a
// path the analysis did not foresee runs in the fallback instead.
// The flags are left out: Chapter 5's pruning leaves a dead flag stale (§5.4), and a guard would read it.
const KNOWN = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'SP'];
function knownAt(disc, key, regs = KNOWN) {
  if (!disc.states) return {};
  const st = disc.states.get(key), out = {};
  if (st) for (const l of regs) if (st[l] !== D.TOP && st[l].size === 1) out[l] = [...st[l]][0];
  return out;
}
function blocksOf(rom, disc, { known = false, basic = false, stops = null } = {}) {
  const read = D.readROM(rom), nbanks = rom.length / 0x4000, blocks = new Map(), todo = [];
  const leaderPCs = new Set([...disc.leaders].map((k) => +k.split(':')[1]));
  for (const k of disc.leaders) { const [b, pc] = k.split(':').map(Number); if (disc.found.has(k)) todo.push([b, pc]); }
  const seen = new Set();
  while (todo.length) {
    const [b, pc] = todo.pop(), sk = `${b}:${pc}`;
    if (seen.has(sk)) continue;
    seen.add(sk);
    const bank = b || 1, code = { bank, read: (a) => read(bank, a) }, opts = known ? { known: knownAt(disc, sk, Array.isArray(known) ? known : KNOWN) } : {};
    // basic: end each block at the next leader, so that blocks do not overlap (Chapter 8's structured control flow)
    if (basic) opts.stopAt = leaderPCs;
    // stops: more places where every block must end (Chapter 8 runs a host function from there)
    if (stops) opts.stopAt = new Set([...(opts.stopAt || []), ...stops]);
    const blk = SPEC.specializeBlock(P.machine, code, pc, opts);
    if (!blk) continue;
    if (opts.known && Object.keys(opts.known).length) blk.known = opts.known;
    if (b === 0 && blk.promise) {
      // a block in bank 0 that read the switchable bank: one copy for each bank it may run under
      const st = disc.states && disc.states.get(`0:${pc}`), banks = st && st.BANK ? [...st.BANK] : Array.from({ length: nbanks - 1 }, (_, i) => i + 1);
      for (const k of banks) {
        const bk = SPEC.specializeBlock(P.machine, { bank: k, read: (a) => read(k, a) }, pc, opts);
        if (bk && opts.known && Object.keys(opts.known).length) bk.known = opts.known;
        if (bk) blocks.set(`${k}:${pc}`, bk);
      }
    } else blocks.set(`${b}:${pc}`, blk);
    // a block may end before discovery's next leader (at 32 instructions, or a class check): start one there
    for (const t of exitsOf(blk.tpl.body)) {
      if (t >= 0x8000) continue;
      const tb = t >= 0x4000 ? (b || 1) : 0;
      if (disc.found.has(`${tb}:${t}`) && !seen.has(`${tb}:${t}`)) todo.push([tb, t]);
    }
  }
  return blocks;
}

// ------------------------------------------------------------------ the emitted programs
// the runtime of Chapter 3, with a log of the bank register's writes and of where the fallback runs
function instrument(src) {
  const a = 'if (a < 0x8000u) { sync_at(cyc); if (a >= 0x2000u && a < 0x4000u)';
  if (!src.includes(a)) throw new Error('runtime changed');
  src = src.replace(a, 'if (a < 0x8000u) { sync_at(cyc); if (a >= 0x2000u && a < 0x4000u && ntr < 1024u) { TR[3 * ntr] = T + cyc; TR[3 * ntr + 1] = a; TR[3 * ntr + 2] = v; ntr++; } if (a >= 0x2000u && a < 0x4000u)');
  src = src.replace('uint8_t RAM[0x8000];', 'uint8_t RAM[0x8000];\nuint32_t TR[3 * 1024], ntr = 0, FB[4096], nfb = 0, fallbacks = 0;');
  return src;
}
const fallbackStep = 'fallbacks++; if (nfb < 4096u) FB[nfb++] = (st.PC >= 0x4000u && st.PC < 0x8000u ? bank << 16 : 0u) | st.PC; T += step1();';

function tableProgram(rom, blocks) {
  let src = TI.engineBlocks(rom, blocks, rom.length / 0x4000, true);
  const loop = '    T += step1();\n  }\n  return T;';
  if (!src.includes(loop)) throw new Error('engine changed');
  return instrument(src.replace(loop, `    ${fallbackStep}\n  }\n  return T;`));
}

// opts.returns: the shadow return stack (§7.7). opts.wmap: each block's code from Chapters 4 and 5 (a w block for each
// key, as optimizeProgram makes them), as C functions inlined at their labels, instead of Chapter 3's C.
function gotoProgram(rom, blocks, { returns = false, wmap = null } = {}) {
  const nbanks = rom.length / 0x4000;
  // in one large function clang stops inlining the bus, which the table's small functions all inline: insist
  let src = TI.runtime(rom).replace(/static inline (uint32_t rd|void wr)\(/g, 'static inline __attribute__((always_inline)) $1(') + TI.templatesC('read') + TI.stepT;
  if ((src.match(/always_inline/g) || []).length !== 2) throw new Error('runtime changed');
  const label = (k) => `L_${k.replace(':', '_')}`, entry = (k) => `E_${k.replace(':', '_')}`;
  // as in Chapter 3's tables: a block below 0x4000 that read nothing from the switchable bank is found by address
  // alone, any other by bank and address
  const own = (k) => { const [b, pc] = k.split(':').map(Number); return b === 0 && pc < 0x4000 && !blocks.get(k).promise; };
  const tab0 = new Map(), tabX = new Map();
  for (const k of blocks.keys()) { const [b, pc] = k.split(':').map(Number); if (own(k)) tab0.set(pc, entry(k)); else tabX.set(b * 0x8000 + pc, entry(k)); }
  let body = '', fns = '';
  for (const [k, blk] of blocks) {
    const [b] = k.split(':').map(Number), sem = SPEC.deadCode(blk.tpl.body);
    const temps = [...C.tempsOf(sem)];
    let next = '';
    // with returns: a block that ends in a call records where the callee should come back to, and a block that ends
    // in a return checks the guess before asking the dispatcher
    // The specializer follows a call into its callee, so the calls a block makes are inside it: each one the block
    // followed pushed the address after it, in order. A block can end in a return, which pops one.
    const blockOf = (pc) => (pc < 0x4000 && blocks.has(`0:${pc}`) && own(`0:${pc}`) ? `0:${pc}` : b && blocks.has(`${b}:${pc}`) ? `${b}:${pc}` : null);
    // the entry names the bank of the continuation's block, which a return into 0x4000-0x7FFF must find mapped; a
    // block with known registers is entered by a return through its R label, which checks them (below)
    const pushes = [];
    blk.instrs.forEach((ins, i) => {
      const c = D.controlOf(ins.tpl, ins.pc, ins.bytes), nx = blk.instrs[i + 1], cont = (ins.pc + ins.tpl.length) & 0xffff;
      if (!returns || !c.call || !nx || nx.pc === cont) return;
      const ck = blockOf(cont);
      pushes.push({ cont, ck, to: ck ? (blocks.get(ck).known ? `R_${ck.replace(':', '_')}` : label(ck)) : null });
    });
    const last = blk.instrs[blk.instrs.length - 1], lc = D.controlOf(last.tpl, last.pc, last.bytes);
    let pop = '';
    if (returns && lc.ret && pushes.length) {
      // the block made the call its return answers: no stack, a test of PC (and the bank) against the continuation
      const p = pushes.pop();
      if (p.to) pop = `    if (sp->PC == 0x${p.cont.toString(16)}u${p.cont >= 0x4000 && p.cont < 0x8000 ? ` && bank == ${+p.ck.split(':')[0]}u` : ''}) { predicted++; goto ${p.to}; }\n`;
    } else if (returns && lc.ret) {
      // a return pops its entry whether or not the guess was right, as a host's return-address stack does
      pop = '    if (nrs) { nrs--; if (RS[nrs & 63u].pc == sp->PC && RS[nrs & 63u].l && (sp->PC < 0x4000u || RS[nrs & 63u].b == bank)) { predicted++; goto *RS[nrs & 63u].l; } }\n';
    }
    const push = pushes.map(({ cont, ck, to }) => `    RS[nrs & 63u].pc = 0x${cont.toString(16)}u; RS[nrs & 63u].b = ${ck ? +ck.split(':')[0] : 0}u; RS[nrs & 63u].l = ${to ? `&&${to}` : '0'}; nrs++;\n`).join('');
    next += push;
    for (const t of exitsOf(sem)) {
      // a known successor: the jump goes straight to it, if its block does not depend on a bank this block may not have
      const tk = t < 0x4000 && blocks.has(`0:${t}`) && own(`0:${t}`) ? `0:${t}` : t >= 0x4000 && t < 0x8000 && b && blocks.has(`${b}:${t}`) ? `${b}:${t}` : null;
      // a successor in 0x4000-0x7FFF also needs its bank mapped: the block may have ended at a store that mapped another
      if (tk) next += `    if (sp->PC == 0x${t.toString(16)}u${t >= 0x4000 && t < 0x8000 ? ` && bank == ${b}u` : ''}) goto ${label(tk)};\n`;
    }
    // A block specialized with known registers (§7.5) runs only if they hold the values it was made for: the
    // assumption becomes a run-time guard (§6.5), and if it fails the fallback interprets instead. Only an entry from
    // the dispatcher checks it: the analysis assumes something only where control comes back from a call, an
    // interrupt or a HALT, or arrives by a path it did not see, and all of those reach a block through the
    // dispatcher. A direct jump comes from a block whose own facts held, along an edge the analysis followed.
    const guard = blk.known ? Object.entries(blk.known).map(([l, v]) => `st.${l} != 0x${v.toString(16)}u`).join(' || ') : '';
    let code;
    if (wmap) {
      const fn = `blk_${k.replace(':', '_')}`;
      fns += emitC(wmap.get(k), fn, { origins: false }).replace(/^static uint32_t /, 'static inline __attribute__((always_inline)) uint32_t ');
      code = `    T += ${fn}(sp);\n`;
    } else code = `    uint32_t cyc = 0;\n` + (temps.length ? `    uint32_t ${temps.map((x) => `t_${x} = 0`).join(', ')};\n` : '') +
      C.stmtsC(sem, { direct: P.machine }).replace(/st->/g, 'sp->').replace(/^/gm, '  ') + `    T += cyc;\n`;
    // L: entered from another block, which skipped the dispatcher's probe, so it probes here; E: entered from the
    // dispatcher. Both then check the conditions under which a block may run whole.
    const checked = `C_${k.replace(':', '_')}`;
    body += `${label(k)}:\n  if (st.MODE || (st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) goto dispatch;\n` +
      (guard ? `  goto ${checked};\nR_${k.replace(':', '_')}:\n  if (st.MODE || (st.IME && (st.IE & st.IF & 0x1fu)) || T >= horizon) goto dispatch;\n` +
        `${entry(k)}:\n  if (${guard}) goto fallback;\n${checked}:\n` : `${entry(k)}:\n`) +
      `  if (st.EIP || st.HBUG || T + ${blk.cycles.max}u > horizon) goto fallback;\n  {\n` + code + `${next}${pop}    goto dispatch;\n  }\n`;
  }
  const ent = (m, i) => (m.has(i) ? `&&${m.get(i)}` : '0');
  src += fns + `struct { uint32_t pc, b; void *l; } RS[64];   /* the return addresses calls pushed, and their blocks */
uint32_t nrs = 0, predicted = 0;
uint32_t run(void) {
  St *const sp = &st;
  static void *const LBL0[0x4000] = {${Array.from({ length: 0x4000 }, (_, i) => ent(tab0, i)).join(',')}};
  static void *const LBLX[${nbanks * 0x8000}] = {${Array.from({ length: nbanks * 0x8000 }, (_, i) => ent(tabX, i)).join(',')}};
  boot();
dispatch:
  while (st.MODE == 0) {
    ${TI.probe}
    {
      const uint32_t pc = st.PC;
      void *const l = pc < 0x4000u && LBL0[pc] ? LBL0[pc] : pc < 0x8000u ? LBLX[(bank << 15) | pc] : 0;
      if (l) goto *l;
    }
fallback:
    ${fallbackStep}
  }
  return T;
${body}}
`;
  return instrument(src);
}

// ------------------------------------------------------------------ run and compare
function reference(rom, runFn) {
  const m = new Machine(rom, { trace: true });
  runFn(m);
  return m;
}
function compare(r, b, m) {
  const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset), st = b.syms.st;
  // St's layout, which Chapter 5's check compares with clang's; IF is not compared, since the runtime has no devices to set it
  const got = {};
  for (const [n, o] of Object.entries(RV.OFF)) got[n] = n === 'SP' || n === 'PC' ? dv.getUint16(st + o, true) : r.bytes[st + o];
  const diffs = Object.keys(RV.OFF).filter((n) => n !== 'IF' && got[n] !== m.st[n]);
  const ram = (a) => r.bytes[b.syms.RAM + (a & 0x7fff)];
  let ramDiffs = 0;
  for (let a = 0xc000; a < 0xe000; a++) if (ram(a) !== m.wram[a - 0xc000]) ramDiffs++;
  for (let a = 0xff80; a < 0xffff; a++) if (ram(a) !== m.hram[a - 0xff80]) ramDiffs++;
  const ntr = dv.getUint32(b.syms.ntr, true), tr = [];
  for (let i = 0; i < Math.min(ntr, 1024); i++) tr.push([4 * dv.getUint32(b.syms.TR + 12 * i, true), 'w', dv.getUint32(b.syms.TR + 12 * i + 4, true), dv.getUint32(b.syms.TR + 12 * i + 8, true) & 0xff]);
  const want = m.trace.filter((e) => e[1] === 'w' && e[2] >= 0x2000 && e[2] < 0x4000);
  const traceSame = JSON.stringify(tr) === JSON.stringify(want);
  // sameR: the same but for flags, which Chapter 5's pruning may leave stale where nothing reads them (§5.4)
  const rest = !ramDiffs && traceSame && r.mcycles === m.stats.mcycles;
  return { same: !diffs.length && rest, sameR: rest && diffs.every((n) => ['FZ', 'FN', 'FH', 'FC'].includes(n)), diffs, ramDiffs, traceSame, bankWrites: want.length };
}
function fallbackKeys(r, b) {
  const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset), n = Math.min(dv.getUint32(b.syms.nfb, true), 4096), out = new Set();
  for (let i = 0; i < n; i++) { const v = dv.getUint32(b.syms.FB + 4 * i, true); out.add(`${v >>> 16}:${v & 0xffff}`); }
  return out;
}

// the class checks a block's residual program makes: its branches on where a store went (§3.3)
function checksOf(body) { let n = 0; for (const s of body) if (s.s === 'if') n += (s.c.label && s.c.label.startsWith('sync(') ? 1 : 0) + checksOf(s.then) + checksOf(s.else); return n; }
// the loads and stores of a block's residual program whose address is not a constant
function unknownOf(body) { let n = 0; for (const s of body) { if ((s.s === 'load' || s.s === 'store') && s.a.k !== 'const') n++; if (s.s === 'if') n += unknownOf(s.then) + unknownOf(s.else); } return n; }
// The linkages: table, goto (direct jumps), returns (direct jumps and the shadow return stack), opt (direct jumps,
// with each block's code from Chapters 4 and 5). With known registers the table is not built: its blocks are
// Chapter 3's functions, which have no guard.
const MAKE = {
  table: (rom, bl) => tableProgram(rom, bl),
  goto: (rom, bl) => gotoProgram(rom, bl),
  returns: (rom, bl) => gotoProgram(rom, bl, { returns: true }),
  opt: (rom, bl) => gotoProgram(rom, bl, { wmap: optimizeProgram(bl).w }),
};
function recompile(name, rom, runFn, dir, entries = [], { known = false, linkages = null } = {}) {
  const disc = D.discover(rom, { values: true, entries });
  const blocks = blocksOf(rom, disc, { known }), m = reference(rom, runFn), out = { blocks: blocks.size, linkages: {} };
  out.checks = [...blocks.values()].reduce((n, b) => n + checksOf(b.tpl.body), 0);
  out.unknown = [...blocks.values()].reduce((n, b) => n + unknownOf(SPEC.deadCode(b.tpl.body)), 0);
  out.knownBlocks = [...blocks.values()].filter((b) => b.known).length;
  for (const kind of linkages || (known ? ['goto', 'returns', 'opt'] : ['table', 'goto', 'returns', 'opt'])) {
    const b = TI.build(MAKE[kind](rom, blocks), dir, `${name}-${kind}`);
    const r = TI.run(b), cmp = compare(r, b, m), dv = new DataView(r.bytes.buffer, r.bytes.byteOffset);
    out.linkages[kind] = { hostInstructions: r.steps, perMcycle: +(r.steps / r.mcycles).toFixed(2), loop: r.split.loop, body: r.split.body,
      fallbacks: dv.getUint32(b.syms.fallbacks, true), textBytes: b.textBytes, ...cmp };
    if (kind === 'returns') out.linkages[kind].predicted = dv.getUint32(b.syms.predicted, true);
    if (kind === 'goto') out.fallbackAt = [...fallbackKeys(r, b)];
  }
  out.mcycles = m.stats.mcycles; out.instructions = m.stats.steps;
  return out;
}

if (require.main === module) {
  const { bench } = require(path.join(root, 'lib/gb/bench.js'));
  const SMC = require(path.join(root, 'lib/gb/smc.js')), COLD = require(path.join(root, 'lib/gb/cold.js')), DISC = require(path.join(root, 'lib/gb/disc.js'));
  const toHalt = (m) => { while (m.st.MODE !== 1) m.step(); };
  const progs = { sieve: bench.sieve.rom, crc: bench.crc.rom, banks: bench.banks.rom, smc: SMC.smc.rom, cold: COLD.cold.rom, disc: DISC.disc.rom };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-'));
  const out = {};
  for (const [name, rom] of Object.entries(progs)) {
    const first = recompile(name, rom, toHalt, dir);
    out[name] = { first };
    const show = (x) => Object.entries(x.linkages).map(([k, v]) => `${k} ${v.perMcycle}/M-cycle ${v.same ? 'same' : v.sameR ? 'same under R' : 'DIFFERS'} fallbacks ${v.fallbacks}${v.predicted !== undefined ? ` predicted ${v.predicted}` : ''}`).join('; ');
    console.log(`${name.padEnd(6)} ${first.blocks} blocks, ${first.checks} checks; ${show(first)}`);
    // the same blocks, specialized with the registers the analysis knows at their start
    const known = recompile(name, rom, toHalt, dir, [], { known: true });
    if (known.knownBlocks) { out[name].known = known; console.log(`${name.padEnd(6)} known: ${known.knownBlocks} blocks, ${known.checks} checks; ${show(known)}`); }
    if (name === 'cold') {
      // which of the known registers matter: SP alone, and all but SP
      out[name].knownSP = recompile(name, rom, toHalt, dir, [], { known: ['SP'], linkages: ['goto'] });
      out[name].knownNotSP = recompile(name, rom, toHalt, dir, [], { known: ['A', 'B', 'C', 'D', 'E', 'H', 'L'], linkages: ['goto'] });
      console.log(`cold   known SP only: ${show(out[name].knownSP)}; all but SP: ${show(out[name].knownNotSP)}`);
    }
    // hybrid: the places the fallback ran become entry points, and the program is recompiled
    const ram = first.fallbackAt.filter((k) => +k.split(':')[1] < 0x8000);
    if (ram.length) {
      const second = recompile(name, rom, toHalt, dir, ram.map((k) => k.split(':').map(Number)));
      out[name].second = second;
      console.log(`${name.padEnd(6)} second pass, ${ram.length} more entries: ${second.blocks} blocks; ${show(second)}`);
    }
  }
  // differential testing: the disc program with other round counts and inline arguments
  out.variants = [];
  const same = (x) => Object.fromEntries(Object.entries(x.linkages).map(([k, v]) => [k, k === 'opt' ? v.sameR : v.same]));
  for (const [n, args] of [[1, [0]], [7, [1, 2, 3]], [33, [255, 255]], [100, [0x18, 0xfe]], [255, [0xc9]]]) {
    const v = DISC.variant(n, args), x = recompile(`v${n}`, v.rom, toHalt, dir), y = recompile(`v${n}k`, v.rom, toHalt, dir, [], { known: true });
    out.variants.push({ rounds: n, args, same: same(x), known: same(y), fallbacks: x.linkages.goto.fallbacks });
    console.log(`variant ${n} [${args}]: ${JSON.stringify(same(x))} known ${JSON.stringify(same(y))}`);
  }
  // programs that break the analysis's assumptions, each in one way
  const { hard } = require(path.join(root, 'lib/gb/hard.js'));
  out.hard = {};
  const limit = (m) => { let n = 0; while (m.st.MODE !== 1 && n++ < 1e6) m.step(); };
  for (const [n, p] of Object.entries(hard)) {
    const x = recompile(n, p.rom, limit, dir), y = recompile(`${n}k`, p.rom, limit, dir, [], { known: true });
    out.hard[n] = { same: same(x), known: same(y), knownBlocks: y.knownBlocks, guardFallbacks: y.linkages.goto.fallbacks - x.linkages.goto.fallbacks };
    console.log(`${n}: ${JSON.stringify(out.hard[n])}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(path.join(root, 'checks/out/static.json'), JSON.stringify(out, null, 1));
}

module.exports = { checksOf, unknownOf, knownAt, blocksOf, tableProgram, gotoProgram, recompile, exitsOf, compare, MAKE };
