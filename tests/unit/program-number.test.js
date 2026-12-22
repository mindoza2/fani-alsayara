import { test } from 'node:test';
import assert from 'node:assert/strict';
import { programChanges } from '../../car-tech/js/vehicle/program.js';
const o = v => ({ 641: { 'رقم برنامج 1': v } });
test('a software number once saved as garbled letters is the same number, a different one is a change', () => {
  assert.deepEqual(programChanges(o('?<]'), o('20921437')), []); // 01 3F 3C 5D
  assert.equal(programChanges(o('?<]'), o('20921438')).length, 1);
  assert.equal(programChanges(o('20921437'), o('20921438')).length, 1);
});
