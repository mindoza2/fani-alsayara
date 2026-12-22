// Cylinder numbers of the GM readings. Sources that agree: OBDb Chevrolet-Camaro, gmtnation PID list.
import test from 'node:test';
import assert from 'node:assert/strict';
const { gmPidInfo } = await import('../../car-tech/js/makes/index.js').then(() => import('../../car-tech/js/makes/gm/enhanced.js'));

test('misfire now: 1206 is cylinder 1 and 1205 is cylinder 2', () => {
  const at = { 1206: 1, 1205: 2, 1207: 3, 1208: 4, '11EA': 5, '11EB': 6, '11EC': 7, '11ED': 8 };
  for (const [did, cyl] of Object.entries(at)) { const p = gmPidInfo('7E8:22' + did); assert.equal(p.cyl, cyl, did); assert.match(p.n, new RegExp(`سلندر ${cyl}$`)); }
});
test('misfire history keeps its order', () => [1, 2, 3, 4].forEach(c => assert.equal(gmPidInfo('7E8:22120' + c).cyl, c)));
test('injector 8 is 129A, not 119A', () => {
  assert.equal(gmPidInfo('7E8:22129A').cyl, 8); assert.equal(gmPidInfo('7E8:22119A'), undefined); assert.equal(gmPidInfo('7E8:221199').cyl, 7);
});
