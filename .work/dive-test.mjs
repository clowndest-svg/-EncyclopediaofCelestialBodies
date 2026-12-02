// 一镜到底俯冲 + 地表漫游 + 排版 回归
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = process.env.URL || 'http://127.0.0.1:8099/?test=1';
const OUT = process.env.OUT || '.work/dive-test';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? '  → ' + JSON.stringify(info) : ''}`); };
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, timeout: 120000 });

const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });

async function open(width, height, mobile) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: !!mobile, hasTouch: !!mobile });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 160)); });
  await page.goto(URL, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__atlas && window.__imager, { timeout: 180000 });
  await page.locator('.scale-btn[data-scale="L0I"]').click();
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('imager-hud')).opacity) > 0.98, { timeout: 60000 });
  await page.waitForTimeout(1200);
  return { page, errs, ctx };
}
const snap = (page) => page.evaluate(() => window.__atlas.snapshot().imager);
const overlaps = (page) => page.evaluate(() => window.__imager.hudOverlaps());
const waitState = (page, expr, timeout = 40000) =>
  page.waitForFunction((src) => { const i = window.__atlas.snapshot().imager; return Function('i', 'return ' + src)(i); }, expr, { timeout });

// ===================== 桌面 =====================
{
  const { page, errs, ctx } = await open(1440, 900, false);
  let sn = await snap(page);
  check('进入影像台', sn.ready && sn.preset === 'global' && !sn.detail, sn.zoom);
  const ov1 = await overlaps(page);
  check('全球机位 HUD 无重叠', ov1.length === 0, ov1);

  await page.locator('[data-img-act="view"]').click();
  await page.waitForTimeout(300);
  const ov2 = await overlaps(page);
  check('视角弹层打开时 HUD 无重叠', ov2.length === 0, ov2);
  check('无独立「卫星详查」入口', (await page.locator('[data-img-act="map"], #img-place-go').count()) === 0);
  check('视角弹层有自动俯冲说明', /自动飞到上空/.test(await page.locator('#img-view-pop').innerText()));
  await shot(page, '01-view-pop');

  await page.locator('#img-place-search').fill('故宫');
  await page.locator('#img-place-list [data-landmark]').first().click();
  check('点击后进入飞行阶段', (await snap(page)).preset === 'landmark');
  await waitState(page, "i.descent === 'hold'", 30000);
  const sh = await snap(page);
  check('悬停：影像层已预加载且完全透明', sh.descent === 'hold' && sh.map.open && sh.map.opacity < 0.1 && sh.map.zoom < 7, sh.map);
  await shot(page, '02-hold');
  await waitState(page, "i.descent === 'dive'", 20000);
  const sd = await snap(page);
  check('无需点击自动进入推进阶段', sd.detail === false && sd.map.open && sd.map.zoom > sh.map.zoom, sd.map.zoom);
  await waitState(page, 'i.detail === true', 40000);
  const s2 = await snap(page);
  check('到达地表：级别与透明度正确', s2.detail && s2.map.opacity === 1 && s2.map.zoom >= 15.6, s2.map);
  await page.waitForFunction(() => document.getElementById('img-scene-title').textContent.includes('故宫'));
  check('到达后标题为地标名', (await page.locator('#img-scene-title').innerText()).includes('故宫'));
  check('漫游：返回/标注按钮可见，太阳行与导轨隐藏',
    await page.locator('[data-img-act="back"]').isVisible() && await page.locator('[data-img-act="labels"]').isVisible()
    && !(await page.locator('.img-sun-row').isVisible()) && !(await page.locator('.img-rail').isVisible()));
  const ov3 = await overlaps(page);
  check('漫游模式 HUD 无重叠', ov3.length === 0, ov3);
  const tel = await page.locator('.img-telemetry').innerText();
  check('漫游遥测显示 级别/比例/坐标', /级别/.test(tel) && /m\/px/.test(tel) && /°N/.test(tel), tel.replace(/\n/g, ' '));
  check('署名切换为影像来源', /Esri/.test(await page.locator('#img-credit-body').innerText()));
  await page.waitForTimeout(2200);
  await shot(page, '03-detail');

  const z0 = (await snap(page)).map.zoom;
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, -400);
  await waitState(page, `i.map.zoom > ${z0 + 0.8}`, 20000);
  check('滚轮放大', true, [z0, (await snap(page)).map.zoom]);
  const c0 = await page.locator('#img-sun-alt').innerText();
  await page.mouse.move(700, 450);
  await page.mouse.down();
  await page.mouse.move(420, 300, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  const c1 = await page.locator('#img-sun-alt').innerText();
  check('拖拽平移改变坐标', c0 !== c1, [c0, c1]);
  await shot(page, '04-detail-pan');

  await page.locator('[data-img-act="labels"]').click();
  check('标注开关可切换', !(await page.locator('[data-img-act="labels"]').getAttribute('class')).includes('on'));
  await page.locator('[data-img-act="labels"]').click();

  await page.locator('[data-img-act="back"]').click();
  await waitState(page, "i.descent === 'rise'", 10000);
  const sr = await snap(page);
  check('返回：进入上升阶段', sr.descent === 'rise' && sr.detail === false, sr.descent);
  await waitState(page, 'i.map.opacity < 0.8', 15000);
  check('返回：影像层淡出', true, (await snap(page)).map.opacity);
  await shot(page, '05-return-rise');
  await waitState(page, "i.descent === null && i.preset === 'global' && !i.detail", 30000);
  const se = await snap(page);
  check('返回：回到全球 3D 机位', !se.map.open && se.detail === false && se.preset === 'global');
  check('返回后清空瓦片与在途请求', await page.evaluate(() => {
    const map = window.__imager.map();
    return !map.cache.size && !map.pending.size && !map.raf && !map.requests;
  }));
  await shot(page, '06-return-global');

  await page.keyboard.press('6');
  await waitState(page, 'i.detail === true', 30000);
  await page.keyboard.press('Escape');
  await waitState(page, 'i.descent === null && !i.detail', 20000);
  check('数字键 6 俯冲 + Esc 返回', true);

  await page.evaluate(() => window.__imager.dive(window.__imager.landmarks().find((l) => l.name.includes('外滩')).id));
  await waitState(page, 'i.detail === true', 30000);
  await page.locator('[data-img-act="view"]').click();
  await page.locator('[data-view="fromMoon"]').click();
  await waitState(page, "i.preset === 'fromMoon' && !i.detail", 20000);
  const sw = await snap(page);
  check('漫游中改选机位可脱身', !sw.map.open, sw.preset);

  check('控制台 0 error', errs.length === 0, errs.slice(0, 4));
  await ctx.close();
}

// ===================== 移动端 =====================
{
  const { page, errs, ctx } = await open(414, 896, true);
  const ov = await overlaps(page);
  check('移动端 全球机位 HUD 无重叠', ov.length === 0, ov);
  await shot(page, 'm1-global');
  await page.locator('[data-img-act="view"]').tap();
  await page.waitForTimeout(300);
  const ov2 = await overlaps(page);
  check('移动端 视角弹层无重叠', ov2.length === 0, ov2);
  await page.locator('#img-place-search').fill('富士山');
  await page.locator('#img-place-list [data-landmark]').first().tap();
  await waitState(page, 'i.detail === true', 40000);
  await page.waitForTimeout(2000);
  const ov3 = await overlaps(page);
  check('移动端 漫游模式 HUD 无重叠', ov3.length === 0, ov3);
  const bodyW = await page.evaluate(() => document.documentElement.scrollWidth);
  check('移动端 无横向溢出', bodyW <= 414, bodyW);
  await shot(page, 'm2-detail');
  check('移动端 控制台 0 error', errs.length === 0, errs.slice(0, 4));
  await ctx.close();
}

await browser.close();
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
