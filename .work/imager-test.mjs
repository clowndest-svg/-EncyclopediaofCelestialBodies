import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const OUT = '.work/imgshots';
const URL = process.env.URL || 'http://127.0.0.1:8099/?test=1';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
});
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 300)); });

await page.goto(URL, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => window.__atlas, { timeout: 180000 });
await page.waitForTimeout(2500);

const shots = [];
async function shot(name) {
  await page.screenshot({ path: path.join(OUT, name + '.png') });
  shots.push(name);
}

await page.locator('.scale-btn[data-scale="L0I"]').click();
await page.waitForTimeout(3000);
await shot('01-global');
const s1 = await page.evaluate(() => window.__atlas.snapshot().imager);

for (const [key, sel] of [['fromMoon', '[data-view="fromMoon"]'], ['moonOrbit', '[data-view="moonOrbit"]'], ['moonSurface', '[data-view="moonSurface"]'], ['mars', '[data-view="mars"]']]) {
  await page.locator('[data-img-act="view"]').click();
  await page.waitForTimeout(300);
  await page.locator(sel).click();
  await page.waitForTimeout(4200);
  await shot('02-' + key);
}

await page.locator('[data-img-act="landmark"]').click();
await page.waitForTimeout(5200);
await shot('03-landmark');

// 图层开关
await page.locator('[data-img-act="layers"]').click();
await page.waitForTimeout(250);
await shot('04-layers');
await page.locator('[data-layer="clouds"]').click();
await page.locator('[data-layer="atmo"]').click();
await page.waitForTimeout(1500);
await shot('05-layers-off');

// 诊断
await page.locator('[data-img-act="diag"]').click();
await page.waitForTimeout(600);
await shot('06-diag');
const diagText = await page.locator('#img-diag-rows').innerText().catch(() => '');

const snap = await page.evaluate(() => window.__atlas.snapshot());
console.log(JSON.stringify({ initial: s1, final: snap.imager, diagText, errs: [...new Set(errs)].slice(0, 20) }, null, 2));
await browser.close();
