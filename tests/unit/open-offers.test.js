// Wiring data corrected from the 2012 factory manual, code texts, factory limits, the overall verdict,
// known codes, computer names from their diagnostic address, and the programming fingerprint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FUSES, RELAYS, GROUNDS, MODULES, gmPlatform, gmCircuits, moduleGrounds, profileFor } from '../../car-tech/js/makes/index.js';
import { describeDtc } from '../../car-tech/js/analysis/dtcdb.js';
import { computeStats, liveFindings } from '../../car-tech/js/analysis/session-findings.js';
import { analyze } from '../../car-tech/js/analysis/analyst.js';
import { carVerdict } from '../../car-tech/js/analysis/verdict.js';
import { knownReason } from '../../car-tech/js/vehicle/mods.js';
import { programOf, programChanges, mergeProgram } from '../../car-tech/js/vehicle/program.js';
import { ModuleLayer, moduleName } from '../../car-tech/js/protocol/uds.js';
import { sessionReportHtml } from '../../car-tech/js/reports/session-report.js';

const VIN = '1GTN29E01CZ900001'; // made up, 2012 with the V8 engine digit
const V8 = { make: 'GMC (شاحنة)', group: 'GM', year: 2012, model: 'Sierra', displacement: 5.3 };
const fuse = n => FUSES.find(f => f.n === n);

test('wiring: every fuse number is unique and every number a computer names exists', () => {
  assert.equal(new Set(FUSES.map(f => f.n)).size, FUSES.length);
  for (const m of MODULES) for (const n of m.fuses) assert.ok(fuse(n), `${m.id} fuse ${n}`);
  for (const m of MODULES) for (const g of moduleGrounds(m, { v6: false })) assert.ok(GROUNDS.find(x => x.g === g), `${m.id} ${g}`);
  for (let i = 1; i <= 72; i++) assert.ok(fuse(String(i)), 'under-hood ' + i);
  for (let i = 1; i <= 26; i++) assert.ok(fuse('IP' + i), 'dash ' + i);
  for (const g of ['G100', 'G301', 'G303', 'G304', 'G307', 'G401', 'G404']) assert.ok(GROUNDS.some(x => x.g === g), g);
  assert.ok(RELAYS.length >= 12);
});
test('wiring: the corrections from the 2012 manual', () => {
  const mod = id => MODULES.find(m => m.id === id);
  assert.ok(mod('ECM').pins.some(p => p[0] === 'X1-18' && p[3] === '5985'));
  assert.ok(!mod('ECM').pins.some(p => p[0] === 'X1-31'));
  assert.match(fuse('24').feeds, /كويلات/); assert.match(fuse('13').feeds, /كويلات/);
  assert.ok(mod('EBCM').fuses.includes('9')); assert.equal(fuse('21').a, '25');
  assert.ok(mod('IPC').fuses.includes('48')); assert.ok(mod('BCM').fuses.includes('46') && mod('BCM').fuses.includes('IP15'));
  assert.ok(mod('TDM').fuses.includes('35')); assert.ok(mod('VCIM').fuses.includes('IP22'));
});
test('wiring: the V8 sheets carry pin numbers, the 4.3 ones do not', () => {
  const pins = (disp, id) => gmCircuits(gmPlatform({ ...V8, displacement: disp }))[id]().wires.map(w => w.pin || '').join(' ');
  assert.match(pins(5.3, 'maf'), /X1-41/); assert.match(pins(5.3, 'injector'), /X2-20/); assert.match(pins(5.3, 'coil'), /INJ-A 24/);
  assert.match(pins(5.3, 'fuelpump'), /X1-50/); assert.match(pins(5.3, 'o2'), /X2-57/);
  assert.doesNotMatch(pins(4.3, 'maf') + pins(4.3, 'injector') + pins(4.3, 'o2'), /X[12]-\d/);
});

test('codes: P3401 covers a short too, and C3/B3 are reserved, not generic', () => {
  assert.match(describeDtc('P3401').text, /تماس/);
  assert.match(describeDtc('C3123').text, /محجوز/); assert.match(describeDtc('B3055').text, /محجوز/);
  assert.match(describeDtc('U3123').text, /كود عام/); assert.match(describeDtc('C0999').text, /كود عام/);
});

const T0 = 1_700_000_000_000;
const ser = (pid, f, n = 120) => ({ pid, ecu: '7E8', name: 'p' + pid, unit: '%', pts: Array.from({ length: n }, (_, i) => [T0 + i * 1000, f(i)]) });
const rec = (list, vehicle) => ({ t: T0, tEnd: T0 + 120000, vehicle, series: Object.fromEntries([ser(0x0c, () => 700), ...list].map((s, i) => [String(i), s])), volt: [], codes: {} });
const near = r => liveFindings(r, computeStats(r)).filter(f => /حد الكود/.test(f.t));
test('factory limits: a held long trim near the code limit is called out, with its source', () => {
  const [f] = near(rec([ser(0x07, () => 21.9)], { vin: VIN, group: 'GM', year: 2012 }));
  assert.match(f.t, /P0171/); assert.match(f.d, /24\.5/); assert.match(f.d, /2012/);
  assert.match(near(rec([ser(0x09, () => -22)], { vin: VIN, group: 'GM', year: 2012 }))[0].t, /P0175/);
});
test('factory limits: a normal value, a short spike, another year or another make say nothing', () => {
  const v = { vin: VIN, group: 'GM', year: 2012 };
  assert.equal(near(rec([ser(0x07, () => 8)], v)).length, 0);
  assert.equal(near(rec([ser(0x07, i => (i === 40 ? 23 : 5))], v)).length, 0);
  assert.equal(near(rec([ser(0x07, () => 22)], { ...v, year: 2010 })).length, 0);
  assert.equal(near(rec([ser(0x07, () => 22)], { make: 'Hyundai', year: 2012 })).length, 0);
});

const clean = { scanned: true, dtcs: [], ecus: [{ std: true, status: 'ok' }], rs: { ready: 8, total: 8, notReady: [] }, mil: false, km: 900, warmups: 40 };
test('verdict: healthy only when nothing is missing', () => {
  assert.equal(carVerdict(clean).level, 'ok');
  assert.equal(carVerdict({ ...clean, scanned: false }).level, 'none');
  for (const x of [{ km: 5 }, { warmups: 1 }, { km: null, warmups: null }, { rs: null }, { rs: { ready: 6, total: 8, notReady: [{ name: 'EVAP' }] } },
    { ecus: [{ name: 'كمبيوتر الفرامل', status: 'partial', readError: 'x' }] }, { ecus: [{ ghost: true, name: 'x', status: 'noresp' }] }, { ecus: [] }, { mil: true }, { partial: true }]) {
    const r = carVerdict({ ...clean, ...x }); assert.equal(r.level, 'warn', JSON.stringify(x)); assert.ok(r.why.length); assert.doesNotMatch(r.t, /^ما لقيت/);
  }
});
test('verdict: a fault leads, a known one does not, and is still named', () => {
  const v = { known: ['P0430'] };
  const known = carVerdict({ ...clean, vehicle: v, dtcs: [{ code: 'P0430', kind: 'stored' }], mil: true });
  assert.equal(known.level, 'ok'); assert.match(known.known, /P0430/);
  const both = carVerdict({ ...clean, vehicle: v, dtcs: [{ code: 'P0430', kind: 'stored' }, { code: 'P0171', kind: 'pending' }, { code: 'P0171', kind: 'stored' }] });
  assert.equal(both.level, 'bad'); assert.match(both.t, /عطل واحد/); assert.match(both.why.join(' '), /P0171/);
});

test('known codes: explained by the modifications or ticked by the owner, nothing else', () => {
  const v = { mods: { swap: true, afmOff: true, catOff: true } };
  assert.ok(knownReason(v, 'P3401')); assert.ok(knownReason(v, 'P0430')); assert.equal(knownReason(v, 'P0171'), null);
  assert.equal(knownReason({}, 'P3401'), null); assert.equal(knownReason({ mods: { swap: true } }, 'P0430'), null);
  assert.ok(knownReason({ known: ['U0121'] }, 'U0121'));
});
test('known codes come last in the analysis and are one line in the report', () => {
  const vehicle = { known: ['P0300'] };
  const a = analyze({ dtcs: [{ code: 'P0300', kind: 'stored' }, { code: 'P0113', kind: 'stored' }], live: {}, vehicle, ecus: [], mode06: [] });
  assert.ok(a.items.at(-1).codes.includes('P0300') && a.items.at(-1).known); assert.ok(!a.items[0].known);
  const r = { ...rec([], vehicle), status: 'done', events: [], scans: [], codes: { P0300: { code: 'P0300', text: '', first: T0, last: T0, kinds: ['مخزّن'], modules: [], present: true, gone: [] } }, analysis: { items: a.items.map(i => ({ ...i, tests: [] })), shared: [] } };
  const h = sessionReportHtml(r);
  assert.match(h, /أكواد معروفة/); assert.doesNotMatch(h, /1 كود عطل ظهر/);
  const top = h.match(/أهم ما توصل له المحلّل<\/h3><ol>(.*?)<\/ol>/s)[1]; assert.doesNotMatch(top, /P0300/);
});

test('a computer that only speaks the maker set is named from its own diagnostic address', async () => {
  const asked = [];
  const elm = { at: async () => 'OK', physical: async () => {}, request: async hex => { asked.push(hex); return { msgs: [{ ecu: '643', ...(hex === '1AB0' ? { neg: false, bytes: [0x5a, 0xb0, 0x28] } : hex.startsWith('22') ? { neg: true, sid: 0x22, nrc: 0x11, bytes: [] } : { neg: true, sid: 0x1a, nrc: 0x31, bytes: [] }) }] }; } };
  const mod = { req: 0x243, res: 0x643 };
  mod.ident = await new ModuleLayer(elm).identify(mod);
  assert.equal(mod.ident['1AB0'], '28');
  assert.match(moduleName(mod, null, { group: 'GM' }).name, /الفرامل/); assert.equal(moduleName(mod, null, { group: 'GM' }).conf, 'best');
  assert.equal(profileFor({ group: 'GM' }).moduleName(0x7e4, null, { '1AB0': 'EE' }), null, 'an address we do not know stays unknown');
});

test('programming fingerprint: a change is found, silence is not a change', () => {
  const m9 = (calid, cvn) => new Map([['7E8', { calid, cvn }], ['7EA', { calid: ['T1'], cvn: ['AA'] }]]);
  const a = programOf(m9(['C1'], ['11']), [{ ecu: '7E8', fields: [['تاريخ البرمجة', '2022-01-04'], ['رقم التتبع', 'x']] }]);
  assert.deepEqual(a['7E8'], { calid: 'C1', cvn: '11', 'تاريخ البرمجة': '2022-01-04' });
  assert.deepEqual(programChanges(a, programOf(m9(['C1'], ['11']))), []);
  assert.deepEqual(programChanges(a, programOf(new Map([['7E8', {}]]))), []);
  assert.deepEqual(programChanges(a, programOf(m9(['C1'], ['22']))), [{ ecu: '7E8', what: 'cvn', from: '11', to: '22' }]);
  assert.equal(mergeProgram(a, programOf(m9(['C2'], [])))['7E8']['تاريخ البرمجة'], '2022-01-04', 'what did not answer is kept');
});
test('a failed self-test of a system this engine never had is a note, a real one stays a warning', () => {
  const row = mid => ({ mid, tid: 1, value: 201, min: 0, max: 200 });
  const run = rows => { const r = { ...rec([], { mods: { swap: true, afmOff: true, notes: 'LS3' } }), final: { mode06: [{ ecu: '7E8', rows }] } }; return liveFindings(r, computeStats(r)).filter(f => /Mode 6/.test(f.t)); };
  assert.deepEqual(run([row(0x35)]).map(f => f.kind), ['info']);
  assert.deepEqual(run([row(0x35), row(0x41)]).map(f => f.kind).sort(), ['info', 'warn']);
});
