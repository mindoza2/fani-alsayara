import test from 'node:test';
import assert from 'node:assert/strict';
import { Obd } from '../../car-tech/js/protocol/obd.js';
import { noFaultText } from '../../car-tech/js/common/util.js';

test('Mode 03 refusal (7F 03 xx) is not stored as an empty, "clean" list', async () => {
  const elm = { isCan: true, functional: async () => {}, request: async () => ({ ok: true, msgs: [{ ecu: '7E8', neg: true, nrc: 0x22, bytes: [0x7f, 0x03, 0x22] }, { ecu: '7EA', bytes: [0x43, 0x00] }] }) };
  const o = new Obd(elm);
  const r = await o.readDtcs('03');
  assert.equal(r.map.has('7E8'), false);
  assert.deepEqual(r.map.get('7EA'), []);
});
test('"no faults" names the computers that were not read', () => {
  assert.equal(noFaultText([{ status: 'ok' }]), 'لا توجد أعطال');
  assert.match(noFaultText([{ status: 'ok' }, { status: 'partial' }]), /كمبيوتر واحد أعطاله غير مقروءة/);
});
