// The nine faults the re-audit of v22 reproduced. Each test failed on v22.
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { analyze } = await import('../../car-tech/js/analysis/analyst.js');
const { rangeStatus, chargeRange, Obd } = await import('../../car-tech/js/protocol/obd.js');
const { ModuleLayer } = await import('../../car-tech/js/protocol/uds.js');
const { Elm } = await import('../../car-tech/js/hw/elm.js');
const { app, readStdCodes } = await import('../../car-tech/js/scan/core.js');
const { readGmDtcs } = await import('../../car-tech/js/makes/gm/dtc.js');
const { GROUNDS } = await import('../../car-tech/js/makes/gm/wiring.js');
const { TESTS } = await import('../../car-tech/js/ui/views-live.js');

const truck = { make: 'GMC', group: 'GM', year: 2012, vin: '1GTN29E01CZ900001' }, plain = { make: 'Toyota', year: 2012 };
const run = (dtcs, o = {}) => analyze({ vehicle: truck, ecus: [], live: {}, displacement: 5.3, charge: chargeRange(o.vehicle || truck), ...o, dtcs: dtcs.map(d => typeof d === 'string' ? { code: d, kind: 'stored' } : d) }).items[0];
const node = (it, id) => it.tree.find(n => n.id === id);
const adapter = answer => {
  const sent = [], elm = new Elm({ write: async t => { const c = t.trim(); sent.push(c); const a = answer(c, sent) ?? (/^AT/.test(c) ? 'OK' : 'NO DATA'); setTimeout(() => elm._onData(a + '\r\r>'), 0); } });
  elm.isCan = true; elm.proto = 6; return { elm, sent };
};
const scan = async elm => { app.vehicle = truck; app.conn = { ready: true, state: 'on', elm }; app.obd = new Obd(elm); await readStdCodes(); return [...app.ecus.values()].find(e => e.std); };

test('1. high fuel pressure never ends at "pressure weak"', () => {
  const it = run(['P0171']), end = x => node(it, node(it, 'd').judge(x).go).verdict?.t || '';
  assert.match(end(80), /مرتفع/); assert.doesNotMatch(end(80), /ضعيف/); assert.match(end(40), /ضعيف/);
});
test('2. charging test: a battery being charged is healthy, a fixed 13.8 is not', () => {
  const v = (rest, idle, rpm2000, load) => TESTS.charge.verdict({ vehicle: truck, rest, idle, rpm2000, load });
  assert.equal(v(12.4, 14.4, 14.5, 14.5).ok, true); assert.equal(v(12.7, 12.8, 12.9, 14.2).ok, true);
  const stuck = v(12.6, 13.8, 13.8, 13.8); assert.equal(stuck.ok, false); assert.match(stuck.lines.join(), /سلك التحكم/);
});
test('3. one charging limit everywhere: 15.3 allowed on GM, above 16 is overcharge', () => {
  const ch = chargeRange(truck), a = node(run(['P0562']), 'a'), st = v => rangeStatus(0x42, v, { running: true, warm: true, charge: ch }).st;
  assert.deepEqual([ch.ok[1], ch.warn[1]], [15.5, 16]);
  assert.equal(a.judge(15.3).st, 'ok'); assert.equal(a.judge(15.8).st, 'warn'); assert.equal(a.judge(16.2).go, 'e3'); assert.match(a.expect, /15\.5/);
  assert.deepEqual([15.3, 15.8, 16.2].map(st), ['ok', 'warn', 'bad']);
  const t = v => TESTS.charge.verdict({ vehicle: truck, rest: 12.4, idle: v, rpm2000: v, load: v });
  assert.equal(t(15.3).ok, true); assert.equal(t(16.2).ok, false);
});
test('3b. other cars keep their own limits', () => {
  const a = node(run(['P0562'], { vehicle: plain }), 'a');
  assert.equal(a.judge(15.3).go, 'e3'); assert.equal(a.judge(13.0).go, 'c'); assert.equal(a.judge(14.2).st, 'ok');
  assert.equal(TESTS.charge.verdict({ vehicle: plain, rest: 12.6, idle: 15.3, rpm2000: 15.3, load: 15.3 }).ok, false);
});
test('4. LV RESET in the middle of a module: the request is repeated to the same module', async () => {
  let n = 0, hdr = '';
  const { elm, sent } = adapter(c => { if (/^ATSH/.test(c)) hdr = c.slice(4); if (c === 'ATWS') hdr = '7DF'; if (c === '22F190' && !n++) return 'LV RESET'; if (/^22/.test(c)) return hdr === '7E2' ? `7EA 04 62 ${c.slice(2, 4)} ${c.slice(4)} 41` : '7E8 03 7F 22 31'; });
  const mods = new ModuleLayer(elm); await mods.identify({ req: 0x7e2, res: 0x7ea });
  const after = sent.slice(sent.indexOf('ATWS')), at = after.indexOf('22F190');
  assert.ok(at > 0, 'repeated'); assert.ok(after.lastIndexOf('ATSH7E2', at) > 0 && !after.slice(after.lastIndexOf('ATSH7E2')).includes('ATSH7DF'), 'same module');
});
test('4b. LV RESET never repeats a command that changes something', async () => {
  const { elm, sent } = adapter(c => c === '04' ? 'LV RESET' : null);
  await elm.physical(0x7e2, 0x7ea); const r = await elm.request('04');
  assert.equal(r.ok, false); assert.equal(sent.filter(c => c === '04').length, 1); assert.equal(elm.curHeader, '7E2');
});
test('4c. LV RESET while reading GM codes restores the adapter and reads again', async () => {
  let n = 0;
  const { elm, sent } = adapter(c => /^03A981/.test(c) ? (n++ ? '541 81 C1 21 71 10 00 00\r541 81 00 00 00 5A' : 'LV RESET') : null);
  const r = await readGmDtcs(elm, { req: 0x241, res: 0x641 });
  assert.ok(sent.includes('ATWS')); assert.deepEqual(r.dtcs.map(d => d.code), ['U0121']); assert.equal(r.error, undefined);
});
test('4d. LV RESET during the module scan does not lose the module being asked', async () => {
  let n = 0, filter = false;
  const { elm } = adapter(c => { if (/^AT(CF|CM)/.test(c)) filter = true; if (/^AT(WS|CRA$)/.test(c)) filter = false; if (c === '3E00') return n++ ? (filter ? '641 01 7E' : 'NO DATA') : 'LV RESET'; });
  const r = await new ModuleLayer(elm).scan([{ id: 'x', from: 0x241, to: 0x241, off: 0x400, conf: 'best' }]);
  assert.equal(r.found.length, 1);
});
const obd = (o = {}) => c => c === '0100' ? '7E8 06 41 00 18 00 00 00' : c === '03' ? (o.bad ? '7E8 04 43 01 03 01' : '7E8 02 43 00') : c === '07' ? (o.no07 ? null : '7E8 02 47 00') : c === '0A' && !o.no0A ? '7E8 02 4A 00' : null;
test('5. the "no faults" note goes away when a fault is read later', async () => {
  app.ecus = new Map(); const o = {}, { elm } = adapter(c => obd(o)(c));
  assert.match((await scan(elm)).note, /ما فيه أعطال/); o.bad = true;
  const e = await scan(elm); assert.equal(e.status, 'fault'); assert.doesNotMatch(e.note || '', /ما فيه أعطال/);
});
test('6. the main relay code points to the engine computer’s own ground', () => {
  const t = run(['P0685']).elec.rows.map(r => r.t).join(' | '); assert.match(t, /G103/); assert.doesNotMatch(t, /G102/);
});
test('7. U0121 type 71 is not called a lost computer', () => {
  const it = run([{ code: 'U0121', sub: '71', kind: 'stored', status: 0x09 }]);
  assert.doesNotMatch(it.title, /فقد/); assert.match(it.title, /غير صالحة/); assert.doesNotMatch(it.causes.map(c => c.t).join(), /أسلاك الشبكة|الكمبيوتر نفسه/);
  assert.ok(!it.tree.some(n => /فيوزات|المفقود/.test(n.t || '')));
  for (const n of it.tree) for (const o of n.opts || []) assert.ok(node(it, o[1] ?? o.go), 'every answer leads somewhere');
  assert.match(run([{ code: 'U0121', sub: '00', kind: 'stored', status: 0x09 }]).title, /فقد/);
  assert.match(run([{ code: 'U0121', sub: '71', kind: 'stored' }, { code: 'U0101', sub: '00', kind: 'stored' }]).title, /اتصال/);
});
test('8. no answer to Mode 0A is said, but does not make a clean car "partly read"', async () => {
  app.ecus = new Map(); const e = await scan(adapter(obd({ no0A: true })).elm);
  assert.equal(e.status, 'ok'); assert.equal(e.readError, null); assert.match(e.note, /الدائمة/);
  app.ecus = new Map(); const u = await scan(adapter(c => c === '22F400' ? '7E8 07 62 F4 00 18 00 00 00' : /^1902/.test(c) ? '7E8 03 59 02 FF' : null).elm); assert.equal(u.status, 'ok');
  app.ecus = new Map(); assert.equal((await scan(adapter(obd({ no07: true })).elm)).status, 'partial');
});
test('9. a bank 2 mixture code is checked on bank 2', () => {
  const pids = c => ['a', 'b'].map(i => node(run([].concat(c)), i).pid);
  assert.deepEqual(pids('P0174'), [9, 9]); assert.deepEqual(pids('P0175'), [9, 9]); assert.deepEqual(pids('P0171'), [7, 7]); assert.deepEqual(pids(['P0171', 'P0174']), [7, 7]);
  assert.match(node(run(['P0174']), 'a').t, /للبنك 2/);
});
test('G102/G103: shown as best effort, not as the maker’s 2012 diagram', () => {
  for (const g of GROUNDS.filter(x => /G10[23]/.test(x.g))) assert.equal(g.l, 'best', g.g);
});
test('4e. a reset never makes an unproven request form the remembered one', async () => {
  let n = 0;
  const { elm } = adapter(c => c === '03A9815A' ? (n++ ? '?' : 'LV RESET') : c === 'A9815A' ? '541 81 C1 21 71 10 00 00\r541 81 00 00 00 5A' : null);
  const r = await readGmDtcs(elm, { req: 0x241, res: 0x641 });
  assert.deepEqual(r.dtcs.map(d => d.code), ['U0121']); assert.equal(elm.gmDtcForm.cmd, 'A9815A');
});
test('every step of every diagnostic tree leads to an existing step', async () => {
  const { readFileSync } = await import('node:fs');
  const all = Object.values(JSON.parse(readFileSync(new URL('./factory-codes.json', import.meta.url), 'utf8'))).flat(), bad = [];
  const sets = [...all.map(c => [c]), ...['U0100', 'U0101', 'U0102', 'U0109', 'U0121', 'U0140'].flatMap(code => [[{ code, sub: '71', kind: 'stored' }], [{ code, sub: '00', kind: 'stored' }]])];
  for (const vehicle of [truck, { ...truck, mods: { absKill: true } }, plain]) for (const s of sets) {
    const it = run(s, { vehicle }), ids = new Set(it.tree.map(n => n.id)), name = s[0].code || s[0];
    for (const n of it.tree) for (const go of [...(n.opts || []).map(o => o[1] ?? o.go), n.next, ...(n.judge ? [-50, 0, 0.1, 1, 5, 12, 13, 15.8, 17, 40, 60, 80, 110, 500].map(x => n.judge(x, x)?.go) : [])]) if (go && !ids.has(go)) bad.push(`${name}.${n.id}→${go}`);
  }
  assert.deepEqual([...new Set(bad)], []);
});
