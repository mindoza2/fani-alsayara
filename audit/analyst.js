// Fault analyst page: demo car → full scan → every item renders, every guided test walks to a
// verdict (answering with first option / typed values), car modifications change the ranking.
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
  await page.goto('http://localhost:8765/index.html', { waitUntil: 'load' }); await page.waitForTimeout(1000);
  where = 'demo';
  await page.evaluate(() => location.hash = '#/connect'); await page.waitForTimeout(700);
  await page.click('[data-act=demo]'); await page.waitForTimeout(6500);
  where = 'scan';
  await page.evaluate(() => location.hash = '#/scan'); await page.waitForTimeout(800);
  const startBtn = await page.$('#sGo') || await page.$('button.primary');
  if (startBtn) { await startBtn.click(); await page.waitForTimeout(16000); }
  where = 'analyst';
  await page.evaluate(() => location.hash = '#/diag'); await page.waitForTimeout(1500);
  const n = await page.$$eval('[id^=it]', x => x.length);
  console.log('items:', n, await page.$$eval('[id^=it] h2', h => h.map(x => x.textContent.slice(0, 50))));
  ok(n > 0, 'analysis items shown');
  // walk every guided test to its end
  for (let i = 0; i < n; i++) {
    where = 'run' + i;
    await page.evaluate(i => { location.hash = '#/diag'; }, i); await page.waitForTimeout(300);
    const btn = await page.$(`[data-run="${i}"]`); if (!btn) continue;
    await btn.click(); await page.waitForTimeout(200);
    let steps = 0, done = false;
    while (steps++ < 15) {
      const box = await page.$(`#run${i}`);
      const html = await box.innerHTML();
      if (/النتيجة|انتهى الفحص هنا/.test(html)) { done = true; break; }
      if (await box.$('[data-opt="0"]')) { await (await box.$('[data-opt="0"]')).click(); }
      else if (await box.$('[data-man="0"]')) { for (const inp of await box.$$('[data-man]')) await inp.fill(String(1 + steps)); await (await box.$('[data-judge]')).click(); }
      else if (await box.$('[data-judge]')) { await page.waitForTimeout(1500); await (await box.$('[data-judge]')).click(); await page.waitForTimeout(200); const h2 = await box.innerHTML(); if (/ما فيه قراءة بعد/.test(h2)) { errs.push({ where, text: 'NOTE live value missing; typed fallback not available' }); break; } }
      else if (await box.$('[data-auto]')) await (await box.$('[data-auto]')).click();
      else if (await box.$('[data-done]')) await (await box.$('[data-done]')).click();
      else { errs.push({ where, text: 'STUCK: ' + html.slice(0, 200) }); break; }
      await page.waitForTimeout(150);
    }
    const verdict = await page.$eval(`#run${i}`, b => b.textContent.replace(/\s+/g, ' ').slice(0, 140)).catch(() => '');
    console.log(`  run ${i}: ${done ? 'END' : 'NOT DONE'} after ${steps} → ${verdict}`);
    // back one step works
    const back = await page.$(`#run${i} [data-back]`); if (back) { await back.click(); await page.waitForTimeout(150); ok(!(await page.$eval(`#run${i}`, b => /النتيجة/.test(b.textContent))), 'back leaves the verdict'); }
  }
  await page.screenshot({ path: `shots/analyst-${process.env.VP || 'phone'}.png`, fullPage: true });
  // modifications: mark swap + no AFM + ABS kill and check the page shows them
  where = 'mods';
  await page.evaluate(() => location.hash = '#/connect'); await page.waitForTimeout(800);
  await page.check('#mSwap'); await page.check('#mTune'); await page.check('#mAbs'); await page.fill('#mNotes', 'LS3 6.2');
  await page.click('#vSave'); await page.waitForTimeout(600);
  await page.evaluate(() => location.hash = '#/diag'); await page.waitForTimeout(1200);
  const head = await page.textContent('#content');
  ok(/مكينة مركّبة/.test(head) && /قاطع ABS/.test(head), 'mods shown on the analyst');
  const persisted = await page.evaluate(() => location.hash = '#/connect').then(() => page.waitForTimeout(600)).then(() => page.$eval('#mSwap', x => x.checked));
  ok(persisted, 'mods saved with the car');
  where = 'code-link';
  const codes = await page.evaluate(() => [...document.querySelectorAll('.dtc-code')].map(x => x.textContent)).catch(() => []);
  await page.evaluate(() => location.hash = '#/codes'); await page.waitForTimeout(900);
  const link = await page.$('a[href^="#/diag?code="]'); ok(!!link, 'codes page links to the analyst');
  if (link) { await link.click(); await page.waitForTimeout(1200); ok(/محلّل الأعطال/.test(await page.textContent('#content')), 'analyst opens from a code'); }
  where = 'ai-ctx';
  const ctxText = await page.evaluate(async () => { const m = await import('./car-tech/js/ai/ai.js'); const c = await import('./car-tech/js/scan/core.js'); return m.buildContext(c.app); });
  ok(/تحليل المحلّل/.test(ctxText), 'AI context carries the analysis');
  console.log('AI context sample:\n' + ctxText.split('\n').slice(0, 12).join('\n'));
  console.log(errs.length ? JSON.stringify(errs, null, 1) : 'NO ERRORS');
  await browser.close();
})();
