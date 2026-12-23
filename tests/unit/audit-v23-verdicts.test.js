// Verdicts of the v23 audit: what the guided tests, the session findings and the fault trees say. Each test failed on v23.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/fakes.js';
const { TESTS, freeVerdict, trendOf } = await import('../../car-tech/js/ui/views-live.js');
const { trimText } = await import('../../car-tech/js/analysis/diag.js');
const { computeStats, liveFindings } = await import('../../car-tech/js/analysis/session-findings.js');
const { analyze } = await import('../../car-tech/js/analysis/analyst.js');
const { modsOf } = await import('../../car-tech/js/vehicle/mods.js');
const { app } = await import('../../car-tech/js/scan/core.js');
const truck = { make: 'GMC', group: 'GM', year: 2012 }, toy = { make: 'Toyota', year: 2012 }, hy = { make: 'Hyundai', year: 2022 };
const text = v => v.lines.join(' | ');
const many = (o, n = 60) => Array.from({ length: n }, (_, i) => ({ t: i * 1000, rpm: 1800, speed: 60, load: 40, ect: 90, volt: 14.2, stft1: 0, ltft1: 0, stft2: 0, ltft2: 0.5, ...(typeof o === 'function' ? o(i) : o) }));
// ten minutes at a warm idle
const session = (vehicle, volt, extra = () => ({})) => {
  const t = Date.now() - 600000, S = (pid, f, o = {}) => ({ ecu: '7E8', pid, name: 'x', unit: '', pts: Array.from({ length: 600 }, (_, i) => [t + i * 1000, typeof f === 'function' ? f(i) : f]), ...o });
  return { id: 'x', t, tEnd: t + 600000, vehicle, series: { a: S(0x0c, 700), b: S(0x0d, 0), c: S(0x05, 90), d: S(0x42, volt), ...extra(S) }, volt: Array.from({ length: 600 }, (_, i) => [t + i * 1000, volt + (i % 2) * 0.1, 'adapter']), events: [] };
};
const found = (r, re) => liveFindings(r, computeStats(r)).filter(x => re.test(x.t + x.d));

test('10. guided charging test: nothing read is not «good», and too much under load is not either', () => {
  app.vehicle = toy;
  assert.equal(TESTS.charge.verdict({ vehicle: toy }).ok, false); assert.equal(TESTS.charge.verdict({ vehicle: truck }).ok, false);
  assert.equal(TESTS.charge.verdict({ vehicle: toy, rest: 12.7 }).ok, false, 'charging was never measured');
  assert.equal(TESTS.charge.verdict({ vehicle: toy, rest: 12.7, idle: 14.2, rpm2000: 14.3, load: 16.4 }).ok, false);
  assert.equal(TESTS.charge.verdict({ vehicle: toy, rest: 12.7, idle: 14.2, rpm2000: 14.3, load: 13.9 }).ok, true);
});
test('10b. guided cranking test: a voltage that never dropped was not measured while cranking', () => {
  const v = TESTS.crank.verdict({ min: 12.5, before: 12.5, after: 12.5 }); assert.equal(v.ok, false); assert.match(text(v), /ما نزل/); assert.doesNotMatch(text(v), /ضمن الطبيعي/);
  assert.equal(TESTS.crank.verdict({ min: 10.6, before: 12.5, after: 14.1 }).ok, true); assert.equal(TESTS.crank.verdict({ min: 8.9, before: 12.5, after: 14.1 }).ok, false);
});
test('10c. guided mixture test judges both banks, and names rich as rich', () => {
  const two = (i1, c1, i2, c2) => many(i => ({ rpm: i < 30 ? 700 : 2500, ltft1: i < 30 ? i1 : c1, ltft2: i < 30 ? i2 : c2 }));
  const b2 = TESTS.trims.verdict({ samples: two(2, 2, 25, 25) }); assert.equal(b2.ok, false); assert.match(text(b2), /البنك 2 خلطته فقيرة/); assert.doesNotMatch(text(b2), /ضمن الطبيعي/);
  const rich = TESTS.trims.verdict({ samples: two(-20, -20, 1, 1) }); assert.equal(rich.ok, false); assert.match(text(rich), /البنك 1 خلطته غنية/); assert.doesNotMatch(text(rich), /تسريب/);
  const vac = TESTS.trims.verdict({ samples: two(3, 3, 18, 4) }); assert.match(text(vac), /البنك 2.*تسريب هواء/);
  assert.equal(TESTS.trims.verdict({ samples: two(3, 2, 4, 1) }).ok, true);
});
test('10d. guided O2 test: no sensors read, or a rear sensor that copies the front, is not «good»', () => {
  app.vehicle = toy;
  assert.equal(TESTS.o2.verdict({ samples: many({ o2: {} }, 30) }).ok, false);
  const good = i => ({ o2: { 0x14: i % 2 ? 0.8 : 0.1, 0x15: 0.65 } }), copy = i => ({ o2: { 0x14: i % 2 ? 0.8 : 0.1, 0x15: i % 2 ? 0.8 : 0.1 } });
  const at4 = f => Array.from({ length: 60 }, (_, i) => ({ t: i * 300, ...f(i) }));
  assert.equal(TESTS.o2.verdict({ samples: at4(good) }).ok, true); assert.equal(TESTS.o2.verdict({ samples: at4(copy) }).ok, false);
  assert.equal(TESTS.o2.verdict({ samples: at4(i => ({ o2: { 0x15: 0.65 } })) }).ok, false, 'the front sensor was not read');
  app.vehicle = { ...truck, mods: { catOff: true } }; const off = TESTS.o2.verdict({ samples: at4(copy) }); assert.equal(off.ok, true); assert.match(text(off), /محذوفة/);
});
test('10e. road test and free trip: bank 2 and the voltage count', () => {
  app.vehicle = toy;
  for (const [n, f] of [['road', TESTS.road.verdict], ['free', freeVerdict]]) {
    const v = o => f({ samples: many({ load: 70, ...o }) });
    assert.equal(v({}).ok, true, n); assert.equal(v({ ltft2: 25 }).ok, false, n + ' bank 2'); assert.equal(v({ volt: 16.5 }).ok, false, n + ' high'); assert.equal(v({ volt: 11.5 }).ok, false, n + ' low'); assert.equal(v({ ect: 118 }).ok, false, n + ' hot');
  }
  assert.equal(freeVerdict({ samples: many({ ect: 125 }, 4) }).ok, false); assert.match(text(freeVerdict({ samples: many({}, 4) })), /ما يكفي/);
  app.vehicle = truck; assert.equal(freeVerdict({ samples: many({ volt: 12.8 }) }).ok, true, 'low on purpose with regulated charging');
});
test('4. low oil pressure while the engine runs is a finding', () => {
  const oil = v => found(session(truck, 14, S => ({ o: S('221470', v, { gm: true, name: 'ضغط الزيت', unit: 'kPa' }) })), /ضغط الزيت/);
  assert.equal(oil(35)[0]?.kind, 'bad'); assert.equal(oil(0)[0]?.kind, 'bad'); assert.equal(oil(80)[0]?.kind, 'warn'); assert.deepEqual(oil(260), []);
  assert.deepEqual(oil(i => i === 300 ? 0 : 260), [], 'one stray reading is not a finding'); assert.match(oil(35)[0].d, /ساعة/);
  const off = session(truck, 12.5, S => ({ a: S(0x0c, 0), o: S('221470', 0, { gm: true, name: 'ضغط الزيت', unit: 'kPa' }) })); assert.deepEqual(found(off, /ضغط الزيت/), [], 'engine off');
});
test('13. too much charging is said by the limits of the car itself', () => {
  const kind = (v, volt) => found(session(v, volt), /شحن|الشحن/)[0];
  assert.equal(kind(toy, 15.9).kind, 'bad'); assert.match(kind(toy, 15.9).t, /زائد/); assert.equal(kind(toy, 15.0).kind, 'warn'); assert.equal(kind(toy, 14.2).kind, 'info');
  assert.equal(kind(hy, 15.4).kind, 'bad'); assert.equal(kind(hy, 13.0).kind, 'info');
  assert.equal(kind(truck, 15.4).kind, 'info'); assert.equal(kind(truck, 15.8).kind, 'warn'); assert.equal(kind(truck, 16.4).kind, 'bad');
});
test('14. the smart charging of one maker is not explained with the system of another', () => {
  for (const V of [12.2, 13.0, 14.2, 15.4]) assert.doesNotMatch(found(session(hy, V), /شحن|الشحن/).map(x => x.t + x.d).join(), /RVC|15\.5|16 عطل/, String(V));
  assert.match(found(session(hy, 13), /شحن|الشحن/)[0].d, /AMS/); assert.match(found(session(truck, 12.8), /شحن|الشحن/)[0].d, /RVC/);
});
test('21. a pending code, or one that failed this trip, is not called old', () => {
  const st = status => analyze({ vehicle: toy, ecus: [], live: {}, dtcs: [{ code: 'P0128', kind: 'pending', status }] }).items[0];
  for (const s of [0x04, 0x02, 0x06]) { assert.doesNotMatch(st(s).state || '', /قديم/, s.toString(16)); assert.notEqual(st(s).tree[0].id, 'now'); }
  assert.match(st(0x08).state, /قديم/); assert.match(st(0x09).state, /حاصل الحين/);
});
test('22. the live page names the bank that is out, not bank 1', () => {
  assert.match(trimText(0, 20), /البنك 2 فقيرة/); assert.match(trimText(-18, 2), /البنك 1 غنية/); assert.match(trimText(20, -15), /البنك 1 فقيرة.*البنك 2 غنية/); assert.match(trimText(3, null), /طبيعي/); assert.match(trimText(3, -4), /طبيعي/);
});
const nodes = (code, v = toy) => Object.fromEntries(analyze({ vehicle: v, ecus: [], live: {}, cylinders: 8, dtcs: [{ code, kind: 'stored', status: 9 }] }).items[0].tree.map(n => [n.id, n]));
test('23. a rich mixture that gets better with rpm is told so', () => {
  const rich = nodes('P0172').b, lean = nodes('P0171').b;
  assert.match(rich.judge(-3).say, /^يتحسن/); assert.match(rich.judge(-20).say, /ما يتحسن/); assert.match(lean.judge(3).say, /^يتحسن/); assert.match(lean.judge(20).say, /ما يتحسن/); assert.doesNotMatch(rich.judge(-3).say, /تسريب هواء/);
});
test('24. compression of 100 psi is compared with the best cylinder before it is called good', () => {
  const t = nodes('P0301'), next = t[t.f.judge(110).go]; assert.match(next.t, /70%/);
  const go = Object.fromEntries(next.opts); assert.equal(Object.values(go).includes('e5'), true); assert.equal(Object.values(go).includes('e4'), true); assert.equal(t.f.judge(60).go, 'e5');
});
test('26. «without», «no» and «not» in the owner notes are understood', () => {
  const m = notes => modsOf({ mods: { notes } });
  for (const [n, want] of [['ما فيها سواب ولا تيون', {}], ['المكينة أصلية بدون تيون', {}], ['no tune, no swap', {}], ['مو مبرمجة', {}], ['ما فيها سواب LS3', {}], ['لا يوجد AFM delete', {}], ['AFM مو ملغي', {}], ['AFM شغال بدون مشاكل', {}], ['الدبات مو محذوفة', {}],
    ['بدون AFM', { afmOff: 1 }], ['AFM delete بدون تيون', { afmOff: 1 }], ['بدون AFM، EGR delete', { afmOff: 1 }], ['مكينة LS3 مركبة وتيون', { swap: 1, tune: 1 }], ['سواب 6.2 بدون AFM وعليها تيون', { swap: 1, tune: 1, afmOff: 1 }], ['الدبات محذوفة', { catOff: 1 }], ['ABS عليه قاطع', { absKill: 1 }]]) {
    const g = m(n); for (const k of ['swap', 'tune', 'afmOff', 'catOff', 'absKill']) assert.equal(g[k], !!want[k], `${n}: ${k}`);
  }
  assert.equal(m('ما فيها سواب LS3').noAFM, false); assert.equal(m('LS3 6.2').noAFM, true);
  assert.equal(modsOf({ mods: { tune: true, notes: 'بدون تيون' } }).tune, true, 'what the owner ticked wins');
});
test('30. no trend from readings taken the same day, and no «steady» without one', () => {
  const D = 864e5, lim = [-15, 15];
  assert.equal(trendOf([[0, 2], [6e5, 3], [12e5, 4]], lim), null); assert.equal(trendOf([[0, 2], [20 * D, 3]], lim), null);
  assert.equal(trendOf([[0, 2], [10 * D, 2.1], [20 * D, 2]], lim).state, 'steady'); const up = trendOf([[0, 2], [10 * D, 5], [20 * D, 8]], lim); assert.equal(up.state, 'warn'); assert.ok(Math.abs(up.cross - 23.3) < 1);
});
