// The session report must hold everything the car gave, readable as text (it is read by someone who is not at the car),
// and must say plainly what was not read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, snapshotScan, readSnapshot } from '../../car-tech/js/scan/core.js';
import { PIDS, decodePid } from '../../car-tech/js/protocol/obd.js';
import { stateStats } from '../../car-tech/js/analysis/session-findings.js';
import { sessionReportHtml } from '../../car-tech/js/reports/session-report.js';
import { subText, enhancedCoverage, resetEnhanced } from '../../car-tech/js/makes/index.js';

const T0 = 1_700_000_000_000, GM = { make: 'GMC', group: 'GM', year: 2012 };
const ser = (pid, f, n = 240, ecu = '7E8', extra = {}) => [`${ecu}:${pid}`, { pid, ecu, name: 'p' + pid, unit: '', pts: Array.from({ length: n }, (_, i) => [T0 + i * 1000, f(i)]), ...extra }];
const rec = (list, more = {}) => ({ t: T0, tEnd: T0 + 240000, vehicle: GM, series: Object.fromEntries(list), volt: [], codes: {}, scans: [], events: [], logErr: {}, ...more });
const text = h => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/href="data:[^"]*"/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('one-time read: every announced PID is kept, an unknown one as raw bytes, a silent one as missing', async () => {
  const old = { obd: app.obd, pidSupport: app.pidSupport };
  const bytes = { 0x05: [130], 0x1c: [1], 0x51: [1], 0x9d: [1, 2, 3, 4] }; // 0x9d is not in our table; 0x0b never answers
  app.pidSupport = new Map([['7E8', new Set([0x01, 0x05, 0x0b, 0x1c, 0x20, 0x51, 0x9d])]]);
  app.obd = { readPids: async p => new Map(p.filter(x => bytes[x]).map(x => [`7E8:${x}`, { ecu: '7E8', pid: x, bytes: bytes[x], ...decodePid(x, bytes[x]) }])) };
  try {
    assert.equal(PIDS[0x9d], undefined);
    const s = await readSnapshot(), of = p => s.find(x => x.pid === p);
    assert.deepEqual(s.map(x => x.pid), [0x01, 0x05, 0x0b, 0x1c, 0x51, 0x9d], 'the range markers (0x20…) are not values');
    assert.equal(of(0x05).text, '90'); assert.equal(of(0x05).hex, '82');
    assert.match(of(0x1c).text, /OBD-II/);
    assert.equal(of(0x9d).hex, '01 02 03 04');
    assert.equal(of(0x0b).hex, null);
  } finally { Object.assign(app, old); }
});

test('the scan snapshot keeps the sub-type of a maker code, the protocol and the announced PIDs', () => {
  const old = app.ecus;
  app.ecus = new Map([['mod:243', { key: 'mod:243', name: 'x', status: 'fault', proto: 'GMLAN', dtcs: { stored: [], pending: [], perm: [], mfr: [{ code: 'C0035', kind: 'stored', sub: '04', active: true }] } }], ['std:7E8', { key: 'std:7E8', std: true, name: 'y', pids: new Set([5, 12]) }]]);
  try {
    const s = snapshotScan();
    assert.equal(s.dtcs[0].sub, '04');
    assert.equal(s.ecus[0].proto, 'GMLAN'); assert.deepEqual(s.ecus[1].pids, [5, 12]);
  } finally { app.ecus = old; }
});

test('the sub-type is explained with the car maker\'s own table, never the standard one', () => {
  assert.match(subText(GM, '02'), /الأرضي/);
  assert.match(subText(GM, '04'), /مقطوع/);
  assert.match(subText(GM, '5A'), /5A/);
  assert.equal(subText({ make: 'Toyota' }, '02'), 'الرمز الفرعي 02');
});

test('maker readings: the ones not asked yet are listed as such, not as refused', () => {
  const old = app.vehicle; app.vehicle = GM; resetEnhanced();
  try { const c = enhancedCoverage(GM); assert.ok(c.length > 20); assert.ok(c.every(x => x.name && x.state === null)); assert.deepEqual(enhancedCoverage({ make: 'Toyota' }), []); } finally { app.vehicle = old; }
});

test('averages by engine state: off, cold idle, warm idle, cruise, hard load', () => {
  const seg = i => Math.floor(i / 48); // 5 states, 48 s each
  const r = rec([ser(0x0c, i => [0, 900, 650, 1800, 4200][seg(i)]), ser(0x0d, i => [0, 0, 0, 80, 100][seg(i)]), ser(0x05, i => [20, 30, 90, 90, 90][seg(i)]), ser(0x04, i => [0, 30, 22, 35, 90][seg(i)]), ser(0x10, i => [0, 9, 6, 20, 150][seg(i)])]);
  const m = stateStats(r).rows.find(x => x.k === '7E8:16');
  assert.deepEqual(['off', 'cold', 'idle', 'cruise', 'load'].map(s => Math.round(m.by[s].avg)), [0, 9, 6, 20, 150]);
});

test('report: a computer whose codes were not read never looks clean, and the reason is written', () => {
  const ecus = [{ key: 'std:7E8', name: 'المكينة', status: 'ok', addr: '7E0', dtcs: {}, pids: [5, 12] }, { key: 'mod:243', name: 'الفرامل', status: 'partial', addr: '243', dtcs: {}, readError: 'رفض القراءة 0x11' }, { key: 'unreach:x', name: 'الوسائد', status: 'unreach', note: 'طرف 1' }];
  const t = text(sessionReportHtml(rec([ser(0x0c, () => 700)], { scans: [{ t: T0, dtcs: [], ecus }] })));
  assert.match(t, /تغطية القراءة/);
  assert.match(t, /أعطاله غير مقروءة/); assert.match(t, /رفض القراءة 0x11/); assert.match(t, /طرف 1/);
});

test('report text carries the one-time values, raw bytes, missing values, sub-type, this-cycle readiness, test steps and all causes', () => {
  const mon = ready => [{ name: 'EVAPMON', sup: true, ready }];
  const causes = Array.from({ length: 8 }, (_, i) => ({ area: 'elec', t: 'سبب' + i, p: 0.1 }));
  const t = text(sessionReportHtml(rec([ser(0x0c, i => 700 + i)], {
    snap: { t: T0, rows: [{ ecu: '7E8', pid: 0x1c, name: 'المعيار', text: 'EPA', unit: '', hex: '02' }, { ecu: '7E8', pid: 0x9d, name: 'مجهول', text: '01 02', unit: '', hex: '01 02', raw: true }, { ecu: '7E8', pid: 0x0b, name: 'MAPX', text: null, unit: '', hex: null }] },
    codes: { C0035: { code: 'C0035', text: 'x', first: T0, last: T0, kinds: ['stored'], modules: ['م'], present: true, gone: [], subs: ['04'] } },
    enhanced: [{ name: 'ضغطزيت', mod: 'ECM', state: true }, { name: 'عزمX', mod: 'ECM', state: false }, { name: 'لاحقX', mod: 'ECM', state: null }],
    scans: [{ t: T0, dtcs: [], ecus: [{ key: 'std:7E8', name: 'المكينة', status: 'fault', dtcs: {} }], readiness: [{ ecu: '7E8', mil: false, mons: mon(true), cycle: { mons: mon(false) } }], freeze: [{ ecu: '7E8', none: true, items: [], dtc: null }], mode06Error: 'M6ERR' }],
    analysis: { items: [{ title: 'بند', codes: ['C0035'], areas: {}, causes, tests: ['قس الفولت — المتوقع: 5V'] }] },
  })));
  for (const x of [/EPA/, /01 02/, /MAPX/, /مقطوع/, /عزمX/, /لاحقX/, /M6ERR/, /سبب7/, /قس الفولت/, /ما فيه لقطة محفوظة/, /هذه الدورة/]) assert.match(t, x);
});

test('the readings over time are in the text itself, short peaks included, and the block stays bounded', () => {
  const n = 3 * 3600;
  const r = rec([ser(0x0c, i => (i === 5000 ? 6123 : 700 + (i % 7)), n)]); r.tEnd = T0 + n * 1000;
  const h = sessionReportHtml(r), t = text(h);
  assert.match(t.slice(t.indexOf('كل القراءات مع الوقت')), /6123/);
  assert.ok(h.match(/<pre[\s\S]*?<\/pre>/)[0].length < 20000);
});

test('an older saved session, without any of the new fields, still gives a report', () => {
  const old = rec([ser(0x0c, () => 700)], { scans: [{ t: T0, dtcs: [{ code: 'P0171' }], ecus: [{ key: 'std:7E8', name: 'x', status: 'fault' }] }] });
  delete old.logErr; delete old.events;
  assert.match(sessionReportHtml(old), /كل القراءات الحية/);
});

test('hostile text from a saved session or the adapter is escaped in every new block', () => {
  const x = '<img src=x onerror=1>';
  const h = sessionReportHtml(rec([ser(0x0c, () => 700, 240, '7E8', { name: x })], { snap: { t: T0, rows: [{ ecu: x, pid: 1, name: x, text: x, unit: x, hex: x }] }, enhanced: [{ name: x, mod: x, state: false }], codes: { X: { code: x, text: x, first: T0, last: T0, kinds: [], modules: [x], gone: [], subs: [x] } }, scans: [{ t: T0, dtcs: [], ecus: [{ key: 'k', name: x, addr: x, status: x, readError: x, note: x, proto: x, pids: [x] }], mode06Error: x }], analysis: { items: [{ title: x, codes: [x], areas: {}, causes: [], tests: [x] }] } }));
  assert.ok(!h.includes('<img'));
});
