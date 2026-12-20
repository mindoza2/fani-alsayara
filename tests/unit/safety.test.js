import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalCheck } from '../../car-tech/js/protocol/safety.js';

test('safety: odd-length hex (ELM response-count digit) cannot sneak past the check', () => {
  for (const c of ['3101FF001', '10021', '3101E2011', '0']) assert.ok(terminalCheck(c).block, c);
});
test('safety: anything that is not AT/ST or whole hex bytes is refused', () => {
  for (const c of ['01G0', '22F1-90', 'HELLO']) assert.ok(terminalCheck(c).block, c);
});
test('safety: turning off CAN auto-formatting is refused (first byte would become a length)', () => {
  assert.ok(terminalCheck('ATCAF0').block);
  assert.ok(!terminalCheck('ATCAF1').block);
});
test('safety: programming sessions are blocked in every form', () => {
  for (const c of ['1002', '1082', '1085', '38010203']) assert.ok(terminalCheck(c).block, c);
});
test('safety: other state-changing services ask first', () => {
  for (const c of ['3001', '8701', '8401', '3901', '3A01', '1060']) assert.ok(terminalCheck(c).danger, c);
});
test('safety: plain reads still go straight through', () => {
  for (const c of ['0100', '22F190', '1902FF', '3E00', 'ATRV']) { const r = terminalCheck(c); assert.ok(!r.block && !r.danger, c); }
});
