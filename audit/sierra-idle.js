// Sierra 2012 idle shake (real session 2026-12-07): the session report must show the idle oscillation,
// the periodic load every 15–17 s, and P3401 as "system absent in the swapped engine" (swap + tune).
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const vp = process.env.VP === 'desktop' ? { width: 1366, height: 900 } : { width: 390, height: 844 };
  const page = await (await browser.newContext({ viewport: vp, locale: 'ar-SA' })).newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('EXC ' + (e.stack || e.message).slice(0, 400)));
  await page.goto('http://localhost:8765/index.html'); await page.waitForTimeout(800);
  const html = await page.evaluate(async () => {
    const R = await import('./car-tech/js/reports/session-report.js');
    const { analyze } = await import('./car-tech/js/analysis/analyst.js');
    const t0 = Date.parse('2026-12-07T18:00:00Z'), T = s => t0 + s * 1000, series = {};
    const add = (pid, name, unit, fn) => { const pts = []; for (let s = 0; s <= 600; s += 1) pts.push([T(s), Math.round(fn(s) * 100) / 100]); series['7E8:' + pid] = { pid, ecu: '7E8', name, unit, pts, text: false }; };
    add(0x0c, 'دوران المكينة', 'rpm', s => 665 + 53 * Math.sin(s / 2));
    add(0x0d, 'السرعة', 'km/h', () => 0);
    add(0x05, 'حرارة سائل التبريد', '°C', () => 92);
    add(0x0e, 'تقديم الشرارة', '°', s => 18 + 8 * Math.sin(s / 2));
    add(0x10, 'تدفق الهواء', 'g/s', s => (s % 16 < 3 ? 9.8 : 7.4));
    add(0x04, 'الحِمل', '%', s => (s % 16 < 3 ? 31 : 23));
    add(0x0b, 'ضغط المنيفولد', 'kPa', s => (s % 16 < 3 ? 46 : 40));
    add(0x1f, 'زمن التشغيل', 's', s => 900 + s);
    const vehicle = { vin: '1GTN29E01CZ900001', make: 'GMC', group: 'GM', year: 2012, mods: { swap: true, tune: true, notes: 'LS3 6.2' } };
    const a = analyze({ vehicle, dtcs: [{ code: 'P3401', kind: 'stored', module: 'ECM' }], ecus: [] });
    const r = { t: T(0), tEnd: T(600), vehicle, series, volt: [], codes: { P3401: { code: 'P3401', text: '', first: T(0), last: T(600), kinds: ['stored'], modules: ['ECM'], present: true, gone: [] } }, scans: [], events: [],
      analysis: { mods: a.mods, items: a.items.map(it => ({ title: it.title, codes: it.codes, areas: it.areas, causes: it.causes.slice(0, 3) })) } };
    return R.sessionReportHtml(r);
  });
  const checks = [
    ['idle oscillation in the report', /الخمول يتذبذب/.test(html)], ['periodic load with its period', /حِمل دوري على الخمول كل 1[5-7]/.test(html)],
    ['P3401: system absent in the swapped engine', /مو موجود في المكينة المركّبة/.test(html)], ['engine ran before the first reading', /قبل أول قراءة/.test(html)],
  ];
  let fail = 0;
  for (const [n, ok] of checks) { console.log(`${ok ? '✓' : '✗'} ${n}`); if (!ok) fail++; }
  for (const e of errs) { console.log('✗ ' + e); fail++; }
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
