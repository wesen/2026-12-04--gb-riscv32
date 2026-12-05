'use strict';
// 05-cpuprofile-top.js PROFILE [N] [RE] — the N functions (default 25) with the most self time in a V8 .cpuprofile
// (from node --cpu-prof), with their share of all samples and where they are (file, line); RE keeps only the lines
// that match it (and prints their sum). Paths are shown from the last
// "imports/", "hir/" or "recomp/" on, so the copies of 04-wrapper-cost.sh read like the repository's.
const fs = require('fs');
const [file, n = 25, re] = process.argv.slice(2);
const p = JSON.parse(fs.readFileSync(file, 'utf8'));
const dt = new Map();
for (let i = 1; i < p.samples.length; i++) dt.set(p.samples[i], (dt.get(p.samples[i]) ?? 0) + p.timeDeltas[i]);
const self = new Map();
let total = 0;
for (const nd of p.nodes) {
  const us = dt.get(nd.id) ?? 0;
  total += us;
  const cf = nd.callFrame;
  const url = cf.url.replace(/^.*?\/((imports|hir|recomp)\/)/, '$1').replace(/^file:\/\//, '');
  const key = `${cf.functionName || '(anonymous)'}  ${url ? `${url}:${cf.lineNumber + 1}` : ''}`;
  self.set(key, (self.get(key) ?? 0) + us);
}
const kept = [...self].filter(([k]) => !re || new RegExp(re).test(k)).sort((a, b) => b[1] - a[1]);
const rows = kept.slice(0, +n);
const sum = kept.reduce((a, [, us]) => a + us, 0);
console.log(`total ${(total / 1e6).toFixed(1)} s of samples${re ? `; matching /${re}/: ${(sum / 1e6).toFixed(2)} s` : ''}; self time:`);
for (const [k, us] of rows) console.log(`${(us / 1e6).toFixed(2).padStart(7)} s ${((100 * us) / total).toFixed(1).padStart(5)} %  ${k}`);
