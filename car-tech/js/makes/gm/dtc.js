// Codes of a GM computer that refuses the standard requests (body, brakes…): service $A9 $81.
// Source: GMW3110 8.18 and appendix E (confidence: sure); the ELM327 steps follow github.com/parhipov/OBDScanner (MIT),
// used daily on a Cadillac CTS with a cheap clone. Not yet tried on this app's own adapter. Reading only.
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
const SUB = { '00': 'بدون تفصيل', '01': 'لامس الكهرب', '02': 'لامس الأرضي', '03': 'الفولت تحت الحد', '04': 'سلك مقطوع', '07': 'الفولت فوق الحد', 29: 'نبضات قليلة', 39: 'عطل داخلي بالكمبيوتر' };
const SUB_GROUP = ['كهربائي عام', 'كهربائي عام إضافي', 'تردد ونبضات', 'داخل الكمبيوتر', 'برمجة الكمبيوتر', 'حسابات ومقارنة', 'ميكانيكي', 'رسالة شبكة'];
export const gmSubText = sub => { const t = SUB[sub] || SUB_GROUP[parseInt(String(sub)[0], 16)]; return t ? `${t} (أفضل جهد)` : ''; };

async function readOnce(elm, mod) {
  const codesId = 0x500 | (mod.res & 0xff), mask = 0x7ff & ~(codesId ^ mod.res), cmd = `03A981${hex2(MASK)}00000000`;
  const out = { codes: [], complete: false, clean: true, nrc: null };
  await elm.physical(mod.req, mod.res);
  let raw;
  try {
    // let both the codes (5xx) and a refusal (the normal reply address) in
    await elm.at('CF' + hex3(mod.res & mask)); await elm.at('CM' + hex3(mask));
    await elm.at('CAF0'); await elm.at('AT0'); await elm.at('STFF'); // raw frames, up to ~1s between them
    raw = await elm.send(cmd, 15000);
  } finally {
    // an adapter that is still listening swallows the next command: repeat until it confirms
    let ok = false;
    for (let i = 0; i < 4 && !ok; i++) ok = /OK/.test(await elm.at('CAF1', 2000));
    await elm.at('AT1'); await elm.at('ST32');
    elm.forgetAddressing();
    if (!ok) { elm.markDirty(); await elm.restoreState(); }
  }
  for (const line of elm.lines(raw, cmd)) {
    if (/^(NO DATA|TIMEOUT|\?)/i.test(line)) continue; // no end of list = not complete, whatever the reason
    const f = canFrame(line, false);
    if (!f) { out.clean = false; continue; }
    const id = parseInt(f.id, 16), d = f.data;
    if (id === codesId && d[0] === 0x81) {
      if (d.length < 5) out.clean = false;
      else if (!d[1] && !d[2] && !d[3]) out.complete = true;
      else out.codes.push({ code: dtcFromBytes(d[1], d[2]), sub: hex2(d[3]), status: isoStatus(d[4]), kind: d[4] & 0x12 ? 'stored' : d[4] & 0x40 ? 'pending' : 'history', mil: !!(d[4] & 0x80), active: !!(d[4] & 0x02) });
    } else if (id === mod.res && d[1] === 0x7f && d[2] === 0xa9 && d[3] !== 0x78) out.nrc = d[3];
  }
  return out;
}

// Always read twice and merged: a lost frame leaves no trace, so one list alone can look complete and not be.
export async function readGmDtcs(elm, mod) {
  const found = new Map(); let complete = false, clean = true, nrc = null;
  for (let i = 0; i < 2; i++) {
    const r = await readOnce(elm, mod);
    for (const c of r.codes) found.set(c.code + c.sub, c);
    if (r.complete && r.clean) complete = true;
    clean &&= r.clean; nrc ??= r.nrc;
    if (!r.codes.length && !r.complete && r.clean) break; // refused or silent: asking again changes nothing
  }
  const dtcs = [...found.values()];
  if (complete) return { proto: 'GMLAN', dtcs };
  if (dtcs.length) return { proto: 'GMLAN', dtcs, error: 'وصل جزء من قائمة الأعطال ولم يصل ما يؤكد نهايتها — القائمة قد تكون ناقصة، أعد القراءة' };
  if (nrc != null) return { proto: null, dtcs, error: `الكمبيوتر رفض أمر قراءة الأعطال الخاص بجنرال موتورز أيضًا (رمز الرفض 0x${hex2(nrc)}) — ${UNREAD}` };
  return { proto: null, dtcs, error: `الكمبيوتر يرد لكن قائمة أعطاله ${clean ? 'لم تصل' : 'وصلت مشوّهة'} — أعد القراءة؛ ${UNREAD}` };
}
