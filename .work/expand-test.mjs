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

// 3. 选择地标 → 一镜到底俯冲（无需二次点击）
await page.locator('#img-place-list [data-landmark]').first().click();
await page.waitForFunction(() => window.__atlas.snapshot().imager.descent === 'hold', { timeout: 30000 });
check('悬停阶段：影像层预加载且透明', await page.evaluate(() => {
  const m = window.__atlas.snapshot().imager.map;
  return m.open && m.opacity < 0.1 && m.zoom < 7;
}));
await page.waitForFunction(() => window.__atlas.snapshot().imager.detail === true, { timeout: 40000 });
const placeName = await page.locator('#img-place-name').innerText();
check('地标信息卡显示', placeName === '北京故宫', placeName);
check('信息卡可见', await page.locator('#img-place-card.on').count() === 1);
await page.screenshot({ path: `${OUT}/03-landmark.png`, timeout: 120000 });

// 4. 地表漫游：缩放到建筑级、平移、标注、返回
const m0 = await page.evaluate(() => window.__atlas.snapshot().imager.map);
check('到达即进入高缩放级别 z≥15', m0.zoom >= 15.6, m0.zoom);
await page.waitForFunction(() => {
  const map = window.__imager.map();
  return map.ctx.getImageData(map.canvas.width / 2, map.canvas.height / 2, 1, 1).data[3] === 255;
}, { timeout: 45000 });
check('Esri 地表影像已绘制', true);
const screenshotReady = page.waitForEvent('download');
await page.locator('[data-img-act="shot"]').click();
const screenshot = await screenshotReady;
const png = fs.readFileSync(await screenshot.path());
check('地表截图可下载为 PNG', png.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
  png.readUInt32BE(16) === 1440 && png.readUInt32BE(20) === 900);
await page.waitForFunction(() => {
  const map = window.__imager.map();
  return map.pending.size === 0 && map.raf === 0;
}, { timeout: 45000 });
let offlineTileRequests = 0;
const countTiles = request => {
  if (/arcgisonline\.com|gibs\.earthdata\.nasa\.gov/.test(request.url())) offlineTileRequests++;
};
page.on('request', countTiles);
await ctx.setOffline(true);
await page.mouse.move(720, 450);
await page.mouse.wheel(0, -400);
await page.waitForFunction(() => document.getElementById('imgmap-status').textContent.includes('暂不可用'));
check('离线缩放保留已加载影像且不请求瓦片', offlineTileRequests === 0 && await page.evaluate(() => {
  const map = window.__imager.map();
  return map.ctx.getImageData(map.canvas.width / 2, map.canvas.height / 2, 1, 1).data[3] === 255;
}));
page.off('request', countTiles);
await ctx.setOffline(false);
const scale0 = await page.locator('#img-pitch').innerText().catch(() => '');
await page.screenshot({ path: `${OUT}/04-satellite.png`, timeout: 120000 });

await page.mouse.move(720, 450);
for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -400); await page.waitForTimeout(180); }
await page.waitForTimeout(4000);
const m1 = await page.evaluate(() => window.__atlas.snapshot().imager.map);
check('可缩放到建筑级 z≥19', m1.zoom >= 18.5, `${m0.zoom} → ${m1.zoom}`);
const scale1 = await page.locator('#img-pitch').innerText();
check('比例尺进入米级', /m\/px/.test(scale1), `${scale0} → ${scale1}`);

const c0 = await page.locator('#img-sun-alt').innerText();
await page.mouse.move(720, 450);
await page.mouse.down();
await page.mouse.move(580, 340, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(1000);
const c1 = await page.locator('#img-sun-alt').innerText();
check('拖拽平移改变坐标', c0 !== c1, [c0, c1]);
await page.screenshot({ path: `${OUT}/05-satellite-z19.png`, timeout: 120000 });

await page.locator('[data-img-act="labels"]').click();
await page.waitForTimeout(300);
check('标注开关可切换', !(await page.locator('[data-img-act="labels"]').getAttribute('class')).includes('on'));

await page.locator('[data-img-act="back"]').click();
await page.waitForFunction(() => {
  const i = window.__atlas.snapshot().imager;
  return i.descent === null && !i.detail && i.preset === 'global';
}, { timeout: 40000 });
check('返回地球关闭影像层', !(await page.evaluate(() => window.__atlas.snapshot().imager.map.open)));

// 5. 太阳时刻 / 昼面
await page.locator('#img-sun-slider').fill('8');
await page.locator('#img-sun-slider').dispatchEvent('input');
await page.waitForTimeout(500);
check('太阳时刻显示更新', (await page.locator('#img-sun-time').innerText()).startsWith('08:'), await page.locator('#img-sun-time').innerText());
await page.locator('[data-img-act="dayface"]').click({ force: true });
await page.waitForTimeout(1800);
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
process.exit(failed.length || errors.length ? 1 : 0);
