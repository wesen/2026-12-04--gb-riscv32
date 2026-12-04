'use strict';
// build.js: chapters, figures, sketches, the book's library and its compiler's source into one self-contained reader
// page.
//   node harness/build.js            -> dist/index.html
// Figures: a line `<!-- fig: NAME -->` becomes the generated figs/out/NAME.svg as an svg fence. Math is rendered to
// MathML with KaTeX here, so the page needs no stylesheet from elsewhere. Sketches and the library travel as
// CommonJS sources and run in the page under a small loader.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const katex = require('katex');
const K = require('./kiln-md.js');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// ------------------------------------------------------------------ chapters
function figuresInlined(md) {
  return md.replace(/^<!-- fig: ([\w-]+) -->$/gm, (_, name) => {
    const svg = execFileSync('node', [path.join(root, 'figs', `${name}.js`)], { encoding: 'utf8' }).trim();
    return '```svg\n' + svg + '\n```';
  });
}
const tex = (src, display) => {
  try { return katex.renderToString(src, { output: 'mathml', displayMode: display, throwOnError: true }); }
  catch (e) { throw new Error(`KaTeX: ${e.message} in ${src}`); }
};
const R = K.makeRenderer({ tex, lab: (href, text) => `<a href="#" class="lablink" data-lab="${K.esc(href)}">${text}</a>` });

function chapters() {
  const files = fs.readdirSync(path.join(root, 'chapters')).filter((f) => /^\d\d-.*\.md$/.test(f)).sort();
  return files.map((f) => {
    const md = figuresInlined(read(`chapters/${f}`));
    const n = f.startsWith('00') ? 'P' : f.includes('appendix') ? 'A' : String(+f.slice(0, 2));
    const title = (md.match(/^# (.+)$/m) || [])[1];
    const { html, toc } = R.render(md, { idPrefix: `c${n}-` });
    return { n, slug: f.replace(/\.md$/, ''), title, html, toc };
  });
}

// ------------------------------------------------------------------ sketches and library modules
function sketches() {
  const dir = path.join(root, 'sketches'), out = {};
  if (!fs.existsSync(dir)) return out;
  for (const ch of fs.readdirSync(dir)) for (const f of fs.readdirSync(path.join(dir, ch)).filter((x) => x.endsWith('.js'))) {
    const id = `${ch}/${f.replace(/\.js$/, '')}`;
    out[id] = fs.readFileSync(path.join(dir, ch, f), 'utf8');
  }
  return out;
}
const MODULES = ['lib/sem/core.js', 'lib/sem/fold.js', 'lib/sem/effects.js', 'lib/sm83/spec.js', 'lib/sm83/independent.js', 'lib/sm83/step.js', 'lib/gb/asm.js', 'lib/gb/machine.js', 'lib/gb/programs.js', 'lib/sem/specialize.js', 'lib/gb/bench.js', 'lib/ir/ir.js', 'lib/ir/passes.js', 'lib/ir/emitc.js', 'lib/ir/rewrite.js', 'lib/ir/egraph.js', 'lib/ir/liveness.js', 'lib/ir/synth.js', 'lib/ir/synth-rules.js', 'lib/ir/opt.js', 'lib/host/rv32sel.js', 'lib/host/wasm.js', 'lib/sem/frames.js', 'lib/host/jit-data.js', 'lib/static/discover.js', 'lib/gb/disc.js', 'lib/targets/pixels.js'];
const ALIASES = { 'book:sem': 'lib/sem/core.js', 'book:sem/fold': 'lib/sem/fold.js', 'book:sem/effects': 'lib/sem/effects.js', 'book:sm83': 'lib/sm83/spec.js', 'book:sm83/independent': 'lib/sm83/independent.js', 'book:sm83/step': 'lib/sm83/step.js', 'book:gb/asm': 'lib/gb/asm.js', 'book:gb/machine': 'lib/gb/machine.js', 'book:gb/programs': 'lib/gb/programs.js', 'book:sem/specialize': 'lib/sem/specialize.js', 'book:gb/bench': 'lib/gb/bench.js', 'book:ir': 'lib/ir/ir.js', 'book:ir/passes': 'lib/ir/passes.js', 'book:ir/emitc': 'lib/ir/emitc.js', 'book:ir/rewrite': 'lib/ir/rewrite.js', 'book:ir/egraph': 'lib/ir/egraph.js', 'book:ir/opt': 'lib/ir/opt.js', 'book:host/rv32': 'lib/host/rv32sel.js', 'book:host/wasm': 'lib/host/wasm.js', 'book:sem/frames': 'lib/sem/frames.js', 'book:host/jit-data': 'lib/host/jit-data.js', 'book:static/discover': 'lib/static/discover.js', 'book:gb/disc': 'lib/gb/disc.js', 'book:targets/pixels': 'lib/targets/pixels.js' };

// ------------------------------------------------------------------ the compiler's source, for the code view
// Every file of the book's compiler (Chapters 9 to 11), of Chapter 12's renderers, of Chapter 14's sound unit, and of the tools that measure
// them, as text the reader shows
// with line numbers; the library modules above are shown too. Nothing here is run in the page.
const CODE_DIRS = ['lib/hir', 'lib/hir/rv32', 'tools/hir', 'lib/ppu', 'tools/ppu', 'tools/ppu/shim', 'lib/apu', 'tools/apu'];
const CODE_FILES = ['tools/host/rv32-interp.js', 'lib/gb/full.js', 'lib/gb/apu.js', 'lib/gb/games.js', 'lib/gb/tune.js'];
function code() {
  const out = {};
  for (const d of CODE_DIRS) for (const f of fs.readdirSync(path.join(root, d)).filter((x) => /\.(js|c|h)$/.test(x)).sort()) out[`${d}/${f}`] = read(`${d}/${f}`);
  for (const f of CODE_FILES) out[f] = read(f);
  return out;
}

// ------------------------------------------------------------------ the page
function page(book) {
  const css = read('harness/kiln.css') + '\n' + read('harness/reader.css');
  const data = JSON.stringify(book).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>One Machine, Many Targets</title>
<style>${css}</style></head>
<body>
<header class="hb-bar"><div class="brand">One Machine, Many Targets <i>preface, Chapters 1 to 14 and Appendix A</i></div><div class="where" id="where"></div></header>
<div class="hb">
<nav class="hb-nav" id="nav" aria-label="Contents"></nav>
<main class="hb-main" id="main"><div class="doc hb-prose"><p>Loading the book…</p></div></main>
</div>
<script type="application/json" id="book">${data}</script>
<script>${read('harness/reader.js')}</script>
</body></html>`;
}

function build() {
  const book = { chapters: chapters(), sketches: sketches(), modules: Object.fromEntries(MODULES.map((m) => [m, read(m)])), code: code(), aliases: ALIASES, built: new Date().toISOString().slice(0, 10) };
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  const html = page(book);
  fs.writeFileSync(path.join(root, 'dist', 'index.html'), html);
  return { bytes: html.length, chapters: book.chapters.map((c) => `${c.n} ${c.title}`), sketches: Object.keys(book.sketches) };
}

if (require.main === module) console.log(JSON.stringify(build(), null, 1));
module.exports = { build, figuresInlined, R, ALIASES, code };
