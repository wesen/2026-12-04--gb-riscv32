// Look at the workbench: serve out/wb/dist, open it at a desktop and a phone width in both themes, open each view,
// and save screenshots to shots/wb/; print the page's console errors.   node tools/wb/shoot.mjs [view ...]
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = new URL('../../out/wb/dist/', import.meta.url).pathname, shots = new URL('../../shots/wb/', import.meta.url).pathname;
fs.mkdirSync(shots, { recursive: true });
const types = { '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!fs.existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
}).listen(8765);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const views = process.argv.slice(2).length ? process.argv.slice(2) : ['book', 'code', 'screen', 'rv32', 'engines', 'traces', 'agent'];
const errors = [];
for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) for (const scheme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: tag === 'phone' ? 2 : 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}/${scheme}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${tag}/${scheme}: ${e.message}`));
  await page.goto('http://localhost:8765/index.html');
  await page.waitForSelector('.dock', { timeout: 20000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shots}${tag}-${scheme}-start.png` });
  if (tag === 'desk' && scheme === 'dark') continue;
  for (const v of views) {
    await page.evaluate((id) => { location.hash = ''; location.hash = id; }, v);
    await page.waitForTimeout(v === 'rv32' || v === 'engines' ? 1500 : 500);
    await page.screenshot({ path: `${shots}${tag}-${scheme}-${v}.png` });
  }
  await ctx.close();
}
await browser.close(); server.close();
console.log(errors.length ? errors.join('\n') : 'no console errors');
