// Everything the app keeps on this device: the backup file, its import, and deleting it all, over one list so none forgets a part.
import { STORES, store, settings, saveSettings } from '../common/store.js';
import { safeImg } from '../common/util.js';
import { app, setVehicle, loadLibrary, disconnect, resetVehicleState } from '../scan/core.js';
import { session } from '../live/session.js';
import { stopCast } from '../live/cast.js';
import { goodLufi } from '../protocol/lufi.js';

const bool = v => typeof v === 'boolean', list = (v, ok, max) => Array.isArray(v) && v.length <= max && v.every(ok);
// A file from outside may set these and nothing else: never the Claude key, never a broadcast.
const SETTINGS = {
  model: v => typeof v === 'string' && /^claude-[\w.-]{1,40}$/.test(v), aiOn: bool, speak: bool, voiceLang: v => /^ar-[A-Z]{2}$/.test(v),
  extraUuids: v => list(v, u => typeof u === 'string' && /^[0-9a-f-]{4,36}$/i.test(u), 20), displacement: v => v === null || (typeof v === 'number' && v > 0 && v < 20),
  gauges: v => list(v, p => Number.isInteger(p) && p > 0 && p < 256, 40), wiringPlat: v => ['auto', 'gmt900', 'generic'].includes(v), lufiPids: v => list(v, goodLufi, 500),
};

export async function makeBackup() {
  const o = { v: 1, t: Date.now(), settings: { ...settings(), apiKey: '', cast: null } };
  for (const s of STORES) o[s] = await store.all(s);
  return o;
}
// → {n: records taken, skipped: records refused, settings: settings taken}
export async function restoreBackup(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('bad');
  let n = 0, skipped = 0;
  for (const s of STORES) for (let r of Array.isArray(o[s]) ? o[s] : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !/^[\w-]{1,64}$/.test(r.id)) { skipped++; continue; } // ids land in attributes: simple ones only
    if (s === 'sessions' && (typeof r.t !== 'number' || typeof r.series !== 'object' || !Array.isArray(r.events))) { skipped++; continue; }
    if (s === 'photos' && !safeImg(r.data)) { skipped++; continue; }
    if (s === 'vehicles') r = { ...(await store.get(s, r.id)), ...r }; // the file adds to the saved car, it does not wipe what it lacks
    await store.put(s, r); n++;
    if (s === 'vehicles' && r.vin && r.vin === app.vehicle.vin) { const { id, t, vinInfo, ...v } = r; setVehicle(v); }
  }
  const set = Object.fromEntries(Object.entries(SETTINGS).filter(([k, ok]) => Object.hasOwn(o.settings || {}, k) && ok(o.settings[k])).map(([k]) => [k, o.settings[k]]));
  if (Object.keys(set).length) saveSettings(set);
  await loadLibrary();
  return { n, skipped, settings: Object.keys(set).length };
}
export async function wipeDevice() {
  // whoever could write something back is stopped first: the recording, the link to the car, the broadcast
  session.drop(); await disconnect(); session.drop(); stopCast();
  for (const s of STORES) await store.clear(s);
  // the site's address is shared with other pages: only this app's own keys
  for (const k of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))) if (/^(ct\.|voltFrozen:)/.test(k)) localStorage.removeItem(k);
  resetVehicleState(); app.aiHist = [];
  await loadLibrary();
}
