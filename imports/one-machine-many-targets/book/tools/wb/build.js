'use strict';
// The workbench: one page beside the book, where the project's files, the book, the Game Boy, the RV32 engines
// and an agent share one window.   node tools/wb/build.js   -> out/wb/dist/
//
//   index.html    the page: the shell, its styles (the Form Skate Workbench and Agent systems) and its script
//   project.json  every source file of the project, by path: lib, tools, checks, chapters, sketches, figs, ...
//   book.json     the chapters rendered as the book renders them, the figures' SVG, the sketches
//   images.json   the RV32 engine images (tools/wb/images.js)
//   rv32.wasm     the RV32IM interpreter (tools/wb/rv32wasm.sh)
//   lines.json    the images' line tables, from the C to the RV32 code (tools/wb/images.js)
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..'), out = path.join(root, 'out/wb/dist');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
fs.mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- the project's files
const SKIP = /^(node_modules|dist|out|shots|\.git|figs\/out)(\/|$)|package-lock\.json$/;
const files = {};
(function walk(d) {
  for (const f of fs.readdirSync(path.join(root, d || '.'))) {
    const p = d ? `${d}/${f}` : f;
    if (SKIP.test(p)) continue;
    const st = fs.statSync(path.join(root, p));
    if (st.isDirectory()) walk(p);
    else if (/\.(js|mjs|json|md|css|c|sh|py)$/.test(f)) files[p] = read(p);
  }
})('');
// every program the book assembles, as an assembly file to read, change and run
const { games } = require(path.join(root, 'lib/gb/games.js'));
const { bench } = require(path.join(root, 'lib/gb/bench.js'));
const { programs } = require(path.join(root, 'lib/gb/programs.js'));
const SMC = require(path.join(root, 'lib/gb/smc.js')), COLD = require(path.join(root, 'lib/gb/cold.js')), DISC = require(path.join(root, 'lib/gb/disc.js'));
const asm = { ...Object.fromEntries(Object.entries(games).map(([k, v]) => [k, v.source])), ...Object.fromEntries(Object.entries(programs).map(([k, v]) => [k, v.source])),
  ...Object.fromEntries(Object.entries(bench).map(([k, v]) => [k, v.source])), smc: SMC.smc.source, cold: COLD.cold.source, disc: DISC.disc.source };
for (const [k, src] of Object.entries(asm)) if (src) files[`asm/${k}.asm`] = src;
// the playgrounds
for (const f of fs.readdirSync(path.join(__dirname, 'scratch'))) files[`scratch/${f}`] = fs.readFileSync(path.join(__dirname, 'scratch', f), 'utf8');
fs.writeFileSync(path.join(out, 'project.json'), JSON.stringify(files));

// ---------------------------------------------------------------- the book
const B = require(path.join(root, 'harness/build.js'));
const book = { chapters: [], figs: {}, sketches: {} };
for (const f of fs.readdirSync(path.join(root, 'chapters')).filter((x) => /^\d\d-.*\.md$/.test(x)).sort()) {
  const md = read(`chapters/${f}`);
  for (const m of md.matchAll(/^<!-- fig: ([\w-]+) -->$/gm)) if (!book.figs[m[1]]) book.figs[m[1]] = require('child_process').execFileSync('node', [path.join(root, 'figs', `${m[1]}.js`)], { encoding: 'utf8' }).trim();
  const withFigs = md.replace(/^<!-- fig: ([\w-]+) -->$/gm, (_, n) => '```svg\n' + book.figs[n] + '\n```');
  const n = f.startsWith('00') ? 'P' : f.includes('appendix') ? 'A' : String(+f.slice(0, 2));
  const { html, toc } = B.R.render(withFigs, { idPrefix: `c${n}-` });
  book.chapters.push({ n, file: `chapters/${f}`, title: (md.match(/^# (.+)$/m) || [])[1], html, toc });
}
book.aliases = B.ALIASES;
fs.writeFileSync(path.join(out, 'book.json'), JSON.stringify(book));

// ---------------------------------------------------------------- the engines
fs.copyFileSync(path.join(root, 'out/wb/rv32.wasm'), path.join(out, 'rv32.wasm'));
fs.copyFileSync(path.join(root, 'out/wb/images.json'), path.join(out, 'images.json'));
fs.copyFileSync(path.join(root, 'out/wb/lines.json'), path.join(out, 'lines.json'));

// ---------------------------------------------------------------- the page
const app = ['world.js', 'core.js', 'dock.js', 'book.js', 'code.js', 'screen.js', 'rv32.js', 'engines.js', 'traces.js', 'agent.js', 'main.js']
  .map((f) => `// ---- ${f}\n${fs.readFileSync(path.join(__dirname, 'app', f), 'utf8')}`).join('\n');
const css = [fs.readFileSync(path.join(__dirname, 'app/tokens.css'), 'utf8'), fs.readFileSync(path.join(__dirname, 'ds/workbench-bundle.css'), 'utf8'),
  fs.readFileSync(path.join(__dirname, 'ds/agent-bundle.css'), 'utf8'), fs.readFileSync(path.join(__dirname, 'app/app.css'), 'utf8')].join('\n');
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>One Machine, Many Targets: workbench</title>
<style>${css}</style></head>
<body>
<div id="app"><div class="boot-screen"><p><b>One Machine, Many Targets</b></p><p id="boot-msg">Loading the project…</p></div></div>
<div class="toasts" id="toasts" aria-live="polite"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.js" defer></script>
<script>
${fs.readFileSync(path.join(root, 'harness/kiln-md.js'), 'utf8')}
</script>
<script>
{
${app}
}
</script>
</body></html>`;
fs.writeFileSync(path.join(out, 'index.html'), html);
const size = (f) => `${f} ${(fs.statSync(path.join(out, f)).size / 1024).toFixed(0)} KB`;
console.log(['index.html', 'project.json', 'book.json', 'images.json', 'lines.json', 'rv32.wasm'].map(size).join(', '));
