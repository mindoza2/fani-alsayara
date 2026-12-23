// v23 audit, faults 8, 12, 27, 28, 29 and 36: what is kept, what is deleted, what leaves the phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const ls = new Map();
globalThis.localStorage = { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } };
await import('../helpers/fakes.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { app, connectDemo, disconnect } = await import('../../car-tech/js/scan/core.js');
const { store, settings, saveSettings } = await import('../../car-tech/js/common/store.js');
const { localAnswer, buildContext, askClaude } = await import('../../car-tech/js/ai/ai.js');
const { decodeVin } = await import('../../car-tech/js/vehicle/vin.js');
const { modsOf } = await import('../../car-tech/js/vehicle/mods.js');
const backup = () => import('../../car-tech/js/ui/backup.js');
const VIN = '1GTN29E01CZ900001', wait = ms => new Promise(r => setTimeout(r, ms));
const BUILD = { engine: '6.2L (LS3)', disp: 6.2, cyl: 8, mods: { swap: true, afmOff: true, catOff: true }, notes: 'LS3 6.2' };
const PID = { req: 0x7e0, res: 0x7e8, did: 0x1141, n: 'Oil', u: 'bar', a: 1, d: 10, off: 0, dec: 0, len: 1, signed: false };

test('8. every VIN in the public repository is a made-up one', () => {
  const walk = d => readdirSync(join(root, d)).flatMap(f => { const x = d ? `${d}/${f}` : f; return f === '.git' || f === 'node_modules' ? [] : statSync(join(root, x)).isDirectory() ? walk(x) : [x]; });
  const SAMPLE = /(0000\d\d|90000\d|900777|104235|123456)$/, bad = [];
  for (const f of walk('').filter(x => /\.(js|mjs|cjs|html|md|json|css|txt)$/.test(x))) for (const m of readFileSync(join(root, f), 'utf8').matchAll(/(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/g)) if (/[A-Z]/.test(m[0]) && /^[1-5JKLMNSVWZ]/.test(m[0]) && /\d{4}$/.test(m[0]) && !SAMPLE.test(m[0])) bad.push(`${f}: ${m[0].slice(0, 3)}…`);
  assert.deepEqual(bad, []);
});
test('8b. no data in the repository can be opened with a VIN', () => {
  assert.equal(existsSync(join(root, 'car-tech/js/vehicle/builds.js')), false);
  assert.doesNotMatch(readFileSync(join(root, 'car-tech/js/scan/core.js'), 'utf8'), /loadBuild/);
});
test('8c. the build saved on the phone stays with its car, and counts as the owner\'s ticks', async () => {
  await connectDemo(() => {}); const vin = app.vehicle.vin; await disconnect();
  await store.put('vehicles', { id: vin, t: 1, vin, build: BUILD, known: ['P3401'] });
  await connectDemo(() => {}); await wait(30);
  assert.deepEqual(app.vehicle.build, BUILD); assert.equal(app.vehicle.engine, BUILD.engine);
  const m = modsOf(app.vehicle); assert.ok(m.swap && m.afmOff && m.catOff && m.noVVT);
  assert.deepEqual((await store.get('vehicles', vin)).build, BUILD);
  await disconnect(); await store.clear('vehicles');
});
test('8d. a build file adds to the saved car and reaches the connected one at once', async () => {
  const { restoreBackup } = await backup();
  await connectDemo(() => {}); const vin = app.vehicle.vin;
  await store.put('vehicles', { id: vin, t: 1, vin, known: ['P3401'], program: { t: 5, ecus: {} } });
  const r = await restoreBackup({ v: 1, vehicles: [{ id: vin, vin, t: 2, build: BUILD }] });
  assert.equal(r.n, 1); await wait(10);
  const s = await store.get('vehicles', vin); assert.deepEqual(s.known, ['P3401']); assert.equal(s.program.t, 5); assert.deepEqual(s.build, BUILD);
  assert.deepEqual(app.vehicle.build, BUILD); assert.equal(app.vehicle.vin, vin);
  await disconnect(); await store.clear('vehicles');
});

const car = o => ({ ...app, demo: false, vehicle: { vin: VIN, make: 'GMC', year: 2012 }, allDtcs: () => [], ecus: new Map(), lastScan: null, conn: {}, ...o });
const ok = { key: 'a', name: 'كمبيوتر المكينة', status: 'ok', dtcs: [] }, refused = { key: 'b', name: 'كمبيوتر الفرامل', status: 'ok', readError: 'رفض', dtcs: [] };
const code = { code: 'P0171', kind: 'stored', kindLabel: 'مخزّن', module: 'كمبيوتر المكينة' };
test('12. before any scan the local answer does not say there are no faults', async () => {
  const a = await localAnswer('هل فيه أعطال؟', car()); assert.doesNotMatch(a, /لا توجد أعطال/); assert.match(a, /ما انفحصت/);
  assert.doesNotMatch(buildContext(car()), /الأعطال: لا/); assert.match(buildContext(car()), /ما انفحصت/);
});
test('12b. computers whose faults could not be read are named with and without codes', async () => {
  const some = new Map([['a', ok], ['b', refused]]), scanned = { t: 1 };
  assert.match(await localAnswer('وش الأعطال', car({ lastScan: scanned, ecus: some })), /غير مقروءة/);
  assert.match(await localAnswer('وش الأعطال', car({ lastScan: scanned, ecus: some, allDtcs: () => [code] })), /P0171[\s\S]*غير مقروءة/);
  assert.match(buildContext(car({ lastScan: scanned, ecus: some, allDtcs: () => [code] })), /P0171[\s\S]*غير مقروءة/);
  assert.match(await localAnswer('وش الأعطال', car({ lastScan: scanned, ecus: new Map([['b', refused]]) })), /ما انقرأت/);
});
test('12c. a clean scan still says so', async () => {
  assert.match(await localAnswer('هل فيه أعطال؟', car({ lastScan: { t: 1 }, ecus: new Map([['a', ok]]) })), /لا توجد أعطال/);
});
test('29. the chassis number never goes to Claude, in the data, the question or the earlier answers', async () => {
  const ctx = buildContext(car({ vehicle: { vin: VIN, make: 'GMC', model: 'Sierra', year: 2012, mods: { swap: true, notes: `مكينة LS3 — ${VIN}` } }, lastScan: { t: 1 }, allDtcs: () => [code] }));
  assert.doesNotMatch(ctx, /900001|VIN/i); assert.match(ctx, /GMC Sierra 2012/); assert.match(ctx, /LS3/);
  const real = globalThis.fetch; let body = '';
  globalThis.fetch = async (_, o) => { body = o.body; return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'تمام' }] }) }; };
  try { await askClaude(`سيارتي ${VIN} وش فيها؟`, ctx, [{ q: VIN.toLowerCase(), a: `رقمها ${VIN}` }]); } finally { globalThis.fetch = real; }
  assert.doesNotMatch(body, /900001/); assert.match(body, /وش فيها/); assert.equal(JSON.parse(body).messages.length, 3);
});
test('29b. the screen says what is sent', () => {
  const src = readFileSync(join(root, 'car-tech/js/ui/views-tools.js'), 'utf8');
  assert.match(src, /رقم الهيكل ما ينرسل[^`]*claude\.ai|يُرسل سؤالك[^`]*رقم الهيكل ما ينرسل/);
});

test('27. deleting everything also deletes the Claude key, the broadcast code and the settings, and only this app\'s', async () => {
  const { wipeDevice } = await backup();
  saveSettings({ apiKey: 'sk-test', cast: { code: 'x', until: Date.now() + 1e6 }, lufiPids: [PID] });
  ls.set('voltFrozen:KDIAG', '1'); ls.set('other-site', 'keep'); app.aiHist = [{ q: 'a', a: 'b' }]; app.vehicle = { vin: VIN };
  await store.put('ai', { id: 'x1', t: 1, q: 'q', a: 'a' });
  await wipeDevice();
  assert.deepEqual([...ls.keys()], ['other-site']); assert.equal(settings().apiKey, ''); assert.equal(settings().cast, undefined);
  assert.equal((await store.all('ai')).length, 0); assert.ok(!app.aiHist?.length); assert.deepEqual(app.vehicle, {}); ls.clear();
});
test('27b. deleting everything while recording leaves no report behind and announces none', async () => {
  const { wipeDevice } = await backup(); const { initSession, session } = await import('../../car-tech/js/live/session.js'); const { bus } = await import('../../car-tech/js/common/util.js');
  initSession(); const said = []; bus.on('session', d => said.push(d.state));
  await connectDemo(() => {}); session.start('اختبار'); assert.ok(session.active(), 'recording'); said.length = 0;
  await wipeDevice(); await wait(50);
  assert.equal(session.active(), false); assert.ok(!said.includes('done'), said.join()); assert.deepEqual(await store.all('sessions'), []); assert.equal(app.conn.state, 'off'); ls.clear();
});
test('28. a backup brings the settings back; the key, the broadcast and wrong values stay out', async () => {
  const { makeBackup, restoreBackup } = await backup(); ls.clear();
  saveSettings({ apiKey: 'sk-secret', cast: { code: 'c', until: 9e15 }, gauges: [12, 5], speak: false, voiceLang: 'ar-KW', extraUuids: ['ffe0'], displacement: 6.2, wiringPlat: 'generic', lufiPids: [PID], model: 'claude-opus-5-5', aiOn: false });
  const file = JSON.stringify(await makeBackup()); assert.doesNotMatch(file, /sk-secret/); ls.clear(); saveSettings({ apiKey: 'mine' });
  assert.equal((await restoreBackup(JSON.parse(file))).settings, 9); const s = settings();
  assert.deepEqual([s.gauges, s.speak, s.voiceLang, s.extraUuids, s.displacement, s.wiringPlat, s.lufiPids, s.model, s.aiOn], [[12, 5], false, 'ar-KW', ['ffe0'], 6.2, 'generic', [PID], 'claude-opus-5-5', false]);
  assert.equal(s.apiKey, 'mine'); assert.equal(s.cast, undefined); ls.clear();
  const bad = { apiKey: 'evil', cast: { code: 'evil', until: 9e15 }, gauges: 'x', speak: 'yes', voiceLang: '"><b>', extraUuids: [{}], displacement: '6', wiringPlat: 'zz', model: 5, aiOn: 1, zz: 1, lufiPids: [{ ...PID, did: '1141\r2E' }, { ...PID, req: 0x7df }, { ...PID, res: 1 }, { ...PID, f: 'x', m: 'اسم', len: 9 }] };
  const before = settings(); await restoreBackup({ v: 1, settings: bad }); assert.deepEqual({ ...settings(), lufiPids: undefined }, { ...before, lufiPids: undefined }); assert.deepEqual(settings().lufiPids || [], []); ls.clear();
});

test('36. an update cut short leaves the cached app in place', async () => {
  const run = async fail => {
    const boxes = new Map([['car-tech-v1', new Map([['index.html', 'old']])]]), h = {};
    const caches = { open: async n => { if (!boxes.has(n)) boxes.set(n, new Map()); return { addAll: async l => { if (fail) throw new TypeError('Failed to fetch'); for (const r of l) boxes.get(n).set(r.url, 'new'); } }; }, keys: async () => [...boxes.keys()], delete: async k => boxes.delete(k), match: async () => undefined };
    vm.runInNewContext(readFileSync(join(root, 'car-tech-sw.js'), 'utf8'), { self: { addEventListener: (t, f) => { h[t] = f; }, skipWaiting() {}, clients: { claim() {} } }, caches, Request: class { constructor(u) { this.url = u; } }, URL, location: { origin: 'https://x' }, fetch: async () => { throw 0; }, Promise, console });
    // as the browser does it: a worker whose install failed is thrown away and never activated
    for (const t of ['install', 'activate']) { let p; h[t]({ waitUntil: x => { p = x; } }); try { await p; } catch { break; } }
    return [...boxes].filter(([, v]) => v.size).map(([k]) => k);
  };
  assert.deepEqual(await run(true), ['car-tech-v1']); const now = await run(false); assert.equal(now.length, 1); assert.notEqual(now[0], 'car-tech-v1');
});
