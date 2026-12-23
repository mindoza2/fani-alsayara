// v23 audit, fault 37: readable and touchable on a phone. Measured again in a browser; these keep it from sliding back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const at = p => new URL('../../car-tech/' + p, import.meta.url), css = readFileSync(at('app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const v = Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map(m => [m[1], m[2]]));
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const hex = s => { s = s.trim(); if (/^var/.test(s)) return v[s.slice(6, -1)]; return s.length === 4 ? '#' + [...s.slice(1)].map(c => c + c).join('') : s; };
const rule = sel => css.match(new RegExp(`(?:^|[}\\n])\\s*${sel.replace(/[.:]/g, '\\$&')}\\{([^}]*)\\}`))[1];
const files = ['common/util.js', ...readdirSync(at('js/ui')).map(f => 'ui/' + f)].map(f => [f, readFileSync(at('js/' + f), 'utf8')]);

test('37. grey text and button text stand out from every surface they sit on', () => {
  for (const t of ['tx2', 'tx3']) for (const b of ['bg0', 'bg1', 'bg2', 'bg3']) assert.ok(contrast(v[t], v[b]) >= 4.5, `${t} on ${b}: ${contrast(v[t], v[b]).toFixed(2)}`);
  const bg = s => hex(rule(s).match(/background:([^;]+)/)[1]), ink = s => hex(rule(s).match(/(?:^|;)color:([^;]+)/)[1]);
  for (const k of ['danger', 'primary']) for (const s of [`.btn.${k}`, `.btn.${k}:hover`]) assert.ok(contrast(ink(`.btn.${k}`), bg(s)) >= 4.5, `${s}: ${contrast(ink(`.btn.${k}`), bg(s)).toFixed(2)}`);
});
test('37b. no text under 12px, and no field under 16px (the iPhone zooms the page into a smaller one)', () => {
  assert.deepEqual([...css.matchAll(/font-size:([\d.]+)px/g)].map(m => +m[1]).filter(x => x < 12), []);
  for (const [f, src] of files) for (const m of src.matchAll(/style="[^"]*font-size:([\d.]+)px/g)) assert.ok(+m[1] >= 12, `${f}: ${m[0]}`);
  assert.match(css, /(?:^|\n)input,select,textarea\{[^}]*font-size:16px/);
});
test('37c. on a touch screen everything to tap is 44px', () => {
  const i = css.indexOf('@media (max-width:760px),(pointer:coarse){'); assert.ok(i > 0); const box = css.slice(i, css.indexOf('\n}', i));
  for (const s of ['.btn.sm', '.icon-btn', '.gauge .rm', '.seg button', '.conn-chip', 'label.chk']) assert.match(box, new RegExp(s.replace(/\./g, '\\.') + '[^{}]*\\{[^}]*(min-height|height):44px'), s);
});
test('37d. every field has a name a screen reader can say', () => {
  const bad = [];
  for (const [f, src] of files) for (const m of src.matchAll(/<(?:input|select|textarea)\b(?:\$\{[^}]*\}|[^>])*>/g)) {
    const tag = m[0]; if (/type="(file|hidden)"/.test(tag) || /aria-label="/.test(tag)) continue;
    const before = src.slice(0, m.index), inLabel = before.lastIndexOf('<label') > before.lastIndexOf('</label>'), id = tag.match(/ id="([^"]+)"/)?.[1];
    if (!inLabel && !(id && src.includes(`for="${id}"`))) bad.push(`${f}: ${id || tag.slice(0, 60)}`);
  }
  assert.deepEqual(bad, []);
});
