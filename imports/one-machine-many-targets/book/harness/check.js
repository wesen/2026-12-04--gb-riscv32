'use strict';
// check.js: the chapter checker. node harness/check.js [chapters/NN-slug.md ...]   (no argument: every chapter)
//   - Kiln's dialect rules (one title, numbered sections, figure captions, the SVG vocabulary)
//   - every lab:sketch link names a sketch that exists, with parameters it declares, in range
//   - every figure is under 60 KB
//   - the term-order rule over the book in reading order (harness/glossary.js)
//   - the chapter's own check script, checks/NN-slug.js, exits 0
// Exits non-zero on any error. Figures are rendered to figs/out/*.png by harness/figpng.js, to be looked at.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const K = require('./kiln-md.js');
const { figuresInlined } = require('./build.js');
const GLOSSARY = require('./glossary.js');
const root = path.join(__dirname, '..');

const all = fs.readdirSync(path.join(root, 'chapters')).filter((f) => /^\d\d-.*\.md$/.test(f)).sort();
const targets = process.argv.slice(2).map((p) => path.basename(p));
const issues = [];
const err = (file, ln, msg) => issues.push({ file, ln, level: 'error', msg });
const warn = (file, ln, msg) => issues.push({ file, ln, level: 'warn', msg });

// prose paragraphs in reading order, with headings, code, svg fences, tables and each chapter's lead skipped
function paragraphs(file, md) {
  const out = [], lines = md.split('\n');
  let inFence = false, para = [], start = 0, seenTitle = false, leadDone = false;
  const flush = () => { if (para.length) { if (seenTitle && !leadDone) leadDone = true; else out.push({ file, ln: start, text: para.join(' ') }); para = []; } };
  lines.forEach((L, i) => {
    if (/^```/.test(L)) { flush(); inFence = !inFence; return; }
    if (inFence) return;
    if (/^#\s/.test(L)) { flush(); seenTitle = true; return; }
    if (/^#{2,4}\s/.test(L) || /^\s*\|/.test(L) || /^<!--/.test(L)) { flush(); if (/^##\s/.test(L)) leadDone = true; return; }
    if (/^\s*$/.test(L)) { flush(); return; }
    if (!para.length) start = i + 1;
    para.push(L.replace(/^>\s?/, '').replace(/^\s*[-*]\s+|^\s*\d+\.\s+/, ''));
  });
  flush();
  return out;
}

const POINTER = /^.{0,60}?\((?:§|Section |Chapter )[\dP][\w.]*\)/;
function termOrder(paras) {
  for (const [term, spell, opts = {}] of GLOSSARY) {
    // a term the book defines without bold, or whose word is used in its ordinary sense before the definition, is
    // listed for the glossary only
    if (opts.order === false) continue;
    const use = new RegExp(`(?<![\\w-])(?:${spell})(?![\\w-])`, 'g');
    const bold = new RegExp(`\\*\\*(?:${spell})\\*\\*`);
    const d = paras.findIndex((p) => bold.test(p.text));
    if (d < 0) { const anyUse = paras.find((p) => use.test(p.text)); use.lastIndex = 0; if (anyUse) warn(anyUse.file, anyUse.ln, `"${term}" is used but never defined in bold`); continue; }
    for (let i = 0; i < d; i++) {
      const p = paras[i], text = p.text.replace(/`[^`]*`/g, (m) => (term === 'sem' ? m : ' '.repeat(m.length))).replace(/\]\([^)]*\)/g, ']');
      for (const m of text.matchAll(use)) {
        if (POINTER.test(text.slice(m.index + m[0].length))) continue;
        err(p.file, p.ln, `"${m[0]}" is used before "${term}" is defined (in ${paras[d].file}:${paras[d].ln})`);
        break;
      }
    }
  }
}

const sketchMeta = (id) => {
  const f = path.join(root, 'sketches', `${id}.js`);
  if (!fs.existsSync(f)) return null;
  const Module = require('module'), orig = Module._resolveFilename;
  const alias = require('./build.js').ALIASES;
  Module._resolveFilename = function (r, ...a) { if (alias[r]) r = path.join(root, alias[r]); return orig.call(this, r, ...a); };
  try { return require(f).meta; } finally { Module._resolveFilename = orig; }
};

const allParas = [];
for (const f of all) {
  const raw = fs.readFileSync(path.join(root, 'chapters', f), 'utf8');
  const md = figuresInlined(raw);
  allParas.push(...paragraphs(f, raw));
  if (targets.length && !targets.includes(f)) continue;
  const chapter = f.startsWith('00') ? 'P' : f.includes('appendix') ? 'A' : String(+f.slice(0, 2));
  for (const x of K.lint(md, { chapter }).issues) (x.level === 'error' ? err : warn)(f, x.ln, x.msg);
  for (const m of raw.matchAll(/^<!-- fig: ([\w-]+) -->$/gm)) {
    const svg = execFileSync('node', [path.join(root, 'figs', `${m[1]}.js`)], { encoding: 'utf8' });
    if (svg.length > 60000) err(f, 0, `figure ${m[1]} is ${svg.length} bytes (cap 60,000)`);
  }
  for (const m of raw.matchAll(/\(lab:sketch\?([^)]*)\)/g)) {
    const q = new URLSearchParams(m[1]), id = q.get('id'), meta = sketchMeta(id);
    if (!meta) { err(f, 0, `lab:sketch ${id} does not exist`); continue; }
    for (const [k, v] of q) {
      if (k === 'id') continue;
      const spec = meta.params && meta.params[k];
      if (!spec) err(f, 0, `${id}: no parameter ${k}`);
      else if (typeof spec.value === 'number' && (+v < spec.min || +v > spec.max)) err(f, 0, `${id}: ${k}=${v} outside ${spec.min}..${spec.max}`);
      else if (spec.options && !spec.options.includes(v)) err(f, 0, `${id}: ${k}=${v} is not an option`);
    }
  }
  const check = path.join(root, 'checks', f.replace(/\.md$/, '.js'));
  if (!fs.existsSync(check)) err(f, 0, `no check script checks/${path.basename(check)}`);
  else try { execFileSync('node', [check], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { err(f, 0, `checks/${path.basename(check)} failed:\n${(e.stdout || '') + (e.stderr || '')}`); }
}
termOrder(allParas);

const shown = issues.filter((x) => !targets.length || targets.includes(x.file));
for (const x of shown) console.log(`${x.file}:${x.ln} ${x.level}: ${x.msg}`);
const errors = shown.filter((x) => x.level === 'error').length;
console.log(`${errors} errors, ${shown.length - errors} warnings`);
process.exit(errors ? 1 : 0);
