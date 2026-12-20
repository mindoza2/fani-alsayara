// Recording flows: live-data recorder and trip recorder are saved in the app (never lost),
// CSV/report export works on desktop (download) and on iPhone WebKit views (share sheet).
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const errs = []; let pass = 0, fail = 0;
  const T = async (name, fn) => { try { const r = await fn(); if (r && r.ok === false) throw new Error(JSON.stringify(r)); pass++; console.log('✓', name, JSON.stringify(r)); } catch (e) { fail++; console.log('✗', name, e.message.slice(0, 700)); } };
  const setup = async (ctxOpts = {}, init) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA', acceptDownloads: true, ...ctxOpts });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push('EXC ' + (e.stack || e.message).slice(0, 400)));
    page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/fonts\.|net::ERR|Failed to load/.test(m.text())) errs.push(m.type() + ' ' + m.text().slice(0, 300)); });
    await page.goto('http://localhost:8765/index.html'); await page.waitForTimeout(1000);
    const ev = f => page.evaluate(f);
    await ev(`(async () => { const m = await import('/car-tech/js/scan/core.js'); await m.connectDemo(); })()`);
    for (let i = 0; i < 60; i++) { if (await ev(`import('/car-tech/js/scan/core.js').then(m => m.app.conn.ready && !m.app.busy)`)) break; await page.waitForTimeout(250); }
    return { ctx, page, ev };
  };
  const trips = ev => ev(`import('/car-tech/js/common/store.js').then(s => s.store.all('trips')).then(a => a.map(t => ({ id: t.id, name: t.name, test: t.test, partial: !!t.partial, samples: t.samples?.length || 0, raw: t.raw?.rows?.length || 0, cols: t.raw?.cols?.length || 0, last: t.events?.at(-1)?.text, verdict: !!t.verdict })))`);

  const { page, ev } = await setup();
  await T('live recording: leaving the page saves it (not lost)', async () => {
    await ev(`location.hash = '#/live'`); await page.waitForTimeout(1500);
    await page.click('#lRec'); await page.waitForTimeout(4500);
    const label = await ev(`document.querySelector('#lRec').textContent`);
    const hint = await ev(`document.querySelector('#lRecHint').textContent`);
    await ev(`location.hash = '#/dash'`); await page.waitForTimeout(1200);
    const t = (await trips(ev)).find(x => x.test === 'live');
    return { ok: /إيقاف التسجيل 00:0\d/.test(label) && /يُحفظ تلقائيًا/.test(hint) && t && !t.partial && t.raw > 5 && t.cols > 5 && /مغادرة/.test(t.last) && t.verdict, label, t };
  });
  await T('live recording: stop button saves + link to the report', async () => {
    await ev(`location.hash = '#/live'`); await page.waitForTimeout(1500);
    await page.click('#lRec'); await page.waitForTimeout(3500); await page.click('#lRec'); await page.waitForTimeout(800);
    const r = await ev(`({ label: document.querySelector('#lRec').textContent, link: document.querySelector('#lRecHint a')?.getAttribute('href'), toasts: [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent).slice(-2) })`);
    const n = (await trips(ev)).filter(x => x.test === 'live').length;
    return { ok: r.label.includes('● تسجيل') && r.link === '#/trip' && n === 2 && r.toasts.some(t => /حُفظ التسجيل/.test(t)), ...r, liveRecordings: n };
  });
  await T('live recording: screen lock / background saves a partial copy right away', async () => {
    await ev(`location.hash = '#/live'`); await page.waitForTimeout(1500);
    await page.click('#lRec'); await page.waitForTimeout(3000);
    await ev(`(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await page.waitForTimeout(800);
    const partial = (await trips(ev)).find(x => x.test === 'live' && x.partial);
    await ev(`(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await page.click('#lRec'); await page.waitForTimeout(800);
    const final = (await trips(ev)).filter(x => x.test === 'live');
    return { ok: !!partial && partial.raw > 0 && final.every(x => !x.partial) && final.length === 3, partialWhileHidden: partial, afterStop: final.length };
  });
  await T('trip recorder: leaving mid-trip keeps what was recorded', async () => {
    await ev(`location.hash = '#/trip'`); await page.waitForTimeout(1000);
    await page.click('#tFree'); await page.waitForTimeout(400); await page.click('#modal .btn.primary'); await page.waitForTimeout(6000);
    const hint = await ev(`document.querySelector('.view').textContent.includes('يُحفظ تلقائيًا كل 30 ثانية')`);
    await ev(`location.hash = '#/settings'`); await page.waitForTimeout(1000);
    const t = (await trips(ev)).find(x => x.name === 'مشوار حر');
    return { ok: hint && t && t.partial && t.samples >= 10 && /مغادرة/.test(t.last), hint, t };
  });
  await T('trips list: partial badge + CSV export (desktop download) with real data', async () => {
    await ev(`location.hash = '#/trip'`); await page.waitForTimeout(1200);
    const badge = await ev(`document.querySelector('.view').textContent.includes('غير مكتمل')`);
    const id = (await trips(ev)).find(x => x.test === 'live').id;
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click(`[data-csv="${id}"]`)]);
    const fs = require('fs'); const p = await dl.path(); const csv = fs.readFileSync(p, 'utf8');
    const lines = csv.trim().split('\n');
    return { ok: badge && /^live-.*\.csv$/.test(dl.suggestedFilename()) && lines.length > 5 && /دوران المكينة/.test(lines[0]) && /battery_V/.test(lines[0]), file: dl.suggestedFilename(), rows: lines.length - 1, header: lines[0].slice(0, 90) };
  });
  await T('trip report of a live recording opens (download on desktop)', async () => {
    const id = (await trips(ev)).find(x => x.test === 'live').id;
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click(`[data-share="${id}"]`)]);
    const html = require('fs').readFileSync(await dl.path(), 'utf8');
    return { ok: /تسجيل البيانات الحية/.test(html) && /<svg/.test(html), file: dl.suggestedFilename(), size: html.length };
  });

  // iPhone (WebKit in-app view like Bluefy): files must go through the share sheet
  const iosInit = () => { window.__shared = []; navigator.canShare = () => true; navigator.share = async d => { window.__shared.push(d.files.map(f => f.name + ':' + f.size)); }; };
  const ios = await setup({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' }, iosInit);
  await T('iPhone: live recording CSV + backup export use the share sheet (no silent failure)', async () => {
    await ios.ev(`location.hash = '#/live'`); await ios.page.waitForTimeout(1500);
    await ios.page.click('#lRec'); await ios.page.waitForTimeout(3000); await ios.page.click('#lRec'); await ios.page.waitForTimeout(800);
    await ios.ev(`location.hash = '#/trip'`); await ios.page.waitForTimeout(1200);
    const id = (await trips(ios.ev)).find(x => x.test === 'live').id;
    await ios.page.click(`[data-csv="${id}"]`); await ios.page.waitForTimeout(800);
    await ios.ev(`location.hash = '#/settings'`); await ios.page.waitForTimeout(800);
    await ios.page.click('#dExp'); await ios.page.waitForTimeout(1200);
    const shared = await ios.ev(`window.__shared`);
    const toasts = await ios.ev(`[...document.querySelectorAll('#toasts .toast')].map(t => t.textContent)`);
    return { ok: shared.length === 2 && /^live-.*\.csv:\d+/.test(shared[0][0]) && /^car-tech-backup-.*\.json:\d+/.test(shared[1][0]) && !toasts.some(t => /صُدّرت النسخة/.test(t)), shared, toasts: toasts.slice(-3) };
  });

  console.log('\nRESULT', pass, 'passed,', fail, 'failed');
  console.log('page errors:', errs.length ? errs : 'none');
  await browser.close(); process.exit(fail || errs.length ? 1 : 0);
})();
