// Software numbers are numbers whatever their bytes spell, and an answer lost on the way is asked for again, then said.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';
import { Obd, m6State, M6_LABEL } from '../../car-tech/js/protocol/obd.js';
import { ModuleLayer } from '../../car-tech/js/protocol/uds.js';
import { bindApp, identifyModules } from '../../car-tech/js/makes/index.js';

const GM = { group: 'GM', make: 'GMC', year: 2012 }, LOST = '\nTIMEOUT';
// the real parser over scripted adapter output; answer(command, how many times it was asked)
function car(answer) {
  const sent = [], elm = new Elm({}); elm.isCan = true; elm.proto = 6;
  elm.send = async c => { if (/^AT/.test(c)) return 'OK\r'; sent.push(c); return answer(c, sent.filter(x => x === c).length); };
  return { elm, sent, asked: c => sent.filter(x => x === c).length };
}
const BCM = { req: 0x241, res: 0x641, gm: true };
const idCar = (map, neg = '641 03 7F 1A 31') => car((c, n) => (typeof map[c] === 'function' ? map[c](n) : map[c]) || (/^22/.test(c) ? '641 03 7F 22 31' : neg));

test('a software number is a number on the module path, even when some or all bytes are printable', async () => {
  for (const [hex, want] of [['01 3F 3C 5D', '20921437'], ['00 C1 12 C1', '12653249'], ['01 5A FD 13', '22740243'], ['01 72 32 FA', '24261370'], ['41 42 43 44', '1094861636']]) {
    const { elm } = idCar({ '1AC1': '641 06 5A C1 ' + hex });
    assert.equal((await new ModuleLayer(elm).identify(BCM))['1AC1'], want);
  }
});
test('text identifiers stay text and a blank number stays blank', async () => {
  const { elm } = idCar({ '1AB4': '641 06 5A B4 41 42 43 44', '1AC1': '641 06 5A C1 FF FF FF FF' });
  const id = await new ModuleLayer(elm).identify(BCM);
  assert.equal(id['1AB4'], 'ABCD'); assert.equal(id['1AC1'], 'FF FF FF FF');
});
test('the full identification: number for the engine computer and for a scanned module, trace number asked again', async () => {
  const { elm, asked } = car((c, n) => ({ '1AC1': '7E8 06 5A C1 41 42 43 44', '1A92': '7E8 06 5A 92 41 42 43 44', '1AB4': n === 1 ? LOST : '7E8 06 5A B4 31 32 33 34' })[c] || '7E8 03 7F 1A 31');
  const scanned = await new ModuleLayer(idCar({ '1AC1': '641 06 5A C1 01 3F 3C 5D' }).elm).identify(BCM);
  bindApp({ conn: { elm }, vehicle: GM, ecus: new Map([['std:7E8', { std: true, ecu: '7E8', name: 'x' }], ['m', { key: 'm', name: 'y', ident: scanned }]]) });
  const [ecm, bcm] = await identifyModules(GM, () => {}, () => {});
  assert.deepEqual(ecm.fields, [['المورّد', 'ABCD'], ['رقم التتبع', '1234'], ['رقم برنامج 1', '1094861636']]);
  assert.deepEqual(bcm.fields, [['رقم برنامج 1', '20921437']]);
  assert.equal(asked('1AB4'), 2); assert.equal(asked('1A97'), 1, 'a refusal is an answer');
});
test('module identity: a timeout is asked once more, silence from the car is not', async () => {
  const a = idCar({ '1AB4': n => n === 1 ? LOST : '641 06 5A B4 41 42 43 44' });
  assert.equal((await new ModuleLayer(a.elm).identify(BCM))['1AB4'], 'ABCD');
  const b = idCar({ '1AB4': LOST, '1AC1': 'NO DATA' }); await new ModuleLayer(b.elm).identify(BCM);
  assert.equal(b.asked('1AB4'), 2); assert.equal(b.asked('1AC1'), 1);
});

// tests 41–44 announced; bits 41,42,43,44
const LIST = { '0600': '7E8 06 46 00 00 00 00 01', '0620': '7E8 06 46 20 00 00 00 01', '0640': '7E8 06 46 40 F0 00 00 00' };
const pass = mid => `7E8 10 0A 46 ${mid} 80 01 00 05\r7E8 21 00 01 00 09 00 00 00`;
const m6 = over => car((c, n) => (over[c] ? over[c](n) : LIST[c] || pass(c.slice(2))));
const read = async c => (await new Obd(c.elm).mode06()).map.get('7E8');

test('Mode 6: a lost answer is asked again; lost twice it is a row that says so', async () => {
  const once = m6({ '0641': n => n === 1 ? LOST : pass('41') });
  assert.deepEqual((await read(once)).map(m6State), ['pass', 'pass', 'pass', 'pass']); assert.equal(once.asked('0641'), 2);
  const c = m6({ '0641': () => LOST }), rows = await read(c);
  assert.equal(c.asked('0641'), 2);
  assert.deepEqual(rows[0], { mid: 0x41, tid: null, midName: 'مراقب سخّان حساس الأكسجين بنك1 حساس1', tidName: '', noAnswer: true });
  assert.deepEqual(rows.map(m6State), ['noanswer', 'pass', 'pass', 'pass']);
  assert.deepEqual(M6_LABEL.noanswer, ['warn', 'ما انقرأ']);
});
test('Mode 6: silence is a row without a second try, a refusal is neither', async () => {
  const c = m6({ '0641': () => 'NO DATA', '0642': () => '7E8 03 7F 06 12' }), rows = await read(c);
  assert.deepEqual(rows.map(r => [r.mid, m6State(r)]), [[0x41, 'noanswer'], [0x43, 'pass'], [0x44, 'pass']]);
  assert.equal(c.asked('0641'), 1); assert.equal(c.asked('0642'), 1);
});
test('Mode 6: a full answer whose prompt was lost is used as it is', async () => {
  const c = m6({ '0641': () => pass('41') + LOST });
  assert.equal((await read(c)).length, 4); assert.equal(c.asked('0641'), 1);
});
test('Mode 6: a dropped link stops the reading instead of walking every test', async () => {
  const c = m6(Object.fromEntries(['0642', '0643', '0644'].map(k => [k, () => 'WRITEFAIL x'])));
  await assert.rejects(read(c), /انقطع/); assert.equal(c.asked('0643'), 0);
  const boom = m6({ '0642': () => { throw new Error('gone'); } }); await assert.rejects(read(boom), /gone/); assert.equal(boom.asked('0643'), 0);
});
test('Mode 6: a lost list of tests is not "the car has none"', async () => {
  const again = m6({ '0600': n => n === 1 ? LOST : LIST['0600'] }); assert.equal((await read(again)).length, 4);
  await assert.rejects(read(m6({ '0600': () => LOST })), /ما وصلت/);
  assert.deepEqual((await read(m6({ '0640': () => LOST }))).map(r => [r.midName, m6State(r)]), [['بقية الاختبارات الذاتية', 'noanswer']]);
});
