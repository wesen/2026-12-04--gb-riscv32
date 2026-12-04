'use strict';
// checks/13-appendix.js: the appendix is generated (tools/appendix.js); generate it again and compare, and check that
// every glossary term was found with its defining sentence and that the table holds every engine's measured cost.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const A = require('../tools/appendix.js');
const md = fs.readFileSync(path.join(root, 'chapters/13-appendix.md'), 'utf8');
assert.equal(md, A.appendix(), 'chapters/13-appendix.md is stale: run node tools/appendix.js');
const G = A.glossary(), GLOSSARY = require('../harness/glossary.js');
assert.equal(G.length, GLOSSARY.length);
for (const g of G) {
  assert.ok(g.sentence && g.section, g.term); assert.ok(/\*\*/.test(g.sentence), g.term);
  // a sentence that stands on its own: it does not stop at a colon or start by pointing back
  assert.ok(!/:$/.test(g.sentence) && !/^(That|It|\()\s/.test(g.sentence) && !/^\(/.test(g.sentence), g.term);
}
// the bold terms the term-order rule leaves out are still defined in bold where the glossary says
for (const [term, spell, opts] of GLOSSARY) if (opts && opts.order === false && !opts.def) assert.ok(G.find((g) => g.term === term).sentence.includes('**'), term);
assert.equal(A.apis().length, 12);
// every name A.2 lists exists in the file its bullet names, or somewhere in lib/ and tools/ when it names none
{
  const files = [], walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(js|mjs|c)$/.test(f)) files.push(p); } };
  walk(path.join(root, 'lib')); walk(path.join(root, 'tools'));
  const text = Object.fromEntries(files.map((f) => [path.relative(root, f), fs.readFileSync(f, 'utf8')]));
  const defined = (name, src) => new RegExp(`(function\\s+${name}\\b|\\b${name}\\s*[=:(]|[{,]\\s*${name}\\s*[,}]|\\bget\\s+${name}\\b|class\\s+${name}\\b|\\b${name}\\s*\\[\\]\\s*=)`).test(src);
  let n = 0;
  for (const a of A.apis()) for (const b of a.bullets) {
    let names = [];
    const groups = [];
    for (const m of b.matchAll(/`([^`]+)`|\bin `((?:lib|tools)\/[^`]+)`/g)) {
      if (m[2]) { groups.push([names, m[2]]); names = []; continue; }
      const id = m[1].replace(/^new /, '').match(/^([A-Za-z_$][\w$]*)(?:\.([\w$]+))?(\(.*\))?$/);
      if (!id || m[1].includes('/')) continue;
      if (!id[3] && !id[2] && !/^[A-Z_]+$/.test(id[1])) continue;
      names.push(id[2] && !id[3] ? id[2] : id[1]);
    }
    groups.push([names, null]);
    for (const [ns, f] of groups) for (const nm of ns) {
      n++;
      if (f) assert.ok(text[f], `${f} does not exist`);
      assert.ok((f ? [text[f]] : Object.values(text)).some((src) => defined(nm, src)), `${nm} not found${f ? ` in ${f}` : ''}`);
    }
  }
  assert.ok(n > 100);
}
const E = A.engines(), R = A.argument();
assert.equal(E.length, 18);
// the cheapest engine on each of the three programs Chapters 3 to 7 ran, from the files: Chapter 7's direct jumps with
// Chapters 4 and 5's code on sieve, with known registers too on banks, and crc's host function
const col = (j) => E.map((e) => e.values[j]).filter((v) => v !== null);
const S = JSON.parse(fs.readFileSync(path.join(root, 'checks/out/static.json'), 'utf8'));
assert.equal(Math.min(...col(0)), S.sieve.first.linkages.opt.perMcycle);
assert.equal(Math.min(...col(2)), S.banks.known.linkages.opt.perMcycle);
assert.equal(Math.min(...col(1)).toFixed(2), '0.14');
// the paragraph under the table
assert.deepEqual(R.selectorGains, ['crc']);
assert.ok(R.off[0] > 8 && R.off[1] < 10);
for (const p of ['sieve', 'crc', 'banks', 'cold']) assert.ok(R.jitCode[p] > R.goto[p], p);
assert.ok(R.jitDispatch[1] < R.loop3[0]);
assert.ok(R.smcMin > 32 && R.smcMin < 33);
console.log('appendix A: generated text and numbers hold');
