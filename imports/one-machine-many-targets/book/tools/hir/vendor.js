'use strict';
// Vendors the IR framework and its standard library from the compiler
// workbench's research/r5 branch
// (github.com/wesen/2026-11-24--compiler-workbench) as one CommonJS file,
// vendor/irwb/irwb.js, so that the book's Host IR (lib/hir/) can use them in
// Node and in the reader page alike.
//
//   node tools/hir/vendor.js /path/to/a/checkout/of/research-r5
//
// Only src/framework (without its Node-only file store) and src/stdlib are
// bundled. VENDOR.json records the commit.
const fs = require('fs'),
  path = require('path'),
  { execFileSync } = require('child_process');
const esbuild = require('esbuild');
const root = path.join(__dirname, '..', '..');
const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, 'src/framework/index.ts')))
  throw new Error('give the path of a research/r5 checkout');
const git = (...a) =>
  execFileSync('git', ['-C', src, ...a], { encoding: 'utf8' }).trim();
const entry = path.join(src, '.vendor-entry.ts');
fs.writeFileSync(
  entry,
  "export * as framework from './src/framework/index.js';\n" +
    "export * as stdlib from './src/stdlib/index.js';\n",
);
try {
  esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    target: 'es2022',
    outfile: path.join(root, 'vendor/irwb/irwb.js'),
    legalComments: 'none',
    logLevel: 'warning',
    banner: {
      js:
        '// vendored from wesen/2026-11-24--compiler-workbench ' +
        'research/r5 at ' +
        `${git('rev-parse', 'HEAD')}; regenerate with tools/hir/vendor.js`,
    },
  });
} finally {
  fs.unlinkSync(entry);
}
const out = path.join(root, 'vendor/irwb/irwb.js');
fs.writeFileSync(
  path.join(root, 'vendor/irwb/VENDOR.json'),
  JSON.stringify(
    {
      repository: 'https://github.com/wesen/2026-11-24--compiler-workbench',
      branch: 'research/r5',
      commit: git('rev-parse', 'HEAD'),
      date: git('log', '-1', '--format=%cI'),
      bundled: ['src/framework/index.ts', 'src/stdlib/index.ts'],
      file: 'vendor/irwb/irwb.js',
      bytes: fs.statSync(out).size,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `vendor/irwb/irwb.js: ${(fs.statSync(out).size / 1024).toFixed(0)} KB`,
);
