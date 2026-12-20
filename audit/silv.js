// A Silverado-like session (from the real report of 2026-11-22): idle only, codes cleared just
// before, a 13-minute gap (screen locked), the adapter's voltage frozen at 13.3V while the engine
// computer reads 12.3–12.8V, coolant stuck at 76–77°C after 20 minutes, a V6 whose computer also
// answers cylinder 7/8 readings, all-zero Mode 6 rows and a module named by its address.
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-SA' })).newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('EXC ' + (e.stack || e.message).slice(0, 400)));
  page.on('console', m => { if (m.type() === 'error' && !/fonts|net::ERR_|Failed to load/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await page.goto('http://localhost:8765/index.html'); await page.waitForTimeout(1000);
  const res = await page.evaluate(async () => {
    const R = await import('./car-tech/js/reports/session-report.js');
    const t0 = Date.parse('2026-11-22T09:46:51Z'), T = s => t0 + s * 1000;
    const series = {};
    const add = (ecu, pid, name, unit, fn, extra = {}) => {
      const pts = [];
      for (let s = 82; s <= 1290; s += 3) { if (s > 255 && s < 1065) continue; const v = fn(s); if (v != null) pts.push([T(s), Math.round(v * 1000) / 1000]); }
      series[`${ecu}:${pid}`] = { pid, ecu, name, unit, pts, text: false, ...extra };
    };
    const rt0 = 350 - 82;
    add('7E8', 0x0c, 'دوران المكينة', 'rpm', s => 600 + 40 * Math.sin(s / 7));
    add('7E8', 0x0d, 'السرعة', 'km/h', () => 0);
    add('7E8', 0x05, 'حرارة سائل التبريد', '°C', s => s < 255 ? 59 + (s - 82) * 0.04 : Math.min(77, 76 + (s - 1065) / 200));
    add('7E8', 0x1f, 'زمن التشغيل منذ التشغيل', 's', s => rt0 + s);
    add('7E8', 0x31, 'مسافة منذ مسح الأعطال', 'km', () => 0);
    add('7E8', 0x30, 'دورات تسخين منذ المسح', '', s => (s > 600 ? 1 : 0));
    add('7E8', 0x46, 'حرارة الجو', '°C', () => 32);
    add('7E8', 0x42, 'فولت الكمبيوتر', 'V', s => 12.6 + 0.2 * Math.sin(s / 11));
    add('7EA', 0x42, 'فولت الكمبيوتر', 'V', s => 12.4 + 0.2 * Math.sin(s / 13));
    add('7E8', '221154', 'حرارة زيت المكينة', '°C', s => (s < 255 ? 50 + (s - 82) * 0.05 : 77 + (s - 1065) / 300), { gm: true, conf: 'best' });
    add('7EA', '221940', 'حرارة زيت القير', '°C', s => (s < 255 ? 32 : 49), { gm: true, conf: 'best' });
    for (let c = 1; c <= 8; c++) add('7E8', '22' + (c <= 4 ? (0x1204 + c) : (0x11e5 + c)).toString(16).toUpperCase(), `احتراق ناقص الآن — سلندر ${c}`, 'عدّة', s => (c === 6 && s > 1100 && s < 1110 ? 2 : 0), { gm: true, conf: 'est' });
    const zero = (mid, tid) => ({ mid, tid, midName: 'اختبار', tidName: 'رقم ' + tid, value: 0, min: 0, max: 0, unit: '', known: true, pass: true, notRun: true });
    const mode06 = [{ ecu: '7E8', rows: [{ mid: 1, tid: 1, midName: 'مراقب حساس الأكسجين بنك1 حساس1', tidName: 'عتبة غني→فقير', value: 450, min: 450, max: 450, unit: 'mV', known: true, pass: true, notRun: false }, zero(0x21, 0xa0), zero(0x22, 0xa0), ...[1, 2, 3, 4, 5, 6].map(c => ({ mid: 0xa1 + c, tid: 0x0c, midName: 'احتراق ناقص — سلندر ' + c, tidName: 'العدد', value: 0, min: 0, max: 65535, unit: 'عدّة', known: true, pass: true, notRun: false }))] }];
    const mons = ['احتراق ناقص (Misfire)', 'نظام الوقود', 'المكوّنات الشاملة', 'الحفاز (Catalyst)', 'نظام البخار EVAP', 'حساسات الأكسجين', 'سخّان حساسات الأكسجين'].map((name, k) => ({ name, cont: k < 3, sup: true, ready: k < 3 }));
    const scan = { t: T(82), dtcs: [], ecus: [{ key: 'std:7E8', name: 'كمبيوتر المكينة (ECM)', addr: '0x7E0 → 0x7E8', status: 'ok' }, { key: 'std:7EA', name: 'كمبيوتر القير (TCM)', addr: '0x7E2 → 0x7EA', status: 'ok' }, { key: 'm:243', name: 'كمبيوتر على العنوان 0x243', addr: '0x243 → 0x643', status: 'partial' }], readiness: [{ ecu: '7E8', mil: false, dtcCount: 0, mons }], freeze: [], mode06, voltage: 13.3 };
    const volt = []; for (let s = 82; s <= 1290; s += 3) { if (s > 255 && s < 1065) continue; volt.push([T(s), 13.3, 'adapter']); }
    const r = {
      id: 'silv-test', t: t0, tEnd: T(1314), status: 'done', endedBy: 'فُصلت القطعة',
      vehicle: { vin: '1GCPCPEX1AZ122948', make: 'Chevrolet (شاحنة)', year: 2010, group: 'GM' },
      adapter: { name: 'KONNWEI KDIAG', version: 'v1.5', protocol: 'ISO 15765-4 CAN (11bit/500k)' },
      events: [{ t: t0, type: 'start', text: 'بدأ التسجيل تلقائيًا' }], series, volt, scans: [scan], final: scan, codes: {}, verdicts: [],
      logHead: [[T(1), '→ ATZ']], log: [[T(1290), '→ 0142040608']], logCount: 9473, logErr: { 'NO DATA (أثناء المسح)': 259 }, ops: 1, gaps: [],
      idents: [{ ecu: '0x243 → 0x643', name: 'كمبيوتر على العنوان 0x243', fields: [['رقم التتبع', '747958BMN910M0F']] }],
    };
    const html = R.sessionReportHtml(r);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const txt = doc.body.textContent;
    const kpi = k => [...doc.querySelectorAll('.kpi')].find(x => x.textContent.includes(k))?.querySelector('b')?.textContent;
    return {
      html, run: kpi('تشغيل المكينة'), idle: kpi('خمول'), gap: kpi('بدون قراءة'),
      findings: [...doc.querySelectorAll('h3')].filter(h => h.textContent === 'ما تقوله القراءات').map(h => [...h.nextElementSibling.querySelectorAll('li > b')].map(b => b.textContent))[0] || [],
      cyl7: /سلندر 7|سلندر 8/.test(txt), dupAddr: /0x243 0x243/.test(txt),
      gapRow: [...doc.querySelectorAll('td[colspan]')].map(td => td.textContent.trim()),
      voltHead: [...doc.querySelectorAll('th')].some(th => th.textContent === 'فولت الكمبيوتر'),
      stale133: [...doc.querySelectorAll('td.mono')].filter(td => td.textContent === '13.3').length,
      m6: [...doc.querySelectorAll('h3')].find(h => /Mode 6/.test(h.textContent))?.nextElementSibling?.firstElementChild?.textContent,
      charging: [...doc.querySelectorAll('h2')].find(h => h.textContent === 'البطارية والشحن')?.nextElementSibling?.textContent.slice(0, 400),
      engine: /LU3 4\.3L V6/.test(txt), tftWarn: /حرارة زيت القير — كمبيوتر القير: أغلب الوقت/.test(txt),
      voltFlag: /فولت كمبيوتر المكينة: \d+% /.test(txt),
    };
  });
  require('fs').writeFileSync(require('path').join(require('os').tmpdir(), 'silv-report.html'), res.html); delete res.html;
  console.log(JSON.stringify(res, null, 1));
  const ok = (c, m) => console.log(c ? '✓' : '✗', m);
  ok(/1[89] د|2[0-2] د/.test(res.run || ''), 'engine run time includes the gap (runtime counter): ' + res.run);
  ok(/13 د/.test(res.gap || ''), 'gap shown: ' + res.gap);
  ok(res.findings.some(f => /حرارة المكينة/.test(f)), 'thermostat finding');
  ok(res.findings.some(f => /ممسوحة/.test(f)), 'codes recently cleared finding');
  ok(res.findings.some(f => /فولت القطعة ثابت/.test(f)), 'frozen adapter voltage finding');
  ok(res.findings.some(f => /الشحن/.test(f)), 'charging from the engine computer');
  ok(res.findings.some(f => /القراءة وقفت/.test(f)), 'gap finding');
  ok(!res.cyl7, 'no cylinder 7/8 on a V6');
  ok(!res.dupAddr, 'module address not repeated');
  ok(res.gapRow.some(t => /ما فيه قراءة من/.test(t)), 'gap collapsed into one row');
  ok(res.voltHead && res.stale133 === 0, 'voltage column from the engine computer, no stale 13.3');
  ok(/ما اشتغل بعد/.test(res.m6 || ''), 'Mode 6 not-run rows counted apart: ' + res.m6);
  ok(res.engine, 'engine from the VIN');
  ok(!res.tftWarn && !res.voltFlag, 'no false near-limit flags');
  console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no page errors');
  await browser.close();
})();
