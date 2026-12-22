// Targeted regression scenarios for the bugs found in the audit (demo adapter, real browser).
const { chromium } = require('playwright-core');
const VP = process.env.VP === 'desktop' ? { width: 1366, height: 900 } : { width: 390, height: 844 };
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: VP, locale: 'ar-SA' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('EXC ' + (e.stack || e.message).slice(0, 500)));
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.|net::ERR|Failed to load/.test(m.text())) errs.push('CON ' + m.text().slice(0, 300)); });
  page.on('dialog', d => { errs.push('DIALOG ' + d.message()); d.dismiss().catch(() => {}); });
  await page.goto('http://localhost:8765/index.html'); await page.waitForTimeout(1500);
  const res = {}; let pass = 0, fail = 0;
  const T = async (name, fn) => {
    try { const r = await fn(); if (r && r.ok === false) throw new Error(JSON.stringify(r)); res[name] = r; pass++; console.log('✓', name, JSON.stringify(r)); }
    catch (e) { res[name] = 'FAIL ' + e.message; fail++; console.log('✗', name, e.message.slice(0, 600)); }
  };
  const ev = fn => page.evaluate(fn);
  const go = async h => { await ev(`location.hash='#/${h}'`); await page.waitForTimeout(500); };
  const idle = async (ms = 120000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const b = await ev(`import('/car-tech/js/scan/core.js').then(m => !!m.app.busy)`); if (!b) return Date.now() - t0; await page.waitForTimeout(250); } throw new Error('still busy after ' + ms); };
  const C = `const m = { ...(await import('/car-tech/js/scan/core.js')), ...(await import('/car-tech/js/live/poll.js')), ...(await import('/car-tech/js/vehicle/vehicle.js')) }; const app = m.app;`;
  const toasts = () => ev(`[...document.querySelectorAll('#toasts .toast')].map(t => t.textContent)`);

  await T('demo connect + discovery', async () => {
    await go('connect'); await page.click('[data-act=demo]');
    for (let i = 0; i < 100; i++) { const ok = await ev(`import('/car-tech/js/scan/core.js').then(m => m.app.conn.ready && !m.app.busy && m.app.pidSupport.size > 0)`); if (ok) break; await page.waitForTimeout(300); }
    const r = await ev(`(async () => { ${C} return { ready: app.conn.ready, ecus: [...app.ecus.keys()], vin: app.vehicle.vin, pids: app.pidSupport.size }; })()`);
    return { ok: r.ready && r.ecus.length >= 2 && !!r.vin, ...r };
  });

  await T('full scan: old results hidden while scanning, fresh after', async () => {
    await go('scan'); await page.click('#sGo'); await page.waitForTimeout(700);
    const during = await ev(`({ box: !!document.querySelector('.view .busy-box'), results: document.querySelectorAll('.view details.acc').length, btnDisabled: document.querySelector('#sGo').disabled, bar: !document.getElementById('busyBar').classList.contains('hidden') })`);
    await idle();
    const after = await ev(`(async () => { ${C} const f = app.freeze.get('7E8'); return { dtcs: app.allDtcs().map(d => d.code + ':' + d.kind), ecus: [...app.ecus.keys()], ffDtc: f?.dtc, ffPids: (f?.items || []).map(i => i.pid.toString(16)), results: document.querySelectorAll('.view details.acc').length }; })()`);
    const okFF = after.ffDtc === 'P0171' && !after.ffPids.includes('20') && !after.ffPids.includes('40') && ['2f', '33', '42'].every(p => after.ffPids.includes(p));
    return { ok: during.box && during.results === 0 && during.btnDisabled && during.bar && okFF && after.results > 0, during, after };
  });

  await T('second scan reflects the car now (no stale codes/modules)', async () => {
    await ev(`(async () => { ${C} const t = app.conn.transport; t.dtc.stored = ['P0420']; t.dtc.pending = []; t.modDtc[0x643] = []; t.modDtc[0x647] = []; })()`);
    await page.click('#sGo'); await page.waitForTimeout(400); await idle();
    const r = await ev(`(async () => { ${C} return { dtcs: app.allDtcs().map(d => d.code + ':' + d.kind), ghosts: [...app.ecus.keys()].filter(k => k.startsWith('ghost')), ff: app.freeze.get('7E8')?.dtc }; })()`);
    const want = ['P0420:stored', 'P0171:perm'];
    return { ok: r.dtcs.length === 2 && want.every(w => r.dtcs.includes(w)) && !r.ghosts.length && r.ff === 'P0420', ...r };
  });

  await T('scan → leave page → result never overwrites the new page', async () => {
    await go('scan'); await page.click('#sGo'); await page.waitForTimeout(300);
    await go('settings'); await idle();
    await page.waitForTimeout(300);
    const r = await ev(`({ title: document.getElementById('pageTitle').textContent, settings: document.querySelector('#content').textContent.includes('مفتاح Claude API'), scanResults: document.querySelector('#content').textContent.includes('النتائج لكل كمبيوتر'), views: document.querySelectorAll('#content > .view').length })`);
    return { ok: r.settings && !r.scanResults && r.views === 1, ...r };
  });

  await T('progress survives leaving and returning to the scan page', async () => {
    await go('scan'); await page.click('#sGo'); await page.waitForTimeout(600);
    await go('dash'); await page.waitForTimeout(900); await go('scan'); await page.waitForTimeout(600);
    const r = await ev(`({ box: !!document.querySelector('.view .busy-box'), width: document.querySelector('.view .busy-box .progress>i')?.style.width, disabled: document.querySelector('#sGo').disabled })`);
    await idle();
    return { ok: r.box && r.disabled && parseInt(r.width) > 0, ...r };
  });

  await T('two operations at once are refused (no interleaving)', async () => {
    const r = await ev(`(async () => { ${C} const a = m.moduleScan(true); let second = null; try { await m.fullScan({}); second = 'started!'; } catch (e) { second = e.message; } let third = null; try { await m.readStdCodes(); third = 'started!'; } catch (e) { third = e.message; } await a.catch(e => e); return { second, third }; })()`);
    return { ok: /انتظر حتى ينتهي/.test(r.second) && /انتظر حتى ينتهي/.test(r.third), ...r };
  });

  await T('live polling pauses during an operation', async () => {
    await go('live'); await page.waitForTimeout(2500);
    const r = await ev(`(async () => {
      ${C} const elm = app.conn.elm; const seen = []; const orig = elm._log.bind(elm);
      // count only what is sent after the operation's own first request (the live poll already in
      // flight is allowed to finish first — that is the design)
      let started = false;
      elm._log = (d, s) => { if (app.busy && d === '→') { if (s === '0100') started = true; if (started) seen.push(s); } orig(d, s); };
      const p = m.moduleScan(false); await p; elm._log = orig;
      const sent = seen.filter(c => c.startsWith('01'));
      const live = sent.filter(c => c.length > 4 || (parseInt(c.slice(2), 16) % 0x20 !== 0));
      return { sentOBD: sent.length, livePidRequestsDuringScan: live.length, sample: live.slice(0, 5) };
    })()`);
    await page.waitForTimeout(2500);
    const after = await ev(`(async () => { ${C} const t = Math.max(...[...app.live.values()].map(v => v.t)); return { freshMs: Date.now() - t, running: m.liveRunning() }; })()`);
    return { ok: r.sentOBD > 0 && r.livePidRequestsDuringScan === 0 && after.running && after.freshMs < 2500, ...r, after };
  });

  await T('live loop survives an auto-reconnect', async () => {
    await go('live'); await page.waitForTimeout(1500);
    await ev(`(async () => { ${C} app.conn._lost(); })()`);
    await page.waitForTimeout(1200);
    const mid = await ev(`(async () => { ${C} return app.conn.state; })()`);
    await page.waitForTimeout(5000);
    const r = await ev(`(async () => { ${C} const t = Math.max(...[...app.live.values()].map(v => v.t)); return { state: app.conn.state, running: m.liveRunning(), freshMs: Date.now() - t, gauge: document.querySelector('#lG .g-val')?.textContent }; })()`);
    return { ok: r.state === 'on' && r.running && r.freshMs < 2500 && r.gauge !== '--', mid, ...r };
  });

  await T('leaving the live page stops polling', async () => {
    await go('live'); await page.waitForTimeout(1200);
    await ev(`import('/car-tech/js/live/poll.js').then(l => { window.pageLoop = l.liveToken(); return !!window.pageLoop; })`);
    await go('settings'); await page.waitForTimeout(1200);
    // the page's own loop ends; only the session recorder may go on reading, with a loop of its own
    const r = await ev(`(async () => { const l = await import('/car-tech/js/live/poll.js'), s = await import('/car-tech/js/live/session.js'); return { had: !!window.pageLoop, pageStopped: !!window.pageLoop?.stop, other: l.liveToken() !== window.pageLoop, running: l.liveRunning(), recording: !!s.session.rec }; })()`);
    return { ok: r.had && r.pageStopped && r.other && (!r.running || r.recording), ...r };
  });

  await T('live page opened before connecting starts after connecting, and stops on leave', async () => {
    await ev(`(async () => { ${C} await m.disconnect(); })()`); await page.waitForTimeout(500);
    await go('live'); await page.waitForTimeout(500);
    const before = await ev(`document.querySelector('#content').textContent.includes('اتصل بالسيارة أولًا')`);
    await ev(`(async () => { ${C} await m.connectDemo(); })()`); await idle(); await page.waitForTimeout(3500);
    const on = await ev(`(async () => { ${C} return { running: m.liveRunning(), gauges: document.querySelectorAll('#lG .gauge').length, val: document.querySelector('#lG .g-val')?.textContent }; })()`);
    await go('settings'); await page.waitForTimeout(1200);
    const off = await ev(`(async () => { ${C} return m.liveRunning(); })()`);
    return { ok: before && on.running && on.gauges > 0 && on.val !== '--' && !off, before, on, stoppedAfterLeave: !off };
  });

  await T('terminal: adapter setting change is restored before the next request', async () => {
    await go('connect'); await page.fill('#term', 'ATH0'); await page.press('#term', 'Enter'); await page.waitForTimeout(800);
    const dirty = await ev(`(async () => { ${C} return app.conn.elm.dirty; })()`);
    await go('live'); await page.waitForTimeout(3500);
    const r = await ev(`(async () => { ${C} return { dirty: app.conn.elm.dirty, rpm: app.liveValues()[0x0c] ?? null }; })()`);
    return { ok: dirty === true && r.dirty === false && r.rpm != null, dirtyAfterATH0: dirty, ...r };
  });

  await T('terminal: dangerous commands ask, forbidden ones are refused', async () => {
    await go('connect');
    await page.fill('#term', '04'); await page.press('#term', 'Enter'); await page.waitForTimeout(500);
    const modalOpen = await ev(`!document.getElementById('modalBackdrop').classList.contains('hidden') && !!document.querySelector('#modal #cfType')`);
    await page.click('#modal .btn.ghost'); await page.waitForTimeout(300);
    const sentBefore = await ev(`(async () => { ${C} return app.conn.elm.log.filter(l => l === '→ 04').length; })()`);
    await page.fill('#term', 'ATMA'); await page.press('#term', 'Enter'); await page.waitForTimeout(300);
    await page.fill('#term', '3101E201'); await page.press('#term', 'Enter'); await page.waitForTimeout(300);
    await page.fill('#term', '1002'); await page.press('#term', 'Enter'); await page.waitForTimeout(300);
    const log = await ev(`(async () => { ${C} return app.conn.elm.log.slice(-30); })()`);
    const leaked = log.filter(l => /^→ (ATMA|3101E201|1002)$/.test(l));
    return { ok: modalOpen && sentBefore === 0 && !leaked.length, modalOpen, clearSentAfterCancel: sentBefore, leaked };
  });

  await T('clear (verified): freeze frame + readiness re-read; FF shows "none"', async () => {
    await ev(`(async () => { ${C} await m.fullScan({ modules: false }); })()`); await idle();
    const r = await ev(`(async () => { ${C} const std = [...app.ecus.values()].find(e => e.std); const out = await m.clearVerified([std]); const f = app.freeze.get('7E8'); return { res: out, ff: f, stored: app.allDtcs().filter(d => d.kind === 'stored').map(d => d.code), mil: app.readinessAll()?.mil }; })()`);
    return { ok: r.res[0]?.ok && r.ff?.none === true && r.stored.length === 0 && r.mil === false, ...r };
  });

  await T('readiness: one combined verdict + per-computer details', async () => {
    await go('ready'); await page.click('#rRead'); await idle(); await page.waitForTimeout(400);
    const r = await ev(`({ kpis: [...document.querySelectorAll('.view .kpi .v')].map(x => x.textContent.trim()), perEcu: document.querySelectorAll('.view details.acc').length })`);
    return { ok: r.kpis.length >= 3 && r.perEcu >= 2, ...r };
  });

  await T('different VIN → previous car details do not carry over', async () => {
    const r = await ev(`(async () => { ${C} app.vehicle = { vin: '1GCRCSE00AZ000001', model: 'سييرا', engine: 'LS 6.2', displacement: 6.2 }; await m.readVinNow(); return { vin: app.vehicle.vin, model: app.vehicle.model ?? null, engine: app.vehicle.engine ?? null, disp: m.vehDisplacement() }; })()`);
    return { ok: r.vin && r.vin !== '1GCRCSE00AZ000001' && !r.model && !r.engine && r.disp == null, ...r };
  });

  await T('guided-diagnosis 12 s live sample never stops another page\'s polling', async () => {
    await go('diag'); await page.waitForTimeout(400);
    const has = await ev(`!!document.querySelector('#gLive')`);
    if (has) await page.click('#gLive');
    await page.waitForTimeout(300); await go('live'); await page.waitForTimeout(13500);
    const r = await ev(`(async () => { ${C} const t = Math.max(...[...app.live.values()].map(v => v.t)); return { running: m.liveRunning(), freshMs: Date.now() - t, title: document.getElementById('pageTitle').textContent }; })()`);
    return { ok: has && r.running && r.freshMs < 2500, clicked: has, ...r };
  });

  await T('storage that never answers does not block the scan', async () => {
    const r = await ev(`(async () => { ${C} const st = await import('/car-tech/js/common/store.js'); const orig = st.store.put; st.store.put = () => new Promise(() => {}); const t0 = Date.now(); let ok = false, err = null; try { await m.fullScan({ modules: false }); ok = true; } catch (e) { err = e.message; } st.store.put = orig; return { ok, err, ms: Date.now() - t0, busy: !!app.busy, last: !!app.lastScan }; })()`);
    const t = await toasts();
    return { ok: r.ok && !r.busy && r.last && t.some(x => /تعذّر حفظه/.test(x)), ...r };
  });

  await T('scan cancel keeps the previous result', async () => {
    const r = await ev(`(async () => { ${C} const before = app.allDtcs().map(d => d.code).join(','); const p = m.fullScan({ modules: true, fullRange: true }); await new Promise(r => setTimeout(r, 2500)); app.busy?.cancel(); let err = null; try { await p; } catch (e) { err = e.message; } return { err, before, after: app.allDtcs().map(d => d.code).join(','), busy: !!app.busy }; })()`);
    return { ok: /أُلغيت/.test(r.err || '') && r.before === r.after && !r.busy, ...r };
  });

  await T('new connection during a running scan: nothing of the old scan lands in the new session', async () => {
    const r = await ev(`(async () => { ${C}
      app.conn.transport.dtc.stored = ['P0442']; // old session's car state
      const p = m.fullScan({ modules: true, fullRange: true }); p.catch(() => {});
      await new Promise(r => setTimeout(r, 2000));
      await m.connectDemo(); // fresh demo car: P0171/P0174 stored, P0300 pending
      let err = null; try { await p; } catch (e) { err = e.message; }
      while (app.busy) await new Promise(r => setTimeout(r, 200));
      return { oldScanError: err, codesNow: app.allDtcs().map(d => d.code), ecus: [...app.ecus.keys()], lastScan: app.lastScan };
    })()`);
    return { ok: !r.codesNow.includes('P0442') && r.lastScan === null && r.ecus.every(k => k.startsWith('std:')), ...r };
  });

  await T('stalled operation is released by the watchdog (45 s without adapter activity)', async () => {
    const r = await ev(`(async () => { ${C} const p = m.exclusive('اختبار تعليق', () => new Promise(() => {})); p.catch(() => {}); const t0 = Date.now(); while (app.busy && Date.now() - t0 < 60000) await new Promise(r => setTimeout(r, 1000)); return { released: !app.busy, sec: Math.round((Date.now() - t0) / 1000) }; })()`);
    return { ok: r.released && r.sec <= 52, ...r };
  });

  console.log('\nRESULT', pass, 'passed,', fail, 'failed');
  console.log('page errors:', errs.length ? errs : 'none');
  await browser.close();
  process.exit(fail || errs.length ? 1 : 0);
})();
