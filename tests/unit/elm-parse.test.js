import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';
import { Obd } from '../../car-tech/js/protocol/obd.js';

const can = () => { const e = new Elm({}); e.isCan = true; return e; };

test('ISO-TP: a multi-frame VIN is assembled in order', () => {
  const r = can().parse('7E8 10 14 49 02 01 31 47 54\r7E8 21 4E 32 39 45 30 37\r7E8 22 43 5A 31 35 34 33\r7E8 23 31 35 00 00 00 00', '0902');
  assert.equal(r.msgs.length, 1);
  assert.equal(String.fromCharCode(...r.msgs[0].bytes.slice(3)), '1GTN29E01CZ900001');
});
test('ISO-TP: a lost middle frame drops the message instead of gluing wrong bytes', () => {
  const r = can().parse('7E8 10 14 49 02 01 31 47 54\r7E8 22 43 5A 31 35 34 33\r7E8 23 31 35 00 00 00 00', '0902');
  assert.equal(r.msgs.length, 0);
  assert.match(r.error, /ناقص/);
});
test('ISO-TP: a message that stops early is not shown as complete', () => {
  const r = can().parse('7E8 10 14 49 02 01 31 47 54\r7E8 21 4E 32 39 45 30 37', '0902');
  assert.equal(r.msgs.length, 0);
});
test('Mode 03 on CAN: count byte then two codes', async () => {
  const e = can(); e.functional = async () => {}; e.request = async c => e.parse('7E8 06 43 02 04 30 34 01', c);
  const r = await new Obd(e).readDtcs('03');
  assert.deepEqual(r.map.get('7E8'), ['P0430', 'P3401']);
});
