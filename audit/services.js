// Services & bidirectional page: every module operation end-to-end on the demo adapter.
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' })).newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('EXC ' + (e.stack || e.message).slice(0, 400)));
  page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/fonts\.|net::ERR|Failed to load/.test(m.text())) errs.push(m.type() + ' ' + m.text().slice(0, 300)); });
  await page.goto('http://localhost:8765/index.html'); await page.waitForTimeout(1200);
  const ev = f => page.evaluate(f);
  const C = `const m = await import('/car-tech/js/scan/core.js'); const app = m.app;`;
  const idle = async () => { for (let i = 0; i < 600; i++) { if (!(await ev(`import('/car-tech/js/scan/core.js').then(m => !!m.app.busy)`))) return; await page.waitForTimeout(200); } throw new Error('busy'); };
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(t => t.textContent)`);
  const modalText = () => ev(`document.getElementById('modalBackdrop').classList.contains('hidden') ? null : document.getElementById('modal').textContent`);
  const out = {};
  await ev(`(async () => { ${C} await m.connectDemo(); })()`); await idle();
  await ev(`(async () => { ${C} await m.moduleScan(false); })()`); await idle();
  out.modules = await ev(`(async () => { ${C} return [...app.ecus.keys()].filter(k => k.startsWith('mod:')); })()`);
  await ev(`location.hash = '#/services?k=mod:241'`); await page.waitForTimeout(800);
  // 1) services discovery
  await page.click('#svDisc'); await idle(); await page.waitForTimeout(300);
  out.services = await ev(`document.querySelectorAll('.view table.tbl tbody tr').length`);
  // 2) security access status
  await page.click('#svSec'); await idle(); await page.waitForTimeout(300);
  out.security = await ev(`[...document.querySelectorAll('.view .warn, .view .hint')].map(x => x.textContent).find(t => t.includes('🔐')) || null`);
  // 3) routine scan 0200–0210 and IO scan 0100–0102
  await page.fill('#f_rt', '0200'); await page.fill('#t_rt', '0210'); await page.click('#sc_rt'); await idle(); await page.waitForTimeout(300);
  await page.fill('#f_io', '0100'); await page.fill('#t_io', '0102'); await page.click('#sc_io'); await idle(); await page.waitForTimeout(300);
  out.routines = await ev(`[...document.querySelectorAll('[data-run]')].map(b => b.dataset.run)`);
  out.ios = await ev(`[...document.querySelectorAll('[data-io]')].map(b => b.dataset.io)`);
  // 4) run routine 0203: confirmation needs the typed word
  await page.click('[data-run="0203"]'); await page.waitForTimeout(1500);
  out.routineConfirm = !!(await modalText());
  await page.fill('#cfType', 'نفّذ'); await page.click('#modal .btn.danger'); await idle(); await page.waitForTimeout(500);
  out.routineResult = (await modalText() || '').slice(0, 120);
  await page.click('#modal .btn'); await page.waitForTimeout(300);
  // 5) active test 0100 for 2 s; while it runs, a scan must be refused
  await page.click('[data-io="0100"]'); await page.waitForTimeout(1500);
  await page.fill('#ioS', '2'); await page.click('#modal .btn.primary'); await page.waitForTimeout(400);
  await page.fill('#cfType', 'نفّذ'); await page.click('#modal .btn.danger'); await page.waitForTimeout(500);
  out.duringIo = await ev(`(async () => { ${C} const b = app.busy?.label; let e = null; try { await m.fullScan({}); } catch (x) { e = x.message; } return { busy: b, scanRefused: e }; })()`);
  await idle(); await page.waitForTimeout(600);
  out.ioResult = (await modalText() || '').slice(0, 140);
  await page.click('#modal .btn').catch(() => {}); await page.waitForTimeout(300);
  // 6) addressing is back to functional broadcast after module work
  // the recorder's own readings also address computers one by one: wait for the moment between two of them
  out.headerAfter = await page.evaluate(async () => {
    const e = (await import('/car-tech/js/scan/core.js')).app.conn.elm, end = Date.now() + 15000;
    while (Date.now() < end && (e.curHeader !== '7DF' || e._physical)) await new Promise(r => setTimeout(r, 10));
    return { header: e.curHeader, physical: !!e._physical };
  });
  // 7) blocked airbag-deployment routine can never be sent
  out.blocked = await ev(`(async () => { const n = await import('/car-tech/js/protocol/safety.js'); return n.routineBlocked(0xE201); })()`);
  out.toasts = await toasts();
  console.log(JSON.stringify(out, null, 1));
  console.log('page errors:', errs.length ? errs : 'none');
  const ok = out.modules.length === 3 && out.services > 5 && out.security && out.routines.includes('0203') && out.ios.includes('0100') && out.routineConfirm && /قبل/.test(out.routineResult) && /انتظر حتى ينتهي/.test(out.duringIo.scanRefused || '') && /رفض الكمبيوتر.*الشروط غير مستوفاة/.test(out.ioResult) /* what the simulated computer answers */ && out.headerAfter.header === '7DF' && !out.headerAfter.physical && out.blocked && !errs.length;
  console.log(ok ? 'SERVICES OK' : 'SERVICES FAIL');
  await browser.close(); process.exit(ok ? 0 : 1);
})();
