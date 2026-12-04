#!/usr/bin/env node
'use strict';
// hir/p4/bundle.js — our compiler as one plain script for the P4's QuickJS (GBRV-004 Stage 3; design doc 03 §3.5).
//
//   node hir/p4/bundle.js [--entry hir/p4/device.js] [--out build/p4/p4c.js]
//
// QuickJS on the chip evaluates plain scripts: no require, no module loader, no file system. This loads the entry in
// node, takes every module node actually loaded (require.cache, in load order) from this repository, and writes
//
//   <hir/p4/shims.js>                                   structuredClone, performance, TextEncoder, console, Buffer stub
//   (function () {
//     const M = { "/hir/p4/device.js": function (exports, require, module, __filename, __dirname) { <source> }, ... };
//     ... a CommonJS require over M: ids relative to the caller's __dirname or absolute (path.join(BOOK, ...) in
//         hir/ours/module.js resolves against the virtual root "/"), with '.js' and '/index.js'; the builtin 'path';
//         any other builtin is a stub that throws when used ...
//     globalThis.P4C = require("/hir/p4/device.js");
//   })();
//
// Module paths are relative to the repository root, so the bundle holds no host paths. Sources are copied verbatim
// (a leading #! line is dropped). The ROM is not in the bundle; nothing derived from it is either.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const argv = process.argv.slice(2);
const opt = { entry: 'hir/p4/device.js', out: 'build/p4/p4c.js' };
for (let i = 0; i < argv.length; i++) opt[argv[i].replace(/^--/, '')] = argv[++i];

const before = new Set(Object.keys(require.cache));
require(path.resolve(root, opt.entry));
const files = Object.keys(require.cache).filter((f) => !before.has(f) && f.startsWith(root + path.sep));
const rel = (f) => '/' + path.relative(root, f).split(path.sep).join('/');
const parts = [];
parts.push(`// p4c.js — written by hir/p4/bundle.js (GBRV-004 Stage 3) from ${files.length} modules; entry ${opt.entry}\n`);
parts.push(fs.readFileSync(path.join(__dirname, 'shims.js'), 'utf8'));
parts.push('(function () {\nconst M = Object.create(null);\n');
let bytes = 0;
for (const f of files) {
  let src = fs.readFileSync(f, 'utf8');
  if (src.startsWith('#!')) src = '//' + src.slice(2);
  bytes += src.length;
  parts.push(`M[${JSON.stringify(rel(f))}] = function (exports, require, module, __filename, __dirname) {\n${src}\n};\n`);
}
parts.push(`
const norm = (p) => {
  const out = [];
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return '/' + out.join('/');
};
const path = {
  sep: '/',
  join: (...a) => norm(a.filter((x) => x !== '').join('/')),
  resolve: (...a) => { let p = '/'; for (const x of a) p = x.startsWith('/') ? x : p + '/' + x; return norm(p); },
  dirname: (p) => { const n = norm(p); return n.slice(0, n.lastIndexOf('/')) || '/'; },
  basename: (p, ext) => { const b = norm(p).split('/').pop(); return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b; },
  extname: (p) => { const b = norm(p).split('/').pop(); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
  relative: (a, b) => norm(b).slice(norm(a).length + 1),
};
const stub = (name) => new Proxy({}, { get: (t, k) => { throw new Error('p4 bundle: ' + name + '.' + String(k) + ' is not available on the P4'); } });
const BUILTIN = { path };
const cache = Object.create(null);
function load(id) {
  if (cache[id]) return cache[id].exports;
  const module = { exports: {}, id };
  cache[id] = module;
  const dir = id.slice(0, id.lastIndexOf('/')) || '/';
  M[id].call(module.exports, module.exports, makeRequire(dir), module, id, dir);
  return module.exports;
}
function makeRequire(dir) {
  return function require(id) {
    if (BUILTIN[id]) return BUILTIN[id];
    if (!id.startsWith('.') && !id.startsWith('/')) return stub(id);
    const p = id.startsWith('/') ? norm(id) : norm(dir + '/' + id);
    for (const c of [p, p + '.js', p + '/index.js']) if (M[c]) return load(c);
    throw new Error('p4 bundle: no module ' + id + ' (from ' + dir + ')');
  };
}
globalThis.P4C = load(${JSON.stringify(rel(path.resolve(root, opt.entry)))});
})();
`);
const text = parts.join('');
const out = path.resolve(root, opt.out);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, text);
console.error(`[p4 bundle] ${files.length} modules, ${bytes} bytes of source -> ${path.relative(process.cwd(), out)} (${text.length} bytes)`);
for (const f of files) console.error(`  ${rel(f)} ${fs.statSync(f).size}`);
