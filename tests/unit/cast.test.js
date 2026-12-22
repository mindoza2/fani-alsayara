// Live broadcast: what leaves the phone is encrypted, never carries the chassis number, and nothing that comes back
// can reach the car.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { room, seal, open, packets, relay, newCode } from '../../car-tech/js/common/relay.js';
import { masker, hideVin } from '../../car-tech/js/live/cast.js';

const VIN = '1GTN29E01CZ900001', hex = s => [...s].map(c => c.charCodeAt(0).toString(16)).join('').toUpperCase();

test('only the same code opens a message, and the relay sees nothing readable', async () => {
  const a = await room(newCode()), b = await room(newCode());
  const box = await seal(a.key, { t: 'سر', codes: ['U0121'] });
  assert.deepEqual(await open(a.key, box), { t: 'سر', codes: ['U0121'] });
  assert.ok(!Buffer.from(box).toString('latin1').includes('U0121'));
  await assert.rejects(open(b.key, box)); assert.notEqual(a.topic, b.topic);
  const bad = box.slice(); bad[bad.length - 1] ^= 1; await assert.rejects(open(a.key, bad));
  await assert.rejects(room('123'), /رمز/);
});
test('the chassis number is hidden in text and in the raw adapter log', () => {
  const m = masker(() => null), h = hex(VIN);
  assert.equal(m('→ 0902'), '→ 0902');
  assert.doesNotMatch(m(`← 7E8 10 14 49 02 01 ${h.slice(0, 6)} | 7E8 21 ${h.slice(6, 20)}`), /31|47/);
  assert.equal(m('→ 010C'), '→ 010C'); assert.equal(m('← 7E8 04 41 0C 0B B8'), '← 7E8 04 41 0C 0B B8');
  for (const c of ['22F190', '0322F190', '1A90', '021A90', '0902 1']) { m('→ ' + c); assert.match(m('← 641 10 13 5A 90 31 47'), /محجوب/, c); }
  // a late frame of that answer landing in the next command, before and after the number is known
  m('→ 0100'); assert.match(m(`← 7E821${h.slice(6, 20)} | 7E8 06 41 00 BE 3E A8 13`), /محجوب/);
  const k = masker(() => VIN); k('→ 22F18C'); assert.match(k(`← 7E8 21 ${h.slice(6, 20).match(/../g).join(' ')}`), /محجوب/);
  assert.equal(k('← 541 81 C1 21 71 10 00 00'), '← 541 81 C1 21 71 10 00 00');
  assert.doesNotMatch(JSON.stringify(hideVin({ a: [`رقم ${VIN} هنا`], b: { [VIN]: VIN.toLowerCase() }, c: 'KMHLN41E8NU000001' })), /900001|NU000001/i);
});

// a broker in memory: enough of MQTT to connect, subscribe, publish and lose the line
function broker() {
  const conns = new Set(), b = { conns, down: false, ackless: false, sent: [] };
  b.WS = class {
    constructor(url) { this.url = url; this.readyState = 0; this.buf = new Uint8Array(0); this.subs = []; setTimeout(() => { if (b.down) return this.close(); this.readyState = 1; conns.add(this); this.onopen?.(); }); }
    close() { if (this.readyState === 3) return; this.readyState = 3; conns.delete(this); setTimeout(() => this.onclose?.()); }
    reply(...x) { const d = new Uint8Array(x.flat()); setTimeout(() => { for (const c of d) this.onmessage?.({ data: new Uint8Array([c]).buffer }); }); } // one byte at a time: packets never arrive whole
    send(d) {
      for (const p of packets(this, d)) {
        if (p.type === 1) this.reply(0x20, 2, 0, 0);
        if (p.type === 8) { this.subs.push(1); this.reply(0x90, 3, p.body[0], p.body[1], 1); }
        if (p.type === 3) { b.sent.push(p); if (b.ackless) continue; this.reply(0x40, 2, p.id >> 8, p.id & 255); for (const c of conns) if (c !== this && c.subs.length) c.reply([...p.raw]); }
        if (p.type === 14) this.close();
      }
    }
  };
  return b;
}
const until = async (f, ms = 3000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return; await new Promise(r => setTimeout(r, 5)); } assert.fail('timeout: ' + f); };

test('messages arrive in order, and what was not confirmed is sent again after the line drops', async () => {
  const b = broker(), got = [];
  const rx = relay({ urls: ['a'], subs: ['x'], WS: b.WS, retry: 10, onMsg: (t, d) => got.push(d[0]) });
  await until(() => rx.up);
  const tx = relay({ urls: ['a'], WS: b.WS, retry: 10 }); await until(() => tx.up);
  tx.publish('x', new Uint8Array([1])); await until(() => got.length === 1);
  b.ackless = true; tx.publish('x', new Uint8Array([2])); await until(() => b.sent.length === 2);
  b.ackless = false; [...b.conns].find(c => !c.subs.length).close();
  await until(() => got.includes(2)); await until(() => tx.waiting === 0);
  assert.deepEqual(got, [1, 2]); tx.stop(); rx.stop();
});
test('a dead relay is swapped for the other one, and stop really stops', async () => {
  const b = broker(), urls = [];
  const WS = class extends b.WS { constructor(u) { super(u); urls.push(u); if (u === 'dead') setTimeout(() => this.close()); } };
  const r = relay({ urls: ['dead', 'ok'], WS, retry: 5 }); await until(() => r.up);
  assert.equal(urls.at(-1), 'ok'); r.stop(); const n = urls.length; await new Promise(x => setTimeout(x, 60)); assert.equal(urls.length, n); assert.equal(b.conns.size, 0);
});
test('the broadcast can only talk, never drive the adapter', () => {
  const src = readFileSync(new URL('../../car-tech/js/live/cast.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /elm\??\.(send|request|at|physical)|\.obd\b|fullScan|clearDtc|connect\(|eval|Function\(/);
  assert.match(readFileSync(new URL('../../car-tech/js/ui/views-tools.js', import.meta.url), 'utf8'), /apiKey: '', cast: null/, 'the code stays out of backups');
});
