// Fixes 6 and 9: the analyst on a stock Hyundai and on the swapped Sierra.
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { analyze } = await import('../../car-tech/js/analysis/analyst.js');
const { setDtcMake } = await import('../../car-tech/js/analysis/dtcdb.js');
const { profileFor } = await import('../../car-tech/js/makes/index.js');

const hy = { make: 'Hyundai', group: 'Hyundai', year: 2022, mods: {} };
const d = (code, ftb, status) => ({ code, kind: 'stored', module: 'x', ftb, status });

test('stock Hyundai: TPMS and CAN-message templates, no swap/tune cause anywhere', () => {
  setDtcMake(profileFor(hy).codes);
  const a = analyze({ vehicle: hy, dtcs: [...['C1312', 'C1313', 'C1314', 'C1315', 'C1662', 'C1663'].map(c => d(c, 0, 8)), d('C1613', 8, 8)], ecus: [] });
  const tp = a.items.find(i => /TPMS/.test(i.title)), cm = a.items.find(i => i.codes.includes('C1613'));
  assert.ok(tp && tp.codes.length === 6, 'one TPMS item with the six codes');
  assert.ok(tp.evidence.some(e => /الأمامي الأيسر/.test(e)));
  assert.ok(cm && cm.evidence.some(e => /الشبكة/.test(e)), 'C1613 gets the network-message template with its fault type');
  for (const it of a.items) for (const c of it.causes) assert.doesNotMatch(`${c.t} ${c.why}`, /سواب|تيون/);
});

test('swapped Sierra: P3401 says the system is absent, not a broken wire', () => {
  setDtcMake({});
  const a = analyze({ vehicle: { make: 'GMC', group: 'GM', year: 2012, mods: { swap: true, tune: true, notes: 'LS3 6.2' } }, dtcs: [d('P3401')], ecus: [] });
  assert.match(a.items[0].top.t, /مو موجود في المكينة المركّبة/);
});

test('front cats deleted (owner build): P0430 ranks the delete first, not a weak converter', () => {
  const v = { make: 'GMC', group: 'GM', year: 2012, build: { mods: { swap: true, tune: true, afmOff: true, catOff: true }, notes: 'LS3 6.2' } };
  const a = analyze({ vehicle: v, dtcs: [d('P0430')], ecus: [] });
  const it = a.items.find(x => x.codes.includes('P0430'));
  assert.ok(it, 'P0430 analysed');
  assert.match(it.causes[0].t, /محذوفة/);
});
