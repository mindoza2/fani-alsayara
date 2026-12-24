// Live readings of the GM brake computer ($2C names a packet, $AA 01 asks for it once, the answer is a raw frame on 543),
// and the engine/transmission readings added with them. Bytes: the owner's truck, KDIAG log of 24 Dec 2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Elm } from '../../car-tech/js/hw/elm.js';
const { gmPidInfo, readGmBatch, resetGm, gmCoverage, bindApp } = await import('../../car-tech/js/makes/index.js').then(() => import('../../car-tech/js/makes/gm/enhanced.js'));

const ANSWER = ['543 FE FF CF B6', '543 FD 00 00', '543 FC 00 00', '543 FB 00 00'];
// A real Elm on a scripted adapter; the other computers stay silent. define/ask: what the brake computer answers.
function rig({ define = id => `643 02 6C ${id}`, ask = () => ANSWER.join('\r') } = {}) {
  const st = { caf: true, st: '32', at: '1', hdr: '', sent: [] };
  const elm = new Elm({ write: async t => {
    const c = t.trim(); st.sent.push(c); let out = 'OK';
    if (c === 'ATCAF0') st.caf = false; else if (c === 'ATCAF1') st.caf = true;
    else if (/^ATST/.test(c)) st.st = c.slice(4); else if (/^ATAT/.test(c)) st.at = c.slice(4); else if (/^ATSH/.test(c)) st.hdr = c.slice(4);
    else if (/^AT/.test(c)) ;
    else if (st.hdr === '243' && st.caf && /^2C/.test(c)) out = define(c.slice(2, 4), c);
    else if (st.hdr === '243' && !st.caf && /^0\dAA01/.test(c)) out = ask(c);
    else out = 'NO DATA';
    setImmediate(() => elm._onData(out + '\r\r>'));
  } });
  elm.isCan = true; elm.proto = 6; resetGm();
  bindApp({ conn: { elm }, ecus: new Map(), vehicle: { group: 'GM', make: 'GMC' } });
  const rounds = async n => { const m = new Map(); for (let i = 0; i < n; i++) for (const v of await readGmBatch(3)) m.set(v.key, v); return m; };
  return { st, rounds, brakes: () => st.sent.filter(c => /^(2C|0\dAA)/.test(c)) };
}
const near = (a, b, d) => assert.ok(Math.abs(a - b) <= d, `${a} ≠ ${b}`);

test('the brake computer is read: vacuum and voltage as KDIAG showed them for the same bytes', async () => {
  const { st, rounds, brakes } = rig(), v = await rounds(4);
  near(v.get('643:2C404E').value, -0.26, 0.005); near(v.get('643:2C402D').value, 12.18, 0.005);
  for (const d of ['404C', '404D', '4051', '4052', '4053', '4054']) assert.equal(v.get('643:2C' + d).value, 0, d);
  assert.ok([...v.values()].every(x => x.conf === 'est' && x.gm));
  assert.equal(v.get('643:2C402D').text, '12.2'); // 11.6 and 12.4 must not both read «12»
  assert.deepEqual(brakes(), ['2CFE404E402D', '2CFD404C404D', '2CFC40534054', '2CFB40514052', '06AA01FEFDFCFB']);
  assert.deepEqual([st.caf, st.st, st.at], [true, '32', '1']); // the adapter is put back
  assert.ok(st.sent.every(c => /^AT/.test(c) || c.length <= 14), 'over 7 bytes: the KDIAG refuses it');
});
test('each wheel is taken from its own byte', async () => {
  const v = await rig({ ask: () => ['543 FE FF CF B6', '543 FD 00 00', '543 FC 0A 0B', '543 FB 0C 0D'].join('\r') }).rounds(4);
  assert.deepEqual(['4053', '4054', '4051', '4052'].map(d => [v.get('643:2C' + d).value, v.get('643:2C' + d).name.match(/(أمامي|خلفي) (يمين|يسار)/)[0]]),
    [[10, 'خلفي يمين'], [11, 'خلفي يسار'], [12, 'أمامي يسار'], [13, 'أمامي يمين']]);
});
test('a lost or short frame drops its own readings only', async () => {
  const v = await rig({ ask: () => '543 FE FF CF\r543 FC 0A 0B' }).rounds(4);
  assert.deepEqual([...v.keys()].sort(), ['643:2C4053', '643:2C4054']);
});
test('a packet the computer refuses is not asked for again, the others still are', async () => {
  const { rounds, brakes } = rig({ define: id => id === 'FE' ? '643 03 7F 2C 31' : `643 02 6C ${id}`, ask: c => ANSWER.filter(l => c.slice(6).match(/../g).includes(l.slice(4, 6))).join('\r') });
  const v = await rounds(12);
  assert.equal(brakes().filter(c => /^2CFE/.test(c)).length, 1);
  assert.equal(v.has('643:2C404E'), false); assert.equal(v.get('643:2C404C').value, 0);
  assert.equal(gmCoverage().find(x => /فاكيوم/.test(x.name)).state, false);
});
test('silent brake computer (its switch is off): given up on, then tried again', async () => {
  let on = false;
  const { rounds, brakes } = rig({ define: id => on ? `643 02 6C ${id}` : 'NO DATA' });
  assert.equal((await rounds(8)).size, 0); const n = brakes().length; assert.equal(n, 2); // one request per try, two tries
  on = true; const v = await rounds(400);
  near(v.get('643:2C402D').value, 12.18, 0.005);
});
test('added engine and transmission readings: scale, and all marked as estimates without a limit', () => {
  const at = { '7E8:2212D9': [[10], 4.5], '7E8:221200': [[3], 3], '7E8:2212C3': [[1, 0], 3.84], '7E8:2212C4': [[1, 0], 3.84], '7E8:221144': [[255], 5], '7E8:22115C': [[51], 1], '7E8:2213AF': [[255], 100], '7E8:22135F': [[7], 7], '7E8:222020': [[0x40], 1], '7EA:221941': [[0x0b, 0xb8], 750] };
  for (const [k, [b, want]] of Object.entries(at)) { const p = gmPidInfo(k); assert.ok(p, k); near(p.f(b), want, 1e-9); assert.equal(p.l, 'est', k); assert.equal(p.rg, undefined, k); }
});
test('a saved brake reading finds its description', () => assert.match(gmPidInfo('2C404E').n, /فاكيوم/));
test('the session report names the brake computer, not its address', async () => {
  const { textOf } = await import('../helpers/fakes.js'); const { sessionReportHtml } = await import('../../car-tech/js/reports/session-report.js');
  const t = Date.now(), pts = [[t, 0], [t + 5000, -40], [t + 9000, -55]];
  const r = { id: 'x', t, end: t + 10000, status: 'done', vehicle: { make: 'GMC', group: 'GM', year: 2012 }, adapter: {}, events: [], volt: [], scans: [], codes: {}, verdicts: [], gaps: [], log: [], logHead: [], series: { '643:2C404E': { pid: '2C404E', ecu: '643', name: 'فاكيوم معزز الفرامل', unit: 'kPa', gm: true, conf: 'est', mod: 'كمبيوتر الفرامل', pts } } };
  const text = textOf(await sessionReportHtml(r)), row = text.slice(text.indexOf('كل القراءات الحية'));
  assert.match(row, /فاكيوم معزز الفرامل kPa GM · تقديرية كمبيوتر الفرامل · 3 عينة/);
  assert.doesNotMatch(text, /فاكيوم معزز الفرامل — 643/);
});
