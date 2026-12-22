// The programming fingerprint: what software each computer says it runs (calibration ids, their checksums,
// programming date). Kept with the car, so a later change of the programming is noticed. Reading only.
const SOFT = /^(تاريخ البرمجة|رقم برنامج \d|رمز الورشة)/;
export const PROGRAM_LABEL = { calid: 'أرقام المعايرة', cvn: 'رقم التحقق CVN' };
// mode09: Map(ecu → {calid, cvn}); idents: [{ecu, fields: [[label, value]]}]
export function programOf(mode09, idents = []) {
  const o = {};
  const put = (ecu, k, v) => { if (v) (o[ecu] ||= {})[k] = v; };
  for (const [ecu, i] of mode09 || []) { put(ecu, 'calid', (i.calid || []).join(' · ')); put(ecu, 'cvn', (i.cvn || []).join(' · ')); }
  for (const i of idents || []) for (const [k, v] of i.fields || []) if (SOFT.test(k)) put(i.ecu, k, String(v));
  return o;
}
// A value once saved as raw bytes ("33 39 …") and now read as the text those bytes spell is the same value.
const plain = v => { const b = /^([0-9A-F]{2} )+[0-9A-F]{2}$/i.test(v) ? v.split(' ').map(x => parseInt(x, 16)) : null; while (b?.at(-1) === 0) b.pop(); return b?.length && b.every(x => x >= 0x20 && x < 0x7f) ? String.fromCharCode(...b).trim() : v; };
// Up to v20 a software number was saved as the letters its four bytes happen to spell (01 3F 3C 5D → «?<]»).
const letters = v => /^\d{5,10}$/.test(v) ? [24, 16, 8, 0].map(s => (+v / 2 ** s) & 255).filter(x => x >= 0x20 && x < 0x7f).map(x => String.fromCharCode(x)).join('').trim() : null;
// Only what both readings hold is compared: a computer that stayed silent did not change.
export function programChanges(old, now) {
  const out = [];
  for (const [ecu, f] of Object.entries(now || {})) for (const [k, v] of Object.entries(f)) { const was = old?.[ecu]?.[k]; if (was && plain(was) !== plain(v) && !(/^رقم برنامج/.test(k) && was === letters(v))) out.push({ ecu, what: k, from: was, to: v }); }
  return out;
}
export function mergeProgram(old, now) {
  const o = { ...old };
  for (const [ecu, f] of Object.entries(now)) o[ecu] = { ...o[ecu], ...f };
  return o;
}
