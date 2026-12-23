// The single gateway to everything make-specific: profileFor(vehicle) never returns null, and a car
// with no profile of its own runs on the generic one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileFor, MAKES } from '../../car-tech/js/makes/index.js';

const sierra = { vin: '1GTN29E01CZ900001', year: 2012 };
test('GM VIN → gm profile', () => assert.equal(profileFor(sierra).id, 'gm'));
test('old saved record {group:"GM"} → gm profile', () => assert.equal(profileFor({ group: 'GM', year: 2012 }).id, 'gm'));
test('make name typed by hand → gm profile', () => assert.equal(profileFor({ make: 'Chevrolet' }).id, 'gm'));
test('Toyota VIN (no profile) → generic', () => assert.equal(profileFor({ vin: 'JTDBR32E720123456' }).id, 'generic'));
test('nothing known → generic', () => { assert.equal(profileFor({}).id, 'generic'); assert.equal(profileFor().id, 'generic'); });

test('GM 2012 charging is regulated 12.6–15.5', () => {
  const c = profileFor(sierra).charging(2012);
  assert.equal(c.strategy, 'regulated'); assert.deepEqual(c.ok, [12.6, 15.5]); assert.deepEqual(c.warn, [12.4, 16.0]);
});
test('GM 2006 charging is classic', () => assert.equal(profileFor({ group: 'GM' }).charging(2006).strategy, 'classic'));
test('generic charging is classic 13.5–14.8', () => assert.deepEqual(profileFor({}).charging(2015).ok, [13.5, 14.8]));

test('GM adds the GMLAN high-speed range 240–25F; generic does not', () => {
  const r = profileFor(sierra).addressRanges.find(x => x.id === 'gmlan');
  assert.equal(r.from, 0x240); assert.equal(r.to, 0x25f); assert.equal(r.off, 0x400);
  assert.equal(profileFor({}).addressRanges.length, 0);
});
test('GM engine from VIN: Sierra 2012 → LMG 5.3', () => assert.equal(profileFor(sierra).engineFromVin('1GTN29E01CZ900001', 2012).name, 'LMG 5.3L V8'));
test('generic has no engine table', () => assert.equal(profileFor({}).engineFromVin('JTDBR32E720123456', 2002), null));
test('make list for manual entry includes common makes', () => { for (const m of ['Chevrolet', 'Toyota', 'Hyundai']) assert.ok(MAKES.includes(m), m); });
