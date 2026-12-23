// Manufacturer layer (best effort): module discovery by physical addressing, per-module DTCs,
// clearing, identification, service/routine/IO discovery and execution. Nothing here is
// tied to one car: it scans and reports what actually answers, with honest error meanings.
import { hex2, hex3, hex4, sleep } from '../common/util.js';
import { NRC, READ_SIDS } from '../hw/elm.js';
import { routineBlocked } from './safety.js';
import { dtcFromBytes, requestAgain } from './obd.js';
import { profileFor } from '../makes/index.js';

// Address ranges probed at run time. Users can add more through the reference library.
export const RANGES = [
  { id: 'obd', name: 'نطاق OBD القياسي 7E0–7E7', from: 0x7e0, to: 0x7e7, off: 8, conf: 'sure', quick: true },
  { id: 'uds7', name: 'نطاق UDS الشائع 700–7DF', from: 0x700, to: 0x7df, off: 8, conf: 'best' },
];
// ISO 14229 standard identification DIDs (names are standard → sure)
export const STD_DIDS = {
  0xf180: 'برنامج الإقلاع', 0xf181: 'تعريف البرنامج', 0xf182: 'تعريف بيانات المعايرة', 0xf186: 'الجلسة الحالية', 0xf187: 'رقم القطعة (قطع الغيار)',
  0xf188: 'رقم برنامج الكمبيوتر', 0xf189: 'إصدار البرنامج', 0xf18a: 'المورّد', 0xf18b: 'تاريخ التصنيع', 0xf18c: 'الرقم التسلسلي', 0xf190: 'رقم الهيكل VIN',
  0xf191: 'رقم العتاد (المصنّع)', 0xf192: 'رقم العتاد (المورّد)', 0xf193: 'إصدار العتاد', 0xf194: 'رقم البرنامج (المورّد)', 0xf195: 'إصدار البرنامج (المورّد)',
  0xf197: 'اسم النظام', 0xf199: 'تاريخ البرمجة', 0xf19d: 'تاريخ التركيب',
};
export const SIDS = {
  0x10: 'التحكم بالجلسة التشخيصية', 0x11: 'إعادة تشغيل الكمبيوتر', 0x14: 'مسح الأعطال', 0x19: 'قراءة الأعطال (UDS)', 0x22: 'قراءة بيانات بالمعرّف', 0x23: 'قراءة ذاكرة',
  0x27: 'الوصول الأمني (seed/key)', 0x28: 'التحكم بالاتصال', 0x2e: 'كتابة بيانات بالمعرّف (تهيئة/ترميز)', 0x2f: 'التحكم بالمدخلات/المخرجات (اختبار فعّال)', 0x31: 'تشغيل روتين (خدمة/إعادة تعلّم/اختبار)',
  0x3e: 'إبقاء الجلسة (Tester Present)', 0x85: 'التحكم بتسجيل الأعطال', 0x18: 'قراءة الأعطال (KWP2000)', 0x1a: 'قراءة تعريف الكمبيوتر (KWP/GMLAN)', 0x21: 'قراءة بيانات محلية (KWP)',
  0x30: 'تحكم مدخلات/مخرجات محلي (KWP)', 0x3b: 'كتابة بيانات محلية (KWP/GMLAN)', 0xa9: 'قراءة معلومات تشخيص (GMLAN)', 0xae: 'التحكم بجهاز (GMLAN)', 0x34: 'طلب تنزيل (برمجة)', 0x36: 'نقل بيانات (برمجة)',
};
const PROBE_SAFE = new Set([0x19, 0x22, 0x23, 0x3e, 0x18, 0x1a, 0x21, 0xa9]);
// The computer took a command and answered only «still working»: what became of it is not known, and it is never sent again.
const UNKNOWN = { ok: false, unknown: true, error: 'الكمبيوتر استلم الأمر وقال «قيد التنفيذ»، وما وصلت النتيجة النهائية. ما أعدنا إرساله عشان ما يتنفذ مرتين — تأكد بنفسك أو أعد القراءة' };
export function nrcText(n) { return NRC[n] || `رمز رفض 0x${hex2(n)}`; }


export class ModuleLayer {
  constructor(elm) { this.elm = elm; this.cancel = false; }

  async _rangeFilter(fromRes, toRes) {
    // accept every ID in [fromRes,toRes]; filter precisely in software
    let mask = 0x7ff; for (let b = 0; b < 11; b++) if (((fromRes >> b) & 1) !== ((toRes >> b) & 1)) mask &= ~((1 << (b + 1)) - 1);
    await this.elm.at('CF' + hex3(fromRes & mask)); await this.elm.at('CM' + hex3(mask));
  }
  // Scan address ranges; returns [{req,res,proto,id:{...}}]
  async scan(ranges, onProgress = () => {}) {
    const elm = this.elm;
    if (!elm.isCan || elm.is29) return { found: [], note: elm.isCan ? 'المسح الفيزيائي مدعوم حاليًا على CAN 11-bit فقط؛ سيارتك على 29-bit — نعرض الطبقة القياسية فقط.' : 'السيارة على بروتوكول قديم (غير CAN) — لا يمكن مسح الكمبيوترات بالعنونة الفيزيائية عبر هذه القطعة.' };
    this.cancel = false;
    const total = ranges.reduce((s, r) => s + (r.to - r.from + 1), 0);
    let done = 0; const found = [];
    elm.forgetAddressing(); // receive filters below replace automatic receive until reset
    // filters and timing go back whatever happens (a throw mid-scan used to leave ATCF/ATCM on → NO DATA)
    try {
    await elm.at('ST19'); // ~100ms timeout per probe
    for (const r of ranges) {
      await this._rangeFilter(r.from + r.off, r.to + r.off);
      for (let req = r.from; req <= r.to; req++) {
        if (this.cancel) break;
        onProgress(++done / total, `0x${hex3(req)}`);
        if (req === 0x7df) continue;
        await elm.setHeader(hex3(req));
        let resp = await elm.request('3E00', 1500);
        if (resp.lvReset) { await elm.at('ST19'); await this._rangeFilter(r.from + r.off, r.to + r.off); await elm.setHeader(hex3(req)); resp = await elm.request('3E00', 1500); } // the reset wiped the filter of this range
        const m = resp.msgs.find(x => parseInt(x.ecu, 16) === req + r.off);
        if (m) found.push({ req, res: req + r.off, range: r.id, conf: r.conf, gm: m.neg && m.sid === 0x3e && (m.nrc === 0x12 || m.nrc === 0x13) });
      }
    }
    } finally { await elm.at('CRA'); await elm.at('ST32'); await elm.at('AR'); elm.forgetAddressing(); }
    for (const f of found) { if (this.cancel) break; f.ident = await this.identify(f); }
    await elm.clearPhysical(); await elm.functional();
    return { found, cancelled: this.cancel };
  }
  async _to(mod) { await this.elm.physical(mod.req, mod.res); }
  async _req(mod, hex, timeout = 3000, again = false) {
    const pick = r => r.msgs.find(x => parseInt(x.ecu, 16) === mod.res) || null;
    let r = await (again ? requestAgain(this.elm, hex, timeout, mod.res) : this.elm.request(hex, timeout)), m = pick(r);
    // "78 = still working": the final answer comes after a short-listening adapter has stopped, so listen
    // longer and ask again (up to 3 times); the adapter's normal timing comes back whatever happens.
    // Only a request that changes nothing: a routine or a write asked again would run again (see _change).
    if (m?.neg && m.nrc === 0x78 && (READ_SIDS.has(parseInt(hex.slice(0, 2), 16)) || /^(10|3103)/.test(hex))) {
      try {
        await this.elm.at('AT0'); await this.elm.at('STFF');
        for (let i = 0; i < 3 && m?.neg && m.nrc === 0x78; i++) { await sleep(400); r = await this.elm.request(hex, Math.max(timeout, 5000)); m = pick(r); }
      } finally { await this.elm.at('AT1'); await this.elm.at('ST32'); }
    }
    return { m, r };
  }
  // A command that changes something goes out once, with the adapter already on its longest wait for the final answer.
  async _change(mod, hex, timeout) {
    try { await this.elm.at('AT0'); await this.elm.at('STFF'); return (await this._req(mod, hex, timeout)).m; } finally { await this.elm.at('AT1'); await this.elm.at('ST32'); }
  }
  // One slow try (adapter listens ~1s) for a module that answered the scan but not this request.
  async _slowReq(mod, hex, timeout) {
    try { await this.elm.at('STFF'); return await this._req(mod, hex, Math.max(timeout, 5000)); } finally { await this.elm.at('ST32'); }
  }
  async identify(mod) {
    await this._to(mod);
    const id = {};
    for (const did of [0xf190, 0xf197, 0xf18c, 0xf195, 0xf187, 0xf18a]) {
      const { m } = await this._req(mod, '22' + hex4(did), 1500, true);
      if (m && !m.neg && m.bytes[0] === 0x62) id[did] = ascii(m.bytes.slice(3)) || m.bytes.slice(3).map(hex2).join(' ');
      if (m?.neg && m.nrc === 0x11) { id.noUds = true; break; }
    }
    // KWP / GMLAN identification. A GM computer may answer $22 and still know none of the standard identifiers:
    // its diagnostic address (B0) is what names it.
    const kwp = id.noUds ? [0x90, 0x97, 0xb0, 0xb4, 0xc1] : mod.gm && !Object.keys(id).length ? [0xb0, 0xb4, 0xc1] : [];
    if (kwp.length) {
      for (const t of kwp) {
        const { m } = await this._req(mod, '1A' + hex2(t), 1500, true);
        if (m && !m.neg && m.bytes[0] === 0x5a) id['1A' + hex2(t)] = idNumber(t, m.bytes.slice(2)) || (t !== 0xb0 && ascii(m.bytes.slice(2))) || // B0 is one address byte, never text
          m.bytes.slice(2).map(hex2).join(' ');
      }
    }
    return id;
  }
  // DTCs from one module: UDS 19 02, then KWP 18, then the maker's own request. Returns {proto, dtcs:[{code,status,kind}], error}
  async readDtcs(mod, vehicle) {
    await this._to(mod);
    let { m } = await this._req(mod, '1902FF', 4000);
    if (!m) ({ m } = await this._slowReq(mod, '1902FF', 4000));
    // 7F/7E = "not in this session": open the extended session, read, then go back to the default one
    if (m?.neg && (m.nrc === 0x7f || m.nrc === 0x7e)) {
      const s = await this._req(mod, '1003', 2500);
      if (s.m && !s.m.neg && s.m.bytes[0] === 0x50) {
        try { ({ m } = await this._req(mod, '1902FF', 4000)); } finally { await this._req(mod, '1001', 2500); }
      }
    }
    if (m?.neg && m.nrc === 0x78) return { proto: null, dtcs: [], error: 'الكمبيوتر قبل الطلب وما وصل الرد النهائي — أعد القراءة؛ أعطاله غير مقروءة وليس معناها أنه سليم' };
    if (m && !m.neg && m.bytes[0] === 0x59) {
      const out = []; const b = m.bytes;
      for (let i = 3; i + 3 < b.length; i += 4) {
        // only "test not completed" bits (0x10/0x40) = no fault at all; failing now (0x01/0x02) is pending, not past
        const st = b[i + 3]; if (!(st & 0xaf)) continue;
        out.push({ code: dtcFromBytes(b[i], b[i + 1]), ftb: b[i + 2], status: st, kind: st & 0x08 ? 'stored' : st & 0x07 ? 'pending' : 'history', mil: !!(st & 0x80), active: !!(st & 1) });
      }
      return { proto: 'UDS', dtcs: out };
    }
    const udsErr = m?.neg ? m.nrc : null;
    ({ m } = await this._req(mod, '1800FF00', 4000));
    if (m && !m.neg && m.bytes[0] === 0x58) {
      const out = []; const b = m.bytes;
      for (let i = 2; i + 2 < b.length; i += 3) out.push({ code: dtcFromBytes(b[i], b[i + 1]), status: b[i + 2], kind: (b[i + 2] & 0x60) === 0x60 ? 'stored' : 'pending', active: !!(b[i + 2] & 0x40) });
      return { proto: 'KWP2000', dtcs: out };
    }
    const kwpErr = m?.neg ? m.nrc : null;
    const own = profileFor(vehicle).readDtcs;
    if (own) return own(this.elm, mod);
    // both standard requests answered "service not supported": the module speaks the maker's own diagnostic set
    if (udsErr === 0x11 && (kwpErr === 0x11 || kwpErr == null)) return { proto: null, dtcs: [], error: 'الكمبيوتر يرد لكنه رفض أوامر قراءة الأعطال القياسية (UDS 19 و KWP 18: «الخدمة غير مدعومة») — غالبًا يستخدم أمرًا خاصًا بالمصنّع. إذا كانت الماركة غير محددة حدّدها في بيانات السيارة وأعد القراءة؛ أعطاله غير مقروءة وليس معناها أنه سليم' };
    return { proto: null, dtcs: [], error: udsErr ? `الكمبيوتر رفض قراءة الأعطال: ${nrcText(udsErr)}` : 'الكمبيوتر يرد لكن لا يدعم قراءة الأعطال بصيغة UDS/KWP عبر هذه القطعة (قد يستخدم بروتوكول المصنّع الخاص)' };
  }
  async clearDtcs(mod, proto) {
    await this._to(mod);
    const req = { KWP2000: '14FF00', GMLAN: '04' }[proto] || '14FFFFFF'; // GMLAN: GMW3110 8.1, this computer only
    const m = await this._change(mod, req, 6000);
    if (m?.neg && m.nrc === 0x78) return UNKNOWN;
    if (m && !m.neg && m.bytes[0] === parseInt(req.slice(0, 2), 16) + 0x40) return { ok: true };
    return { ok: false, error: m?.neg ? nrcText(m.nrc) : 'لا رد على أمر المسح' };
  }
  // Probe which services the module exposes: NRC 0x11 → not supported; anything else → exists.
  // Only read services are probed: on GMLAN/KWP a bare byte such as 28 or 14 is already a complete
  // state-changing request, so those are listed as not probed instead of being sent.
  async discoverServices(mod, onProgress = () => {}) {
    await this._to(mod);
    const out = []; const sids = Object.keys(SIDS).map(Number).filter(s => s !== 0x34 && s !== 0x36);
    let i = 0;
    for (const sid of sids) {
      onProgress(++i / sids.length);
      if (!PROBE_SAFE.has(sid)) { out.push({ sid, name: SIDS[sid], st: 'unknown', why: 'لم يُفحص — مجرد إرساله يغيّر حالة الكمبيوتر' }); continue; }
      const { m } = await this._req(mod, hex2(sid), 1500);
      let st = 'unknown', why = 'لا رد';
      if (m) {
        if (!m.neg) { st = 'yes'; why = 'رد إيجابي'; }
        else if (m.nrc === 0x11) { st = 'no'; why = nrcText(0x11); }
        else { st = 'yes'; why = nrcText(m.nrc); }
      }
      out.push({ sid, name: SIDS[sid], st, why });
    }
    return out;
  }
  async security(mod) {
    await this._to(mod);
    await this._req(mod, '1003', 2000);
    let m;
    try { ({ m } = await this._req(mod, '2701', 2500)); } finally { await this._req(mod, '1001', 2000); }
    if (!m) return { state: 'unknown', text: 'لا رد على طلب الوصول الأمني' };
    if (m.neg) return { state: m.nrc === 0x11 || m.nrc === 0x12 ? 'none' : 'locked', text: nrcText(m.nrc) };
    const seed = m.bytes.slice(2);
    if (seed.every(x => x === 0)) return { state: 'open', text: 'الكمبيوتر مفتوح أصلًا (seed = 0)' };
    return { state: 'locked', text: `الكمبيوتر أرسل seed (${seed.map(hex2).join(' ')}). خوارزمية المفتاح خاصة بالمصنّع وغير متوفرة هنا — الوظائف المحمية مقفلة.` };
  }
  // Generic range scans
  async scanRoutines(mod, from, to, onProgress) {
    return this._scanIds(mod, from, to, onProgress, id => routineBlocked(id) ? null : '3103' + hex4(id), (m) => {
      if (!m) return null;
      if (!m.neg) return 'موجود (له نتيجة سابقة)';
      if (m.nrc === 0x31 || m.nrc === 0x11 || m.nrc === 0x12) return null;
      return 'موجود — ' + nrcText(m.nrc);
    });
  }
  async scanIo(mod, from, to, onProgress) {
    return this._scanIds(mod, from, to, onProgress, id => '2F' + hex4(id) + '00', m => {
      if (!m) return null;
      if (!m.neg) return 'موجود (إرجاع التحكم للكمبيوتر نجح)';
      if (m.nrc === 0x31 || m.nrc === 0x11 || m.nrc === 0x12) return null;
      return 'موجود — ' + nrcText(m.nrc);
    });
  }
  async scanDids(mod, from, to, onProgress) {
    return this._scanIds(mod, from, to, onProgress, id => '22' + hex4(id), m => {
      if (!m || m.neg || m.bytes[0] !== 0x62) return m?.neg && ![0x31, 0x11, 0x12, 0x13].includes(m.nrc) ? 'موجود — ' + nrcText(m.nrc) : null;
      const d = m.bytes.slice(3);
      return { raw: d.map(hex2).join(' '), ascii: ascii(d) };
    });
  }
  async _scanIds(mod, from, to, onProgress = () => {}, mk, judge) {
    await this._to(mod);
    this.cancel = false;
    const found = []; const n = to - from + 1;
    let k = 0, lastTp = Date.now();
    await this._req(mod, '1003', 2000);
    try {
      for (let id = from; id <= to; id++) {
        if (this.cancel) break;
        onProgress(++k / n, '0x' + hex4(id));
        const req = mk(id); if (!req) continue;
        const { m } = await this._req(mod, req, 1200);
        const j = judge(m);
        if (j) found.push({ id, result: j, name: STD_DIDS[id] || null });
        if (Date.now() - lastTp > 2000) { await this._req(mod, '3E00', 800); lastTp = Date.now(); }
      }
    } finally { await this._req(mod, '1001', 2000); }
    return { found, cancelled: this.cancel };
  }
  async session(mod, s = 0x03) { await this._to(mod); const { m } = await this._req(mod, '10' + hex2(s), 2500); return m && !m.neg ? { ok: true } : { ok: false, error: m?.neg ? nrcText(m.nrc) : 'لا رد' }; }
  async startRoutine(mod, rid, params = '') {
    const bl = routineBlocked(rid); if (bl) return { ok: false, error: bl };
    await this._to(mod);
    await this._req(mod, '1003', 2500);
    try {
      const m = await this._change(mod, '3101' + hex4(rid) + params, 10000), wait = m?.neg && m.nrc === 0x78;
      if (wait || (m && !m.neg && m.bytes[0] === 0x71)) {
        await sleep(500);
        const r2 = await this._req(mod, '3103' + hex4(rid), 4000), result = r2.m && !r2.m.neg ? r2.m.bytes.slice(4).map(hex2).join(' ') : null;
        return wait && result == null ? UNKNOWN : { ok: true, data: wait ? '' : m.bytes.slice(4).map(hex2).join(' '), result };
      }
      return { ok: false, error: m?.neg ? nrcText(m.nrc) : 'لا رد من الكمبيوتر' };
    } finally { await this._req(mod, '1001', 2000); } // back to the default session (CLAUDE.md §8)
  }
  async ioControl(mod, did, stateHex, seconds = 5) {
    await this._to(mod);
    await this._req(mod, '1003', 2500);
    try {
      const m = await this._change(mod, '2F' + hex4(did) + '03' + stateHex, 4000), wait = m?.neg && m.nrc === 0x78;
      if (!wait && !(m && !m.neg && m.bytes[0] === 0x6f)) return { ok: false, error: m?.neg ? nrcText(m.nrc) : 'لا رد من الكمبيوتر' };
      const t0 = Date.now();
      while (Date.now() - t0 < seconds * 1000) { await sleep(1500); await this._req(mod, '3E00', 800); }
      const back = await this._req(mod, '2F' + hex4(did) + '00', 3000); // also after «still working»: the part may be on
      return { ...(wait ? UNKNOWN : { ok: true }), returned: !!(back.m && !back.m.neg) };
    } finally { await this._req(mod, '1001', 2000); } // back to the default session (CLAUDE.md §8)
  }
  async writeDid(mod, did, dataHex) {
    await this._to(mod);
    await this._req(mod, '1003', 2500);
    try {
      const m = await this._change(mod, '2E' + hex4(did) + dataHex, 5000);
      if (m?.neg && m.nrc === 0x78) return UNKNOWN;
      if (m && !m.neg && m.bytes[0] === 0x6e) return { ok: true };
      return { ok: false, error: m?.neg ? nrcText(m.nrc) : 'لا رد من الكمبيوتر' };
    } finally { await this._req(mod, '1001', 2000); } // back to the default session (CLAUDE.md §8)
  }

  async done() { await this.elm.clearPhysical(); }
}
// KWP identifiers C0–CC hold a software or part number: four bytes are that number even when they happen to spell text.
// All FF or all zero = never programmed, not a number.
export function idNumber(id, b) { return id >= 0xc0 && id <= 0xcc && b.length === 4 && !b.every(x => x === 0xff) && b.some(x => x) ? String(parseInt(b.map(hex2).join(''), 16)) : ''; }
// The first readable run only: some computers pad the text with zeros and leftover bytes after it.
export function ascii(b) { return String.fromCharCode(...b.map(x => x >= 0x20 && x < 0x7f ? x : 0)).split('\0').map(s => s.trim()).find(s => s.length >= Math.min(3, b.length)) || ''; }

// Module naming: reference library (user-extensible) → the name the module reports about itself →
// the usual meaning of its OBD address → address only. Returns {name, conf, src}
export function moduleName(mod, lib, vehicle = {}) {
  const make = vehicle?.group;
  const hint = (lib?.modules || []).find(x => (!x.make || x.make === make) && parseInt(x.req, 16) === mod.req);
  if (hint) return { name: hint.name, conf: hint.conf || 'best', src: 'المكتبة المرجعية' };
  const sys = mod.ident?.[0xf197] || mod.ident?.['1A97'];
  if (sys) return { name: sys, conf: 'sure', src: 'اسم النظام كما أرسله الكمبيوتر' };
  const byMaker = profileFor(vehicle).moduleName(mod.req, mod.ident?.[0xf187], mod.ident, vehicle);
  if (byMaker) return byMaker;
  if (mod.req >= 0x7e0 && mod.req <= 0x7e7) return { name: ['كمبيوتر المكينة (ECM)', 'كمبيوتر القير (TCM)'][mod.req - 0x7e0] || `كمبيوتر OBD #${mod.req - 0x7e0 + 1}`, conf: mod.req <= 0x7e1 ? 'best' : 'est', src: 'العنوان المعتاد في ISO 15765-4' };
  return { name: `كمبيوتر على العنوان 0x${hex3(mod.req)}`, conf: 'est', src: 'الاسم غير معروف — أضفه للمكتبة المرجعية' };
}
