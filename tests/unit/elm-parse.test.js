import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';
import { Obd } from '../../car-tech/js/protocol/obd.js';

const can = () => { const e = new Elm({}); e.isCan = true; return e; };

// ISO-TP frames of a Mode 09 VIN answer (49 02 01 + 17 characters), split the way the adapter prints them
const VIN = '1GTN29E01CZ900001';
const vinFrames = () => { const d = [0x49, 0x02, 0x01, ...[...VIN].map(c => c.charCodeAt(0))], h = x => x.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  const f = ['7E8 10 14 ' + h(d.slice(0, 6))]; for (let i = 6, sn = 1; i < d.length; i += 7, sn++) f.push(`7E8 2${sn} ` + h([...d.slice(i, i + 7), 0, 0, 0, 0, 0, 0].slice(0, 7))); return f; };
test('ISO-TP: a multi-frame VIN is assembled in order', () => {
  const r = can().parse(vinFrames().join('\r'), '0902');
  assert.equal(r.msgs.length, 1);
  assert.equal(String.fromCharCode(...r.msgs[0].bytes.slice(3)), VIN);
});
test('ISO-TP: a lost middle frame drops the message instead of gluing wrong bytes', () => {
  const f = vinFrames(); const r = can().parse([f[0], f[2], f[3]].join('\r'), '0902');
  assert.equal(r.msgs.length, 0);
  assert.match(r.error, /ناقص/);
});
test('ISO-TP: a message that stops early is not shown as complete', () => {
  const r = can().parse(vinFrames().slice(0, 2).join('\r'), '0902');
  assert.equal(r.msgs.length, 0);
});
test('Mode 03 on CAN: count byte then two codes', async () => {
  const e = can(); e.functional = async () => {}; e.request = async c => e.parse('7E8 06 43 02 04 30 34 01', c);
  const r = await new Obd(e).readDtcs('03');
  assert.deepEqual(r.map.get('7E8'), ['P0430', 'P3401']);
});
