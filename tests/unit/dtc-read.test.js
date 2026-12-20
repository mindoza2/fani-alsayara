// Fix 1: reading a module's faults must not lose answers that arrive late (78) or need the extended session (7F).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ModuleLayer } from '../../car-tech/js/protocol/uds.js';

// A fake adapter: `script(cmd, state)` returns the module's message bytes, or null for NO DATA.
function fakeElm(script) {
  const st = { at: [], sent: [], long: false, ext: false };
  return {
    st,
    async physical() {}, async at(c) { st.at.push(c); if (/^ST/.test(c)) st.long = c === 'STFF'; },
    async request(hex) {
      st.sent.push(hex);
      const b = script(hex, st);
      const msgs = b ? [{ ecu: '7A8', bytes: b, ...(b[0] === 0x7f ? { neg: true, sid: b[1], nrc: b[2] } : {}) }] : [];
      return { msgs, ok: !!b, error: b ? null : 'NO DATA' };
    },
  };
}
const mod = { req: 0x7a0, res: 0x7a8 };
const TPMS = [0x59, 0x02, 0xff, 0x53, 0x12, 0x00, 0x08, 0x53, 0x13, 0x00, 0x08];

test('78 then the final answer: codes are read and the adapter goes back to AT1/ST32', async () => {
  const elm = fakeElm((h, s) => h === '1902FF' ? (s.long ? TPMS : [0x7f, 0x19, 0x78]) : null);
  const d = await new ModuleLayer(elm).readDtcs(mod);
  assert.deepEqual(d.dtcs.map(x => x.code), ['C1312', 'C1313']);
  assert.deepEqual(elm.st.at.slice(-2), ['AT1', 'ST32']);
});

test('78 that never ends: honest "not read" message, adapter restored', async () => {
  const elm = fakeElm(h => h === '1902FF' ? [0x7f, 0x19, 0x78] : null);
  const d = await new ModuleLayer(elm).readDtcs(mod);
  assert.equal(d.dtcs.length, 0);
  assert.match(d.error, /أعطاله غير مقروءة/);
  assert.deepEqual(elm.st.at.slice(-2), ['AT1', 'ST32']);
  assert.ok(elm.st.sent.filter(x => x === '1902FF').length <= 4);
});

test('7F 19 7F: opens 1003, reads, then returns to 1001', async () => {
  const elm = fakeElm((h, s) => {
    if (h === '1003') { s.ext = true; return [0x50, 0x03, 0, 0x32, 0x01, 0xf4]; }
    if (h === '1001') { s.ext = false; return [0x50, 0x01, 0, 0x32, 0x01, 0xf4]; }
    if (h === '1902FF') return s.ext ? [0x59, 0x02, 0xff, 0x90, 0x01, 0x00, 0x09] : [0x7f, 0x19, 0x7f];
    return null;
  });
  const d = await new ModuleLayer(elm).readDtcs(mod);
  assert.deepEqual(d.dtcs.map(x => x.code), ['B1001']);
  assert.equal(elm.st.sent.at(-1), '1001');
});

test('NO DATA from a module that answered the scan: one slow try with STFF, then ST32', async () => {
  const elm = fakeElm((h, s) => h === '1902FF' && s.long ? TPMS : null);
  const d = await new ModuleLayer(elm).readDtcs(mod);
  assert.equal(d.dtcs.length, 2);
  assert.equal(elm.st.at.at(-1), 'ST32');
});
