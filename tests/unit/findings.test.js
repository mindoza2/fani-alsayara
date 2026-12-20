// Fixes 7 and 9 on synthetic recordings shaped like the real Hyundai (engine off) and Sierra (idle shake) sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, liveFindings } from '../../car-tech/js/analysis/session-findings.js';

const T0 = 1_700_000_000_000;
const ser = (pid, f, n = 300, dt = 1000, ecu = '7E8') => ({ pid, ecu, name: 'p' + pid, unit: '', pts: Array.from({ length: n }, (_, i) => [T0 + i * dt, f(i)]) });
const rec = (list, vehicle) => ({ t: T0, tEnd: T0 + 300000, vehicle, series: Object.fromEntries(list.map((s, i) => [String(i), s])), volt: [], codes: {} });

test('engine off all session: no O2 verdict, "never ran", battery charged from ECM', () => {
  const r = rec([ser(0x0c, () => 0), ser(0x05, () => 85), ser(0x15, () => 1.08), ser(0x42, () => 12.7)], { make: 'Hyundai', group: 'Hyundai', year: 2022 });
  const S = computeStats(r), F = liveFindings(r, S);
  assert.equal(S.series.find(x => x.pid === 0x15).judged ?? 0, 0, 'rear O2 not judged with the engine off');
  assert.ok(F.some(f => /ما اشتغلت/.test(f.t)));
  assert.ok(F.some(f => /مشحونة/.test(f.t)));
});

test('coolant from PID 0x67 when 0x05 is missing', () => {
  const r = rec([ser(0x0c, () => 700), ser(0x67, () => 90), ser(0x0d, () => 0)], {});
  assert.equal(computeStats(r).maxEct, 90);
});

test('Sierra idle: shaking idle and a load every ~16 s are both found', () => {
  const r = rec([
    ser(0x0c, i => 665 + 53 * Math.sin(i / 2)), ser(0x05, () => 92), ser(0x0d, () => 0),
    ser(0x0e, i => 18 + 8 * Math.sin(i / 2)), ser(0x10, i => (i % 16 < 3 ? 9.8 : 7.4)), ser(0x04, i => (i % 16 < 3 ? 31 : 23)),
  ], { make: 'GMC', group: 'GM', year: 2012 });
  const F = liveFindings(r, computeStats(r));
  assert.ok(F.some(f => /الخمول يتذبذب/.test(f.t)), 'idle oscillation');
  const p = F.find(f => /حِمل دوري/.test(f.t));
  assert.ok(p && /16/.test(p.t), 'periodic load with its period');
});

test('Sierra 20 Dec: rear O2 bank 1 stuck near 0.45 V while running is called out', () => {
  const r = rec([ser(0x0c, () => 700), ser(0x05, () => 92), ser(0x14, i => 0.1 + 0.8 * (i % 2)), ser(0x15, i => 0.43 + 0.02 * Math.sin(i))], { make: 'GMC', group: 'GM', year: 2012 });
  const F = liveFindings(r, computeStats(r));
  const f = F.find(x => /متجمّد/.test(x.t));
  assert.ok(f, 'stuck rear sensor finding');
  assert.match(f.t, /البنك 1/);
});
test('engine off battery from ECM: 12.45 V is charged (the ECM reads ~0.2 V under the battery)', () => {
  const r = rec([ser(0x0c, () => 0), ser(0x42, () => 12.45)], {});
  assert.ok(liveFindings(r, computeStats(r)).some(f => /مشحونة/.test(f.t)));
});
test('failed Mode 6 rows reach the top findings', () => {
  const r = rec([ser(0x0c, () => 700)], {});
  r.final = { mode06: [{ ecu: '7E8', rows: [{ mid: 0x21, tid: 0x8a, value: 591, min: 0, max: 590, pass: false }] }] };
  assert.ok(liveFindings(r, computeStats(r)).some(f => /راسب/.test(f.t)));
});
