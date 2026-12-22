// GM module codes: $A9 $81 (GMW3110 8.18). One raw frame per code on 0x5xx, a zero code ends the list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';
import { ModuleLayer } from '../../car-tech/js/protocol/uds.js';

const GM = { group: 'GM', make: 'GMC' }, BCM = { req: 0x241, res: 0x641 };
// A real Elm on a scripted adapter that keeps the same state a real one does. `a9(n)` = raw lines of the nth $A9 read.
function rig(a9, { cafFails = 0, mod = BCM } = {}) {
  const st = { caf: true, st: '32', at: '1', filter: null, sent: [], reads: 0 }, r3 = mod.res.toString(16).toUpperCase();
  const elm = new Elm({ write: async t => {
    const c = t.trim(); st.sent.push(c); let out = 'OK';
    if (c === 'ATCAF0') st.caf = false;
    else if (c === 'ATCAF1') { if (cafFails-- > 0) out = 'STOPPED'; else st.caf = true; }
    else if (/^ATST/.test(c)) st.st = c.slice(4); else if (/^ATAT/.test(c)) st.at = c.slice(4);
    else if (/^AT(CRA|CF|CM)/.test(c)) st.filter = c; else if (c === 'ATWS') Object.assign(st, { caf: true, filter: null });
    else if (/^AT/.test(c)) ;
    else if (c === '03A9815A00000000') out = st.caf ? '?' : a9(st.reads++);
    else if (!st.caf) out = '?';
    else if (c === '1902FF') out = `${r3} 03 7F 19 11`;
    else if (c === '1800FF00') out = `${r3} 03 7F 18 11`;
    else if (c === '04') out = `${r3} 01 44`;
    else out = 'NO DATA';
    setTimeout(() => elm._onData(out + '\r\r>'), 0);
  } });
  elm.isCan = true; elm.proto = 6;
  return { st, elm, mods: new ModuleLayer(elm) };
}
const END = '541 81 00 00 00 5A';
const restored = st => assert.deepEqual([st.caf, st.st, st.at], [true, '32', '1']);

test('codes are read, with their state, and the adapter is put back', async () => {
  const { st, mods } = rig(() => ['541 81 95 31 5A 12', '541 81 C1 40 00 10', '541 81 41 21 00 48', END].join('\r'));
  const d = await mods.readDtcs(BCM, GM);
  assert.equal(d.proto, 'GMLAN'); assert.equal(d.error, undefined);
  assert.deepEqual(d.dtcs.map(x => [x.code, x.sub, x.kind, x.active]), [['B1531', '5A', 'stored', true], ['U0140', '00', 'stored', false], ['C0121', '00', 'pending', false]]);
  assert.ok(d.dtcs.every(x => x.ftb === undefined)); // GM failure types are not the ISO ones: never explained as such
  restored(st);
  assert.ok(st.sent.includes('ATCF441') && st.sent.includes('ATCM4FF')); // lets 541 and 641 in
});
test('engine-range computer 7E4: codes come on 5EC', async () => {
  const mod = { req: 0x7e4, res: 0x7ec };
  const { st, mods } = rig(() => '5EC 81 01 71 00 12\r541 81 00 99 00 12\r5EC 81 00 00 00 5A', { mod });
  assert.deepEqual((await mods.readDtcs(mod, GM)).dtcs.map(x => x.code), ['P0171']);
  assert.ok(st.sent.includes('ATCF5EC') && st.sent.includes('ATCM5FF'));
});
test('a code lost in one read is found by the other', async () => {
  const { mods } = rig(n => (n ? ['541 81 95 31 00 12', END] : ['541 81 95 31 00 12', '541 81 91 25 03 10', END]).join('\r'));
  const d = await mods.readDtcs(BCM, GM);
  assert.deepEqual(d.dtcs.map(x => x.code), ['B1531', 'B1125']);
});
test('no codes is only said when the end of the list arrived', async () => {
  const ok = await rig(() => END).mods.readDtcs(BCM, GM);
  assert.deepEqual([ok.dtcs, ok.error, ok.proto], [[], undefined, 'GMLAN']);
  for (const raw of ['NO DATA', '541 81 00 00', '641 03 7F A9 78', 'BUFFER FULL', '?']) {
    const { st, mods } = rig(() => raw), d = await mods.readDtcs(BCM, GM);
    assert.equal(d.dtcs.length, 0); assert.match(d.error, /غير مقروءة/, raw); restored(st);
  }
});
test('78 = wait, then the codes', async () => {
  const d = await rig(() => ['641 03 7F A9 78', '541 81 95 31 00 12', END].join('\r')).mods.readDtcs(BCM, GM);
  assert.equal(d.dtcs.length, 1); assert.equal(d.error, undefined);
});
test('codes without an end, or with a damaged line, say the list may be short', async () => {
  for (const raw of ['541 81 95 31 00 12', '541 81 95 31 00 12\r541 81 9 25 03 10\r' + END, '541 81 95 31 00 12\rBUFFER FULL']) {
    const d = await rig(() => raw).mods.readDtcs(BCM, GM);
    assert.equal(d.dtcs.length, 1); assert.match(d.error, /ناقصة/, raw);
  }
});
test('refused: said as a refusal, asked once only', async () => {
  const { st, mods } = rig(() => '641 03 7F A9 11'), d = await mods.readDtcs(BCM, GM);
  assert.match(d.error, /غير مقروءة/); assert.equal(st.reads, 1); restored(st);
});
test('raw mode is switched off even when the adapter swallows the first tries', async () => {
  const a = rig(() => END, { cafFails: 3 }); await a.mods.readDtcs(BCM, GM); restored(a.st);
  const b = rig(() => END, { cafFails: 5 }); await b.mods.readDtcs(BCM, GM); restored(b.st);
  assert.ok(b.st.sent.includes('ATWS'));
});
test('the next request sets its own receive filter again', async () => {
  const { st, mods } = rig(() => END); await mods.readDtcs(BCM, GM);
  await mods._to(BCM); assert.equal(st.filter, 'ATCRA641');
});
test('other makes never get the GM request', async () => {
  const { st, mods } = rig(() => END), d = await mods.readDtcs(BCM, { group: 'Hyundai', make: 'Hyundai' });
  assert.equal(st.reads, 0); assert.match(d.error, /غير مقروءة/);
});
test('clearing what was read the GM way uses $04 to that computer only', async () => {
  const { st, mods } = rig(() => END);
  assert.deepEqual(await mods.clearDtcs(BCM, 'GMLAN'), { ok: true });
  assert.ok(st.sent.includes('ATSH241')); assert.ok(!st.sent.includes('14FFFFFF'));
  assert.equal(st.sent.filter(c => c === '04').length, 1);
});
test('an adapter that keeps listening after the end of the list: the list is still complete', async () => {
  const { mods, elm } = rig(() => END), send = elm.send.bind(elm);
  elm.send = async (c, t) => c === '03A9815A00000000' ? `541 81 95 31 00 12\r${END}\r\nTIMEOUT` : send(c, t);
  const d = await mods.readDtcs(BCM, GM);
  assert.equal(d.dtcs.length, 1); assert.equal(d.error, undefined);
});
