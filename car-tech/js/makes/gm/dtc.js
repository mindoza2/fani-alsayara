// Codes of a GM computer that refuses the standard requests (body, brakes…): service $A9 $81.
// Source: GMW3110 8.18 and appendix E (confidence: sure); the ELM327 steps follow github.com/parhipov/OBDScanner (MIT),
// used daily on a Cadillac CTS with a cheap clone. Reading only.
// The owner's KDIAG answers "?" to the 8-byte form (session of 22 Dec 2026); the two others are not yet tried on it.
// The codes are not a normal reply: the computer streams one raw frame per code on 0x5xx
// ("541 81 <code hi> <code lo> <failure type> <status>") and a zero code ends the list.
import { hex2, hex3 } from '../../common/util.js';
import { canFrame } from '../../hw/elm.js';
import { dtcFromBytes } from '../../protocol/obd.js';

// current + history + failed since clear + current since power-up
const MASK = 0x5a;
// The GM status bits, said in the standard (ISO 14229) ones the rest of the app explains.
const isoStatus = s => (s & 0x02 ? 0x01 : 0) | (s & 0x40 ? 0x02 : 0) | (s & 0x10 ? 0x08 : 0) | (s & 0x08 ? 0x20 : 0) | (s & 0x80);
const UNREAD = 'أعطاله غير مقروءة وليس معناها أنه سليم';

// What the failure type byte means in GM's own table (it differs from SAE J2012: there 02 is a general signal
// fault). Groups, 02 and 04: vehicleservicepros.com article 53089709; the rest: OBDScanner's ftb.json. Best effort,
// the full table is not public, so any other value shows its group only.
const SUB = { '00': 'بدون تفصيل', '01': 'لامس الكهرب', '02': 'لامس الأرضي', '03': 'الفولت تحت الحد', '04': 'سلك مقطوع', '07': 'الفولت فوق الحد',
  11: 'قيمة فوق الأقصى', 12: 'قيمة تحت الأدنى', 13: 'فولت واطي أو حرارة عالية', 14: 'فولت عالي أو حرارة واطية', 15: 'بطء الصعود', 16: 'بطء النزول', 17: 'شكل الموجة غلط', '1A': 'انحياز', '1B': 'تداخل بين سلكين', '1F': 'متقطع',
  21: 'مدة النبضة غلط', 26: 'تردد واطي', 27: 'تردد عالي', 28: 'تردد غلط', 29: 'نبضات قليلة', '2A': 'نبضات كثيرة', '2B': 'مرجع ناقص',
  31: 'خطأ مجموع التحقق', 35: 'خطأ ذاكرة ROM', 36: 'خطأ ذاكرة EEPROM', 39: 'عطل إلكترونيات داخلية',
  53: 'حرارة واطية', 54: 'حرارة عالية', 55: 'ما وصل عدد التنقلات', 58: 'رد غلط بعد حدث', '5A': 'قراءتان ما تنطبقان',
  61: 'عالق', 62: 'عالق مفتوح', 63: 'عالق مسكر', 64: 'يزلق',
  71: 'بيانات غير صالحة', 72: 'عدّاد الرسالة واقف', 73: 'خطأ تكافؤ', 74: 'قيمة الحماية غلط', 75: 'فوق المدى', 76: 'تحت المدى', '7F': 'القيمة تقفز' };
const SUB_GROUP = ['كهربائي عام', 'كهربائي عام إضافي', 'تردد ونبضات', 'داخل الكمبيوتر', 'برمجة الكمبيوتر', 'حسابات ومقارنة', 'ميكانيكي', 'رسالة شبكة'];
export const gmSubText = sub => { const t = SUB[sub] || SUB_GROUP[parseInt(String(sub)[0], 16)]; return t ? `${t} (أفضل جهد)` : ''; };

// The same request in the forms adapters take: raw without padding, the adapter adding the length byte, raw 8 bytes.
const FORMS = [{ raw: true, cmd: `03A981${hex2(MASK)}` }, { raw: false, cmd: `A981${hex2(MASK)}` }, { raw: true, cmd: `03A981${hex2(MASK)}00000000` }];

// The raw frames of a GM computer come on 0x5xx beside its normal reply address.
export const rawId = mod => 0x500 | (mod.res & 0xff);
// Sends one command to a computer, listens on both addresses, and puts the adapter back. Returns the adapter's text.
// st: how long the adapter waits for the next frame (FF = about a second).
export async function rawExchange(elm, mod, cmd, { rawMode = true, st = 'FF', timeout = 15000 } = {}) {
  const mask = 0x7ff & ~(rawId(mod) ^ mod.res);
  await elm.physical(mod.req, mod.res);
  let raw;
  try {
    // let both the raw frames (5xx) and a refusal (the normal reply address) in
    await elm.at('CF' + hex3(mod.res & mask)); await elm.at('CM' + hex3(mask));
    if (rawMode) await elm.at('CAF0'); await elm.at('AT0'); await elm.at('ST' + st);
    raw = await elm.send(cmd, timeout);
  } finally {
    // an adapter that is still listening swallows the next command: repeat until it confirms
    let ok = false;
    for (let i = 0; i < 4 && !ok; i++) ok = /OK/.test(await elm.at('CAF1', 2000));
    await elm.at('AT1'); await elm.at('ST32');
    elm.forgetAddressing();
    if (!ok || /LV RESET/i.test(raw || '')) { elm.markDirty(); await elm.restoreState(); }
  }
  return raw;
}

async function readOnce(elm, mod, { raw: rawMode, cmd }) {
  const codesId = rawId(mod), out = { codes: [], complete: false, clean: true, nrc: null, refused: false, pending: false };
  const raw = await rawExchange(elm, mod, cmd, { rawMode });
  for (const line of elm.lines(raw, cmd)) {
    if (line.trim() === '?') { out.refused = true; continue; } // the adapter's own refusal: nothing went to the car
    if (/^LV RESET/i.test(line)) { out.reset = true; continue; } // the adapter restarted: this read says nothing
    if (/^(NO DATA|TIMEOUT)/i.test(line)) continue; // no end of list = not complete, whatever the reason
    const f = canFrame(line, false);
    if (!f) { out.clean = false; continue; }
    const id = parseInt(f.id, 16), d = f.data;
    if (id === codesId && d[0] === 0x81) {
      if (d.length < 5) out.clean = false;
      else if (!d[1] && !d[2] && !d[3]) out.complete = true;
      else out.codes.push({ code: dtcFromBytes(d[1], d[2]), sub: hex2(d[3]), status: isoStatus(d[4]), rawStatus: d[4], kind: d[4] & 0x12 ? 'stored' : d[4] & 0x40 ? 'pending' : 'history', mil: !!(d[4] & 0x80), active: !!(d[4] & 0x02) });
    } else if (id === mod.res && d[1] === 0x7f && d[2] === 0xa9) { if (d[3] === 0x78) out.pending = true; else out.nrc = d[3]; } // 78 = يعالج (P2* ~5s): أعد المحاولة، لا تستسلم
  }
  return out;
}

// Always read twice and merged: a lost frame leaves no trace, so one list alone can look complete and not be.
export async function readGmDtcs(elm, mod) {
  const found = new Map(); let complete = false, clean = true, nrc = null, first = null, refused = true;
  const read = async form => { const r = await readOnce(elm, mod, form); return r.reset ? readOnce(elm, mod, form) : r; }; // once more after a low-voltage reset
  // the form this adapter takes: the first one that brings any answer, remembered for the next computers
  for (const form of elm.gmDtcForm ? [elm.gmDtcForm] : FORMS) {
    const r = first = await read(form);
    refused &&= r.refused;
    if (r.codes.length || r.complete || r.nrc != null || r.pending) { elm.gmDtcForm = form; break; }
    if (!r.clean) break;
  }
  for (let i = 0; i < 2; i++) {
    const r = i ? await read(elm.gmDtcForm || FORMS[0]) : first;
    for (const c of r.codes) found.set(c.code + c.sub, c);
    if (r.complete && r.clean) complete = true;
    clean &&= r.clean; nrc ??= r.nrc;
    if (!r.codes.length && !r.complete && r.clean && !r.pending) break; // refused or silent: asking again changes nothing (78 = pending → أعد المحاولة)
  }
  const dtcs = [...found.values()];
  if (complete) return { proto: 'GMLAN', dtcs };
  if (dtcs.length) return { proto: 'GMLAN', dtcs, error: 'وصل جزء من قائمة الأعطال ولم يصل ما يؤكد نهايتها — القائمة قد تكون ناقصة، أعد القراءة' };
  if (nrc != null) return { proto: null, dtcs, error: `الكمبيوتر رفض أمر قراءة الأعطال الخاص بجنرال موتورز أيضًا (رمز الرفض 0x${hex2(nrc)}) — ${UNREAD}` };
  if (refused) return { proto: null, dtcs, error: `القطعة نفسها ما تقبل أمر قراءة أعطال جنرال موتورز بكل صيغه، فما وصل للكمبيوتر — إعادة القراءة ما تفيد؛ ${UNREAD}` };
  return { proto: null, dtcs, error: `الكمبيوتر يرد لكن قائمة أعطاله ${clean ? 'لم تصل' : 'وصلت مشوّهة'} — أعد القراءة؛ ${UNREAD}` };
}
