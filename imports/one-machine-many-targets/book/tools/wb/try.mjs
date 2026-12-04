// Use the workbench as a person would, in a headless browser: play Snake with the keyboard, run the RV32 engines,
// run a playground and a check, and print what came back.   node tools/wb/try.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = new URL('../../out/wb/dist/', import.meta.url).pathname, shots = new URL('../../shots/wb/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => { const p = path.join(root, req.url.split('?')[0].replace(/^\/$/, '/index.html')); if (!fs.existsSync(p)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); }).listen(8766);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text()); });
await page.goto('http://localhost:8766/index.html'); await page.waitForSelector('.dock');
const step = async (name, fn) => { const t = Date.now(); try { const r = await fn(); console.log(`${name} (${Date.now() - t} ms):`, typeof r === 'string' ? r : JSON.stringify(r)); } catch (e) { console.log(`${name}: FAILED ${e.message}`); } };
// Snake, with the keyboard
await step('snake', async () => {
  await page.evaluate(() => { location.hash = 'screen'; });
  await page.click('canvas.lcd'); await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  await page.keyboard.down('ArrowDown'); await page.waitForTimeout(300); await page.keyboard.up('ArrowDown'); await page.waitForTimeout(900);
  await page.screenshot({ path: `${shots}try-snake.png` });
  return page.evaluate(() => { const m = document.querySelector('#s-cpu').textContent; return { pill: document.querySelector('#pill-screen').textContent, cpu: m.slice(0, 60) }; });
});
await step('rv32 jit on sieve', async () => {
  await page.evaluate(() => { location.hash = 'rv32'; });
  await page.waitForTimeout(800);
  await page.click('#r-run'); await page.waitForSelector('.bignums', { timeout: 30000 });
  await page.screenshot({ path: `${shots}try-rv32.png` });
  return page.evaluate(() => [...document.querySelectorAll('.bignum')].map((b) => b.textContent.replace(/\s+/g, ' ')).join(' | ') + ' || ' + document.querySelector('.verdict').textContent);
});
await step('rv32 stepping', async () => {
  await page.click('#r-load'); await page.waitForTimeout(300);
  for (let i = 0; i < 3; i++) await page.click('.stepper [data-n="10"]');
  await page.screenshot({ path: `${shots}try-rv32-step.png` });
  return page.evaluate(() => document.querySelector('#r-at').textContent + ' || C: ' + document.querySelector('.stepsrc .sshead').textContent.replace(/\s+/g, ' ') + ' || ' + (document.querySelector('.stepsrc .sl.at') || { textContent: '(no line)' }).textContent);
});
// the C: after a run, with its busiest lines; a profile row opens its function
await step('C of the JIT, after a run on sieve', async () => {
  await page.click('#r-run'); await page.waitForSelector('.bignums', { timeout: 30000 });
  await page.click('#r-src'); await page.waitForSelector('.srcpane .ccode .sl', { timeout: 30000 });
  await page.click('.prof [data-fn]'); await page.waitForTimeout(200);
  await page.screenshot({ path: `${shots}try-rv32-source.png` });
  return page.evaluate(() => ({
    head: document.querySelector('.srcpane .toolbar').textContent.replace(/\s+/g, ' ').trim().slice(0, 80),
    busiest: [...document.querySelectorAll('.hotlines tr')].slice(0, 3).map((tr) => tr.textContent.replace(/\s+/g, ' ').trim().slice(0, 90)),
    shown: document.querySelectorAll('.srcpane .sl.hi').length + ' lines highlighted, first ' + (document.querySelector('.srcpane .sl.hi') || { textContent: '' }).textContent.slice(0, 70),
  }));
});
await step('C of ir-sel on crc, both files', async () => {
  await page.selectOption('#r-eng', 'ir-sel'); await page.selectOption('#r-prog', 'crc');
  await page.click('#r-run'); await page.waitForFunction(() => /ir-sel on crc/.test((document.querySelector('.hotlines .note') || {}).textContent || ''), null, { timeout: 60000 });
  const c = await page.evaluate(() => document.querySelector('.hotlines .note').textContent.slice(0, 160));
  await page.click('.sfiles [data-file="1"]'); await page.waitForTimeout(200);
  await page.screenshot({ path: `${shots}try-rv32-asm.png` });
  return c + ' || blocks.s: ' + await page.evaluate(() => [...document.querySelectorAll('.hotlines tr')].slice(0, 2).map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()).join(' / '));
});
await step('C of static for snake, not compiled', async () => {
  await page.selectOption('#r-eng', 'static'); await page.selectOption('#r-prog', 'snake');
  await page.waitForFunction(() => /No image of it/.test((document.querySelector('.srcabout') || {}).textContent || ''), null, { timeout: 60000 });
  await page.waitForTimeout(300);
  return page.evaluate(() => document.querySelector('.srcpane .toolbar').textContent.replace(/\s+/g, ' ').trim() + ' || ' + document.querySelector('.srcabout').textContent.slice(0, 200));
});
await step('lab.rv32.source', async () => page.evaluate(async () => { const s = await window.lab.rv32.source('static', 'sieve'); const f = await window.lab.rv32.source('static', 'sieve', 'run'); return { files: s.files, fn: f.file + ' ' + f.lines.join('-') }; }));
await step('engines on crc', async () => {
  await page.evaluate(() => { location.hash = 'engines'; }); await page.waitForTimeout(400);
  await page.selectOption('#e-prog', 'crc'); await page.click('#e-run');
  await page.waitForFunction(() => document.querySelectorAll('.engt tbody tr').length >= 10, null, { timeout: 60000 });
  await page.screenshot({ path: `${shots}try-engines.png` });
  return page.evaluate(() => [...document.querySelectorAll('.engt tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim()).filter(Boolean).join(' ')).join('\n'));
});
for (const f of ['scratch/playground.js', 'scratch/engines.js', 'scratch/specialize.js', 'scratch/rv32-step.js', 'scratch/assemble.js', 'checks/03-binding.js']) {
  await step(f, async () => {
    await page.evaluate((p) => window.lab.open('code', { path: p }), f);
    await page.waitForTimeout(200);
    await page.click('#c-run');
    await page.waitForFunction(() => { const r = document.querySelector('.out .run .when'); return r && r.textContent; }, null, { timeout: 120000 });
    await page.screenshot({ path: `${shots}try-${f.replace(/\W/g, '_')}.png` });
    return page.evaluate(() => { const r = document.querySelector('.out .run'); return r.textContent.slice(0, 900); });
  });
}
console.log(errors.length ? 'ERRORS\n' + errors.join('\n') : 'no page errors');
await browser.close(); server.close();
