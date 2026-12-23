// ELM327 protocol layer: command queue, prompt handling, multi-frame assembly,
// automatic protocol detection, capability probing, voltage, smart reconnect.
import { sleep, hex2, hex3, bus, maxOf, minOf } from '../common/util.js';

export const PROTOCOLS = {
  1: 'SAE J1850 PWM (41.6k)', 2: 'SAE J1850 VPW (10.4k)', 3: 'ISO 9141-2', 4: 'ISO 14230-4 KWP (5 baud)',
  5: 'ISO 14230-4 KWP (سريع)', 6: 'ISO 15765-4 CAN (11bit/500k)', 7: 'ISO 15765-4 CAN (29bit/500k)',
  8: 'ISO 15765-4 CAN (11bit/250k)', 9: 'ISO 15765-4 CAN (29bit/250k)', 10: 'SAE J1939 CAN', 11: 'USER1 CAN', 12: 'USER2 CAN',
};
const ERRORS = ['NO DATA', 'UNABLE TO CONNECT', 'CAN ERROR', 'BUS ERROR', 'BUS BUSY', 'FB ERROR', 'DATA ERROR', 'BUFFER FULL', 'STOPPED', 'ERR', 'LV RESET', 'ACT ALERT', 'RX ERROR', '?'];
export const NRC = {
  0x10: 'رفض عام', 0x11: 'الخدمة غير مدعومة', 0x12: 'الوظيفة الفرعية غير مدعومة', 0x13: 'طول/صيغة الطلب غير صحيحة',
  0x14: 'الرد طويل جدًا', 0x21: 'الكمبيوتر مشغول — أعد المحاولة', 0x22: 'الشروط غير مستوفاة (حالة المكينة/السرعة/…)',
  0x24: 'تسلسل خاطئ (يلزم خطوة قبلها)', 0x25: 'لا رد من مكوّن فرعي', 0x26: 'فشل يمنع التنفيذ', 0x31: 'المعرّف خارج النطاق / غير موجود',
  0x33: 'مقفل بمفتاح أمان (Security Access seed/key)', 0x35: 'مفتاح أمان خاطئ', 0x36: 'تجاوز عدد المحاولات', 0x37: 'يلزم الانتظار قبل المحاولة',
  0x70: 'رفض التحميل', 0x72: 'فشل البرمجة', 0x78: 'قيد التنفيذ…', 0x7e: 'غير مدعوم في الجلسة الحالية', 0x7f: 'الخدمة غير مدعومة في الجلسة الحالية',
  0x81: 'دوران المكينة مرتفع', 0x82: 'دوران المكينة منخفض', 0x83: 'المكينة تعمل', 0x84: 'المكينة لا تعمل', 0x88: 'السرعة مرتفعة', 0x8f: 'الفرامل غير مضغوطة', 0x92: 'الفولت مرتفع', 0x93: 'الفولت منخفض',
};

// One printed CAN line → {id, data}, or null when the adapter damaged it (a lost digit shifts every byte after it).
// With spaces on, every byte is exactly two digits; an adapter that ignores ATS1 prints none at all.
const LINE11 = /^[0-9A-F]{3}(?: [0-9A-F]{2}){1,8}$/i, LINE29 = /^(?:[0-9A-F]{8}|[0-9A-F]{2}(?: [0-9A-F]{2}){3})(?: [0-9A-F]{2}){1,8}$/i;
export function canFrame(line, is29) {
  // some clones print one stray character after a full 8-byte frame; it is not the car's
  if (!is29) line = line.replace(/^(.{3}(?: [0-9A-F]{2}){8}) .$/i, '$1');
  if (/\s/.test(line) && !(is29 ? LINE29 : LINE11).test(line)) return null;
  const c = line.replace(/\s/g, ''), hl = is29 ? 8 : 3, n = c.length - hl;
  if (!/^[0-9A-F]+$/i.test(c) || n < 2 || n > 16 || n % 2) return null;
  return { id: c.slice(0, hl), data: c.slice(hl).match(/../g).map(x => parseInt(x, 16)) };
}
// Requests that change nothing in the car: only these may be repeated after a damaged answer.
export const READ_SIDS = new Set([0x01, 0x02, 0x03, 0x06, 0x07, 0x09, 0x0a, 0x18, 0x19, 0x1a, 0x21, 0x22, 0x3e]);

export class Elm {
  constructor(transport) {
    this.t = transport;
    this.buf = ''; this.pending = null; this.queue = Promise.resolve();
    this.proto = 0; this.isCan = false; this.is29 = false; this.headers = true;
    this.info = { version: '', desc: '', stn: '', caps: {}, protocolName: '', clone: false };
    this.log = []; this.curHeader = null; this.stats = { sent: 0, errors: 0 };
    this.t.onData = d => this._onData(d);
  }
  _onData(d) {
    this.buf += d;
    if (!this.pending) { if (/LV RESET|ELM327/.test(this.buf)) { this.dirty = true; this.buf = ''; } return; } // it restarted by itself (low voltage): its settings are gone
    if (this.buf.includes('>')) {
      const raw = this.buf.slice(0, this.buf.lastIndexOf('>'));
      this.buf = this.buf.slice(this.buf.lastIndexOf('>') + 1);
      const p = this.pending; this.pending = null; clearTimeout(p.timer);
      if (/LV RESET/.test(raw) || (/^(ATRV|[0-9A-F]+)$/.test(p.cmd) && /ELM327/.test(raw))) this.dirty = true;
      p.res(raw);
    }
  }
  _log(dir, s) { this.log.push(`${dir} ${s}`); if (this.log.length > 400) this.log.splice(0, 100); bus.emit('elmlog'); }
  // Send one raw command, wait for '>' prompt.
  send(cmd, timeout = 3000) {
    const run = async () => {
      // after a timeout the adapter may still answer the old command; give that late answer time
      // to arrive and be discarded so it is never taken as the reply to the next command
      const quiet = (this._quietUntil || 0) - Date.now();
      if (quiet > 0) await sleep(quiet);
      return new Promise((res) => {
        this.buf = '';
        const mine = {
          cmd, res: raw => { this._log('←', raw.replace(/\r+/g, ' | ').trim()); res(raw); },
          timer: setTimeout(() => {
            if (this.pending === mine) this.pending = null;
            this._quietUntil = Date.now() + 600;
            this._log('⌛', cmd + ' (مهلة)'); this.stats.errors++; res(this.buf + '\nTIMEOUT');
          }, timeout),
        };
        this.pending = mine;
        this._log('→', cmd); this.stats.sent++;
        // a write that fails late must only finish its own command — never the one queued after it
        this.t.write(cmd + '\r').catch(e => { if (this.pending !== mine) return; this.pending = null; clearTimeout(mine.timer); res('WRITEFAIL ' + e.message); });
      });
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
  lines(raw, cmd) {
    return raw.split(/[\r\n]+/).map(l => l.trim()).filter(l => l && l !== cmd && l.replace(/\s/g, '') !== (cmd || '').replace(/\s/g, ''));
  }
  async at(cmd, timeout) { const r = await this.send('AT' + cmd, timeout); return this.lines(r, 'AT' + cmd).join(' ').trim(); }

  // ---------------- initialisation & discovery ----------------
  async init(progress = () => {}) {
    progress('إعادة تهيئة القطعة (ATZ)…');
    await this.send('ATZ', 4000); await sleep(300);
    // some clones answer ATZ late; flush with a harmless command
    await this.at('E0'); await this.at('E0'); this.dirty = false;
    for (const c of ['L0', 'S1', 'H1', 'AT1', 'CAF1']) await this.at(c);
    this.info.version = (await this.at('I')).replace(/^ATI/, '');
    this.info.desc = await this.at('@1');
    const sti = await this.send('STI'); const stl = this.lines(sti, 'STI').join(' ');
    this.info.stn = /STN|OBDLINK/i.test(stl) ? stl : '';
    progress('فحص قدرات القطعة…');
    const caps = {};
    const probe = async (k, cmd) => { const r = await this.at(cmd); caps[k] = /OK/.test(r) || (r && !/\?/.test(r)); };
    await probe('canFilter', 'CRA');
    await probe('flowControl', 'FCSM0');
    await probe('timeout', 'ST32');
    await probe('adaptiveTiming', 'AT1');
    await probe('canPriority', 'CP18');
    await probe('progParams', 'PPS');
    caps.voltage = /\d/.test(await this.at('RV'));
    this.info.caps = caps;
    const v = parseFloat((this.info.version.match(/v?(\d+\.\d+)/i) || [])[1] || '0');
    this.info.clone = v > 1.4 && !caps.progParams && !this.info.stn;
    progress('البحث عن بروتوكول السيارة تلقائيًا…');
    await this.at('SP0');
    let r = await this.send('0100', 12000);
    let ok = this.hasData(r);
    if (!ok) {
      for (const p of [6, 8, 7, 9, 2, 1, 3, 5, 4]) {
        progress(`تجربة البروتوكول ${PROTOCOLS[p]}…`);
        await this.at('TP' + p.toString(16).toUpperCase());
        r = await this.send('0100', p >= 3 && p <= 5 ? 9000 : 5000);
        if (this.hasData(r)) { ok = true; break; }
      }
    }
    const dpn = await this.at('DPN');
    this.proto = parseInt(dpn.replace(/^A/, ''), 16) || 0;
    this.isCan = this.proto >= 6 && this.proto <= 9;
    this.is29 = this.proto === 7 || this.proto === 9;
    this.info.protocolName = PROTOCOLS[this.proto] || (ok ? 'غير معروف' : '—');
    if (ok) await this.at('SP' + this.proto.toString(16).toUpperCase()); // lock the found protocol for stability
    // header probe only now: an 11-bit CAN header set before the search breaks the search on older (non-CAN) cars
    await probe('header', 'SH' + (this.is29 ? '18DB33F1' : this.isCan ? '7DF' : '686AF1'));
    this.curHeader = null; this._auto = false;
    return ok;
  }
  // light re-init after reconnect (protocol already known)
  async resume() {
    await this.send('ATZ', 4000); await sleep(200);
    for (const c of ['E0', 'E0', 'L0', 'S1', 'H1', 'AT1']) await this.at(c);
    if (this.proto) await this.at('SP' + this.proto.toString(16).toUpperCase());
    this.curHeader = null; this._auto = false; this._physical = false; this.dirty = false;
    const r = await this.send('0100', 8000);
    return this.hasData(r);
  }
  // After raw commands from the terminal: put the adapter back into the state the app relies on.
  async restoreState() {
    if (this._restoring) return this._restoring;
    this._restoring = (async () => {
      // warm start first: it clears everything a raw command may have set (CFC, CEA, V, CSM, R, filters…)
      await this.send('ATWS', 3000); await sleep(200); this.dirty = false; // another reset from here on marks it again
      for (const c of ['E0', 'L0', 'S1', 'H1', 'AT1', 'CAF1', 'CRA', 'FCSM0', 'ST32']) await this.at(c);
      if (this.proto) await this.at('SP' + this.proto.toString(16).toUpperCase());
      this.curHeader = null; this._auto = false; this._physical = false;
      await this.functional();
    })();
    try { await this._restoring; } finally { this._restoring = null; }
  }
  hasData(raw) { return this.lines(raw).some(l => /^[0-9A-F ]+$/i.test(l) && l.replace(/\s/g, '').length >= 6); }

  async voltage() {
    const r = await this.at('RV', 1500);
    const v = parseFloat(r.match(/(?:^|\s)(\d{1,2}(?:\.\d+)?)\s*V?(?=\s|$)/i)?.[1]);
    return v > 4 && v < 36 ? v : null; // anything else is not a battery: «ELM327 v1.5» after a restart, 0.0V from a broken clone
  }

  // ---------------- addressing ----------------
  // Someone changed filters/header directly (a range scan, a raw command): the next request re-sends them.
  forgetAddressing() { this.curHeader = null; this._auto = false; }
  markDirty() { this.dirty = true; }
  async setHeader(h) {
    if (this.curHeader === h) return;
    await this.at('SH' + h);
    this.curHeader = h;
  }
  // Broadcast addressing for standard OBD requests. Cheap when already set, so every standard
  // request can (and does) make sure of it — even right after a physical-addressing operation.
  async functional() {
    const h = this.is29 ? '18DB33F1' : this.isCan ? '7DF' : '686AF1';
    if (this.curHeader === h && this._auto) return;
    await this.setHeader(h);
    await this.at('AR');
    this._auto = true;
  }
  // Physical addressing to one module on 11-bit CAN, with receive filter + flow control.
  // Already talking to that module → nothing to send; switching between modules only changes the
  // header, the filter and the flow-control header (the flow-control mode stays set).
  async physical(req, res) {
    const k = hex3(req) + ':' + hex3(res);
    if (this._physical && this._phys === k && this.curHeader === hex3(req)) return;
    const fcSet = this._physical && this.curHeader != null;
    this._auto = false;
    await this.setHeader(hex3(req));
    await this.at('CRA' + hex3(res));
    await this.at('FCSH' + hex3(req));
    if (!fcSet) { await this.at('FCSD300000'); await this.at('FCSM1'); }
    this._physical = true; this._phys = k;
  }
  async clearPhysical() {
    if (!this._physical) return;
    await this.at('CRA'); await this.at('FCSM0');
    this._physical = false; this._phys = null; this._auto = false; await this.functional();
  }

  // ---------------- requests ----------------
  // Returns {ok, error, msgs:[{ecu, bytes, neg?}], byEcu: Map}
  async request(hex, timeout = 4000) {
    const cmd = hex.replace(/\s+/g, '').toUpperCase();
    const phys = this._physical && this.curHeader === this._phys?.split(':')[0] ? this._phys.split(':').map(x => parseInt(x, 16)) : null, known = phys || this._auto;
    // the adapter lost its settings since the last request: set it up first. An address set by the caller is his to set again, as below.
    if (this.dirty) {
      await this.restoreState(); if (phys) await this.physical(...phys);
      if (!known) return this.parse('LV RESET', cmd);
    }
    let r = this.parse(await this.send(cmd, timeout), cmd);
    // low voltage reset the adapter and wiped its settings: set it up again, talk to the same computer, and repeat a read once.
    // A command that changes something is never repeated, nor one whose address was set by the caller.
    for (let again = known && READ_SIDS.has(parseInt(cmd.slice(0, 2), 16)); r.lvReset; again = false) {
      await this.restoreState(); if (phys) await this.physical(...phys);
      if (!again) return r;
      r = this.parse(await this.send(cmd, timeout), cmd);
    }
    if (r.garbled && READ_SIDS.has(parseInt(cmd.slice(0, 2), 16))) r = this.parse(await this.send(cmd, timeout), cmd);
    // a slow computer's later frames come after the adapter stopped listening: ask once more with its longest wait
    if (r.cut && this.isCan && READ_SIDS.has(parseInt(cmd.slice(0, 2), 16))) {
      try { await this.at('AT0'); await this.at('STFF'); const again = this.parse(await this.send(cmd, Math.max(timeout, 5000)), cmd); if (!again.cut && again.ok) r = again; } finally { await this.at('AT1'); await this.at('ST32'); }
    }
    return r;
  }
  parse(raw, cmd) {
    const lines = this.lines(raw, cmd);
    const out = { ok: false, error: null, msgs: [], byEcu: new Map(), raw: lines.join(' | ') };
    const asm = new Map();
    // a damaged line is dropped with the message it belongs to: no reading is better than a wrong one
    const bad = hdr => { asm.delete(hdr); out.garbled = true; out.error ||= 'رد مشوّه من القطعة — أعد المحاولة'; };
    for (let line of lines) {
      if (/^SEARCHING|^BUS INIT|^OK$|^ELM/i.test(line)) continue;
      if (/TIMEOUT|WRITEFAIL/.test(line)) { out.error = 'لا رد من القطعة (انتهت المهلة)'; continue; }
      const er = ERRORS.find(e => line.toUpperCase().startsWith(e));
      if (er) { out.error = er; if (er === 'LV RESET') out.lvReset = true; continue; } // هبوط فولت رجّع القطعة لمصنعها: لازم إعادة تهيئة كاملة
      if (!/^[0-9A-F ]+$/i.test(line)) continue;
      let hdr = '?', data;
      if (this.headers && this.isCan) {
        const f = canFrame(line, this.is29);
        if (!f) { bad(this.is29 ? line.replace(/\s/g, '').slice(6, 8) : line.slice(0, 3)); continue; }
        hdr = this.is29 ? f.id.slice(6) : f.id; data = f.data; // 29-bit: the source address
        // ISO-TP
        // a frame is printed either whole (8 bytes) or cut to its content; any other length lost bytes on the way
        const pci = data[0], type = pci >> 4, whole = n => data.length === 8 || data.length === n + 1;
        let st = asm.get(hdr);
        if (type === 0) { const n = pci & 15; if (!n || n > data.length - 1 || !whole(n)) { bad(hdr); continue; } this._push(out, hdr, data.slice(1, 1 + n)); }
        else if (type === 1) { if (data.length !== 8) { bad(hdr); continue; } asm.set(hdr, { len: ((pci & 15) << 8) | data[1], buf: data.slice(2), sn: 1 }); }
        else if (type === 2 && st) {
          // frames out of order (a lost frame) make the message unusable: drop it instead of gluing wrong bytes
          if ((pci & 15) !== st.sn) { asm.delete(hdr); out.error ||= 'رد ناقص من الكمبيوتر (إطار ضائع) — أعد المحاولة'; continue; }
          if (!whole(st.len - st.buf.length)) { bad(hdr); continue; }
          st.sn = (st.sn + 1) & 15; st.buf.push(...data.slice(1));
          if (st.buf.length >= st.len) { this._push(out, hdr, st.buf.slice(0, st.len)); asm.delete(hdr); }
        }
      } else if (this.headers && !this.isCan) {
        const b = (line.replace(/\s/g, '').match(/../g) || []).map(x => parseInt(x, 16));
        hdr = hex2(b[2] ?? 0); data = b.slice(3, -1);
        this._push(out, hdr, data);
      } else {
        data = (line.replace(/\s/g, '').match(/../g) || []).map(x => parseInt(x, 16));
        this._push(out, hdr, data);
      }
    }
    out.cut = asm.size > 0;
    if (asm.size) out.error ||= 'رد ناقص من الكمبيوتر (ما وصلت كل الإطارات) — أعد المحاولة'; // incomplete multi-frame: never shown as a full answer
    // drop "response pending" if a final answer came from that module
    out.msgs = out.msgs.filter(m => !(m.neg && m.nrc === 0x78 && out.msgs.some(o => o.ecu === m.ecu && !(o.neg && o.nrc === 0x78))));
    out.byEcu = new Map();
    for (const m of out.msgs) { if (!out.byEcu.has(m.ecu)) out.byEcu.set(m.ecu, []); out.byEcu.get(m.ecu).push(m); }
    out.ok = out.msgs.length > 0;
    if (!out.ok && !out.error) out.error = 'NO DATA';
    return out;
  }
  _push(out, ecu, bytes) {
    if (!bytes || !bytes.length) return;
    const m = { ecu, bytes };
    if (bytes[0] === 0x7f) { m.neg = true; m.sid = bytes[1]; m.nrc = bytes[2]; }
    out.msgs.push(m);
  }
}

// Connection manager: holds the adapter, status, voltage polling and smart reconnect.
export class Connection {
  constructor() {
    this.state = 'off'; this.elm = null; this.transport = null; this.voltage = null; this.manual = false;
    this.attempts = 0; this.vTimer = null; this.lastLog = []; this.gen = 0;
    this.atrv = []; this.ecuV = []; this.voltFrozen = false; this.voltSrc = null; this.rawVoltage = null;
  }
  // Battery voltage. The adapter's own reading (AT RV) is used, unless that adapter answers the same
  // number for minutes while the engine computer's reading of its supply moves (seen on a KONNWEI
  // KDIAG: 13.3V for a whole drive) — then the engine computer's reading is the voltage.
  noteAdapterVolt(v) {
    this.rawVoltage = v; this.atrv.push([Date.now(), v]); if (this.atrv.length > 60) this.atrv.shift();
    this._checkFrozen();
    if (!this.voltFrozen) this._setV(v, 'adapter');
  }
  noteEcuVolt(v) {
    if (!(v > 5 && v < 20)) return;
    this.ecuV.push([Date.now(), v]); if (this.ecuV.length > 120) this.ecuV.shift();
    this._checkFrozen();
    if (this.voltFrozen) this._setV(v, 'ecm');
  }
  _checkFrozen() {
    if (this.voltFrozen) return;
    const now = Date.now(), W = 150000;
    const a = this.atrv.filter(p => now - p[0] <= W), e = this.ecuV.filter(p => now - p[0] <= W);
    if (a.length < 6 || e.length < 6 || a.at(-1)[0] - a[0][0] < 45000) return;
    const span = x => maxOf(x.map(p => p[1])) - minOf(x.map(p => p[1]));
    if (span(a) < 0.05 && span(e) >= 0.15) {
      this.voltFrozen = true;
      try { localStorage.setItem('voltFrozen:' + (this.transport?.name || ''), '1'); } catch {}
      bus.emit('voltsrc', { frozen: true, adapter: a.at(-1)[1], ecm: e.at(-1)[1], ecmMin: minOf(e.map(p => p[1])), ecmMax: maxOf(e.map(p => p[1])) });
      this._setV(e.at(-1)[1], 'ecm');
    }
  }
  _setV(v, src) { this.voltage = v; this.voltSrc = src; bus.emit('volt', v); }
  set(state, msg) { this.state = state; bus.emit('conn', { state, msg }); }
  async open(transport, progress = () => {}) {
    this.gen++; // a reconnect loop from an older connection must never act on this one
    this.manual = false;
    this.transport = transport;
    this.atrv = []; this.ecuV = []; this.voltSrc = null; this.rawVoltage = null;
    // an adapter already seen answering a frozen voltage starts on the engine computer's reading
    try { this.voltFrozen = localStorage.getItem('voltFrozen:' + (transport.name || '')) === '1'; } catch { this.voltFrozen = false; }
    transport.onDisconnect = () => this._lost();
    this.set('connecting', 'جارٍ الاتصال…');
    try {
      const chosen = await transport.connect(progress);
      this.elm = new Elm(transport);
      const ok = await this.elm.init(progress);
      this.chosen = chosen;
      if (!ok) {
        this.set('adapter', 'القطعة متصلة لكن السيارة لم ترد');
        progress('القطعة متصلة لكن السيارة لم ترد. تأكد أن السويتش على وضع التشغيل (ON) أو المكينة شغالة.');
      } else this.set('on', this.elm.info.protocolName);
      this._startVolt();
      return ok;
    } catch (e) {
      this.set('err', e.message);
      throw e;
    }
  }
  _startVolt() {
    clearInterval(this.vTimer);
    const tick = async () => {
      if (!this.elm || !['on', 'adapter'].includes(this.state) || this.pauseVolt) return;
      const v = await this.elm.voltage();
      if (v != null) this.noteAdapterVolt(v);
    };
    tick(); this.vTimer = setInterval(tick, 4000);
  }
  async _lost() {
    if (this.manual || this.state === 'off' || this.state === 'reconnecting') return;
    const gen = this.gen;
    this.set('reconnecting', 'انقطع الاتصال — إعادة المحاولة…');
    for (this.attempts = 1; this.attempts <= 6; this.attempts++) {
      await sleep(Math.min(8000, 800 * 2 ** (this.attempts - 1)));
      if (this.manual || gen !== this.gen) return;
      try {
        await this.transport.reconnect(() => {});
        if (this.manual || gen !== this.gen) return;
        this.elm.t.onData = d => this.elm._onData(d);
        const ok = await this.elm.resume();
        if (this.manual || gen !== this.gen) return;
        this.set(ok ? 'on' : 'adapter', ok ? 'أُعيد الاتصال' : 'القطعة عادت لكن السيارة لا ترد');
        bus.emit('reconnected');
        return;
      } catch (e) { if (gen === this.gen) bus.emit('conn', { state: 'reconnecting', msg: `محاولة ${this.attempts} فشلت` }); }
    }
    if (gen === this.gen && !this.manual) this.set('err', 'تعذّرت إعادة الاتصال — اضغط «اتصال» للمحاولة يدويًا');
  }
  async close() {
    this.gen++;
    this.manual = true; clearInterval(this.vTimer);
    try { await this.transport?.close(); } catch {}
    this.elm = null; this.voltage = null; this.set('off', 'غير متصل'); bus.emit('volt', null);
  }
  get ready() { return this.state === 'on' && !!this.elm; }
}
