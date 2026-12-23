import { vehDisplacement, vehCylinders } from '../vehicle/vehicle.js';
import { startLive, stopLive, liveRunning, liveToken } from './poll.js';
// Session recorder: starts by itself with the first fault scan of a connection and records
// everything — every live value the car gives, the battery voltage, every code as it appears or
// disappears, every scan, operation, message, guided-test result and the adapter's own log — until
// the adapter is disconnected. Then it builds the full report. It is saved every 20 seconds, so a
// locked phone or a closed page still leaves a report up to the last moment.
import { bus, uid, keepAwake, toast, linreg } from '../common/util.js';
import { app, snapshotScan, readSnapshot, noteProgram } from '../scan/core.js';
import { PIDS, pidName, chargeRange, combineReadiness, readinessStats } from '../protocol/obd.js';
import { store } from '../common/store.js';
import { describeDtc } from '../analysis/dtcdb.js';
import { analyze, analysisCtx, recorded, AREA } from '../analysis/analyst.js';
import { enhancedFor, identifyModules, resetEnhanced, enhancedSupported, enhancedCoverage } from '../makes/index.js';
import { faultCount } from '../analysis/verdict.js';
import { computeStats, liveFindings } from '../analysis/session-findings.js';

let rec = null, tok = null, timers = [], offs = [], wake = null, dirty = false, pauseTimer = null, beat = 0;
// the adapter's log: the first lines (connection, scan) are always kept, then the latest ones
const LOGHEAD = 2000, MAXLOG = 8000;
const KEY = [0x0c, 0x0d, 0x04, 0x05, 0x0b, 0x10, 0x11, 0x06, 0x07, 0x08, 0x09, 0x0e, 0x14, 0x15, 0x18, 0x19, 0x0f, 0x42, 0x49, 0x5c];
const SKIP = new Set([0x01, 0x02, 0x12, 0x13, 0x1c, 0x1d, 0x1e, 0x41, 0x4f, 0x50, 0x51]);
const dataPid = p => PIDS[p] && PIDS[p][3] && p % 0x20 !== 0 && !SKIP.has(p);
const r3 = v => Math.round(v * 1000) / 1000;
export const session = {
  get rec() { return rec; },
  active: () => !!rec,
  start: reason => start(reason),
  stop: reason => finalize(reason || 'أُنهي التسجيل يدويًا'),
  drop: () => { rec = null; release(); bus.emit('session', { state: 'off' }); }, // everything is being deleted: no report, nothing saved
  ownsPolling: () => !!tok && liveToken() === tok, // the live loop running now is the recorder's own
  // what the readings of the session being recorded say so far
  findings: () => { if (!rec) return []; try { return liveFindings({ ...rec, cyl: vehCylinders(), tEnd: Date.now() }); } catch { return []; } },
};

function ev(type, text, extra) { if (!rec) return; rec.events.push({ t: Date.now(), type, text, ...(extra || {}) }); dirty = true; }
// every value any computer announces (engine first), not only the engine computer's
const pidsToRecord = () => {
  const pe = app.primaryEcu?.(), all = new Set(app.pidSupport.get(pe) || []);
  for (const [ecu, set] of app.pidSupport) if (ecu !== pe) for (const p of set) all.add(p);
  return [...all].filter(dataPid);
};
const m09 = () => (app.mode09 ? [...app.mode09.entries()].map(([ecu, info]) => ({ ecu, ...info })) : []);

function start(reason = 'يدويًا') {
  if (rec || !app.conn.ready && app.conn.state !== 'adapter') return;
  rec = {
    id: uid(), t: Date.now(), status: 'open', demo: app.demo, vehicle: { ...app.vehicle, vinInfo: undefined },
    adapter: { name: app.conn.transport?.name || '', version: app.conn.elm?.info?.version || '', protocol: app.conn.elm?.info?.protocolName || '' },
    events: [], series: {}, volt: [], scans: [], codes: {}, verdicts: [], logHead: [], log: [], logCount: 0, logErr: {}, seen: {}, ops: 0, gaps: [],
    voltFrozen: !!app.conn.voltFrozen,
  };
  ev('start', `بدأ التسجيل تلقائيًا — ${reason}`);
  if (app.conn.voltage) rec.volt.push([Date.now(), r3(app.conn.voltage), app.conn.voltSrc || 'adapter']);
  wake = keepAwake();
  if (!wake.supported) ev('msg', 'المتصفح ما يدعم قفل الشاشة مفتوحة رسميًا — شغّلنا الطريقة البديلة، وللأمان عطّل القفل التلقائي من إعدادات الجوال وقت الفحص (إذا انقفلت الشاشة تتوقف القراءة)', { kind: 'warn' });
  beat = Date.now();
  // every live poll also reads the rest of the car's values now and then, so nothing is missed,
  // and on GM cars the manufacturer readings (oil pressure, transmission temperature, gear…)
  app.liveExtra = () => pidsToRecord();
  resetEnhanced();
  const extra = enhancedFor(app.vehicle);
  if (extra) app.liveExtraRead = () => extra.readBatch(3);
  // each full scan of the session also reads who each computer is (part numbers, software, date) and every announced value once
  app.afterScanHook = async (step, alive) => { step(0, 'قراءة هوية الكمبيوترات…'); const who = () => identifyModules(app.vehicle, step, alive); await who(); await noteProgram(who); step(1, 'قراءة كل القيم المتاحة مرة وحدة…'); const rows = await readSnapshot(alive); if (rec) rec.snap = { t: Date.now(), rows }; };
  timers.push(setInterval(ensurePolling, 1500), setInterval(() => save(), 20000), setInterval(heartbeat, 1000));
  ensurePolling(); save();
  bus.emit('session', { state: 'rec' });
}
// A page that was frozen (screen locked, browser in the background) shows up as a long gap
// between two beats: it is written down, so the report says where nothing could be read.
function heartbeat() {
  const now = Date.now();
  if (rec && now - beat > 8000) {
    const g = rec.gaps.at(-1);
    if (g && beat - g[1] < 2500) g[1] = now; else rec.gaps.push([beat, now]);
    dirty = true;
  }
  beat = now;
  bus.emit('session', { state: 'rec' });
}
// With no page reading live data, the recorder reads every value itself.
function ensurePolling() {
  if (!rec || !app.conn.ready || app.busy || liveRunning()) return;
  const all = pidsToRecord(); if (!all.length) return;
  const fast = all.filter(p => KEY.includes(p)), slow = all.filter(p => !KEY.includes(p));
  tok = startLive({ fast: fast.length ? fast : all.slice(0, 8), slow });
}

/* ------------------------------ what it records ------------------------------ */
function onLive() {
  if (!rec) return;
  if (app.conn.rawVoltage != null) rec.rawVolt = app.conn.rawVoltage; // a frozen adapter's readings are not kept in volt
  for (const [k, v] of app.live) {
    if (!v?.t || v.t <= (rec.seen[k] || 0)) continue;
    rec.seen[k] = v.t;
    const s = rec.series[k] ||= { pid: v.pid, ecu: v.ecu, name: v.gm ? v.name : v.pid === 0x42 ? 'فولت الكمبيوتر' : pidName(v.pid), unit: v.unit || PIDS[v.pid]?.[1] || '', pts: [], text: v.value == null, ...(v.gm ? { gm: true, conf: v.conf, mod: v.mod, ...(v.lufi ? { lufi: true } : {}) } : {}) };
    const last = s.pts[s.pts.length - 1];
    if (v.value != null) { const x = r3(v.value); if (!last || last[1] !== x || v.t - last[0] >= 5000) s.pts.push([v.t, x]); }
    else if (v.text != null && (!last || last[1] !== v.text)) s.pts.push([v.t, String(v.text)]);
  }
  dirty = true;
}
function onVolt(v) {
  if (!rec || v == null) return;
  const last = rec.volt[rec.volt.length - 1], now = Date.now();
  if (!last || Math.abs(last[1] - v) >= 0.02 || now - last[0] >= 5000 || last[2] !== app.conn.voltSrc) rec.volt.push([now, r3(v), app.conn.voltSrc || 'adapter']);
  dirty = true;
}
function onData() {
  if (!rec || app.busy) return; // mid-operation the lists are being rebuilt
  rec.vehicle = { ...rec.vehicle, ...app.vehicle, vinInfo: undefined };
  const now = Date.now(), present = new Set(), all = app.allDtcs(), n = faultCount(app.vehicle, all);
  for (const d of all) {
    present.add(d.code);
    const c = rec.codes[d.code] ||= { code: d.code, text: describeDtc(d.code).text, first: now, last: now, kinds: [], modules: [], present: false, gone: [] };
    if (!c.present) {
      const old = n.past.includes(d.code) ? 'سابق' : n.known.includes(d.code) ? 'معروف' : ''; // read now, not a fault that happened now
      ev('code', `${old ? `انقرا كود ${old}` : c.gone.length ? 'رجع الكود' : 'ظهر الكود'} ${d.code} — ${c.text} (${d.module})`, { code: d.code, kind: old ? '' : 'bad' }); c.present = true;
    }
    c.last = now;
    if (!c.kinds.includes(d.kindLabel || d.kind)) c.kinds.push(d.kindLabel || d.kind);
    if (d.module && !c.modules.includes(d.module)) c.modules.push(d.module);
    if (d.key && !(c.keys ||= []).includes(d.key)) c.keys.push(d.key);
    if (d.ftb != null) c.ftb = d.ftb;
    if (d.status != null) c.status = d.status;
    if (d.sub != null && !(c.subs ||= []).includes(d.sub)) c.subs.push(d.sub);
  }
  // gone = its computer was read again and does not have it; a computer that was not read says nothing
  const read = k => { const e = app.ecus.get(k); return !!e?.dtcs && !e.readError && !['partial', 'noresp', 'unreach'].includes(e.status); };
  for (const c of Object.values(rec.codes)) if (c.present && !present.has(c.code) && (c.keys || []).every(read)) { c.present = false; c.gone.push(now); ev('code', `اختفى الكود ${c.code} من السيارة`, { code: c.code, kind: 'ok' }); }
  dirty = true;
}
let opStart = null;
function onScan({ running, label }) {
  if (running) {
    // the recording starts with the first fault scan of the connection (any later operation is recorded too)
    if (!rec && app.conn.ready && /الفحص الشامل|قراءة الأعطال|للكمبيوترات/.test(label || '')) start(`مع «${label}»`);
    opStart = { label, t: Date.now() };
    ev('op', `بدأ: ${label}`);
    return;
  }
  if (!rec) return;
  const o = opStart; opStart = null;
  rec.ops++;
  ev('op', `انتهى: ${o?.label || 'عملية'}${o ? ` (${Math.round((Date.now() - o.t) / 1000)} ث)` : ''}`);
  if (app.lastScan && !rec.scans.some(s => s.t === app.lastScan.t)) {
    const s = app.lastScan;
    rec.scans.push({ t: s.t, partial: s.partial, dtcs: s.dtcs, ecus: s.ecus, readiness: s.readiness, freeze: s.freeze, mode06: s.mode06, mode06Error: s.mode06Error, voltage: s.voltage, protocol: s.protocol, mode09: m09() });
    ev('scan', `${s.partial ? 'قراءة أعطال' : 'فحص شامل'}: ${faultCount(app.vehicle, s.dtcs).text} · ${s.ecus.filter(e => !['noresp', 'unreach'].includes(e.status)).length} كمبيوتر يرد`);
    if (app.idents?.length && !rec.idents) ev('op', `قُرئت هوية ${app.idents.length} كمبيوتر`);
    setTimeout(() => { if (rec && !app.busy) { snapState(rec); lastSnap = Date.now(); save(true); } }, 200);
  }
  setTimeout(onData, 50);
}
const CONN = { on: 'متصل', adapter: 'القطعة متصلة والسيارة لا ترد', reconnecting: 'انقطع الاتصال — إعادة محاولة', err: 'خطأ اتصال', off: 'فُصلت القطعة', connecting: 'جارٍ الاتصال' };
function onConn({ state, msg }) {
  if (!rec) return;
  ev('conn', `${CONN[state] || state}${msg && msg !== CONN[state] ? ' — ' + msg : ''}`, { kind: state === 'on' ? 'ok' : ['err', 'reconnecting'].includes(state) ? 'warn' : '' });
  if (state === 'reconnecting') { rec.status = 'paused'; save(); }
  if (state === 'on' && rec.status === 'paused') rec.status = 'open';
  if (state === 'off') finalize('فُصلت القطعة');
  if (state === 'err') finalize('انقطع الاتصال ولم يرجع');
}
function onLog() {
  if (!rec) return;
  const l = app.conn.elm?.log; const line = l?.[l.length - 1]; if (!line) return;
  rec.logCount++;
  if (rec.logHead.length < LOGHEAD) rec.logHead.push([Date.now(), line]);
  else { rec.log.push([Date.now(), line]); if (rec.log.length > MAXLOG) rec.log.splice(0, rec.log.length - MAXLOG); }
  const m = String(line).match(/NO DATA|STOPPED|CAN ERROR|BUFFER FULL|BUS INIT|UNABLE TO CONNECT|BUS BUSY|FB ERROR|DATA ERROR|\?$/);
  if (m) { const k = m[0] === 'NO DATA' && app.busy ? 'NO DATA (أثناء المسح)' : m[0]; rec.logErr[k] = (rec.logErr[k] || 0) + 1; }
}
function onToast({ msg, kind }) { if (rec && msg) ev('msg', msg, { kind: kind === 'err' ? 'bad' : kind === 'warn' ? 'warn' : kind === 'ok' ? 'ok' : '' }); }
function onVerdict(d) { if (!rec) return; rec.verdicts.push({ t: Date.now(), ...d }); ev('verdict', `نتيجة فحص «${d.title}»: ${d.verdict} (${AREA[d.area]?.[0] || ''})`, { kind: 'ok' }); }

/* ------------------------------ saving & the end ------------------------------ */
function plain(r) { const { seen, ...o } = r; return o; }
// The car's latest state and the analysis of it, refreshed during the session: if the page dies,
// the report still has them.
function snapState(r) {
  try {
    const snap = snapshotScan();
    r.final = { dtcs: snap.dtcs, ecus: snap.ecus, readiness: snap.readiness, freeze: snap.freeze, mode06: snap.mode06, mode06Error: snap.mode06Error, voltage: snap.voltage, live: snap.live, mode09: m09() };
    if (app.idents?.length) r.idents = app.idents;
    r.trims = app.trims?.() || r.trims || null;
    const a = analyze({ ...analysisCtx(app, vehDisplacement()), ...recorded(r, app) });
    r.analysis = { plat: a.plat?.title || null, mods: a.mods, shared: a.shared, items: a.items.map(it => ({ title: it.title, codes: it.codes, safety: !!it.safety, now: it.now, state: it.state, unknown: !!it.unknown, links: it.links, elec: it.elec, causes: it.causes.map(c => ({ area: c.area, t: c.t, p: c.p, why: c.why })), evidence: it.evidence, path: it.path, loc: it.loc, tests: it.tree.filter(n => n.k !== 'end').map(n => `${n.t}${n.expect ? ` — المتوقع: ${n.expect}` : ''}`) })) };
    r.gmCount = enhancedSupported(); r.enhanced = enhancedCoverage(app.vehicle);
    r.cyl = vehCylinders();
    r.findings = liveFindings(r, computeStats(r));
  } catch (e) { console.warn('session snapshot', e); }
}
let lastSnap = 0;
async function save(force = false) {
  if (!rec || (!dirty && !force)) return;
  dirty = false;
  if (!app.busy && Date.now() - lastSnap > 30000) { lastSnap = Date.now(); snapState(rec); }
  try { await store.put('sessions', plain(rec)); } catch (e) { console.warn('session save', e); }
}
function release() {
  timers.forEach(clearInterval); timers = []; clearTimeout(pauseTimer);
  app.liveExtra = null; app.liveExtraRead = null; app.afterScanHook = null;
  if (tok) { stopLive(tok); tok = null; }
  wake?.release(); wake = null;
}
async function finalize(reason) {
  if (!rec) return;
  const r = rec; rec = null;
  release();
  r.status = 'done'; r.tEnd = Date.now(); r.endedBy = reason;
  r.events.push({ t: r.tEnd, type: 'end', text: `انتهى التسجيل — ${reason}` });
  // the car's last known state, and the analysis of everything found (the app still holds it here)
  snapState(r);
  r.stats = computeStats(r);
  try { await store.put('sessions', plain(r)); } catch (e) { console.warn(e); }
  bus.emit('session', { state: 'done', id: r.id });
}
// A session that was still open when the page went away (phone locked, page closed) becomes a
// report of everything saved until then.
export async function recoverOpen() {
  let n = 0;
  for (const r of await store.all('sessions').catch(() => [])) {
    if (r.status === 'done') continue;
    r.status = 'done'; r.endedBy = 'انقطع التطبيق قبل الإنهاء (التقرير حتى آخر حفظ تلقائي)';
    const lastT = [r.events.at(-1)?.t, ...Object.values(r.series || {}).map(s => s.pts.at(-1)?.[0]), r.volt?.at(-1)?.[0]].reduce((a, x) => (x > a ? x : a), r.t); // each list is in time order: its last item is enough
    r.tEnd = lastT; r.partial = true;
    r.events.push({ t: lastT, type: 'end', text: 'انتهى التسجيل — ' + r.endedBy });
    r.stats = computeStats(r);
    try { r.findings = liveFindings(r, r.stats); } catch {}
    await store.put('sessions', r).catch(() => {});
    n++; bus.emit('session', { state: 'done', id: r.id, recovered: true });
  }
  return n;
}
export function initSession() {
  app.recorded = () => rec; // the analyst judges on the whole recording, not on the last samples only
  offs.push(bus.on('scan', onScan), bus.on('live', onLive), bus.on('volt', onVolt), bus.on('data', onData), bus.on('conn', onConn), bus.on('elmlog', onLog), bus.on('toast', onToast), bus.on('analyst', onVerdict),
    bus.on('voltsrc', d => { if (!rec || !d.frozen) return; rec.voltFrozen = true; ev('volt', `فولت القطعة ثابت على ${d.adapter.toFixed(1)}V ما يتغير، وكمبيوتر المكينة يقرا بين ${d.ecmMin.toFixed(2)} و ${d.ecmMax.toFixed(2)} فولت — من الآن الفولت من كمبيوتر المكينة`, { kind: 'warn' }); }));
  const flush = () => { if (rec) save(true); };
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (!rec) return;
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); ev('vis', 'الصفحة راحت للخلفية أو الشاشة انقفلت', { kind: 'warn' }); flush(); return; }
    const away = hiddenAt ? Date.now() - hiddenAt : 0; hiddenAt = 0;
    ev('vis', `رجعت الصفحة${away ? ` بعد ${Math.round(away / 1000)} ث` : ''}`);
    if (away > 15000) toast(`القراءة وقفت ${Math.round(away / 60000) || '<1'} د لأن الشاشة انقفلت أو التطبيق راح للخلفية — خلّ الشاشة مفتوحة وBluefy قدّام لين تخلص`, 'warn');
  });
  window.addEventListener('pagehide', flush);
  recoverOpen();
}

