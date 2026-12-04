'use strict';
// Appendix A, generated: the cost of every engine on every program, the library's interfaces as each chapter lists
// them, and the glossary with each term's defining sentence. Everything in it is read from the measurements in
// checks/out and from the chapters, so it cannot disagree with them; checks/13-appendix.js generates it again and
// compares.
//
//   node tools/appendix.js       writes chapters/13-appendix.md
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const load = (f) => JSON.parse(fs.readFileSync(path.join(root, 'checks/out', f), 'utf8'));
const GLOSSARY = require(path.join(root, 'harness/glossary.js'));

const PROGS = ['sieve', 'crc', 'banks', 'smc', 'cold', 'disc'];
const data = () => ({ T: load('tiers.json'), J: load('jit.json').programs, S: load('static.json'), G: load('targets.json') });
function engines() {
  const { T, J, S, G } = data();
  const t = (e) => (p) => (T[p] ? T[p].engines[e].perMcycle : null);
  const j = (k) => (p) => (J[p] ? J[p].runs[k].hostInstructions / J[p].mcycles : null);
  const bestKey = (p) => Object.keys(J[p].runs).filter((k) => k !== '0').reduce((a, k) => (J[p].runs[k].hostInstructions < J[p].runs[a].hostInstructions ? k : a));
  const best = (p) => (J[p] ? J[p].runs[bestKey(p)].hostInstructions / J[p].mcycles : null);
  const s = (x, k) => (p) => (S[p] && S[p][x] ? S[p][x].linkages[k].perMcycle : null);
  const thresholds = PROGS.filter((p) => J[p]).map(bestKey);
  return [
    ['3', 'the specification evaluated, one instruction at a time', 'evaluated', t('eval')],
    ['3', 'the templates compiled, one instruction at a time', 'templates compiled', t('templates')],
    ['3', 'predecoded instructions, with a dispatch loop', 'predecoded', t('predecoded')],
    ['3', 'blocks a run found, specialized, compiled by clang', 'specialized blocks', t('blocks')],
    ['4', 'the same blocks lowered to Chapter 4\'s word dialect `w`, compiled by clang', 'lowered to w', t('ir')],
    ['5', '`w` saturated and pruned, compiled by clang, with the bus inline', 'w optimized, clang, bus inline', t('ir-opt')],
    ['5', 'the same, compiled by clang, calling the bus', 'clang, calling the bus', t('ir-opt-call')],
    ['5', 'the same, by the book\'s selector, calling the bus', 'the book\'s selector', t('ir-sel')],
    ['6', 'JIT, tier 1 alone: threaded predecoded handlers', 'JIT, tier 1 alone', j('0')],
    ['6', 'JIT, every block translated at its first run', 'JIT, translate at once', j('1')],
    ['6', `JIT, the best threshold measured (${thresholds.join(', ').replace(/, (\d+)$/, ' and $1')})`, 'JIT, best threshold', best],
    ['7', 'blocks discovery found, a table', 'a table of blocks', s('first', 'table')],
    ['7', 'direct jumps in one function', 'direct jumps', s('first', 'goto')],
    ['7', 'direct jumps, returns predicted (§7.7)', 'returns predicted', s('first', 'returns')],
    ['7', 'direct jumps and Chapters 4 and 5\'s code', 'and Ch. 4 and 5\'s code', s('first', 'opt')],
    ['7', 'direct jumps, guarded known registers', 'known registers', s('known', 'goto')],
    ['7', 'the same and Chapters 4 and 5\'s code', 'known, Ch. 4 and 5\'s code', s('known', 'opt')],
    ['8', 'direct jumps, known registers, `crc`\'s loop as a host function', 'a host function', (p) => (p === 'crc' ? G.crc.hle.perMcycle : null)],
  ].map(([ch, what, short, f]) => ({ ch, what, short, values: PROGS.map((p) => f(p)) }));
}
// the numbers the paragraph under the table states, from the same files
function argument() {
  const { T, J, S, G } = data(), C3 = ['sieve', 'crc', 'banks'];
  const per = (p, x) => x / J[p].mcycles, r1 = (p) => J[p].runs['1'];
  const range = (xs) => [Math.min(...xs), Math.max(...xs)];
  return {
    evaluator: range(C3.map((p) => T[p].engines.eval.perMcycle)),
    blocks: range(C3.map((p) => T[p].engines.blocks.perMcycle)),
    off: range(C3.map((p) => 100 * (1 - T[p].engines['ir-opt'].perMcycle / T[p].engines.blocks.perMcycle))),
    selectorGains: C3.filter((p) => T[p].engines['ir-sel'].perMcycle < T[p].engines.blocks.perMcycle),
    // the JIT at threshold 1, split: its translated code without the exit stencils, and the bus it calls; the
    // dispatcher and the exit stencils; translating
    jitCode: Object.fromEntries([...C3, 'cold'].map((p) => [p, per(p, r1(p).tier2 - r1(p).exits + r1(p).bus)])),
    goto: Object.fromEntries([...C3, 'cold'].map((p) => [p, S[p].first.linkages.goto.perMcycle])),
    jitDispatch: range(C3.map((p) => per(p, r1(p).dispatch + r1(p).exits))),
    loop3: range(C3.map((p) => T[p].engines.blocks.loop / T[p].mcycles)),
    translate: range(C3.map((p) => per(p, r1(p).translate))),
    translateCold: per('cold', r1('cold').translate),
    discSecond: S.disc.second.linkages.goto.perMcycle,
    hle: G.crc.hle.perMcycle,
    smcMin: Math.min(...engines().map((e) => e.values[PROGS.indexOf('smc')]).filter((v) => v !== null)),
  };
}
const fmt = (v) => (v === null ? '' : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));

// each chapter's "Toward a reusable API" bullets, as the chapter writes them
function apis() {
  const out = [];
  for (const f of fs.readdirSync(path.join(root, 'chapters')).filter((x) => /^\d\d-.*\.md$/.test(x) && !x.startsWith('00') && !x.includes('appendix')).sort()) {
    const md = fs.readFileSync(path.join(root, 'chapters', f), 'utf8');
    const m = md.match(/^## (\d+)\.\d+ Toward a reusable API\n\n([\s\S]*?)\n\n## /m);
    if (!m) throw new Error(`no API section in ${f}`);
    out.push({ ch: m[1], title: (md.match(/^# (.+)$/m) || [])[1], bullets: m[2].split('\n').filter((l) => l.startsWith('- ')) });
  }
  return out;
}

// each glossary term, the section that defines it in bold, and the sentence that does. A term the book defines in
// prose without bold, or across several sentences, carries its own sentence and section in glossary.js.
const SECTION = (section) => (/^\d|P/.test(section) && section.includes('.') ? `§${section}` : section === 'P' ? 'Preface' : `Chapter ${section}`);
function definingSentence(unit, bold) {
  // split at sentence ends (also after a closing parenthesis) that are not inside a link or a number
  const sentences = unit.split(/(?<=[.!?]|\.\))\s+(?=[A-Z*`(\[])/).map((x) => x.trim()).filter(Boolean);
  // prefer "**term** is …", then a sentence that starts with the term, then any sentence with it
  const is = new RegExp(`^${bold.source} (?:is|are)\\b`), starts = new RegExp(`^${bold.source}`);
  let i = sentences.findIndex((x) => is.test(x));
  if (i < 0) i = sentences.findIndex((x) => starts.test(x));
  if (i < 0) i = sentences.findIndex((x) => bold.test(x));
  if (i < 0) return unit;
  // a sentence that points back ("That map is a frame state.") brings the sentence before it
  const one = sentences[i].replace(/;$/, '.');
  if (i > 0 && /^(That|This|It|So|The program it)\b/.test(one)) return `${sentences[i - 1]} ${one}`;
  return one;
}
function glossary() {
  const files = fs.readdirSync(path.join(root, 'chapters')).filter((x) => /^\d\d-.*\.md$/.test(x) && !x.includes('appendix')).sort();
  const docs = files.map((f) => ({ f, md: fs.readFileSync(path.join(root, 'chapters', f), 'utf8') }));
  const rows = [];
  for (const [term, spell, opts = {}] of GLOSSARY) {
    if (opts.def) { rows.push({ term, section: opts.section, sentence: opts.def }); continue; }
    const bold = new RegExp(`\\*\\*(?:${spell})\\*\\*`);
    let found = null;
    for (const { f, md } of docs) {
      let section = f.startsWith('00') ? 'P' : String(+f.slice(0, 2));
      for (const block of md.split(/\n\n+/)) {
        const h = block.match(/^## ((?:\d+|P)\.\d+) /);
        if (h) { section = h[1]; continue; }
        if (!bold.test(block)) continue;
        // each list item is a unit of its own
        const unit = block.split(/\n(?=- )/).map((u) => u.replace(/\n/g, ' ').replace(/^> /, '').replace(/^- /, '')).find((u) => bold.test(u));
        found = { term, section: SECTION(section), sentence: definingSentence(unit, bold) };
        break;
      }
      if (found) break;
    }
    rows.push(found || { term, section: '', sentence: '' });
  }
  return rows.sort((a, b) => a.term.toLowerCase().localeCompare(b.term.toLowerCase()));
}

function appendix() {
  const E = engines(), A = apis(), G = glossary(), R = argument();
  const cell = (s) => s.replace(/\|/g, '\\|');
  const f2 = (v) => fmt(v), pct = (v) => Math.round(v);
  const list = (xs) => xs.map((x) => `\`${x}\``).join(', ').replace(/, ([^,]*)$/, ' and $1');
  return `# The engines side by side

The chapters measured their engines one or two at a time. This appendix puts the cost of every engine measured in the book's cost unit in one table, collects the interfaces each chapter offered for reuse, and lists every term the book defines with the sentence that defines it. All three are generated by \`tools/appendix.js\`, from the chapters and from the measurements that \`tools/host/*.js\` write to \`checks/out\`, and the appendix's check generates them again and compares.

## A.1 The engines in one table

The cost is host instructions retired per guest M-cycle on RV32IM, counted by the reference interpreter of §P.5. Each engine was checked against the JavaScript machine on each run in its own chapter, by its result and its M-cycles; the engines with Chapter 5's pruning agree but for flags that nothing reads (§5.4, §7.8). An empty cell is an engine that was not run on that program. The engines of Chapters 3, 4, 5 and 7 leave out the cost of making their code, which happens before the run. The JIT's include translating, which is part of its run.

\`sieve\` counts the primes below 2,048, \`crc\` computes a checksum of 4 KB of ROM one bit at a time, and \`banks\` switches among three ROM banks and calls a routine in each (§3.1). \`cold\` calls 64 short routines, most of them a few times (§6.1), and \`smc\` copies a routine to work RAM and rewrites it every fourth call (§6.5). \`disc\` hides its code from discovery in five ways (§7.1); its Chapter 7 rows are its first pass, and with the hybrid pass it costs ${f2(R.discSecond)} with direct jumps (§7.6). Chapter 5's WebAssembly engine counts WebAssembly instructions, a different unit (§5.6). Chapter 2's engines are compared by how often they catch up (§2.7), and Chapter 8's other targets by transitions, states and source lines (§8.2, §8.4, §8.6).

| Ch. | Engine | ${PROGS.map((p) => `\`${p}\``).join(' | ')} |
|---|---|${PROGS.map(() => '---').join('|')}|
${E.map((e) => `| ${e.ch} | ${e.what} | ${e.values.map(fmt).join(' | ')} |`).join('\n')}

<!-- fig: 12-engines -->

**Figure A.1.** The table's engines on the three programs Chapters 3 to 7 all ran (\`sieve\`, \`crc\`, \`banks\`), on a logarithmic scale of host instructions per M-cycle. Each row is one engine, in the order of the book; red marks the cheapest engine for each program, and the three marks of a row sit one above another.

Read down the table, and the book's argument is mostly in the order of its rows. Binding the template, then the bytes, then a whole block (Chapter 3) takes the evaluator's ${pct(R.evaluator[0])} to ${pct(R.evaluator[1])} host instructions per M-cycle down to ${f2(R.blocks[0])} to ${f2(R.blocks[1])}. Compiled by clang with the bus inline, the IR and its rules (Chapters 4 and 5) take another ${Math.floor(R.off[0])} to ${Math.floor(R.off[1])} percent off; the book's own selector, which calls the bus, gains on ${list(R.selectorGains)} alone. Chapter 6's rows are the exception to the order. Its JIT is not Chapter 3's specializer run during the run: its second tier copies one stencil per instruction and keeps no value in a register from one instruction to the next (§6.1). With every block translated at its first run, that code and the bus calls it makes cost ${['sieve', 'crc', 'banks', 'cold'].map((p) => f2(R.jitCode[p])).join(', ').replace(/, ([^,]*)$/, ' and $1')} host instructions per M-cycle on \`sieve\`, \`crc\`, \`banks\` and \`cold\`, more than Chapter 7's whole program with direct jumps costs. Its dispatch, with chaining, costs ${f2(R.jitDispatch[0])} to ${f2(R.jitDispatch[1])} on Chapter 3's programs, less than Chapter 3's dispatch loop at ${f2(R.loop3[0])} to ${f2(R.loop3[1])}, and translating adds ${f2(R.translate[0])} to ${f2(R.translate[1])} on those programs and ${f2(R.translateCold)} on \`cold\`. Chapter 7 runs Chapter 3's blocks, made before the run from what discovery found, links them by direct jumps, and checks the registers it knows where control arrives from the dispatcher; returns, computed jumps and code it did not find still go through the dispatcher. The JIT that §3.7 describes, the same specializer run at a block's first execution, is not measured on RV32. On \`smc\`, whose routine in RAM changes as it runs, every engine costs more than ${Math.floor(R.smcMin)}: neither kind of translation helps code that changes as often (§6.5, §7.6). A host function (Chapter 8) does the work of a whole loop where an observer cannot see the difference, and \`crc\` then costs ${f2(R.hle)} host instructions per M-cycle in all.

## A.2 The library

Each chapter ends by listing what it leaves for reuse. Here are those lists together, in the chapters' words.

${A.map((a) => `**Chapter ${a.ch}, ${a.title}.**\n\n${a.bullets.join('\n')}`).join('\n\n')}

## A.3 Glossary

Each term the book defines, the section that defines it, and the sentence that does. Where the book defines a term without bold, or across several sentences, the sentence is written for this glossary from the section named.

| Term | Where | Definition |
|---|---|---|
${G.map((g) => `| ${cell(g.term)} | ${g.section} | ${cell(g.sentence)} |`).join('\n')}
`;
}

if (require.main === module) {
  fs.writeFileSync(path.join(root, 'chapters/13-appendix.md'), appendix());
  console.log('chapters/13-appendix.md written');
}
module.exports = { appendix, engines, argument, apis, glossary, PROGS };
