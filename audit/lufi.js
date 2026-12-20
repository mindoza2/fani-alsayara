// Lufi INI files: imported from Settings (good files kept, a refused one named), then read live on a non-GM
// car (the demo Hyundai answers 22 1154 on its engine computer) and tagged as Lufi, estimated.
const { chromium } = require('playwright-core');
const { writeFileSync, mkdtempSync } = require('fs'); const { join } = require('path'); const os = require('os');
const ini = (hex, text) => Buffer.concat([Buffer.from(hex.replace(/ /g, ''), 'hex'), Buffer.from(`Explanation:\r\n${text}\r\n`)]);
const dir = mkdtempSync(join(os.tmpdir(), 'lufi-'));
writeFileSync(join(dir, 'OILT1.INI'), ini('dc 06 01 00 e0 07 00 08 f1 11 da 14 03 22 11 54 55 55 55 55 64 00 00 00 64 00 00 28 18 12 15 28 1d 26 28 28 28 06 01 00 04 01 00 00', 'Oil temperature'));
writeFileSync(join(dir, 'TORQUE6.INI'), ini('06 07 02 80 e0 07 04 08 f1 18 da 14 03 22 21 09 55 55 55 55 20 03 00 03 64 00 00 50 1d 18 1b 1a 1e 0e 28 28 28 08 01 00 04 02 00 00', 'Engine torque'));
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome') });
  const vp = process.env.VP === 'desktop' ? { width: 1366, height: 900 } : { width: 390, height: 844 };
  const page = await (await browser.newContext({ viewport: vp, locale: 'ar-SA' })).newPage();
  const errs = []; page.on('pageerror', e => errs.push('EXC ' + e.message.slice(0, 300)));
  await page.goto('http://localhost:8765/index.html#/settings'); await page.waitForTimeout(1000);
  await page.setInputFiles('#luImp', [join(dir, 'OILT1.INI'), join(dir, 'TORQUE6.INI')]); await page.waitForTimeout(600);
  const toast = await page.evaluate(() => document.body.innerText.match(/أُضيفت \d+ قراءة[^\n]*/)?.[0] || '');
  const listed = await page.evaluate(() => document.body.innerText.includes('Oil temperature (OILT1)') && document.body.innerText.includes('7E0 · 221154'));
  const live = await page.evaluate(async () => {
    const c = await import('./car-tech/js/scan/core.js'); const m = await import('./car-tech/js/makes/index.js');
    await c.connectDemo(); c.app.conn.transport.setCar('hyundai'); await c.readVinNow();
    const ex = m.enhancedFor(c.app.vehicle); if (!ex) return null;
    let out = []; for (let i = 0; i < 3 && !out.length; i++) out = await ex.readBatch(3);
    return out.map(o => ({ name: o.name, value: o.value, lufi: o.lufi, conf: o.conf }));
  });
  const T = [
    ['import keeps the good file and names the refused one', /أُضيفت 1 قراءة · رُفض 1: TORQUE6\.INI: صيغة/.test(toast), toast],
    ['imported reading listed with its address', listed],
    ['read live on a non-GM car, tagged Lufi + estimated', !!live?.length && live[0].lufi === true && live[0].conf === 'est' && live[0].value > -40 && live[0].value < 150, JSON.stringify(live)],
    ['no page errors', !errs.length, errs.join(' | ')],
  ];
  for (const [n, ok, d] of T) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${ok ? '' : ' — ' + (d || '')}`);
  await browser.close(); process.exit(T.every(t => t[1]) ? 0 : 1);
})();
