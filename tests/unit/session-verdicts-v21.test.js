// What the owner's 32-minute drive of 22 Dec 2026 was told wrongly: a failing alternator, dozens of hard stops,
// an unstable idle, and nothing about the adapter's frozen voltage. Same shapes, synthetic numbers.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
globalThis.document ||= { addEventListener() {}, removeEventListener() {}, visibilityState: 'hidden' };
globalThis.window ||= { addEventListener() {} };
const { computeStats, liveFindings } = await import('../../car-tech/js/analysis/session-findings.js');
const { app } = await import('../../car-tech/js/scan/core.js');
const { bus } = await import('../../car-tech/js/common/util.js');
const { startLive, stopLive } = await import('../../car-tech/js/live/poll.js');
const { session, initSession } = await import('../../car-tech/js/live/session.js');
initSession();
after(() => session.stop('test'));

const T0 = 1_700_000_000_000, GM = { group: 'GM', make: 'GMC', year: 2012 }, OTHER = {};
const ser = (pid, f, n, dt = 1000) => ({ pid, ecu: '7E8', name: 'p' + pid, unit: '', pts: Array.from({ length: n }, (_, i) => [T0 + i * dt, f(i)]) });
const rec = (list, more = {}) => ({ t: T0, tEnd: T0 + 1800000, vehicle: GM, series: Object.fromEntries(list.map(s => [`7E8:${s.pid}`, s])), volt: [], codes: {}, ...more });

/* ---- charging: 30 minutes, one reading every 5 s ---- */
const N = 360, SINK = /الفولت (ينزل|نزل)/, noise = i => (i % 3 - 1) * 0.05;
const charge = (vehicle, f) => liveFindings(rec([ser(0x0c, () => 1500, N, 5000), ser(0x42, i => f(i) + noise(i), N, 5000)], { vehicle }));
test('one step down to the regulated low band and flat after it is normal charging', () => {
  for (const at of [40, 72, 180, 300]) assert.ok(!charge(GM, i => (i < at ? 14.3 : 12.7)).some(f => f.kind === 'bad'), `step at ${at}`);
  assert.ok(!charge(GM, i => (i < 60 ? 14.4 : i < 200 ? 13.5 : 12.7)).some(f => f.kind === 'bad'), 'two steps');
});
test('a voltage that keeps falling under the low band is reported on a regulated car', () => {
  assert.ok(charge(GM, i => 14.2 - 2.4 * i / N).some(f => f.kind === 'bad' && SINK.test(f.t)));
  assert.ok(charge(GM, i => (i < 60 ? 14.3 : 12.4 - 0.7 * (i - 60) / 300)).some(f => f.kind === 'bad' && SINK.test(f.t)), 'the alternator quits, then the battery drains');
});
test('cars without regulated charging: a steady decline and a drop that stays low are reported, a small settled step is not', () => {
  assert.ok(charge(OTHER, i => 14.4 - 1.2 * i / N).some(f => SINK.test(f.t)));
  assert.ok(charge(OTHER, i => (i < 300 ? 14.4 : 12.3)).some(f => f.kind === 'bad'), 'quit near the end: the average still looks fine');
  assert.ok(!charge(OTHER, i => (i < 60 ? 14.5 : 14.0)).some(f => f.kind === 'bad'));
});

/* ---- hard braking / acceleration, through the real live loop and recorder ---- */
async function drive(speedAt, seconds) {
  const old = { conn: app.conn, obd: app.obd, now: Date.now, sup: app.pidSupport, vehicle: app.vehicle };
  let clock = T0; const conn = { state: 'on', ready: true, elm: null, voltFrozen: true, rawVoltage: 13.3, voltage: 14.1, voltSrc: 'ecm', noteEcuVolt() {}, noteAdapterVolt() {} };
  Date.now = () => clock; let tok, end; const done = new Promise(r => (end = r));
  Object.assign(app, { conn, vehicle: OTHER, pidSupport: new Map([['7E8', new Set([0x0c, 0x0d])]]) });
  app.obd = { readPids: async pids => {
    const t = clock, v = Math.round(speedAt((t - T0) / 1000)); // the speed is in the first request of a poll…
    clock += pids.length > 2 ? 1500 : 400;                     // …and the poll ends after all the others
    await new Promise(r => setImmediate(r));
    if (t - T0 > seconds * 1000) { stopLive(tok); end(); }
    return new Map([['7E8', v], ['7E9', v + 1]].flatMap(([ecu, s]) => [[`${ecu}:13`, { ecu, pid: 0x0d, value: s }], [`${ecu}:12`, { ecu, pid: 0x0c, value: 1500 + (t % 97) }]]));
  } };
  try {
    app.live.clear(); tok = startLive({ fast: [0x0c, 0x0d], slow: [0x05, 0x0f] }); session.start('test'); await done;
    const r = structuredClone(session.rec); r.tEnd = clock; return { r, S: computeStats(r) };
  } finally { session.stop('test'); stopLive(); Date.now = old.now; Object.assign(app, { conn: old.conn, obd: old.obd, pidSupport: old.sup, vehicle: old.vehicle }); }
}
test('gentle braking and pulling away are not hard ones because one poll in five is stamped late', async () => {
  // 9 km/h per second down and up again, never more
  const { r, S } = await drive(t => { const x = t % 24; return x < 10 ? 100 - 9 * x : x < 12 ? 10 : x < 22 ? 10 + 9 * (x - 12) : 100; }, 240);
  const p = r.series['7E8:13'].pts, seen = p.slice(1).map((x, i) => Math.abs(x[1] - p[i][1]) / ((x[0] - p[i][0]) / 1000));
  assert.ok(Math.max(...seen) > 20, 'the recorded pairs do look more than twice as sudden as the drive was');
  assert.deepEqual([S.hardA, S.hardB], [0, 0]);
});
test('a real hard stop and a real launch count once each', async () => {
  const { S } = await drive(t => (t < 10 ? 100 : t < 15 ? 100 - 20 * (t - 10) : t < 30 ? 0 : t < 35 ? 18 * (t - 30) : 90), 50);
  assert.deepEqual([S.hardA, S.hardB], [1, 1]);
});

/* ---- the adapter's frozen voltage ---- */
const drives = more => rec([ser(0x0c, () => 1500, 60), ser(0x42, i => 12.7 + (i % 5) / 10, 60)], { voltFrozen: true, volt: [[T0, 12.8, 'ecm'], [T0 + 9000, 12.9, 'ecm']], ...more });
const frozen = r => liveFindings(r).find(f => /القطعة ما تقيس الفولت/.test(f.t));
test('a frozen adapter remembered from an earlier session is mentioned, with its number when known', () => {
  let r = drives({ rawVolt: 13.3 }), S = computeStats(r);
  assert.deepEqual([S.atrvFrozen, S.atrvFlat, S.vFrom], [true, 13.3, 'ecm']); assert.match(frozen(r).t, /13\.3/);
  r = drives(); S = computeStats(r);
  assert.deepEqual([S.atrvFrozen, S.atrvFlat, S.vFrom, S.vRunMax], [true, null, 'ecm', 13.1]); assert.ok(frozen(r)); assert.doesNotMatch(frozen(r).t, /—.*—|null|undefined/);
});
test('an old recording that kept adapter readings still gives the number; a working adapter is not accused', () => {
  const old = drives({ volt: [[T0, 13.3, 'adapter'], [T0 + 9000, 12.9, 'ecm']] });
  assert.equal(computeStats(old).atrvFlat, 13.3);
  const good = drives({ voltFrozen: false, volt: [[T0, 13.3, 'adapter'], [T0 + 9000, 12.9, 'adapter']] }), S = computeStats(good);
  assert.deepEqual([S.atrvFrozen, S.atrvFlat, S.vFrom], [false, null, 'adapter']); assert.equal(frozen(good), undefined);
});
test('the recorder keeps the raw number of an adapter known to be frozen', async () => {
  const { r, S } = await drive(() => 50, 5);
  assert.equal(r.rawVolt, 13.3); assert.equal(S.atrvFlat, 13.3);
});

/* ---- idle ---- */
const calm = i => 654 + 21 * Math.sin(i);
const idle = (f, more = [], n = 300) => liveFindings(rec([ser(0x0c, f, n), ser(0x0d, () => 0, n), ser(0x05, () => 90, n), ser(0x0e, i => 19 + 7 * Math.sin(i), n), ...more])).find(f => /الخمول يتذبذب/.test(f.t));
test('one tap on the throttle does not make a calm idle unstable', () => {
  assert.equal(idle(i => (i === 150 ? 944 : calm(i))), undefined);
  assert.equal(idle(i => ({ 149: 800, 150: 1900, 151: 1200, 152: 760 })[i] ?? calm(i)), undefined, 'with its rise and return');
  assert.equal(idle(i => (i === 150 || i === 153 ? 1500 : calm(i))), undefined, 'two taps');
});
test('repeated swings, and a dip under 600, are still reported', () => {
  assert.ok(idle(i => 680 + 53 * Math.sin(i / 2)), 'steady hunting');
  assert.ok(idle(i => (i % 20 < 3 ? 950 : calm(i))), 'surges every 20 s');
  assert.ok(idle(i => (i === 150 ? 944 : i === 152 ? 520 : calm(i))), 'almost stalls after the tap');
});
test('the printed range is the idle, not the tap', () => {
  const f = idle(i => (i === 150 ? 1944 : 680 + 53 * Math.sin(i / 2)));
  assert.match(f.t, /بين 627 و 733 لفة/); assert.doesNotMatch(f.d, /1944/);
});
test('pulling away from a stop is not the idle', () => {
  const n = 300, r = rec([ser(0x0c, i => (i % 50 === 30 ? 1300 : i % 50 > 30 ? 1800 : calm(i)), n), ser(0x0d, i => (i % 50 > 30 ? 30 : 0), n), ser(0x05, () => 90, n)]);
  assert.ok(!liveFindings(r).some(f => /الخمول يتذبذب/.test(f.t)));
});

/* ---- events of the recording ---- */
test('codes first read: a past or known one was read, only an active one appeared', async () => {
  const old = { conn: app.conn, vehicle: app.vehicle, ecus: app.ecus, lastScan: app.lastScan };
  app.conn = { state: 'on', ready: true, elm: null, voltFrozen: false };
  app.vehicle = { known: ['P0430'] }; app.lastScan = null;
  app.ecus = new Map([['7E8', { key: '7E8', name: 'ECM', dtcs: { stored: ['P0430', 'P0300'], mfr: [{ code: 'U0121', kind: 'history' }] } }]]);
  try {
    session.start('test'); bus.emit('data');
    app.lastScan = { t: 5, dtcs: app.allDtcs(), ecus: [{ status: 'ok' }] }; bus.emit('scan', { running: false });
    bus.emit('voltsrc', { frozen: true, adapter: 13.3, ecm: 12.7, ecmMin: 12.6, ecmMax: 14.4 });
    const ev = session.rec.events.map(e => e.text), of = c => ev.find(t => t.includes(c) && !/فحص شامل/.test(t));
    assert.match(of('U0121'), /^انقرا كود سابق U0121/); assert.match(of('P0430'), /^انقرا كود معروف P0430/); assert.match(of('P0300'), /^ظهر الكود P0300/);
    assert.match(ev.find(t => /فحص شامل/.test(t)), /فحص شامل: عطل واحد · كود سابق واحد · كود معروف وطبيعي · 1 كمبيوتر يرد/);
    assert.match(ev.find(t => /فولت القطعة/.test(t)), /بين 12\.60 و 14\.40/);
  } finally { session.stop('test'); Object.assign(app, old); }
});
