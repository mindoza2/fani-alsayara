// What the owner's recording of 22 Dec 2026 (cold start, 7 minutes of idle, KDIAG adapter) got wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';
import { ModuleLayer, moduleName } from '../../car-tech/js/protocol/uds.js';
import { computeStats, liveFindings, stateStats } from '../../car-tech/js/analysis/session-findings.js';
import { decodeId } from '../../car-tech/js/makes/gm/enhanced.js';
const { app } = await import('../../car-tech/js/scan/core.js');
const { startLive, stopLive } = await import('../../car-tech/js/live/poll.js');

const GM = { group: 'GM', make: 'GMC', year: 2012 }, BCM = { req: 0x241, res: 0x641, gm: true };
// the KDIAG: any request longer than 7 bytes is answered "?" by the adapter itself
function kdiag(answer) {
  const sent = [], st = { caf: true };
  const elm = new Elm({ write: async t => {
    const c = t.trim(); sent.push(c); let out = 'OK';
    if (/^ATCAF/.test(c)) st.caf = c === 'ATCAF1';
    else if (!/^AT/.test(c)) out = c.length > 14 ? '?' : answer(c, st);
    setTimeout(() => elm._onData(out + '\r\r>'), 0);
  } });
  elm.isCan = true; elm.proto = 6;
  return { elm, sent, st, mods: new ModuleLayer(elm) };
}
const refuse = c => ({ '1902FF': '641 03 7F 19 11', '1800FF00': '641 03 7F 18 11' })[c];
const LIST = '541 81 95 31 00 12\r541 81 00 00 00 5A';

test('GM codes: the short raw request passes an adapter that refuses 8 bytes', async () => {
  const { mods, st } = kdiag((c, s) => refuse(c) || (c === '03A9815A' && !s.caf ? LIST : '?'));
  const d = await mods.readDtcs(BCM, GM);
  assert.deepEqual([d.dtcs.map(x => x.code), d.error, st.caf], [['B1531'], undefined, true]);
});
test('GM codes: when raw frames are refused the adapter adds the length itself, and that form is remembered', async () => {
  const { mods, sent } = kdiag((c, s) => refuse(c) || (c === 'A9815A' && s.caf ? LIST : '?'));
  assert.deepEqual((await mods.readDtcs(BCM, GM)).dtcs.map(x => x.code), ['B1531']);
  const n = sent.length; await mods.readDtcs(BCM, GM);
  assert.ok(!sent.slice(n).includes('03A9815A'));
});
test('GM codes: refused by the adapter in every form is said so, without "read again"', async () => {
  const d = await kdiag(c => refuse(c) || '?').mods.readDtcs(BCM, GM);
  assert.match(d.error, /القطعة/); assert.match(d.error, /غير مقروءة/); assert.doesNotMatch(d.error, /أعد القراءة/);
});

test('a new live loop waits for the poll the old one still has on the wire', async () => {
  const old = { conn: app.conn, obd: app.obd }; let on = 0, most = 0, n = 0;
  app.conn = { state: 'on', ready: true, elm: null, noteEcuVolt() {}, noteAdapterVolt() {} };
  app.obd = { readPids: async () => { most = Math.max(most, ++on); await new Promise(r => setTimeout(r, 15)); on--; n++; return new Map(); } };
  try {
    startLive({ fast: [0x0c] }); startLive({ fast: [0x0d] }); const tok = startLive({ fast: [0x05] });
    for (let i = 0; i < 100 && n < 4; i++) await new Promise(r => setTimeout(r, 5));
    stopLive(tok); assert.ok(n >= 4); assert.equal(most, 1);
  } finally { stopLive(); await new Promise(r => setTimeout(r, 40)); Object.assign(app, old); }
});

test('a poll that failed does not hang the loop that replaced it', async () => {
  const old = { conn: app.conn, obd: app.obd }; let calls = 0;
  app.conn = { state: 'on', ready: true, elm: null, noteEcuVolt() {}, noteAdapterVolt() {} };
  app.obd = { readPids: async () => { calls++; await new Promise(r => setTimeout(r, 10)); if (calls === 1) throw new Error('link lost'); return new Map(); } };
  try {
    startLive({ fast: [0x0c] }); startLive({ fast: [0x0d] });
    await new Promise(r => setTimeout(r, 100));
    assert.ok(calls > 2);
  } finally { stopLive(); await new Promise(r => setTimeout(r, 40)); Object.assign(app, old); }
});

test('a GM computer that knows no standard identifier is asked its own diagnostic address', async () => {
  const { mods } = kdiag(c => c === '1AB0' ? '641 03 5A B0 40' : /^22/.test(c) ? '641 03 7F 22 31' : '641 03 7F 1A 31');
  const ident = await mods.identify(BCM);
  assert.equal(ident['1AB0'], '40'); assert.match(moduleName({ ...BCM, ident }, null, GM).name, /BCM/);
  const other = kdiag(() => '641 03 7F 22 31'); await other.mods.identify({ req: 0x241, res: 0x641 });
  assert.ok(!other.sent.some(c => /^1A/.test(c)), 'other makes are not asked');
});
test('a text field padded with zeros is text', () => {
  assert.equal(decodeId(0x98, [0x33, 0x39, 0x33, 0x36, 0x33, 0x35, 0x32, 0x39, 0x35, 0x00]), '393635295');
  assert.equal(decodeId(0xb0, [0x13]), '13'); assert.equal(decodeId(0xc1, [0x01, 0x5a, 0xfd, 0x00]), String(0x015afd00));
});

const T0 = 1_700_000_000_000;
const ser = (pid, f, n = 400, more = {}) => ({ pid, ecu: '7E8', name: 'p' + pid, unit: '', pts: Array.from({ length: n }, (_, i) => [T0 + i * 1000, f(i)]), ...more });
const rec = (list, more = {}) => ({ t: T0, tEnd: T0 + 400000, vehicle: GM, series: Object.fromEntries(list.map(s => [`7E8:${s.pid}`, s])), volt: [], codes: {}, ...more });
// 10 s key-on, start at 10 s with a flare to 1500, then idle
const rpm = i => (i < 10 ? 0 : i < 12 ? 1500 : 660 + (i % 2 ? 15 : -15)), volt = i => (i < 10 ? 12.2 : i === 10 ? 11.65 : 14.7);

test('the start itself is neither charging voltage nor revving', () => {
  const r = rec([ser(0x0c, rpm), ser(0x0d, () => 0), ser(0x05, () => 40), ser(0x42, volt)]), S = computeStats(r);
  assert.equal(S.ecmV.min, 14.7); assert.equal(stateStats(r).secs.rev, undefined);
  assert.equal(S.series.find(x => x.pid === 0x42).bad, 0);
});
test('a real rev while standing still counts', () => {
  const r = rec([ser(0x0c, i => (i > 200 && i < 210 ? 2500 : rpm(i))), ser(0x0d, () => 0), ser(0x05, () => 90)]);
  assert.ok(stateStats(r).secs.rev >= 8);
});
test('coolant still warming up is not "near its limit"; one that falls back is', () => {
  const of = f => computeStats(rec([ser(0x0c, () => 700), ser(0x05, f)])).series.find(x => x.pid === 5);
  assert.equal(of(i => Math.min(79, 11 + i * 0.2)).judged, 0);
  assert.equal(of(i => Math.min(92, 20 + i * 0.5)).warn, 0);
  assert.ok(of(i => (i < 100 ? 90 : 76)).warn > 200);
});
test('a calm idle is not called unstable for a spark that moves 12.5 degrees', () => {
  const r = rec([ser(0x0c, i => 662 + 23 * Math.sin(i)), ser(0x0d, () => 0), ser(0x05, () => 78), ser(0x0e, i => 18.75 + 6.25 * Math.sin(i))]);
  assert.ok(!liveFindings(r).some(f => /الخمول يتذبذب/.test(f.t)));
});
test('charging advice does not ask 14.7 V to rise to 14.5', () => {
  const say = v => liveFindings(rec([ser(0x0c, () => 700), ser(0x42, () => v)])).find(f => /^الشحن والمكينة/.test(f.t)).d;
  assert.doesNotMatch(say(14.7), /لازم يرتفع/); assert.match(say(12.7), /لازم يرتفع/);
});
test('voltages that came from the engine computer are not signed as the adapter\'s', () => {
  const v = Array.from({ length: 50 }, (_, i) => [T0 + i * 1000, 14.6 + (i % 2) / 10, 'ecm']);
  assert.equal(computeStats(rec([ser(0x0c, () => 700)], { volt: v })).vFrom, 'ecm');
  assert.equal(computeStats(rec([ser(0x0c, () => 700)], { volt: v.map(p => [p[0], p[1], 'adapter']) })).vFrom, 'adapter');
});
