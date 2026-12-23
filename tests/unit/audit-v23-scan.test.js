// Faults of the v23 audit in the scan, the session recording and the reports. Each test failed on v23.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adapter, fakeDevice, useDevice, answers, textOf } from '../helpers/fakes.js';
const core = await import('../../car-tech/js/scan/core.js'); const { app } = core;
const { bus, sleep, noFaultText } = await import('../../car-tech/js/common/util.js');
const { Obd } = await import('../../car-tech/js/protocol/obd.js');
const { ecuState } = await import('../../car-tech/js/ui/views-core.js');
const S = await import('../../car-tech/js/live/session.js');
const { sessionReportHtml } = await import('../../car-tech/js/reports/session-report.js');
const R = await import('../../car-tech/js/reports/scan-report.js');
const { setDtcMake, dtcMake } = await import('../../car-tech/js/analysis/dtcdb.js');
const { profileFor } = await import('../../car-tech/js/makes/index.js');
const { analyze } = await import('../../car-tech/js/analysis/analyst.js');
S.initSession();
const noVin = answers(c => /^09/.test(c) ? 'NO DATA' : undefined);
const truck = { make: 'GMC', group: 'GM', year: 2012 }, hy = { make: 'Hyundai', year: 2022 };

test('1. a codes-only read is recorded whole, and the session report opens', async () => {
  useDevice(fakeDevice()); await core.connectBle(); await core.readStdCodes(); await sleep(300);
  const r = S.session.rec;
  assert.ok(Array.isArray(app.lastScan.ecus) && app.lastScan.partial);
  assert.equal(r.scans.length, 1); assert.ok(r.scans[0].dtcs.length); assert.ok(r.events.some(e => /قراءة أعطال/.test(e.text)));
  assert.match(textOf(sessionReportHtml(r)), /P0171/);
  // a session saved broken by v23 opens too
  assert.match(textOf(sessionReportHtml({ ...r, scans: [{ t: r.t }] })), /P0171/);
  await core.disconnect();
});
test('2. a computer whose codes were never asked for is not called healthy', async () => {
  useDevice(fakeDevice()); await core.connectBle(); await core.moduleScan(false);
  const ecm = app.ecus.get('std:7E8');
  assert.notEqual(ecuState(app.vehicle, ecm).st, 'ok'); assert.match(ecuState(app.vehicle, ecm).label, /غير مقروءة/); assert.doesNotMatch(ecm.note || '', /ما فيه أعطال/);
  await core.readStdCodes(); assert.equal(app.ecus.get('std:7E8').readError, null);
  await core.moduleScan(false); assert.equal(app.ecus.get('std:7E8').status, 'fault', 'codes read before stay');
  await core.disconnect();
});
test('2b. nothing read at all is not worded as «no faults»', () => {
  assert.doesNotMatch(noFaultText([{ status: 'partial' }, { status: 'partial' }, { status: 'unreach' }]), /لا توجد أعطال/);
  assert.match(noFaultText([{ status: 'ok' }, { status: 'partial' }]), /لا توجد أعطال في الكمبيوترات المقروءة/);
});
test('3. a code did not disappear because its computer was not read', async () => {
  let mute = false;
  useDevice(fakeDevice(answers(c => mute && /^(03|07|0A)$/.test(c) ? 'NO DATA' : undefined)));
  await core.connectBle(); await core.readStdCodes(); await sleep(150);
  const r = S.session.rec, gone = () => r.events.filter(e => /اختفى/.test(e.text)).length;
  mute = true; await core.readStdCodes(); await sleep(150); assert.equal(gone(), 0);
  mute = false; app.conn.transport.device.demo.dtc = { stored: ['P0174'], pending: [], perm: [] };
  await core.readStdCodes(); await sleep(150); assert.ok(gone() >= 1, 'a code really gone is still written');
  await core.disconnect();
});
test('6. a car that gives no VIN does not take the identity of the car before it', async () => {
  useDevice(fakeDevice()); await core.connectBle(); assert.ok(app.vehicle.vin);
  core.setVehicle({ known: ['P0171'], engine: 'V8 6.2' });
  const said = [], off = bus.on('toast', t => said.push(t.msg));
  useDevice(fakeDevice(noVin)); await core.connectBle(); off();
  assert.deepEqual([app.vehicle.vin, app.vehicle.make, app.vehicle.known, app.vehicle.engine], [undefined, undefined, undefined, undefined]);
  assert.ok(said.some(m => /رقم الهيكل/.test(m)), said.join(' | '));
  assert.equal((await core.fullScan({ modules: false })).vehicle.vin, undefined);
  await core.disconnect();
});
test('6b. a car the owner described by hand stays when the VIN is not given', async () => {
  app.vehicle = {}; core.setVehicle({ make: 'Toyota', year: 2012, source: 'manual' });
  useDevice(fakeDevice(noVin)); await core.connectBle();
  assert.equal(app.vehicle.make, 'Toyota'); await core.disconnect();
});
test('18. one computer refusing the clear is reported by name, and what was cleared is read again', async () => {
  const { elm, sent } = adapter(c => c === '04' ? '7E8 01 44\r7EA 03 7F 04 22' : /^(03|07|0A)$/.test(c) ? `7E8 02 ${(parseInt(c, 16) + 64).toString(16).toUpperCase()} 00\r7EA 02 ${(parseInt(c, 16) + 64).toString(16).toUpperCase()} 00` : undefined);
  Object.assign(app, { vehicle: {}, conn: { ready: true, state: 'on', elm }, obd: new Obd(elm), mods: null, mode06: { map: new Map() } });
  app.ecus = new Map([['std:7E8', { key: 'std:7E8', std: true, ecu: '7E8', name: 'كمبيوتر المكينة' }], ['std:7EA', { key: 'std:7EA', std: true, ecu: '7EA', name: 'كمبيوتر القير' }]]);
  const [res] = await core.clearVerified([...app.ecus.values()]);
  assert.equal(res.ok, false); assert.match(res.error, /كمبيوتر القير/); assert.doesNotMatch(res.error, /كمبيوتر المكينة/);
  assert.equal(app.mode06, null, 'old self-test results are dropped'); assert.ok(sent.some(c => c.startsWith('0202') || c.startsWith('0200')), 'freeze frames read again');
});
const ecu = (key, status, codes = [], o = {}) => ({ key, name: key, status, dtcs: { stored: codes, pending: [], perm: [], mfr: [] }, ...o });
const scan = (id, t, ecus, o = {}) => ({ id, t, vehicle: hy, ecus, dtcs: ecus.flatMap(e => e.dtcs.stored.map(code => ({ code, kind: 'stored', module: e.name }))), readiness: [], freeze: [], mode06: [], ...o });
test('19. comparing two scans: a code is gone only when its computer was read', () => {
  const a = scan('a', 1, [ecu('std:7E8', 'fault', ['P0171']), ecu('mod:7D1', 'fault', ['C1613']), ecu('mod:7C6', 'partial', [], { readError: 'x' })]);
  const b = scan('b', 2, [ecu('std:7E8', 'ok'), ecu('mod:7D1', 'partial', [], { readError: 'لم يرد' }), ecu('mod:7C6', 'fault', ['B1000'])]);
  const c = R.compareScans(a, b);
  assert.deepEqual([c.gone, c.goneUnread, c.nw, c.nwUnread, c.other], [['P0171'], ['C1613'], [], ['B1000'], false]);
  const h = textOf(R.compareHtml(a, b)); assert.match(h, /C1613/); assert.match(h, /ما انقرا/);
  assert.equal(R.compareScans(a, { ...b, vehicle: { make: 'Toyota', year: 2012 } }).other, true);
  assert.match(textOf(R.compareHtml(a, { ...b, vehicle: { make: 'Toyota', year: 2012 } })), /سيارتين مختلفتين/);
});
test('9. codes of an imported file are shown as text, never as page code', () => {
  const x = '<img src=x onerror=alert(1)>', h = R.compareHtml(scan('a', 1, [ecu('std:7E8', 'ok')]), scan('b', 2, [ecu('std:7E8', 'fault', [x])]));
  assert.ok(!h.includes('<img')); assert.ok(h.includes('&lt;img'));
});
test('19b. the history line of a scan with unread computers is not a green zero', () => {
  const [c, t] = R.codesLine(hy, [], [ecu('std:7E8', 'partial', [], { readError: 'x' })]);
  assert.equal(c, 'warn'); assert.match(t, /غير مقروءة/);
  assert.match(R.historyCodes(scan('a', 1, [ecu('std:7E8', 'partial', [], { readError: 'x' })])), /warn/);
  assert.doesNotMatch(R.historyCodes(scan('a', 1, [ecu('std:7E8', 'partial', [], { readError: 'x' })])), /badge ok/);
});
test('20. a report and an analysis use the dictionary of their own car, not of the connected one', () => {
  const s = scan('s', 1, [ecu('std:7E8', 'fault', ['P2097']), { ...ecu('mod:7D1', 'fault'), dtcs: { stored: [], pending: [], perm: [], mfr: [{ code: 'C1613', ftb: 8, status: 8, kind: 'stored' }] } }]);
  const out = v => { setDtcMake(profileFor(v).codes); const was = dtcMake(); const r = [textOf(R.scanReportHtml(s, [])).replace(/أُنشئ.*?\d\d:\d\d/, ''), analyze({ vehicle: hy, ecus: [], live: {}, dtcs: [{ code: 'C1613', kind: 'stored', status: 9 }] }).items[0].title]; assert.equal(dtcMake(), was); return r; };
  assert.deepEqual(out(truck), out(hy)); setDtcMake({});
});
