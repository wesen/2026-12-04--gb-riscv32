// shoot.mjs: open the built reader in Chrome at two widths and two themes, open every sketch link, screenshot.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const url = 'file://' + process.cwd() + '/dist/index.html';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
for (const [width, scheme] of [[1440, 'light'], [390, 'dark']]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme });
  page.on('pageerror', (e) => problems.push(`${width} ${scheme}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${width} ${scheme} console: ${m.text()}`); });
  for (const ch of ['cP', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'cA']) {
    await page.goto('about:blank'); await page.goto(url + '#' + ch);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `shots/${ch}-${width}-${scheme}-top.png` });
    const links = await page.$$('a.lablink');
    for (let i = 0; i < links.length; i++) {
      const l = (await page.$$('a.lablink'))[i];
      await l.scrollIntoViewIfNeeded(); await l.click(); await page.waitForTimeout(400);
      const card = await page.$('.bench-card');
      if (!card) { problems.push(`${ch} link ${i}: no bench`); continue; }
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `shots/${ch}-${width}-${scheme}-sketch${i}.png` });
      const err = await page.$('.bench-card .about.err'); if (err) problems.push(`${ch} link ${i}: ${await err.textContent()}`);
      await page.click('.bench-card .close');
    }
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > width) problems.push(`${ch} ${width}: page is ${sw} px wide`);
  }
  // full-page shots of the newest chapter
  for (const ch of ['c7', 'c8']) {
    await page.goto('about:blank'); await page.goto(url + '#' + ch); await page.waitForTimeout(500);
    await page.screenshot({ path: `shots/${ch}-${width}-${scheme}-full.png`, fullPage: true });
  }
  await page.close();
}
await browser.close();
console.log(problems.length ? problems.join('\n') : 'no problems');
