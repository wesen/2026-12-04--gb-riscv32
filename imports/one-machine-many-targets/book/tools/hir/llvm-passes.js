'use strict';
// What LLVM does to one engine's Host IR, pass by pass, set beside what the
// book's own pipeline does to it.
//
// The method is the one of ds-js-os's PICOCALC-ROW-IR/scripts/02-passes.py:
// clang emits the module's C as LLVM IR with every LLVM pass disabled (raw.ll);
// opt runs the default O2 pipeline on it and prints each function after every
// pass that changed it; llc stops after instruction selection (finalize-isel)
// and after register rewriting (virtregrewriter) so that the machine IR can be
// counted, and then runs to the end (llvm.s). The flags are those of
// tools/host/tiers.js build(), with which the book measures clang.
//
// For each pass that changed a function, the report gives the function's size
// after it: instructions by kind (load, store, call, phi, branch, compare and
// the rest) and blocks. On the machine side it counts instructions and the
// spill code: loads and stores of a stack slot (%stack.n) after register
// rewriting.
//
// The book's own pipeline is counted the same way (lib/hir/passes.js, then
// select and allocate), so that the two can be read side by side.
//
//   node tools/hir/llvm-passes.js static crc [--fn run] [--from raw|o2]
//
// --from o2 hands LLVM our O2 output in place of the raw module. Everything
// goes to out/llvm/<engine>-<program>/: raw.ll, opt.ll, finalize-isel.mir,
// virtregrewriter.mir, llvm.s, passes.json and report.md.
const fs = require('fs'),
  path = require('path'),
  readline = require('readline');
const { execFileSync, spawn } = require('child_process');
const root = path.join(__dirname, '..', '..');
const M = require('./measure.js');
const HC = require(path.join(root, 'lib/hir/c.js'));
const IR = require(path.join(root, 'lib/hir/ir.js'));
const P = require(path.join(root, 'lib/hir/passes.js'));
const S = require(path.join(root, 'lib/hir/rv32/select.js'));
const RA = require(path.join(root, 'lib/hir/rv32/regalloc.js'));
const CL = require(path.join(root, 'lib/hir/rv32/cleanup.js'));

const FLAGS = [
  '--target=riscv32-unknown-elf',
  '-march=rv32im',
  '-mabi=ilp32',
  '-O2',
  '-ffreestanding',
  '-nostdlib',
  '-fno-builtin',
  '-mno-relax',
  '-msmall-data-limit=0',
  '-Wno-unused-function',
  '-Wno-tautological-compare',
];

// the kind of an LLVM IR instruction line, or null for a line that is not one
function llKind(line) {
  const t = line.trim();
  if (
    !t ||
    t.startsWith(';') ||
    t.endsWith(':') ||
    /^[\w.$-]+:(\s|;|$)/.test(t) ||
    t === '}' ||
    t.startsWith('define ')
  )
    return null;
  const op = (t.match(
    /^(?:%[\w.$-]+\s*=\s*)?(?:tail\s+|musttail\s+|notail\s+)?([a-z_]+[\w.]*)/,
  ) || [])[1];
  if (!op) return null;
  if (op === 'load') return 'load';
  if (op === 'store') return 'store';
  if (op === 'call') return 'call';
  if (op === 'phi') return 'phi';
  if (
    op === 'br' ||
    op === 'switch' ||
    op === 'indirectbr' ||
    op === 'ret' ||
    op === 'unreachable'
  )
    return 'branch';
  if (op === 'icmp' || op === 'select')
    return op === 'icmp' ? 'compare' : 'select';
  if (op === 'getelementptr') return 'gep';
  if (/^(zext|sext|trunc|ptrtoint|inttoptr|bitcast)$/.test(op)) return 'cast';
  return 'other';
}

// count one function's IR text (the lines between `define` and `}`)
function countLL(lines) {
  const c = {
    insts: 0,
    blocks: 1,
    load: 0,
    store: 0,
    call: 0,
    phi: 0,
    branch: 0,
    compare: 0,
    select: 0,
    gep: 0,
    cast: 0,
    other: 0,
  };
  for (const l of lines) {
    if (/^[\w.$-]+:(\s|;|$)/.test(l)) {
      c.blocks++;
      continue;
    }
    const k = llKind(l);
    if (k) {
      c[k]++;
      c.insts++;
    }
  }
  return c;
}

// the headers opt prints before each function: `*** IR Dump After PASS on
// run ***`, and `*** IR Pass PASS on run omitted because no change ***`
const DUMP = new RegExp(
  String.raw`^\*\*\* IR Dump (After|Before|At Start)[^*]*?` +
    String.raw`(?:([\w<>:,()\s-]+?) on \(?([\w.$-]+)\)?)?\s*\*\*\*`,
);
const OMITTED = new RegExp(
  String.raw`^\*\*\* IR Pass (.+?) on ([\w.$-]+) ` +
    '(omitted because no change|filtered out|ignored)',
);

// run opt with -print-changed on the chosen functions and read its dump as it
// streams, so that a function of thousands of blocks printed a hundred times
// never has to be held whole
function passes(dir, fns) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      'opt-18',
      [
        '-passes=default<O2>',
        'raw.ll',
        '-o',
        '/dev/null',
        '-print-changed',
        `-filter-print-funcs=${fns.join(',')}`,
      ],
      { cwd: dir },
    );
    const rows = [];
    let cur = null,
      body = null;
    const rl = readline.createInterface({ input: p.stderr });
    rl.on('line', (line) => {
      // a function pass prints `on run`, a pass over the call graph (the
      // inliner) `on (run)`
      const h = line.match(DUMP);
      const omitted = line.match(OMITTED);
      if (h || omitted) {
        if (cur && body) {
          cur.count = countLL(body);
          rows.push(cur);
        }
        cur = null;
        body = null;
        if (h && h[3] && fns.includes(h[3])) {
          cur = { pass: h[1] === 'After' ? h[2].trim() : 'start', fn: h[3] };
        }
        return;
      }
      if (!cur) return;
      if (line.startsWith('define ')) {
        body = [];
        return;
      }
      if (body && line !== '}') body.push(line);
    });
    p.on('close', (code) => {
      if (cur && body) {
        cur.count = countLL(body);
        rows.push(cur);
      }
      if (code) reject(new Error(`opt exited ${code}`));
      else resolve(rows);
    });
  });
}

// machine IR: instructions of each function, and the loads and stores of stack
// slots (spill code, after rewriting)
function countMIR(file, fn) {
  const text = fs.readFileSync(file, 'utf8');
  const start = text.indexOf(`\nname:            ${fn}\n`);
  if (start < 0) return null;
  const end = text.indexOf('\n...\n', start);
  const body = text
    .slice(text.indexOf('\nbody:', start), end < 0 ? text.length : end)
    .split('\n');
  const c = {
    insts: 0,
    blocks: 0,
    phis: 0,
    copies: 0,
    spillStores: 0,
    spillLoads: 0,
    frameObjects: 0,
  };
  const so = text
    .slice(start, text.indexOf('\nbody:', start))
    .match(/^\s+- \{ id: \d+, name: '[^']*', type: (default|spill-slot)/gm);
  c.frameObjects = so ? so.length : 0;
  for (const l of body) {
    const t = l.trim();
    if (/^bb\.\d+/.test(t)) {
      c.blocks++;
      continue;
    }
    if (
      !t ||
      t.startsWith(';') ||
      t.startsWith('successors:') ||
      t.startsWith('liveins:') ||
      t === 'body:             |'
    )
      continue;
    c.insts++;
    if (/=\s*COPY\b/.test(t)) c.copies++;
    if (/=\s*PHI\b/.test(t)) c.phis++;
    if (/\bSW\b.*%stack\.\d+/.test(t)) c.spillStores++;
    if (/\bLW\b.*%stack\.\d+/.test(t)) c.spillLoads++;
  }
  return c;
}

// ours, counted the same way: the function after each pass, then the machine
// instructions before and after allocation
function ours(m0, fn) {
  const rows = [];
  const kindOf = (op) =>
    op === 'load'
      ? 'load'
      : op === 'store'
        ? 'store'
        : op === 'call' || op === 'calli'
          ? 'call'
          : /^(eq|ne|ltu|lts|leu|les)$/.test(op)
            ? 'compare'
            : op === 'select'
              ? 'select'
              : op === 'lget' || op === 'lset'
                ? 'variable'
                : 'other';
  const count = (m) => {
    const f = m.funcs.find((g) => g.name === fn);
    if (!f) return null;
    const c = {
      insts: 0,
      blocks: f.blocks.length,
      load: 0,
      store: 0,
      call: 0,
      phi: 0,
      branch: f.blocks.length,
      compare: 0,
      select: 0,
      variable: 0,
      other: 0,
    };
    for (const b of f.blocks) {
      c.phi += b.params.length;
      for (const i of b.insts) {
        c[kindOf(i.op)]++;
        c.insts++;
      }
    }
    c.insts += f.blocks.length; // each terminator
    return c;
  };
  const m = structuredClone(m0);
  rows.push({ pass: 'start', count: count(m) });
  for (const name of P.O2) {
    const before = JSON.stringify(count(m));
    P.PASSES[name](m);
    const c = count(m);
    if (JSON.stringify(c) !== before) rows.push({ pass: name, count: c });
  }
  const f = m.funcs.find((g) => g.name === fn);
  let mir = null;
  if (f) {
    // as compile() does it: select, dead, allocate, reuse, thread, layout,
    // thread
    const count = (x) => x.blocks.reduce((a, b) => a + b.insts.length, 0);
    const mf = S.select(f, { layout: IR.layout(m) });
    const n0 = count(mf);
    CL.dead(mf);
    const n1 = count(mf);
    const ra = RA.allocate(mf);
    const n2 = count(ra);
    CL.reuse(ra);
    CL.thread(ra);
    CL.layout(ra);
    CL.thread(ra);
    mir = {
      selected: n0,
      live: n1,
      allocated: n2,
      final: count(ra),
      blocks: ra.blocks.length,
      spilled: ra.spills,
      remat: ra.remat,
      frame: ra.frame,
    };
  }
  return { rows, mir };
}

const fmt = (c, keys) =>
  keys.map((k) => String(c[k] ?? '').padStart(7)).join('');

async function main() {
  const args = process.argv.slice(2),
    opt = (k, d) => {
      const i = args.indexOf(k);
      return i >= 0 ? args[i + 1] : d;
    };
  const engine = args[0] || 'static',
    name = args[1] || 'crc',
    fn = opt('--fn', 'run'),
    from = opt('--from', 'raw');
  const [rom] = M.PROGRAMS[name];
  let m = M.ENGINES[engine].make(rom);
  if (from === 'o2') m = P.optimize(m, P.O2).m;
  const dir = path.join(
    root,
    'out/llvm',
    `${engine}-${name}${from === 'o2' ? '-o2' : ''}`,
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'module.c'), HC.toC(m));
  const sh = (cmd, a) =>
    execFileSync(cmd, a, {
      cwd: dir,
      stdio: ['ignore', 'ignore', 'pipe'],
      maxBuffer: 1 << 28,
    });
  sh('clang', [
    ...FLAGS,
    '-Xclang',
    '-disable-llvm-passes',
    '-fno-discard-value-names',
    '-S',
    '-emit-llvm',
    'module.c',
    '-o',
    'raw.ll',
  ]);
  const rows = await passes(dir, [fn]);
  sh('opt-18', ['-passes=default<O2>', '-S', 'raw.ll', '-o', 'opt.ll']);
  sh('llc-18', ['-O2', '-mattr=+m', 'opt.ll', '-o', 'llvm.s']);
  for (const phase of ['finalize-isel', 'virtregrewriter'])
    sh('llc-18', [
      '-O2',
      '-mattr=+m',
      `-stop-after=${phase}`,
      'opt.ll',
      '-o',
      `${phase}.mir`,
    ]);
  const isel = countMIR(path.join(dir, 'finalize-isel.mir'), fn),
    rewr = countMIR(path.join(dir, 'virtregrewriter.mir'), fn);
  const asm = fs.readFileSync(path.join(dir, 'llvm.s'), 'utf8');
  const asmInsts = (() => {
    const a = asm.indexOf(`\n${fn}:`);
    if (a < 0) return null;
    const b = asm.indexOf('.Lfunc_end', a);
    return asm
      .slice(a, b)
      .split('\n')
      .filter((l) => /^\t[a-z]/.test(l) && !/^\t\./.test(l)).length;
  })();
  const our = ours(M.ENGINES[engine].make(rom), fn);
  const out = {
    engine,
    program: name,
    fn,
    from,
    llvm: { passes: rows, isel, rewritten: rewr, asmInsts },
    ours: our,
  };
  fs.writeFileSync(
    path.join(dir, 'passes.json'),
    JSON.stringify(out, null, 1) + '\n',
  );
  // the report
  const keys = [
    'insts',
    'blocks',
    'load',
    'store',
    'call',
    'phi',
    'compare',
    'select',
  ];
  const given = from === 'o2' ? ' (LLVM given our O2 output)' : '';
  let r = `# ${engine} ${name}: ${fn}, LLVM's O2 against the book's O2`;
  r += `${given}\n\n`;
  r +=
    '## LLVM: the function after each pass that changed it\n\n```\n' +
    'pass'.padEnd(44) +
    keys.map((k) => k.padStart(7)).join('') +
    '\n';
  for (const row of rows)
    r += row.pass.slice(0, 43).padEnd(44) + fmt(row.count, keys) + '\n';
  r += '```\n\n';
  const q = (x, k) => (x ? x[k] : '?');
  r += `Machine IR: after instruction selection ${q(isel, 'insts')} `;
  r += `instructions in ${q(isel, 'blocks')} blocks `;
  r += `(${q(isel, 'phis')} PHI, ${q(isel, 'copies')} COPY); `;
  r += `after register rewriting ${q(rewr, 'insts')} `;
  r += `(${q(rewr, 'spillStores')} stores and ${q(rewr, 'spillLoads')} `;
  r += `loads of stack slots); final assembly ${asmInsts} instructions.\n\n`;
  r +=
    '## Ours: the function after each pass that changed it\n\n```\n' +
    'pass'.padEnd(44) +
    keys.map((k) => k.padStart(7)).join('') +
    '\n';
  for (const row of our.rows)
    r += row.pass.padEnd(44) + fmt(row.count, keys) + '\n';
  r += '```\n\n';
  if (our.mir) {
    const x = our.mir;
    r += `Machine IR: ${x.selected} instructions after selection, `;
    r += `${x.live} after dead(), ${x.allocated} after allocation, `;
    r += `${x.final} in ${x.blocks} blocks after thread(); `;
    r += `${x.spilled} values spilled, ${x.remat} rematerialized, `;
    r += `frame ${x.frame} bytes.\n`;
  }
  fs.writeFileSync(path.join(dir, 'report.md'), r);
  // the run the chapter quotes: kept beside the other measurements, for
  // checks/10-passes.js and 11-backend.js
  if (engine === 'static' && name === 'crc' && from === 'raw' && fn === 'run')
    fs.writeFileSync(
      path.join(root, 'checks/out/hir-llvm.json'),
      JSON.stringify(out, null, 1) + '\n',
    );
  console.log(r);
}

if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
module.exports = { countLL, countMIR, llKind };
