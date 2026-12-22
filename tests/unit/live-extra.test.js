// The recorder may start after a page already opened its live loop: its readings (fuel trims, MAF…) must join that loop.
import test from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('../../car-tech/js/scan/core.js');
const { startLive, stopLive } = await import('../../car-tech/js/live/poll.js');

test('readings the recorder asks for join a loop that is already running, and leave with it', async () => {
  const seen = [], old = { conn: app.conn, obd: app.obd };
  app.conn = { state: 'on', ready: true, elm: null, noteEcuVolt() {}, noteAdapterVolt() {} };
  app.obd = { readPids: async p => { seen.push(p); return new Map(); } };
  const wait = async ok => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 5)); };
  const tok = startLive({ fast: [0x0c], rateMs: 2 });
  try {
    await wait(() => seen.length > 2);
    app.liveExtra = () => [0x06, 0x07, 0x10];
    await wait(() => seen.some(p => p.includes(0x07)));
    assert.ok(seen.some(p => [0x0c, 0x06, 0x07, 0x10].every(x => p.includes(x))));
    app.liveExtra = null; const n = seen.length; await wait(() => seen.length > n + 7);
    assert.ok(seen.slice(n + 1).every(p => !p.includes(0x07)));
  } finally { stopLive(tok); app.liveExtra = null; Object.assign(app, old); }
});
