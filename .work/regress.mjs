import { chromium } from 'playwright-core';
import fs from 'node:fs';

const OUT = process.env.OUT || '.work/regress';
const URL = process.env.URL || 'http://127.0.0.1:8099/?test=1';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const errors = [];

function check(name, ok, detail) {
  results.push({ name, pass: !!ok, detail });
}

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 240)); });

await page.goto(URL, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => window.__atlas, { timeout: 180000 });
await page.waitForTimeout(2500);

const snap = () => page.evaluate(() => window.__atlas.snapshot());

// 1) 八个尺度全部可切换
const scales = ['L0', 'L0I', 'L0B', 'L1', 'L2', 'L3', 'L4', 'L5'];
for (const s of scales) {
  await page.locator(`.scale-btn[data-scale="${s}"]`).click();
  await page.waitForTimeout(1800);
  const sn = await snap();
  check(`尺度 ${s} 切换`, sn && sn.scale === s, sn && sn.scale);
  await page.screenshot({ path: `${OUT}/scale-${s}.png` });
}

// 2) 回到 L0I 并验证 HUD/机位
await page.locator('.scale-btn[data-scale="L0I"]').click();
await page.waitForTimeout(2500);
let sn = await snap();
check('L0I 影像台已激活', sn.imager && sn.imager.ready, sn.imager && sn.imager.preset);
check('L0I 标题卡可见', await page.locator('#imager-hud.on').count() === 1);
check('L0I 星球导轨 8 项', await page.locator('.img-rail-item').count() === 8);
check('L0I 地球贴图已加载', sn.imager && sn.imager.earthTex);
check('L0I 月球贴图已加载', sn.imager && sn.imager.moonTex);
check('L0I 8 大行星齐备', sn.imager && ['mercury','venus','earth','mars','jupiter','saturn','uranus','neptune'].every(k => sn.imager.bodies.includes(k)), (sn.imager || {}).bodies);
check('L0I 初始缩放≈1.1', parseFloat(sn.imager.zoom) < 1.6, sn.imager.zoom);

// 3) 六机位
const presets = [
  ['fromMoon', '[data-view="fromMoon"]', '月球轨道'],
  ['moonOrbit', '[data-view="moonOrbit"]', '月球轨道'],
  ['moonSurface', '[data-view="moonSurface"]', '月球地表'],
  ['mars', '[data-view="mars"]', '近看火星'],
];
for (const [key, sel, title] of presets) {
  await page.locator('[data-img-act="view"]').click();
  await page.waitForTimeout(250);
  await page.locator(sel).click();
  await page.waitForTimeout(4200);
  const s2 = await snap();
  check(`机位 ${key}`, s2.imager && s2.imager.preset === key, s2.imager && s2.imager.preset);
  check(`机位 ${key} 标题`, s2.imager && s2.imager.title === title, s2.imager && s2.imager.title);
  check(`机位 ${key} 相机非零距离`, s2.imager && s2.imager.camDist > 0.001, s2.imager && s2.imager.camDist.toFixed(3));
  await page.screenshot({ path: `${OUT}/preset-${key}.png` });
}

// 4) 地标俯冲（一镜到底，从视角列表选择）
await page.locator('[data-img-act="view"]').click();
await page.waitForTimeout(250);
await page.locator('#img-place-search').fill('故宫');
await page.locator('#img-place-list [data-landmark]').first().click();
await page.waitForFunction(() => window.__atlas.snapshot().imager.detail === true, { timeout: 40000 });
sn = await snap();
check('地标俯冲完成', sn.imager && sn.imager.preset === 'landmark' && sn.imager.detail && sn.imager.map.zoom >= 15.6,
  sn.imager && sn.imager.map.zoom);
await page.screenshot({ path: `${OUT}/preset-landmark.png`, timeout: 120000 });
await page.keyboard.press('Escape');
await page.waitForFunction(() => {
  const i = window.__atlas.snapshot().imager;
  return i.descent === null && !i.detail && i.preset === 'global';
}, { timeout: 30000 });

// 5) 图层开关
await page.locator('[data-img-act="layers"]').click();
await page.waitForTimeout(250);
await page.locator('[data-layer="clouds"]').click();
await page.locator('[data-layer="atmo"]').click();
await page.locator('[data-layer="nebula"]').click();
await page.waitForTimeout(900);
sn = await snap();
check('图层 云层可关闭', sn.imager.layers.clouds === false);
check('图层 大气可关闭', sn.imager.layers.atmo === false);
check('图层 星云可关闭', sn.imager.layers.nebula === false);
await page.screenshot({ path: `${OUT}/layers-off.png` });
for (const k of ['clouds', 'atmo', 'nebula']) await page.locator(`[data-layer="${k}"]`).click();
await page.waitForTimeout(600);

// 6) 星球导轨点击
await page.locator('[data-img-act="layers"]').click();
await page.locator('.img-rail-item[data-body="jupiter"]').click();
await page.waitForTimeout(4200);
sn = await snap();
check('导轨切换木星', sn.imager.focus === 'jupiter', sn.imager.focus);
await page.screenshot({ path: `${OUT}/rail-jupiter.png` });
await page.locator('.img-rail-item[data-body="earth"]').click();
await page.waitForTimeout(3000);

// 7) 诊断面板
await page.locator('[data-img-act="diag"]').click();
await page.waitForTimeout(800);
const diag = await page.locator('#img-diag-rows').innerText().catch(() => '');
check('诊断面板有内容', diag.includes('地球贴图') && diag.includes('4096'), diag.replace(/\n/g, ' | ').slice(0, 120));
await page.screenshot({ path: `${OUT}/diag.png` });
await page.locator('[data-img-act="diag"]').click();

// 8) 退出影像台后参数复原
await page.locator('.scale-btn[data-scale="L1"]').click();
await page.waitForTimeout(2200);
const restored = await page.evaluate(() => {
  const c = window.__imager.camera();
  return { near: c.near, up: c.up.toArray(), minD: window.__imager.controls().minDistance, maxD: window.__imager.controls().maxDistance, imgMode: document.body.classList.contains('img-mode'), hudOn: document.getElementById('imager-hud').classList.contains('on') };
});
check('退出后 near 复原 0.1', Math.abs(restored.near - 0.1) < 1e-6, restored.near);
check('退出后 up 复原', restored.up[1] > 0.99, JSON.stringify(restored.up));
check('退出后 controls 距离范围复原', restored.minD === 4 && restored.maxD === 900, `${restored.minD}/${restored.maxD}`);
check('退出后 img-mode 移除', restored.imgMode === false);
check('退出后 HUD 隐藏', restored.hudOn === false);
await page.screenshot({ path: `${OUT}/back-to-L1.png` });

// 9) 移动端布局
const mob = await browser.newContext({ viewport: { width: 414, height: 896 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const mp = await mob.newPage();
mp.on('pageerror', (e) => errors.push('MOBILE PAGEERROR: ' + e.message));
await mp.goto(URL, { waitUntil: 'load', timeout: 180000 });
await mp.waitForFunction(() => window.__atlas, { timeout: 180000 });
await mp.waitForTimeout(2500);
await mp.locator('.scale-btn[data-scale="L0I"]').click();
await mp.waitForTimeout(3000);
const mSnap = await mp.evaluate(() => window.__atlas.snapshot());
check('移动端 L0I 可进入', mSnap.scale === 'L0I' && mSnap.imager.ready, mSnap.scale);
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check('移动端无横向溢出', overflow <= 1, overflow);
await mp.screenshot({ path: `${OUT}/mobile-L0I.png` });
await mob.close();

const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ total: results.length, failed: failed.length, failures: failed, errors: [...new Set(errors)].slice(0, 12) }, null, 2));
await browser.close();
process.exit(failed.length || errors.length ? 1 : 0);
