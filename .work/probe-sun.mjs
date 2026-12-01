import { chromium } from 'playwright-core';
const b = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist'] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto('http://127.0.0.1:8099/?test=1', { waitUntil: 'load', timeout: 180000 });
await p.waitForFunction(() => window.__atlas, { timeout: 180000 });
await p.waitForTimeout(2000);
await p.locator('.scale-btn[data-scale="L0I"]').click();
await p.waitForTimeout(8000);
console.log(JSON.stringify(await p.evaluate(() => {
  const el = document.querySelector('[data-img-act="dayface"]');
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const card = document.querySelector('.img-sun-card');
  const cr = card.getBoundingClientRect();
  const st = getComputedStyle(card);
  return { btn: {display:cs.display, visibility:cs.visibility, opacity:cs.opacity, w:r.width, h:r.height, x:r.x, y:r.y, pointer:cs.pointerEvents},
    card: {display:st.display, w:cr.width, h:cr.height, x:cr.x, y:cr.y},
    hud: {cls: document.getElementById('imager-hud').className, op: getComputedStyle(document.getElementById('imager-hud')).opacity},
    map: {cls: document.getElementById('img-map')?.className, op: getComputedStyle(document.getElementById('img-map')).opacity} };
}), null, 1));
await p.screenshot({ path: '.work/expand-test/probe.png' });
await b.close();
