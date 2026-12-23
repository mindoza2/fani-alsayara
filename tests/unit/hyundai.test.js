// Fixes 2, 4, 8 (and the maker codes of fix 3): a Hyundai/Kia car through the makes gateway.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeVin } from '../../car-tech/js/vehicle/vin.js';
import { profileFor } from '../../car-tech/js/makes/index.js';
import { chargeRange } from '../../car-tech/js/protocol/obd.js';
import { moduleName, ascii } from '../../car-tech/js/protocol/uds.js';

const V = { make: 'Hyundai', group: 'Hyundai', year: 2022 };
test('VIN: Elantra → Hyundai 2022; GM VINs keep their years', () => {
  const d = decodeVin('KMHLN41E6NU000001', { can: true });
  assert.equal(d.make, 'Hyundai'); assert.equal(d.year, 2022);
  assert.equal(decodeVin('1GTN29E01CZ900001', { can: true }).year, 2012);
  assert.equal(decodeVin('1GCPCPEX9AZ000001', { can: true }).year, 2010);
});
test('Kia by make or group alone → the Hyundai profile', () => {
  assert.equal(profileFor({ make: 'Kia' }).id, 'hmc');
  assert.equal(profileFor({ group: 'Kia' }).id, 'hmc');
});
test('AMS charging: 12.7V without warning, regulated, note says smart charging', () => {
  const c = chargeRange(V);
  assert.equal(c.rvc, true); assert.deepEqual(c.ok, [12.6, 14.8]); assert.match(c.note, /AMS/);
  assert.ok(12.7 >= c.ok[0]);
});
test('module names: by address and by part number', () => {
  assert.match(moduleName({ req: 0x7a0 }, null, V).name, /IBU/);
  assert.match(moduleName({ req: 0x725, ident: { 0xf187: '58910-AA000' } }, null, V).name, /ABS/);
  assert.match(moduleName({ req: 0x7a0 }, null, { group: 'GM' }).name, /0x7A0/);
});
test('ascii keeps only the first readable part', () => {
  assert.equal(ascii([0x39, 0x35, 0x34, 0x30, 0x30, 0, 0, 0x41, 0x42, 0x43, 0x44]), '95400');
});
test('maker codes live in the profile: C1312 front-left, C1663 is only an estimate', () => {
  const c = profileFor(V).codes;
  assert.match(c.C1312.text, /الأمامي الأيسر/); assert.equal(c.C1663.conf, 'est');
});

import { describeDtc, setDtcMake, ftbText, dtcStatusText } from '../../car-tech/js/analysis/dtcdb.js';
test('the code library uses the car maker codes and explains FTB and status', () => {
  setDtcMake(profileFor(V).codes);
  assert.match(describeDtc('C1613').text, /CAN/);
  setDtcMake({});
  assert.equal(describeDtc('C1613').conf, 'est');
  assert.match(ftbText(0x08), /الشبكة/);
  assert.match(dtcStatusText(0x08), /تاريخي/);
  assert.match(dtcStatusText(0x09), /الحين/);
});
