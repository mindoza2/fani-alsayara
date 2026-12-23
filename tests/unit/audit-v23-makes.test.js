// v23 audit, faults 11 and 34: what belongs to one car is not told about another.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/fakes.js';
const { analyze } = await import('../../car-tech/js/analysis/analyst.js');
const { chargeRange } = await import('../../car-tech/js/protocol/obd.js');
const { decodeVin } = await import('../../car-tech/js/vehicle/vin.js');
const { sessionReportHtml } = await import('../../car-tech/js/reports/session-report.js');
const { textOf } = await import('../helpers/fakes.js');
const toy = { make: 'Toyota', year: 2012 }, hy = { make: 'Hyundai', group: 'Hyundai', year: 2022 };
const truck = { make: 'GMC', model: 'Sierra 1500', group: 'GM', year: 2012 };
// grounds, fuses, wire colours, cylinder sides, computers and tuning locks of the owner's truck
const TRUCK = /G10\d|G20\d|G3\d\d|\bX\d-\d|175 ?A|FPCM|GMT900|GMLAN|سييرا|TCM-BATT|TRANS IGN|\bO2-[AB]\b|ECM-(?:BATT|IGN)|\b59(?:85|86)\b|DK BLU|7EA|SW-CAN|الشبكة البطيئة|RVC|VLOM|LS3|\bLS\b|مقفول على|1-3-5-7|2-4-6-8|جهة السائق|جهة الراكب|كمبيوترات GM|موديل 2012/;
const run = (v, codes, o = {}) => JSON.stringify(analyze({ vehicle: v, ecus: [], live: {}, ...(v.group === 'GM' ? { displacement: 5.3, cylinders: 8 } : { displacement: 1.6, cylinders: 4 }), charge: chargeRange(v), dtcs: codes.map(code => ({ code, kind: 'stored', ...o })) }).items);
const all = [];
for (const [p, from, to] of [['P', 0x0001, 0x0999], ['P', 0x2000, 0x2999], ['P', 0x3400, 0x3499], ['C', 0x0035, 0x0300], ['B', 0x0001, 0x0099], ['U', 0x0001, 0x0599]]) for (let i = from; i <= to; i++) { const h = i.toString(16).padStart(4, '0'); if (!/[a-f]/.test(h)) all.push(p + h); }

test('11. no fact of the truck is told about a car of another maker, for any code', () => {
  for (const v of [toy, hy]) {
    const bad = []; for (const c of all) { const m = run(v, [c]).match(TRUCK); if (m) bad.push(`${c}: ${m[0]}`); }
    for (const set of [['U0121', 'U0109'], ['P0171', 'P0174'], ['P0135', 'P0155', 'P0141'], ['P0201', 'P0202'], ['P0300', 'P0301', 'P0302'], ['U0121', 'U0100', 'U0101']]) { const m = run(v, set).match(TRUCK); if (m) bad.push(`${set}: ${m[0]}`); }
    { const m = run(v, ['U0121'], { ftb: 0x81, status: 9 }).match(TRUCK); if (m) bad.push('U0121-81: ' + m[0]); }
    assert.deepEqual(bad.slice(0, 12), [], `${v.make}: ${bad.length}`);
  }
});
test('11b. the truck keeps its own facts', () => {
  for (const [c, re] of [['U0100', /ECM-BATT 12/], ['U0100', /5985/], ['P0562', /G103/], ['P0562', /175A/], ['C0035', /GMT900/], ['P0135', /O2-A 18/], ['P0201', /1-3-5-7/], ['P0740', /TCM-BATT 14/], ['P0171', /G300/], ['P0601', /G10\d/], ['B0001', /SW-CAN/]]) assert.match(run(truck, [c]), re, c);
});
test('11c. fuel pressure of an unknown engine is compared with its own specification, not with 50 psi', () => {
  const d = v => Object.fromEntries(analyze({ vehicle: v, ecus: [], live: {}, dtcs: [{ code: 'P0171', kind: 'stored' }] }).items[0].tree.map(n => [n.id, n])).d;
  assert.equal(d(toy).k, 'ask'); assert.match(d(toy).t, /مواصفة/); assert.deepEqual(d(toy).opts.map(o => o[1]), ['f', 'e2', 'e5']); assert.equal(d(truck).k, 'measure');
});
test('11d. a computer is said to be locked by its tuner only on a tuned car', () => {
  assert.doesNotMatch(run(truck, ['P0605']), /مقفول على/); assert.match(run({ ...truck, mods: { tune: true } }, ['P0605']), /مقفول على/);
});
test('11e. the session report of another maker does not describe the slow network of the truck', () => {
  const t = Date.now() - 60000, rep = v => textOf(sessionReportHtml({ id: 'x', t, tEnd: t + 60000, vehicle: v, adapter: {}, series: {}, volt: [], codes: {}, events: [], scans: [], verdicts: [], gaps: [], ops: 0, logHead: [], log: [], logErr: {}, logCount: 0, snaps: [] }));
  assert.doesNotMatch(rep(hy), /الشبكة البطيئة/); assert.match(rep(truck), /الشبكة البطيئة/);
});
test('34. the maker is known from the VIN for the cars sold in the Gulf that were missing', () => {
  for (const [w, make, group] of [['1G6', 'Cadillac', 'GM'], ['1G4', 'Buick', 'GM'], ['2G1', 'Chevrolet', 'GM'], ['2GN', 'Chevrolet', 'GM'], ['6G1', 'Chevrolet', 'GM'], ['KL1', 'Chevrolet', 'GM'], ['LSG', 'Cadillac', 'GM'], ['6T1', 'Toyota', 'Toyota'], ['NMT', 'Toyota', 'Toyota'], ['MAL', 'Hyundai', 'Hyundai'], ['VF3', 'Peugeot', 'Peugeot'], ['LGX', 'BYD', 'BYD'], ['ZFA', 'Fiat', 'Fiat']]) {
    const d = decodeVin(w + 'AB12C0D1234567'); assert.ok((d.make || '').startsWith(make), `${w}: ${d.make}`); assert.equal(d.group, group, w);
  }
});
