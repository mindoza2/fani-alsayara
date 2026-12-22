// The code screens on the owner's truck: codes normal on it and codes from the past are not new faults.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const V = await import('../../car-tech/js/ui/views-core.js');
const { app } = await import('../../car-tech/js/scan/core.js');
const { analyze } = await import('../../car-tech/js/analysis/analyst.js');
const { dtcSeverity } = await import('../../car-tech/js/analysis/dtcdb.js');

const truck = { make: 'GMC', group: 'GM', year: 2012, build: { mods: { swap: true, tune: true, afmOff: true, catOff: true }, notes: 'LS3 6.2' } };
const U0121 = { code: 'U0121', kind: 'history', sub: '71', status: 0x28, active: false };
const ecm = { key: 'std:7E8', name: 'ECM', status: 'fault', dtcs: { stored: [], pending: [], perm: ['P0430', 'P3401'] } };
const tccm = { key: 'm:1', name: 'TCCM', status: 'fault', dtcs: { mfr: [U0121] } };
const bad = { key: 'm:2', name: 'X', status: 'fault', dtcs: { stored: ['P0300'], perm: ['P0300'] } };

test('a computer is a fault only for a current code; known ones are normal, past ones neutral', () => {
  const st = e => { const s = V.ecuState(truck, e); return [s.st, s.label]; };
  assert.deepEqual(st(ecm), ['ok', 'كودين معروفة وطبيعية']);
  assert.deepEqual(st(tccm), ['past', 'كود سابق واحد']);
  assert.deepEqual(st(bad), ['fault', 'عطل واحد']);
  assert.deepEqual(st({ ...ecm, readError: 'x' }), ['partial', 'أعطاله مو كلها مقروءة'], 'an incomplete list is never shown as normal');
  assert.equal(st({ status: 'partial', readError: 'x' })[0], 'partial');
  assert.equal(st({ status: 'ok', dtcs: {} })[0], 'ok');
  app.vehicle = truck;
  assert.deepEqual([V.nodeOf(ecm).status, V.nodeOf(tccm).status], ['ok', 'past']);
});
test('the end-of-scan line warns only for a current fault and never hides unread computers', () => {
  const all = es => es.flatMap(V.codesOf);
  let s = V.scanSummary(truck, [ecm, tccm], all([ecm, tccm]));
  assert.deepEqual([s.kind, s.text], ['ok', 'ما ظهر عطل جديد · كود سابق واحد · كودين معروفة وطبيعية']);
  s = V.scanSummary(truck, [ecm, bad], all([ecm, bad]));
  assert.equal(s.kind, 'warn'); assert.match(s.text, /^عطل واحد · /);
  assert.match(V.scanSummary(truck, [{ ...ecm, readError: 'x' }], all([ecm])).text, /كمبيوتر واحد أعطاله غير مقروءة/);
});
test('after clearing, a known code that returns is not a fault and is not hidden', () => {
  assert.equal(V.afterClear(truck, [{ code: 'P0430', kind: 'stored' }]).kind, 'ok');
  assert.match(V.afterClear(truck, [{ code: 'P0430', kind: 'stored' }]).text, /P0430.*معروف/);
  assert.equal(V.afterClear(truck, [{ code: 'P0300', kind: 'stored' }]).kind, 'warn');
  assert.match(V.afterClear(truck, []).text, /لا أكواد مخزّنة/);
});
test('a past lost-communication code is calm, a current one stays high', () => {
  assert.equal(dtcSeverity('U0121', 'stored'), 'high'); assert.equal(dtcSeverity('U0121', 'history'), 'watch');
  assert.equal(dtcSeverity('P0430', 'history'), 'low');
  app.vehicle = truck;
  const past = V.dtcRow('U0121', 'history'), now = V.dtcRow('U0121', 'stored');
  assert.match(past, /سابق، مو حاصل الحين/); assert.match(past, /إذا رجع/);
  assert.doesNotMatch(past, /أولوية عالية|badge err|مخزّن/);
  assert.match(now, /أولوية عالية/);
});
test('permanent-only is said once, and never as "repaired" for a known code', () => {
  const ev = (vehicle, code) => analyze({ vehicle, dtcs: [{ code, kind: 'perm' }], ecus: [] }).items[0].evidence.join('\n');
  for (const c of ['P0430', 'P3401']) assert.doesNotMatch(ev(truck, c), /«دائم»|انصلح|ليس بالضرورة/);
  assert.equal(ev({ make: 'Hyundai', group: 'Hyundai' }, 'P0430').match(/«دائم»/g).length, 1);
});
test('a self-test whose answer never came: shown as unread, ignored as evidence', () => {
  const row = { mid: 0x22, tid: null, midName: 'الدبة بنك 2', tidName: '', noAnswer: true };
  const h = V.m6RowHtml(row);
  assert.match(h, /ما انقرأ/); assert.match(h, /أعد القراءة/); assert.doesNotMatch(h, /NaN|undefined|null|راسب|ناجح/);
  const a = analyze({ vehicle: truck, dtcs: [{ code: 'P0430', kind: 'perm' }], ecus: [], mode06: [row] });
  assert.doesNotMatch(a.items[0].evidence.join(), /Mode 6/);
});
test('long badges wrap inside the card; short ones in tables and the menu stay on one line', () => {
  const css = readFileSync(new URL('../../car-tech/app.css', import.meta.url), 'utf8'), rule = css.match(/^\.badge\{.*\}$/m)[0];
  assert.match(rule, /max-width:100%/); assert.match(rule, /flex-shrink:0/); assert.doesNotMatch(rule, /nowrap/);
  assert.match(css, /\.tbl \.badge[^{]*\{white-space:nowrap\}/);
});
