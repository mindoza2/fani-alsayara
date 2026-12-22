// Live data: one polling loop at a time, shared by every page and by the session recorder.
import { app } from '../scan/core.js';
import { bus, sleep } from '../common/util.js';
let liveTick = null; // the live-data poll in flight; an operation waits for it before starting
export function liveTickNow() { return liveTick; }
// One polling loop at a time. It pauses by itself while another operation owns the adapter or the
// link is being re-established, and resumes afterwards — so values never freeze after a reconnect.
let liveRun = null;
export function liveRunning() { return !!liveRun; }
export function liveToken() { return liveRun; }
export function startLive({ fast = [], slow = [], onTick = () => {}, rateMs = 0 } = {}) {
  stopLive();
  const token = { stop: false };
  liveRun = token;
  (async () => {
    let n = 0;
    while (!token.stop) {
      const st = app.conn.state;
      if (st === 'off' || st === 'err') break;
      // the loop this one replaced may still have a poll on the wire: two at once mix each other's addressing
      const prev = liveTick; if (prev) { await prev.catch(() => {}); if (liveTick === prev) liveTick = null; continue; }
      if (!app.conn.ready || app.busy) { await sleep(400); continue; }
      const t0 = Date.now();
      // while a session is being recorded, every fifth poll also reads the car's other values. Asked for each time:
      // the recorder may start (or stop) while this loop is already running.
      const pids = n % 5 === 0 ? [...new Set([...fast, ...slow, ...(app.liveExtra?.() || [])])] : fast;
      const tick = (async () => {
        if (app.conn.elm?.dirty) await app.conn.elm.restoreState();
        const r = await app.obd.readPids(pids);
        if (token.stop) return;
        const now = Date.now();
        for (const v of r.values()) {
          app.live.set(`${v.ecu}:${v.pid}`, { t: now, ...v });
          if (v.value != null) {
            const k = `${v.ecu}:${v.pid}`; const h = app.hist.get(k) || []; h.push([now, v.value]); if (h.length > 600) h.splice(0, h.length - 600); app.hist.set(k, h);
          }
        }
        // manufacturer readings (e.g. GM Mode $22) while a session is recorded — a few per tick
        if (app.liveExtraRead && n % 3 === 1) {
          const ex = await app.liveExtraRead();
          if (token.stop) return;
          for (const e of ex) {
            app.live.set(e.key, { ...e, t: now });
            const h = app.hist.get(e.key) || []; h.push([now, e.value]); if (h.length > 600) h.splice(0, h.length - 600); app.hist.set(e.key, h);
          }
        }
        // the engine computer's supply voltage: 7E8 on 11-bit CAN, source 10 on 29-bit, else the first computer that gives it
        { const vs = [...r.values()].filter(v => v.pid === 0x42 && v.value != null); const ev = vs.find(v => v.ecu === '7E8' || v.ecu === '10') || vs[0]; if (ev) app.conn.noteEcuVolt(ev.value); }
        if (n % 3 === 0 && app.conn.elm?.info.caps.voltage) { const vv = await app.conn.elm.voltage(); if (vv != null) app.conn.noteAdapterVolt(vv); }
        const lv = app.liveValues();
        if (lv[0x0c] != null) app.samples.push({ t: now, rpm: lv[0x0c], stft1: lv[0x06], ltft1: lv[0x07], stft2: lv[0x08], ltft2: lv[0x09], maf: lv[0x10], load: lv[0x04], ect: lv[0x05], volt: app.conn.voltage, speed: lv[0x0d] });
        if (app.samples.length > 3000) app.samples.splice(0, 1000);
        onTick(r); bus.emit('live');
      })();
      liveTick = tick;
      try { await tick; } catch (e) { console.warn(e); await sleep(500); } finally { if (liveTick === tick) liveTick = null; }
      n++;
      // never spin: with nothing to read, poll (the voltage) once a second at most
      const gap = Math.max(rateMs, pids.length ? 0 : 1000), dt = Date.now() - t0;
      if (gap > dt) await sleep(gap - dt);
    }
    if (liveRun === token) liveRun = null;
  })();
  app.conn.pauseVolt = true;
  return token;
}
// token: stop only that loop (a timer from a page you already left must not stop the new page's loop)
export function stopLive(token) {
  if (token && token !== liveRun) { token.stop = true; return; }
  if (liveRun) liveRun.stop = true;
  liveRun = null; app.conn.pauseVolt = !!app.busy;
}
