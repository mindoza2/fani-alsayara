// Opens the app in Chrome, imports every module and fails on any load error (the iPhone "white screen").
// Needs the local server on :8765.
import { chromium } from 'playwright-core';
import { readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const walk = d => readdirSync(join(root, d)).flatMap(f => { const x = `${d}/${f}`; return statSync(join(root, x)).isDirectory() ? walk(x) : [x]; });
const mods = walk('car-tech/js').filter(f => f.endsWith('.js'));
const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/fonts\.|favicon|net::ERR_/.test(m.text())) errs.push(m.text()); });
await page.goto('http://localhost:8765/index.html', { waitUntil: 'load' });
await page.waitForTimeout(1500);
const failed = await page.evaluate(async list => {
  const bad = [];
  for (const f of list) { try { await import('./' + f); } catch (e) { bad.push(f + ': ' + e.message); } }
  return bad;
}, mods);
const title = await page.title();
await browser.close();
const all = [...failed, ...errs];
console.log(`${mods.length} modules, page "${title}"`);
for (const e of all) console.log('✗', e);
process.exit(all.length ? 1 : 0);
