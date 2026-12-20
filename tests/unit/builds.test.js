import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBuild } from '../../car-tech/js/vehicle/builds.js';
import { modsOf } from '../../car-tech/js/vehicle/mods.js';

// the owner's VIN is the key; it is given here only through an environment variable, never written in the repo
const OWNER = process.env.FANI_OWNER_VIN;

test('the build file holds no VIN and no details in plain text', () => {
  const src = readFileSync(new URL('../../car-tech/js/vehicle/builds.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /[A-HJ-NPR-Z0-9]{17}['"]/); assert.doesNotMatch(src, /LS9|6L80|Eaton|Manley/);
});
test('an unknown or malformed VIN has no build', async () => {
  assert.equal(await loadBuild('1GTN29E01CZ900001'), null);
  assert.equal(await loadBuild('nonsense'), null);
});
test('a decrypted build counts as the owner\'s ticks', () => {
  const m = modsOf({ build: { mods: { swap: true, afmOff: true, catOff: true }, notes: 'LS3 6.2' }, mods: { swap: false } });
  assert.ok(m.swap && m.afmOff && m.catOff && m.noVVT);
});
test('the owner\'s VIN opens its build', { skip: !OWNER }, async () => {
  const b = await loadBuild(OWNER);
  assert.equal(b.cyl, 8); assert.ok(b.mods.catOff);
});
