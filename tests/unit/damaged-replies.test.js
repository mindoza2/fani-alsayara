// Cheap adapters drop characters now and then. A damaged line must be refused, never shown as a reading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';

const can = (is29 = false) => { const e = new Elm({}); e.isCan = true; e.is29 = is29; return e; };
const bytes = (raw, e = can()) => e.parse(raw, 'X').msgs.map(m => m.bytes);

test('undamaged replies pass: trimmed to their length (this KDIAG) or padded to 8 bytes', () => {
  assert.deepEqual(bytes('7E8 04 41 0C 0B B8'), [[0x41, 0x0c, 0x0b, 0xb8]]);
  assert.deepEqual(bytes('7E8 04 41 0C 0B B8 AA AA AA'), [[0x41, 0x0c, 0x0b, 0xb8]]);
  assert.deepEqual(bytes('7E804410C0BB8'), [[0x41, 0x0c, 0x0b, 0xb8]]); // an adapter that ignores ATS1
  assert.deepEqual(bytes('18 DA F1 10 04 41 0C 0B B8', can(true)), [[0x41, 0x0c, 0x0b, 0xb8]]);
});
test('a lost digit, a lost byte, two lines run together: refused and said so', () => {
  for (const raw of ['7E8 04 41 0C BB8', '7E8 04 41 0C BB8 00 00 00', '7E8 04 41 0C B8', '7E8 04 41 0C B8 00 00 00',
    '7E804410CBB8', '7E8 04 41 0C 0B B8 E9 04 41 0C 0B B8', '7E8 00 41 0C']) {
    const r = can().parse(raw, 'X');
    assert.equal(r.msgs.length, 0, raw); assert.equal(r.garbled, true, raw); assert.match(r.error, /مشوّه/, raw);
  }
  assert.equal(can(true).parse('18 DA F1 10 04 41 0C BB8', 'X').msgs.length, 0);
});
test('one damaged computer does not take the healthy one with it', () => {
  const r = can().parse('7E8 04 41 0C BB8\r7EA 03 41 0D 3C', 'X');
  assert.deepEqual(r.msgs.map(m => m.ecu), ['7EA']); assert.equal(r.garbled, true);
});
test('a long reply that lost a byte in the middle is not completed from the padding', () => {
  const f = ['7E8 10 0B 49 02 01 11 12 13', '7E8 21 14 15 16 17 18 00 00'];
  assert.equal(bytes(f.join('\r')).length, 1);
  assert.equal(bytes(['7E8 10 14 49 02 01 11 12 13', '7E8 21 14 15 16 17 18 19', '7E8 22 1B 1C 1D 1E 1F 20 21'].join('\r')).length, 0);
  assert.equal(bytes(['7E8 10 0B 49 02 01 11 12 13', '7E8 21 14 15 16 17 18'].join('\r')).length, 1); // trimmed last frame
});

const scripted = replies => { const e = can(); e.sent = []; e.send = async c => { e.sent.push(c); return replies.shift() ?? 'NO DATA'; }; return e; };
test('a damaged answer to a read is asked once more', async () => {
  const e = scripted(['7E8 04 41 0C BB8', '7E8 04 41 0C 0B B8']);
  const r = await e.request('010C');
  assert.deepEqual(r.msgs[0].bytes, [0x41, 0x0c, 0x0b, 0xb8]); assert.equal(e.sent.length, 2);
});
test('a command that changes the car is never sent twice because of a damaged answer', async () => {
  for (const c of ['04', '14FFFFFF', '2E123401', '31010203', '2F010003', '1003']) {
    const e = scripted(['7E8 01 4']); await e.request(c); assert.deepEqual(e.sent, [c]);
  }
});
