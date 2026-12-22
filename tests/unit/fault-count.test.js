import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faultCount } from '../../car-tech/js/analysis/verdict.js';
const truck = { build: { mods: { catOff: true }, notes: 'LS3 6.2' } };
const d = (code, kind) => ({ code, kind });

test('known and past codes are never counted as new faults', () => {
  const r = faultCount(truck, [d('P0430', 'permanent'), d('P3401', 'permanent'), d('U0121', 'history')]);
  assert.deepEqual([r.now, r.past, r.known], [[], ['U0121'], ['P0430', 'P3401']]);
  assert.equal(r.text, 'ما ظهر عطل جديد · كود سابق واحد · كودين معروفة وطبيعية');
});
test('a code reported by two computers counts once, and an active report beats a past one', () => {
  const r = faultCount({}, [d('U0121', 'history'), d('U0121', 'stored'), d('P0300', 'stored')]);
  assert.equal(r.text, 'عطلين');
});
test('no codes at all', () => assert.equal(faultCount({}, []).text, 'ما ظهرت أكواد'));
test('a remembered code that is not failing is past on every screen, even when saved as «stored»', async () => {
  const past = { code: 'U0121', kind: 'stored', status: 0x28, sub: '71' };
  assert.deepEqual(faultCount({}, [past]).past, ['U0121']);
  assert.deepEqual(faultCount({}, [{ ...past, status: 0x29 }]).now, ['U0121'], 'failing right now is a fault');
  const { app } = await import('../../car-tech/js/scan/core.js'), V = await import('../../car-tech/js/ui/views-core.js');
  app.ecus.set('x', { key: 'x', name: 'x', status: 'fault', dtcs: { stored: [], pending: [], perm: [], mfr: [past] } });
  try {
    const [d] = app.allDtcs(); assert.deepEqual([d.kind, d.kindLabel], ['history', 'سابق']);
    assert.equal(V.codesOf(app.ecus.get('x'))[0].kind, 'history');
    assert.doesNotMatch(V.dtcRow('U0121', d.kind), /أولوية عالية|مخزّن/);
    assert.match(V.afterClear({}, [past]).text, /U0121/, 'still in memory after a clear: say so');
  } finally { app.ecus.delete('x'); }
});
