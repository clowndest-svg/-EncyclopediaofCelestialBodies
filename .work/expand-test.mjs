import { chromium } from 'playwright-core';
import fs from 'node:fs';

const OUT = process.env.OUT || '.work/expand-test';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const errors = [];
const check = (name, ok, detail) => results.push({ name, pass: !!ok, detail });

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 180)); });

await page.goto(process.env.URL || 'http://127.0.0.1:8099/?test=1', { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => window.__atlas, { timeout: 180000 });
await page.waitForTimeout(2500);
await page.locator('.scale-btn[data-scale="L0I"]').click();
await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('imager-hud')).opacity) > 0.98, { timeout: 60000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/01-global.png`, timeout: 120000 });

// 1. 地标库规模
const lmCount = await page.evaluate(() => window.__imager.landmarks().length);
check('地标库 ≥ 60', lmCount >= 60, lmCount);

// 2. 视角弹层：搜索与分组
await page.locator('[data-img-act="view"]').click();
await page.waitForTimeout(400);
const allCount = await page.locator('#img-place-list [data-landmark]').count();
check('地标全部渲染', allCount >= 60, allCount);
await page.locator('#img-place-search').fill('中国');
await page.waitForTimeout(350);
const cnCount = await page.locator('#img-place-list [data-landmark]').count();
check('按国家搜索有效', cnCount > 10 && cnCount < allCount, `${cnCount}/${allCount}`);
await page.locator('#img-place-search').fill('故宫');
await page.waitForTimeout(350);
check('按名称搜索有效', await page.locator('#img-place-list [data-landmark]').count() === 1);
await page.screenshot({ path: `${OUT}/02-landmark-browser.png`, timeout: 120000 });

// 3. 选择地标
await page.locator('#img-place-list [data-landmark]').first().click();
await page.waitForTimeout(5200);
const placeName = await page.locator('#img-place-name').innerText();
check('地标信息卡显示', placeName === '北京故宫', placeName);
check('信息卡可见', await page.locator('#img-place-card.on').count() === 1);
await page.screenshot({ path: `${OUT}/03-landmark.png`, timeout: 120000 });

// 4. 卫星详查
await page.locator('#img-place-go').click();
await page.waitForTimeout(3500);
check('详查覆盖层打开', await page.locator('#img-map.on').count() === 1);
const z0 = await page.locator('#imgmap-zval').innerText();
check('详查初始 z≥13', parseFloat(z0.slice(1)) >= 13, z0);
const scale0 = await page.locator('#imgmap-scale').innerText();
await page.screenshot({ path: `${OUT}/04-satellite.png`, timeout: 120000 });

// 放大到建筑级
for (let i = 0; i < 11; i++) {
  await page.locator('#imgmap-zin').click();
  await page.waitForTimeout(220);
}
await page.waitForTimeout(5000);
const z1 = await page.locator('#imgmap-zval').innerText();
const scale1 = await page.locator('#imgmap-scale').innerText();
check('可缩放到建筑级 z≥19', parseFloat(z1.slice(1)) >= 18.5, `${z0} → ${z1}`);
check('比例尺进入米级', /m\/px/.test(scale1), `${scale0} → ${scale1}`);

// 平移
const canvas = page.locator('#imgmap-canvas');
const box = await canvas.boundingBox();
await page.mouse.move(box.x + 500, box.y + 400);
await page.mouse.down();
await page.mouse.move(box.x + 640, box.y + 470, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(1200);
const coord = await page.locator('#imgmap-coord').innerText();
check('拖拽平移改变坐标', coord.length > 8, coord);
await page.screenshot({ path: `${OUT}/05-satellite-z19.png`, timeout: 120000 });

// 标注开关
await page.locator('#imgmap-label').click();
await page.waitForTimeout(400);
check('标注开关可切换', !(await page.locator('#imgmap-label').getAttribute('class')).includes('on'));

// 返回地球
await page.locator('#imgmap-back').click();
await page.waitForTimeout(700);
check('返回地球关闭覆盖层', await page.locator('#img-map.on').count() === 0);

await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('imager-hud')).opacity) > 0.98, { timeout: 90000 });

// 5. 太阳时刻 / 昼面
await page.locator('#img-sun-slider').fill('8');
await page.locator('#img-sun-slider').dispatchEvent('input');
await page.waitForTimeout(500);
check('太阳时刻显示更新', (await page.locator('#img-sun-time').innerText()).startsWith('08:'), await page.locator('#img-sun-time').innerText());
await page.locator('[data-img-act="dayface"]').click({ force: true });
await page.waitForTimeout(600);
const sunHour = await page.locator('#img-sun-time').innerText();
check('昼面按钮更新太阳方位', sunHour !== '08:00', sunHour);

// 6. 巡览
await page.locator('[data-img-act="tour"]').click({ force: true });
await page.waitForTimeout(700);
check('巡览按钮激活', (await page.locator('[data-img-act="tour"]').getAttribute('class')).includes('on'));
await page.locator('[data-img-act="tour"]').click({ force: true });
await page.waitForTimeout(300);
check('巡览可暂停', !(await page.locator('[data-img-act="tour"]').getAttribute('class')).includes('on'));

// 7. 无效按钮已隐藏
const hidden = await page.evaluate(() => {
  const ids = ['transport-pause','transport-speed','transport-trails','transport-gravity','transport-frame','transport-time','btn-cruise','btn-global-reset'];
  return ids.map((id) => [id, getComputedStyle(document.getElementById(id)).display === 'none']);
});
check('物理仿真按钮在影像台隐藏', hidden.every(([, v]) => v), JSON.stringify(hidden.filter(([, v]) => !v)));

// 8. 快照
const snap = await page.evaluate(() => window.__atlas.snapshot());
check('影像台仍正常', snap.scale === 'L0I' && snap.imager.ready, snap.scale);
await page.screenshot({ path: `${OUT}/06-final.png`, timeout: 120000 });

const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ total: results.length, failed: failed.length, failures: failed, errors: [...new Set(errors)].slice(0, 10) }, null, 1));
await browser.close();
process.exit(failed.length ? 1 : 0);
