// Live broadcast to the owner's computer: the adapter's log, readings, faults, verdicts, app errors and what the
// screen shows. One way only: nothing that comes back is read except «the computer is listening».
import { bus, $ } from '../common/util.js';
import { settings, saveSettings } from '../common/store.js';
import { app } from '../scan/core.js';
import { analyze, analysisCtx, analysisText } from '../analysis/analyst.js';
import { vehDisplacement } from '../vehicle/vehicle.js';
import { room, relay, seal, open, goodCode } from '../common/relay.js';

export const HOURS = 6; // it switches itself off, a forgotten broadcast must not run for days
const HIDDEN = '[محجوب: رقم الهيكل]';
const vinLike = s => /[A-Z]/i.test(s) && (s.match(/\d/g) || []).length >= 4 && !/^[0-9A-F]+$/i.test(s);
// Any chassis number in names, values and screen text.
export const hideVin = o => JSON.parse(JSON.stringify(o).replace(/(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/gi, s => vinLike(s) ? HIDDEN : s));
// The adapter's log holds the number as hex, cut over several frames and sometimes late, inside the next answer.
export function masker(vin) {
  let ask = false;
  return line => {
    if (line.startsWith('→')) { ask = /^→\s*(0\d)?(0902|22F190|1A90)/i.test(line.replace(/(?<=\w)\s+(?=\w)/g, '')); return line; }
    const flat = line.replace(/\s/g, ''), v = vin();
    const known = v && Array.from({ length: v.length - 3 }, (_, i) => [...v.slice(i, i + 4)].map(c => c.charCodeAt(0).toString(16)).join('')).some(x => flat.toLowerCase().includes(x));
    return ask || known || (!v && /(3\d|4[1-9A-F]|5[0-9A]){6}/i.test(flat)) ? line[0] + ' ' + HIDDEN : line;
  };
}
// What the person sees that the code does not know about: cut-off text and leaked «undefined».
export function screenFaults(root) {
  const out = [], W = document.documentElement.clientWidth;
  for (const el of root.querySelectorAll('*')) {
    if (out.length > 9) break;
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join(' ').trim(); if (!own) continue;
    if (/\b(undefined|NaN|null)\b|\[object /.test(own)) out.push(`كلمة برمجية ظاهرة: ${own.slice(0, 80)}`);
    const b = el.getBoundingClientRect(); if (!b.width || el.closest('svg')) continue;
    let l = 0, r = W;
    for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') { l = -1e9; r = 1e9; break; } if (o === 'hidden' || o === 'clip') { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); r = Math.min(r, q.right); } }
    if (b.right > r + 2 || b.left < l - 2) out.push(`نص مقصوص: ${own.slice(0, 80)}`);
  }
  return out;
}

export const cast = { on: false, up: false, heard: 0, get listening() { return Date.now() - this.heard < 45000; } };
let stopFn = null;
const say = () => bus.emit('cast', cast);

export async function startCast(code) {
  const { topic, key } = await room(code);
  stopCast();
  const until = settings().cast?.code === code && settings().cast.until > Date.now() ? settings().cast.until : Date.now() + HOURS * 3600e3;
  saveSettings({ cast: { code, until } });
  const sid = Math.random().toString(36).slice(2, 8), mask = masker(() => app.vehicle?.vin); let seq = 0, q = [], alive = true, chain = Promise.resolve();
  const add = (k, d) => { if (q.length < 3000) q.push([Date.now(), k, d]); };
  const line = relay({ subs: [topic + '/here'], onState: up => { cast.up = up; say(); },
    onMsg: async (_, d) => { try { const m = await open(key, d); if (Math.abs(Date.now() - m.here) < 300e3) { cast.heard = Date.now(); say(); } } catch {} } });
  const offs = [
    bus.on('elmlog', () => { const l = app.conn.elm?.log; if (l?.length) add('log', mask(l[l.length - 1])); }),
    bus.on('toast', d => add('toast', d)), bus.on('conn', d => add('conn', { state: d?.state, msg: d?.msg })),
    bus.on('voltsrc', d => add('volt', d)), bus.on('data', () => { dirty = true; }),
  ];
  const err = e => add('error', String(e.error?.stack || e.reason?.stack || e.message || e.reason).slice(0, 1500));
  const vis = () => { add('page', document.visibilityState); if (document.visibilityState === 'visible') line.wake(); };
  addEventListener('error', err); addEventListener('unhandledrejection', err); document.addEventListener('visibilitychange', vis);
  const old = { error: console.error, warn: console.warn };
  for (const k of ['error', 'warn']) console[k] = (...a) => { add('console', k + ': ' + a.map(x => x?.stack || String(x)).join(' ').slice(0, 1500)); old[k](...a); };

  let dirty = true, busy = '', text = '', where = '', shown = 0, lastState = '';
  add('start', { ua: navigator.userAgent, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, demo: app.demo, ver: await caches?.keys?.().catch(() => null) });
  const look = () => {
    const b = app.busy ? `${app.busy.label} ${Math.round((app.busy.p || 0) * 100)}% ${app.busy.t || ''}` : ''; if (b !== busy) add('busy', busy = b);
    const live = app.liveSnapshot().map(v => `${v.name}=${v.text}${v.unit || ''}`); if (live.length) add('live', live);
    if (app.conn.voltage) add('v', +app.conn.voltage.toFixed(2));
    if (dirty && !app.busy) {
      dirty = false; const { vin, ...vehicle } = app.vehicle || {};
      const s = { vehicle: { ...vehicle, build: vehicle.build?.mods }, ecus: [...app.ecus.values()].map(({ key, name, conf, status, req, res, ecu, dtcs, readError, ghost }) => ({ key, name, conf, status, req, res, ecu, dtcs, readError, ghost })), ready: app.readinessSummary() };
      try { s.verdict = analysisText(analyze(analysisCtx(app, vehDisplacement()))); } catch (e) { s.verdictError = e.stack; }
      const j = JSON.stringify(s); if (j !== lastState) { lastState = j; add('state', s); }
    }
    const root = $('#content'), t = root?.innerText || '', w = location.hash.split('?')[0];
    if (root && (w !== where || (t !== text && Date.now() - shown > 10000))) { if (w !== where) { where = w; text = ''; shown = Date.now() - 9000; return; } text = t; shown = Date.now(); add('screen', { where, text: t.slice(0, 6000), faults: screenFaults(root) }); }
  };
  const send = () => {
    if (!q.length) return; const m = { sid, seq: seq++, lost: line.lost, q }; q = [];
    chain = chain.then(async () => { if (alive) line.publish(topic, await seal(key, hideVin(m))); }).catch(e => old.warn('cast', e));
  };
  const tick = setInterval(() => { if (Date.now() > until) { stopCast(); return; } try { look(); } catch (e) { add('error', 'cast: ' + e.stack); } send(); say(); }, 2000);
  stopFn = () => {
    clearInterval(tick); offs.forEach(f => f?.()); removeEventListener('error', err); removeEventListener('unhandledrejection', err); document.removeEventListener('visibilitychange', vis);
    Object.assign(console, old); add('stop', 1); send(); const end = chain; end.then(() => setTimeout(() => { alive = false; line.stop(); }, 800));
    Object.assign(cast, { on: false, up: false, heard: 0 }); say();
  };
  cast.on = true; say();
}
export function stopCast() { const f = stopFn; stopFn = null; if (f) { f(); saveSettings({ cast: null }); } }
export function initCast() { const c = settings().cast; if (!c) return; if (goodCode(c.code) && c.until > Date.now()) startCast(c.code).catch(e => console.warn(e)); else saveSettings({ cast: null }); }
