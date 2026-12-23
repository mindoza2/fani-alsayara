// Faults of the v23 audit in the adapter and protocol layers. Each test failed on v23.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adapter, fakeDevice, useDevice, answers } from '../helpers/fakes.js';
const { Obd, m6State } = await import('../../car-tech/js/protocol/obd.js');
const { ModuleLayer } = await import('../../car-tech/js/protocol/uds.js');
const { terminalCheck } = await import('../../car-tech/js/protocol/safety.js');
const { sleep } = await import('../../car-tech/js/common/util.js');
const core = await import('../../car-tech/js/scan/core.js'); const { app } = core;
const ecm = { req: 0x7e0, res: 0x7e8 };

test('5. a low-voltage reset while nothing is pending: the adapter is set up again before the next request', async () => {
  let wiped = false;
  const { elm, sent } = adapter(c => { if (c === 'ATH1') { wiped = false; return 'OK'; } if (c === '010C') return wiped ? '41 0C 0B B8' : '7E8 04 41 0C 0B B8'; });
  await elm.functional(); await elm.request('010C');
  wiped = true; elm._onData('\r\rLV RESET\r\r>');
  const r = await elm.request('010C');
  assert.equal(r.ok, true); assert.equal(r.msgs[0].ecu, '7E8'); assert.ok(sent.includes('ATH1'));
});
test('5b. the same when the reset arrives as the answer to the voltage question', async () => {
  let wiped = false;
  const { elm } = adapter(c => { if (c === 'ATRV') { wiped = true; return 'LV RESET'; } if (c === 'ATH1') { wiped = false; return 'OK'; } if (c === '010C') return wiped ? '41 0C 0B B8' : '7E8 04 41 0C 0B B8'; });
  await elm.functional();
  assert.equal(await elm.voltage(), null);
  assert.equal((await elm.request('010C')).msgs[0]?.ecu, '7E8');
});
test('5c. a reset in the middle of talking to one computer keeps talking to that computer', async () => {
  const { elm, sent } = adapter(c => c === '221470' ? '7E8 04 62 14 70 32' : undefined);
  await elm.physical(0x7e0, 0x7e8); elm._onData('LV RESET\r\r>');
  const n = sent.length, r = await elm.request('221470');
  assert.equal(r.ok, true); assert.ok(sent.slice(n).includes('ATSH7E0'), sent.slice(n).join(' ')); assert.ok(sent.slice(n).includes('ATCRA7E8'));
});
test('31. the adapter version text is never shown as a battery voltage', async () => {
  for (const [a, v] of [['ELM327 v1.5', null], ['327V', null], ['12.6V', 12.6], ['0.0V', null], ['28.1V', 28.1]]) assert.equal(await adapter(c => c === 'ATRV' ? a : undefined).elm.voltage(), v, a);
});
test('17. a command that changes something is sent once, even when the computer says "still working"', async () => {
  for (const [re, call] of [[/^3101/, m => m.startRoutine(ecm, 0x0203)], [/^2F123403/, m => m.ioControl(ecm, 0x1234, '01', 0)], [/^2E/, m => m.writeDid(ecm, 0x1234, '01')], [/^14/, m => m.clearDtcs(ecm, 'UDS')]]) {
    const { elm, sent } = adapter(c => re.test(c) ? `7E8 03 7F ${c.slice(0, 2)} 78` : c === '1003' ? '7E8 06 50 03 00 32 01 F4' : undefined);
    const r = await call(new ModuleLayer(elm));
    assert.equal(sent.filter(c => re.test(c)).length, 1, String(re));
    assert.equal(r.ok, false); assert.equal(r.unknown, true); assert.match(r.error, /ما وصلت|ما تأكد/);
    assert.ok(sent.lastIndexOf('ATAT1') > sent.lastIndexOf('ATAT0'), 'timing restored');
  }
});
test('17b. the final answer that follows "still working" is the one used, and reads are still asked again', async () => {
  const { elm } = adapter(c => /^3101/.test(c) ? '7E8 03 7F 31 78\r7E8 05 71 01 02 03 00' : c === '1003' ? '7E8 06 50 03 00 32 01 F4' : undefined);
  assert.equal((await new ModuleLayer(elm).startRoutine(ecm, 0x0203)).ok, true);
  let n = 0; const b = adapter(c => c === '22F190' ? (n++ ? '7E8 04 62 F1 90 41' : '7E8 03 7F 22 78') : undefined);
  await b.elm.physical(0x7e0, 0x7e8); assert.equal((await new ModuleLayer(b.elm)._req(ecm, '22F190')).m.neg, undefined); assert.equal(n, 2);
});
test('16. one lost answer in the list of supported values does not hide values: it is asked again', async () => {
  let n = 0;
  const car = c => c === '0100' ? '7E8 06 41 00 BE 3F A8 13' : c === '0120' ? (n++ ? '7E8 06 41 20 90 17 E0 19' : 'NO DATA') : c === '0140' ? '7E8 06 41 40 FE D0 80 00' : undefined;
  assert.equal((await new Obd(adapter(car).elm).discoverPids()).get('7E8').has(0x42), true);
  const dead = await new Obd(adapter(c => c === '0120' ? 'NO DATA' : car(c)).elm).discoverPids();
  assert.equal(dead.lost, 0x20, 'a list that never arrived is marked');
});
test('32. secondary O2 trims are two bytes: the value after them is not lost', async () => {
  const { elm } = adapter(c => c.startsWith('0155') ? '7E8 07 41 55 80 80 0C 0B B8' : undefined);
  const r = await new Obd(elm).readPids([0x55, 0x0c]);
  assert.deepEqual([...r.values()].map(v => [v.pid, v.value]), [[0x55, 0], [0x0c, 750]]);
});
test('33. STN and @3 commands that send raw requests or are stored for good are refused', () => {
  for (const c of ['STPXH:7E0,D:3101E200', 'STPXD:04', 'STWBR', 'STBR115200', 'STSLCS', 'AT@3SOMETHING', 'STUFC', 'STPBR500000']) assert.ok(terminalCheck(c).block, c);
  for (const c of ['STI', 'STDI', 'ATRV', 'AT@1', 'AT@2', 'ATSH7E0', '0100']) assert.ok(!terminalCheck(c).block, c);
});
test('25. a self-test in an unknown unit is never called a failure', async () => {
  const run = async uas => { const { elm } = adapter(c => c === '0600' ? '7E8 06 46 00 80 00 00 00' : c === '0601' ? `7E8 10 0A 46 01 80 ${uas} FF FB\r7E8 21 FF EC 00 14 00 00 00` : undefined); return (await new Obd(elm).mode06()).map.get('7E8')[0]; };
  const known = await run('8B'), signed = await run('9F'), plain = await run('7F');
  assert.equal(m6State(known), 'pass');
  assert.equal(signed.value, -5); assert.equal(signed.pass, true); // 0x80 and up are signed (SAE J1979 Annex E)
  assert.equal(m6State(signed), 'pass'); assert.equal(m6State(plain), 'unit');
});
test('35. opening the same adapter again: its late "disconnected" event does not break the new connection', async () => {
  const dev = fakeDevice(() => {}, 150), seen = [];
  const { bus } = await import('../../car-tech/js/common/util.js');
  useDevice(dev); await core.connectBle(); app.conn.state = 'err';
  const off = bus.on('conn', ({ state }) => seen.push(state));
  useDevice(dev); await core.connectBle(); await sleep(400);
  assert.ok(!seen.includes('reconnecting'), seen.join(' ')); assert.equal(app.conn.state, 'on');
  dev.gatt.disconnect(); await sleep(400); assert.equal(app.conn.state, 'reconnecting', 'a real loss is still noticed');
  off(); await core.disconnect();
});
test('15. a GM reading that answered before is not dropped after lost answers, one that never did is asked again later', async () => {
  const { readGmBatch, resetGm } = await import('../../car-tech/js/makes/gm/enhanced.js');
  let mute = false, late = false, asked = 0;
  const { elm } = adapter(c => c === '221470' ? (asked++, mute ? undefined : '7E8 04 62 14 70 32') : c === '221154' && late ? '7E8 04 62 11 54 80' : undefined);
  Object.assign(app, { vehicle: { make: 'GMC', group: 'GM', year: 2012 }, conn: { ready: true, state: 'on', elm } }); resetGm();
  const seen = async n => { const s = new Set(); for (let i = 0; i < n; i++) for (const v of await readGmBatch(4)) s.add(v.pid); return s; };
  assert.ok((await seen(10)).has('221470'));
  mute = true; const a = asked; for (let i = 0; i < 40 && asked < a + 3; i++) await readGmBatch(4);
  assert.equal(asked, a + 3); mute = false; late = true;
  const s = await seen(800);
  assert.ok(s.has('221470'), 'came back'); assert.ok(s.has('221154'), 'asked again');
});
