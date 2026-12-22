// Live broadcast to the owner's computer: the adapter's log, readings, faults, verdicts, app errors and what the
// screen shows. One way only: nothing that comes back is read except «the computer is listening».
import { bus, $, hex2, withTimeout } from '../common/util.js';
import { settings, saveSettings, store } from '../common/store.js';
import { app } from '../scan/core.js';
import { canFrame } from '../hw/elm.js';
import { analyze, analysisCtx, analysisText } from '../analysis/analyst.js';
import { vehDisplacement } from '../vehicle/vehicle.js';
import { room, relay, seal, open, goodCode } from '../common/relay.js';

export const HOURS = 6; // it switches itself off, a forgotten broadcast must not run for days
const HIDDEN = '[محجوب: رقم الهيكل]';
const vinLike = s => /[A-Z]/i.test(s) && (s.match(/\d/g) || []).length >= 4 && !/^[0-9A-F]+$/i.test(s);
const NOTE = '[محجوب: ملاحظات]', DROP = new Set(['vin', 'serial', 'notes']); // the notes are free text: a name or a phone may be in them
const plainVin = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const vinList = (...v) => [...new Set(v.flat().map(plainVin).filter(x => x.length > 5))];
// Every end of the number from its last 6 on, and a copy cut short at its end. Six or seven characters may be an ordinary
// number, so they must stand alone; people and pages also write them with spaces or dashes in between.
const GAP = '[ \\t\\u00a0_\\u00ad\\u200b-\\u200f\\u2010-\\u2015\\u202a-\\u202e\\u2060-\\u2069\\ufeff-]{0,3}';
const vinRe = vins => {
  const all = vins.flatMap(v => [...Array.from({ length: v.length - 5 }, (_, i) => v.slice(i)), ...Array.from({ length: Math.max(0, v.length - 13) }, (_, i) => v.slice(0, -1 - i))]).sort((a, b) => b.length - a.length);
  return all.length ? new RegExp(all.map(x => x.length > 7 ? [...x].join(GAP) : `(?<![A-Z0-9]|\\d\\.)${[...x].join(GAP)}(?![A-Z0-9]|\\.\\d)`).join('|'), 'gi') : null;
};
const toHex = s => [...s].map(c => c.charCodeAt(0).toString(16)).join('').toUpperCase();
const spelled = (flat, vins) => vins.some(v => Array.from({ length: v.length - 3 }, (_, i) => toHex(v.slice(i, i + 4))).some(x => flat.includes(x)));
const parts = line => line.replace(/^\s*[←⌛]\s*/, '').split('|').map(f => f.trim());
// A line of the log copied into a page or a message, without its arrow: CAN frames, not a row of ordinary numbers.
const frameText = line => /(^|\|)\s*([0-9A-F]{3}|18 ?D[AB] ?[0-9A-F]{2} ?[0-9A-F]{2})( [0-9A-F]{2})+\s*($|\|)/i.test(line);
// Does this adapter line carry any of the number? sure: the connected car's own number is among vins.
function carries(line, vins, sure) {
  const flat = line.replace(/\s/g, '').toUpperCase(), msg = {};
  if (spelled(flat, vins) || (!sure && /(3\d|4[1-9A-F]|5[0-9A]){6}/.test(flat))) return true;
  if (parts(line).some(f => /^(\d:)?\s*(\w\w \w\w \w\w )?(49 ?02|62 ?F1 ?90|5A ?90)/i.test(f))) return true; // no header, or an older bus
  for (const { id, data: d } of parts(line).map(f => canFrame(f, false) || canFrame(f, true)).filter(Boolean)) {
    const kind = d[0] >> 4, body = d.slice(kind === 1 ? 2 : 1);
    if (kind < 2 && /^(4902|62F190|5A90)/i.test(body.map(hex2).join(''))) return true;
    // the end of an answer whose beginning is not here: a late frame of the number may hold only its last characters
    if (kind === 2 && !msg[id]) {
      const end = [...body]; while ([0, 0x55, 0xaa, 0xcc, 0xff].includes(end.at(-1))) end.pop();
      const t = String.fromCharCode(...end); if (t.length > 1 && (/^[A-HJ-NPR-Z0-9]+$/.test(t) && !sure || vins.some(v => v.endsWith(t)))) return true;
    }
    msg[id] = (msg[id] || '') + body.map(hex2).join('');
  }
  return Object.values(msg).some(x => spelled(x.toUpperCase(), vins));
}
// The adapter's log holds the number as hex, cut over several frames and sometimes late, inside the next answer.
// vin: the connected car's number; others: numbers this phone met before.
export function masker(vin, others = () => []) {
  let ask = false;
  return line => {
    const v = vin(), vins = vinList(v, others());
    if (/^[→>]/.test(line)) ask = /^[→>]\s*(0\d)?(0902|22F190|1A90)/i.test(line.replace(/(?<=\w)\s+(?=\w)/g, ''));
    else if (/^[←⌛]/.test(line) || frameText(line) || (ask && /^[\s0-9A-F:|]+$/i.test(line))) return ask || carries(line, vins, plainVin(v).length === 17) ? (/^[←⌛]/.test(line) ? line[0] + ' ' : '') + HIDDEN : line;
    return line.replace(/[0-9A-F]+(?:[ \t:|]+[0-9A-F]+)*/gi, x => spelled(x.replace(/\s/g, '').toUpperCase(), vins) ? HIDDEN : x);
  };
}
// Everything that leaves goes through here: the number, any part of it that identifies the car, and the owner's notes, in
// names, values and text. The adapter log is also shown on the connection page, so text gets the log's treatment line by line.
export function hideVin(o, { vin = null, others = [], notes = '' } = {}) {
  const vins = vinList(vin, others), re = vinRe(vins);
  const text = s => {
    const log = masker(() => vin, () => others); if (notes.length > 7) s = s.replaceAll(notes, NOTE);
    s = s.replace(/[^\r\n]+/g, log); if (re) s = s.replace(re, HIDDEN);
    return s.replace(/(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/gi, x => vinLike(x) ? HIDDEN : x);
  };
  const walk = x => typeof x === 'string' ? text(x) : typeof x === 'number' ? (x > 99999 && vins.some(v => v.endsWith(x)) ? HIDDEN : x) : Array.isArray(x) ? x.map(walk)
    : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !DROP.has(k)).map(([k, v]) => [text(k), walk(v)])) : x;
  return walk(JSON.parse(JSON.stringify(o)));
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
  // numbers met before: the first answers of a car arrive before its number is read, and disconnecting forgets it
  const met = new Set((await withTimeout(store.all('vehicles'), 3000).catch(() => [])).map(v => v.vin)); let notes = '';
  const ver = await caches?.keys?.().catch(() => null); // no waiting from stopCast() to stopFn below: a second tap would leave two broadcasts running
  const meet = () => { met.add(app.vehicle?.vin); notes = app.vehicle?.mods?.notes || notes; };
  stopCast();
  const until = settings().cast?.code === code && settings().cast.until > Date.now() ? settings().cast.until : Date.now() + HOURS * 3600e3;
  saveSettings({ cast: { code, until } });
  const sid = Math.random().toString(36).slice(2, 8), mask = masker(() => app.vehicle?.vin, () => [...met]); let seq = 0, q = [], alive = true, chain = Promise.resolve();
  const add = (k, d) => { if (q.length < 3000) q.push([Date.now(), k, d]); };
  const line = relay({ subs: [topic + '/here'], onState: up => { cast.up = up; say(); },
    onMsg: async (_, d) => { try { const m = await open(key, d); if (Math.abs(Date.now() - m.here) < 300e3) { cast.heard = Date.now(); say(); } } catch {} } });
  const offs = [
    bus.on('elmlog', () => { const l = app.conn.elm?.log; if (l?.length) add('log', mask(l[l.length - 1])); }),
    bus.on('toast', d => add('toast', d)), bus.on('conn', d => add('conn', { state: d?.state, msg: d?.msg })),
    bus.on('voltsrc', d => add('volt', d)), bus.on('data', () => { dirty = true; meet(); }),
  ];
  const err = e => add('error', String(e.error?.stack || e.reason?.stack || e.message || e.reason).slice(0, 1500));
  const vis = () => { add('page', document.visibilityState); if (document.visibilityState === 'visible') line.wake(); };
  addEventListener('error', err); addEventListener('unhandledrejection', err); document.addEventListener('visibilitychange', vis);
  const old = { error: console.error, warn: console.warn };
  for (const k of ['error', 'warn']) console[k] = (...a) => { add('console', k + ': ' + a.map(x => x?.stack || String(x)).join(' ').slice(0, 1500)); old[k](...a); };

  let dirty = true, busy = '', text = '', where = '', shown = 0, lastState = '';
  add('start', { ua: navigator.userAgent, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, demo: app.demo, ver });
  const look = () => {
    const b = app.busy ? `${app.busy.label} ${Math.round((app.busy.p || 0) * 100)}% ${app.busy.t || ''}` : ''; if (b !== busy) add('busy', busy = b);
    const live = app.liveSnapshot().map(v => `${v.name}=${v.text}${v.unit || ''}`); if (live.length) add('live', live);
    if (app.conn.voltage) add('v', +app.conn.voltage.toFixed(2));
    if (dirty && !app.busy) {
      dirty = false; const vehicle = app.vehicle || {};
      const s = { vehicle: { ...vehicle, build: vehicle.build?.mods }, ecus: [...app.ecus.values()].map(({ key, name, conf, status, req, res, ecu, dtcs, readError, ghost }) => ({ key, name, conf, status, req, res, ecu, dtcs, readError, ghost })), ready: app.readinessSummary() };
      try { s.verdict = analysisText(analyze(analysisCtx(app, vehDisplacement()))); } catch (e) { s.verdictError = e.stack; }
      const j = JSON.stringify(s); if (j !== lastState) { lastState = j; add('state', s); }
    }
    const root = $('#content'), t = root?.innerText || '', w = location.hash.split('?')[0];
    if (root && (w !== where || (t !== text && Date.now() - shown > 10000))) { if (w !== where) { where = w; text = ''; shown = Date.now() - 9000; return; } text = t; shown = Date.now(); add('screen', { where, text: t.slice(0, 6000), faults: screenFaults(root) }); }
  };
  const send = () => {
    meet(); if (!q.length) return; const m = { sid, seq: seq++, lost: line.lost, q }; q = [];
    chain = chain.then(async () => { if (alive) line.publish(topic, await seal(key, hideVin(m, { vin: app.vehicle?.vin, others: [...met], notes }))); }).catch(e => old.warn('cast', e));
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
