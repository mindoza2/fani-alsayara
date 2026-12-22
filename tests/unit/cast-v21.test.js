// Live broadcast: no part of the chassis number leaves the phone, and a refused pairing code says what is wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../car-tech/js/common/relay.js';
import { masker, hideVin, startCast, stopCast } from '../../car-tech/js/live/cast.js';
import { decodeVin } from '../../car-tech/js/vehicle/vin.js';
import { store } from '../../car-tech/js/common/store.js';
import { bus } from '../../car-tech/js/common/util.js';
import { app } from '../../car-tech/js/scan/core.js';
const { newCode, room, open, packets, goodCode } = R;

const VIN = '1GTN29E01CZ900001', HID = /محجوب/, bytes = s => [...s].map(c => c.charCodeAt(0).toString(16)).join(' ').toUpperCase();
const hide = (x, o = { vin: VIN }) => hideVin(x, o);

test('vinInfo keeps the facts and loses the number', () => {
  const v = hide({ q: [[1, 'state', { vehicle: { vinInfo: decodeVin(VIN), year: 2012 } }]] }).q[0][2].vehicle;
  assert.doesNotMatch(JSON.stringify(v), /900001/); assert.equal(v.vinInfo.year, 2012); assert.ok(v.vinInfo.make);
});
test('the last 6, the last 8 and cut or spaced copies are hidden in any field', () => {
  for (const s of ['900001', 'CZ900001', 'cz900001', 'Z900001', '90 00 01', '900-001', '9 0 0 0 0 1', 'CZ-900001', '1GTN29E01 CZ900001', '1GTN-29E0-1CZ9-0000-1', '1GTN29E01CZ90000', '\u200e900001\u200e', 'VIN:900001', 'sn_900001'])
    for (const o of [{ a: `الرقم ${s} هنا` }, [s], { [s]: 1 }]) { const j = JSON.stringify(hide(o)); assert.match(j, HID, s); assert.doesNotMatch(j, /9[\s-]?0[\s-]?0[\s-]?0[\s-]?0/, s); }
  assert.match(JSON.stringify(hide({ n: 900001 })), HID);
});
test('ordinary readings and part numbers stay as they are', () => {
  const o = { live: ['العداد=1900001 km', 'x=12.900001', 'y=900001.5', 'العداد=290000 km', 'دوران=900 rpm'], part: ['12900001', '9000012', 'A900001B'], t: 1793900001000, n: [900, 1, null, true], dtc: 'P0430', rows: '90\n00\n01', nums: '45 48 50 52 41 44 39 57' };
  assert.deepEqual(hide(o), o); assert.deepEqual(hide(o, {}), o);
});
test('the adapter log on the screen and inside messages is masked too', () => {
  const cf = `7E8 22 ${bytes(VIN.slice(-7))}`;
  const s = hide(`سجل\n→ 010C\n← 7E8 04 41 0C 0B B8\n→ 0902\n← 7E8 10 14 49 02 01 31 47 54 | ${cf}\nانتهى`);
  assert.match(s, HID); assert.match(s, /0B B8/); assert.match(s, /انتهى/); assert.doesNotMatch(s, /30 30|31 47/);
  assert.doesNotMatch(hide(`رد غريب: ${cf}`), /30 30/);
  assert.doesNotMatch(hide(`> 0902\n7E8 10 14 49 02 01 31 47 54\r7E8 21 4E 32 39 45 30 31 43\r${cf}`), /30 30|31 47|4E 32/);
  assert.doesNotMatch(hide(`← 7E8 10 14 49 02 01 31 47 54 | ${cf}`, {}), /30 30|31 47/, 'on screen before the number is known');
});
test('a log line holding the serial alone, or only the last characters', () => {
  const m = masker(() => VIN), u = masker(() => null); m('→ 010C'); u('→ 010C');
  assert.match(m(`← 641 07 62 F0 01 ${bytes('0001')}`), HID);
  assert.match(m(`← 641 10 09 62 F0 01 ${bytes('900')} | 641 21 ${bytes('001')}`), HID);
  for (const f of ['7E8 22 30 30 31', '7E8 22 30 31', '7E8 22 30 30 31 00 00 00 00', '7E8 23 30 31 AA AA AA AA AA', '18DAF110 22 30 30 31 55 55 55 55']) for (const k of [m, u]) assert.match(k(`← ${f} | 7E8 04 41 0C 0B B8`), HID, f);
  // the answer names itself, whatever was asked last
  for (const f of ['7E8 10 14 49 02 01 31 47 54', '7E8 10 14 62 F1 90 31 47 54', '641 10 13 5A 90 31 47 54 4E', '48 6B 10 49 02 05 30 30 30 31 7A']) assert.match(u(`← ${f}`), HID, f);
  for (const f of ['7E8 04 41 0C 0B B8', '541 81 C1 21 71 10 00 00', '7E8 06 41 00 BE 3E A8 13', '7E8 10 0A 62 F1 87 31 32 33 | 7E8 21 34 35 30 31', '641 05 62 28 49 02 01', '641 03 7F 19 11']) for (const k of [m, u]) assert.equal(k(`← ${f}`), `← ${f}`);
});
test('a line queued before the number was known is hidden with the number known at sending', () => {
  const u = masker(() => null); u('→ 22F001'); const line = u(`← 641 07 62 F0 01 ${bytes('0001')}`); assert.doesNotMatch(line, HID);
  assert.match(hide({ q: [[1, 'log', line]] }).q[0][2], HID);
  assert.match(hideVin('900001', { vin: null, others: [VIN] }), HID, 'a car this phone met before');
});

test('the whole broadcast: nothing of the number reaches the relay', async () => {
  const sent = [], G = globalThis, code = newCode(), { key } = await room(code), mem = new Map();
  G.WebSocket = class {
    constructor() { this.buf = new Uint8Array(0); setTimeout(() => this.onopen()); } close() {}
    reply(...x) { setTimeout(() => this.onmessage?.({ data: new Uint8Array(x).buffer })); }
    send(d) { for (const p of packets(this, d)) { if (p.type === 1) this.reply(0x20, 2, 0, 0); if (p.type === 3) { sent.push(p.data); this.reply(0x40, 2, p.id >> 8, p.id & 255); } } }
  };
  G.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  G.addEventListener = G.removeEventListener = () => {}; G.location = { hash: '#/connect' }; G.innerWidth = G.innerHeight = G.devicePixelRatio = 1; G.caches = undefined;
  const content = { innerText: `رقم الهيكل ${VIN.slice(-8)}`, querySelectorAll: () => [] };
  G.document = { visibilityState: 'visible', documentElement: { clientWidth: 400 }, addEventListener() {}, removeEventListener() {}, querySelector: () => content, getElementById: () => null };
  await store.put('vehicles', { id: 'old', vin: '1GTN29E01CZ900777' });
  app.vehicle = {};
  await startCast(code);
  bus.emit('toast', { msg: 'قطعة 900001', kind: 'ok' }); bus.emit('toast', { msg: 'سيارة ثانية 900777', kind: 'ok' });
  app.vehicle = { vin: VIN, year: 2012, vinInfo: decodeVin(VIN), mods: { swap: true, notes: 'جوال خالد 0500000000' } }; bus.emit('data');
  await new Promise(r => setTimeout(r, 4500));
  app.vehicle = {}; bus.emit('toast', { msg: 'بعد الفصل 900001', kind: 'ok' }); // disconnecting forgets the car
  stopCast(); await new Promise(r => setTimeout(r, 900));
  const all = []; for (const d of sent) all.push(await open(key, d));
  const j = JSON.stringify(all);
  for (const k of ['toast', 'state', 'stop']) assert.ok(all.some(m => m.q.some(x => x[1] === k)), k);
  assert.match(j, /بعد الفصل/); assert.match(j, /2012/); assert.match(j, /"swap":true/);
  assert.doesNotMatch(j, /900001|900777|0500000000/); assert.ok(!j.includes(code));
});

/* ---------- the pairing code ---------- */
const C = 'aB3_xY7-kLmN0pQrStUvWxYz12345678', DD = 'aB3_xY7--LmN0pQrStUvWxYz1234567-';
const clean = s => R.cleanCode(s);
test('what people really paste is cleaned, and the case never changes', () => {
  assert.ok(goodCode(C) && goodCode(DD));
  for (const s of [C, `  ${C}\n`, `\u200f${C}\u200e`, `\u2066${C}\u2069`, `\u202a${C}\u202c`, `\ufeff${C.slice(0, 9)}\u200b${C.slice(9)}`, `"${C}"`, `“${C}”`, `\`${C}\``, `«${C}»`, `${C.slice(0, 16)}\n${C.slice(16)}`,
    `https://example.test/app/#/settings?cast=${C}`, `https://example.test/app/#/settings?x=1&cast=${encodeURIComponent(C)}&y=2`]) assert.deepEqual(clean(s), { code: C }, JSON.stringify(s));
  assert.equal(clean(C.replace('-', '–')).code, C); assert.equal(clean(DD.replace('--', '—').replace(/-$/, '—')).code, undefined, 'two readings: refused');
  const one = DD.slice(0, 31) + 'x'; assert.equal(clean(one.replace('--', '—')).code, one);
});
test('a refused code says exactly why and never repeats it', () => {
  assert.match(clean('').why, /فاضي/); assert.match(clean(null).why, /فاضي/); assert.match(clean(' \u200f ').why, /فاضي/);
  assert.equal(clean(C.slice(1)).why, 'الرمز 31 حرف، والمفروض 32'); assert.equal(clean(C + 'ab').why, 'الرمز 34 حرف، والمفروض 32');
  assert.match(clean(C.slice(1) + '!').why, /مو مسموح/); assert.match(clean('السلام عليكم').why, /مو مسموح/);
  assert.match(clean(DD.replace('--', '—').replace(/-$/, '—')).why, /شرط/);
  for (const s of [C.slice(1), C + 'ab', C + '!']) assert.ok(!clean(s).why.includes(C.slice(4, 12)));
});
