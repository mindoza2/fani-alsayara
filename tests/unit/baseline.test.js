import { decodeVin } from '../../car-tech/js/vehicle/vin.js';
import { routineBlocked, terminalCheck } from '../../car-tech/js/protocol/safety.js';
// Characterization of today's behavior (commit f4a3325) so the restructuring cannot change it silently.
// Values that are known bugs are marked; plan 2 fixes them and updates the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeRange, m6State } from '../../car-tech/js/protocol/obd.js';
import { describeDtc } from '../../car-tech/js/analysis/dtcdb.js';


test('VIN: Sierra 2012 → GM, 2012, LMG 5.3', () => {
  const v = decodeVin('1GTN29E01CZ900001');
  assert.equal(v.group, 'GM'); assert.equal(v.year, 2012); assert.equal(v.engine.name, 'LMG 5.3L V8');
});
test('VIN: Silverado 2010 → 2010', () => assert.equal(decodeVin('1GCPCPEX1AZ122948').year, 2010));
test('VIN: Elantra 2022 on CAN → 2022', () => assert.equal(decodeVin('KMHLN41E8NU268077', { can: true }).year, 2022));
test('VIN: invalid length → valid:false', () => assert.equal(decodeVin('123').valid, false));

test('charging: GM 2012 is regulated (RVC) 12.6–15.0', () => {
  const c = chargeRange({ group: 'GM', year: 2012 });
  assert.equal(c.rvc, true); assert.deepEqual(c.ok, [12.6, 15.0]); assert.deepEqual(c.warn, [12.4, 16.0]);
});
test('charging: GM ECM reading sits 0.2V lower', () => assert.deepEqual(chargeRange({ group: 'GM', year: 2012 }, '7E8').ok, [12.4, 15.0]));
test('charging: GM 2006 is classic', () => assert.equal(chargeRange({ group: 'GM', year: 2006 }).rvc, false));
test('charging: other makes classic 13.5–14.8', () => assert.deepEqual(chargeRange({ group: 'Toyota', year: 2015 }).ok, [13.5, 14.8]));

test('Mode 6: all-zero row is not run', () => assert.equal(m6State({ value: 0, min: 0, max: 0 }), 'notrun'));
test('Mode 6: failing row is fail', () => assert.equal(m6State({ mid: 0x21, tid: 0x80, value: 201, min: 0, max: 200, pass: false }), 'fail'));

test('DTC library: P0430 is a sure SAE definition', () => assert.equal(describeDtc('P0430').conf, 'sure'));

test('safety: airbag deployment routines are blocked', () => assert.ok(routineBlocked(0xe201)));
test('safety: writing data by identifier is flagged dangerous', () => assert.ok(terminalCheck('2EF19000').danger));

// regressions caught after the split: names left behind in the module they were cut from
import { setVehicle, app } from '../../car-tech/js/scan/core.js';
import { computeStats } from '../../car-tech/js/analysis/session-findings.js';
test('setVehicle groups a hand-typed GM make', () => { setVehicle({ make: 'GMC' }); assert.equal(app.vehicle.group, 'GM'); });
test('computeStats sorts GM readings next to standard ones', () => {
  const pts = [[0, 1], [1000, 2]];
  const r = { t: 0, tEnd: 2000, series: { a: { pid: 0x0c, ecu: '7E8', pts }, b: { pid: 0x1940, ecu: '7EA', gm: true, name: 'x', pts }, c: { pid: 0x1154, ecu: '7E8', gm: true, name: 'y', pts } } };
  assert.ok(computeStats(r));
});

test('VIN: GM truck with a WMI missing from the table still gets its engine (2GK)', () => {
  const d = decodeVin('2GKFKCEX3AZ000000');
  assert.equal(d.engine?.name, 'LU3 4.3L V6');
});
