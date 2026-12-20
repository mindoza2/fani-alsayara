// Hyundai Elantra CN7 2022 on the demo adapter (shaped after the real reports of 2026-11-23):
// year 2022, maker computer names, IBU TPMS codes after "78", airbag codes after 1003, C1613 explained,
// AMS charging at 12.7V without a warning, and the analyst's TPMS / network-message templates.
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome'), args: ['--no-sandbox'] });
  const vp = process.env.VP === 'desktop' ? { width: 1366, height: 900 } : { width: 390, height: 844 };
  const page = await (await browser.newContext({ viewport: vp, locale: 'ar-SA' })).newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('EXC ' + (e.stack || e.message).slice(0, 400)));
  await page.goto('http://localhost:8765/index.html'); await page.waitForTimeout(800);
  const res = await page.evaluate(async () => {
    const c = await import('./car-tech/js/scan/core.js');
    const { chargeRange } = await import('./car-tech/js/protocol/obd.js');
    const { analyze, analysisCtx } = await import('./car-tech/js/analysis/analyst.js');
    const { describeDtc } = await import('./car-tech/js/analysis/dtcdb.js');
    await c.connectDemo();
    c.app.conn.transport.setCar('hyundai');
    await c.readVinNow();
    await c.moduleScan();
    const ecus = [...c.app.ecus.values()];
    const by = req => ecus.find(e => e.mod?.req === req);
    const a = analyze(analysisCtx(c.app));
    return {
      year: c.app.vehicle.year, make: c.app.vehicle.make,
      names: [0x7a0, 0x7d1, 0x7d2].map(r => by(r)?.name || null),
      ibu: (by(0x7a0)?.dtcs?.mfr || []).map(d => d.code), ibuErr: by(0x7a0)?.readError || null,
      srsRead: by(0x7d2) ? !by(0x7d2).readError : false,
      abs: (by(0x7d1)?.dtcs?.mfr || []).map(d => `${d.code}:${d.ftb}`),
      c1613: describeDtc('C1613').text,
      ams: chargeRange(c.app.vehicle).ok[0] <= 12.7,
      tpmsItem: !!a.items.find(i => /TPMS/.test(i.title)), canItem: !!a.items.find(i => i.codes.includes('C1613')),
      swapCause: a.items.some(i => i.causes.some(x => /سواب|تيون/.test(x.t + x.why))),
    };
  });
  const checks = [
    ['year 2022', res.year === 2022], ['make Hyundai', /Hyundai/.test(res.make || '')],
    ['IBU / ABS / SRS names', /IBU/.test(res.names[0] || '') && /ABS/.test(res.names[1] || '') && /SRS/.test(res.names[2] || '')],
    ['IBU TPMS codes read after 78', res.ibu.length === 6 && !res.ibuErr], ['airbag computer read after 1003', res.srsRead],
    ['ABS C1613 with FTB 08', res.abs.includes('C1613:8')], ['C1613 explained', /CAN/.test(res.c1613)], ['AMS 12.7V is normal', res.ams],
    ['analyst: TPMS template', res.tpmsItem], ['analyst: network-message template', res.canItem], ['no swap/tune cause on a stock car', !res.swapCause],
  ];
  let fail = 0;
  for (const [n, ok] of checks) { console.log(`${ok ? '✓' : '✗'} ${n}`); if (!ok) fail++; }
  for (const e of errs) { console.log('✗ ' + e); fail++; }
  if (fail) console.log(JSON.stringify(res));
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
