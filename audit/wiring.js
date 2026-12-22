// Wiring page test: demo GMC 2012 → GMT900 sheets, every circuit, wire/comp clicks, reference tabs,
// search, platform switch, and the map-detail wiring box.
const { chromium } = require('playwright-core');
const W = process.env.VP === 'desktop' ? { width: 1366, height: 900 } : { width: 390, height: 844 };
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: W, locale: 'ar-SA' })).newPage();
  const errs = []; let where = 'boot';
  const noise = m => /fonts\.(googleapis|gstatic)|net::ERR_|Failed to load resource|favicon/.test(m);
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !noise(m.text())) errs.push({ where, text: m.text().slice(0, 300) }); });
  page.on('pageerror', e => errs.push({ where, text: 'EXC ' + (e.stack || e.message).slice(0, 500) }));
  const ok = (c, m) => { if (!c) errs.push({ where, text: 'ASSERT ' + m }); };
  await page.goto('http://localhost:8765/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  // before connecting: no vehicle → generic sheets
  where = 'generic';
  await page.evaluate(() => { localStorage.removeItem('wiringPlat'); location.hash = '#/wiring'; }); await page.waitForTimeout(1200);
  ok(!(await page.$('#wTabs')), 'no reference card without a known car');
  // demo connect
  where = 'demo';
  await page.evaluate(() => location.hash = '#/connect'); await page.waitForTimeout(700);
  await page.click('[data-act=demo]'); await page.waitForTimeout(6500);
  where = 'map-scan';
  await page.evaluate(() => location.hash = '#/map'); await page.waitForTimeout(800);
  await page.click('#mScan'); await page.waitForTimeout(500);
  // the map is redrawn when the scan ends: click only after that
  await page.evaluate(async () => { const { app } = await import('/car-tech/js/scan/core.js'); const end = Date.now() + 60000; while (app.busy && Date.now() < end) await new Promise(r => setTimeout(r, 200)); });
  await page.waitForTimeout(500);
  // pick the engine computer node and check its wiring box
  const node = await page.$('#mSvg .node[data-key^="mod:"], #mSvg .node[data-key^="std:"]');
  if (node) { await node.click(); await page.waitForTimeout(600); }
  const box = await page.textContent('#mDetail').catch(() => '');
  console.log('map detail has wiring box:', /كهرباء هذا الكمبيوتر|رسمها الكهربائي/.test(box));
  where = 'wiring';
  await page.evaluate(() => location.hash = '#/wiring'); await page.waitForTimeout(1500);
  const head = await page.textContent('#content');
  ok(/منصة GMT900/.test(head), 'platform banner shown');
  const opts = await page.$$eval('#wSel option', o => o.map(x => x.value));
  console.log('sheets:', opts.length, opts.join(','));
  for (const v of opts) {
    where = 'sheet:' + v;
    await page.selectOption('#wSel', v); await page.waitForTimeout(350);
    const nW = await page.$$eval('#wSvg .wire', w => w.length);
    const nC = await page.$$eval('#wSvg .wcomp', w => w.length);
    ok(nC > 0, 'components drawn');
    // click first wire and first comp
    const w = await page.$('#wSvg g.wire path'); if (w) { await w.click({ force: true }).catch(() => {}); await page.waitForTimeout(150); }
    const det = await page.textContent('#wDet');
    if (nW) ok(/الوظيفة|الأسلاك المتصلة/.test(det), 'wire detail shows');
    const comp = await page.$('#wSvg g.wcomp rect'); if (comp) { await comp.click({ force: true }).catch(() => {}); await page.waitForTimeout(150); }
    // overlapping text check: SVG wider than container?
    const ov = await page.evaluate(() => { const s = document.querySelector('#wSvg svg'); const r = s.getBoundingClientRect(); return r.width <= document.querySelector('#wSvg').getBoundingClientRect().width + 1; });
    ok(ov, 'svg fits container');
  }
  for (const v of ['dlc', 'canbus', 'charging', 'mod:BCM', 'lsgmlan']) {
    await page.selectOption('#wSel', v); await page.waitForTimeout(400);
    await page.screenshot({ path: `shots/wiring-${process.env.VP || 'phone'}-${v.replace(':', '_')}.png`, fullPage: true });
  }
  where = 'tabs';
  for (const t of ['fuses', 'relays', 'grounds', 'modules', 'dlc']) {
    await page.click(`[data-tab=${t}]`); await page.waitForTimeout(250);
    const rows = await page.$$eval('#wRef .wref-it', r => r.length); ok(rows > 0, 'rows in ' + t);
  }
  await page.click('[data-tab=modules]'); await page.waitForTimeout(200);
  await page.click('[data-go="mod:TCM"]'); await page.waitForTimeout(400);
  ok((await page.$eval('#wSel', s => s.value)) === 'mod:TCM', 'module row opens its sheet');
  await page.click('[data-tab=fuses]'); await page.waitForTimeout(200);
  await page.fill('#wQ', 'ABS'); await page.waitForTimeout(300);
  const fr = await page.$$eval('#wRef .wref-it', r => r.length); ok(fr >= 1 && fr <= 3, 'search filters fuses: ' + fr);
  const focused = await page.evaluate(() => document.activeElement?.id); ok(focused === 'wQ', 'search keeps focus');
  await page.screenshot({ path: `shots/wiring-${process.env.VP || 'phone'}-ref.png`, fullPage: true });
  where = 'code-link';
  await page.evaluate(() => location.hash = '#/wiring?code=U0100'); await page.waitForTimeout(900);
  ok((await page.$eval('#wSel', s => s.value)) === 'mod:ECM', 'U0100 → ECM sheet');
  await page.evaluate(() => location.hash = '#/wiring?c=canbus&code=U0121'); await page.waitForTimeout(900);
  ok((await page.$eval('#wSel', s => s.value)) === 'mod:EBCM', 'code wins over generic c');
  where = 'platform-switch';
  await page.selectOption('#wPlat', 'generic'); await page.waitForTimeout(500);
  ok(!(await page.$('#wTabs')), 'generic hides reference');
  await page.selectOption('#wPlat', 'auto'); await page.waitForTimeout(500);
  ok(!!(await page.$('#wTabs')), 'auto brings it back');
  console.log(errs.length ? JSON.stringify(errs, null, 1) : 'NO ERRORS');
  await browser.close();
})();
