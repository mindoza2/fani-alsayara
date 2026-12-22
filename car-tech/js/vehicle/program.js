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
// Only what both readings hold is compared: a computer that stayed silent did not change.
export function programChanges(old, now) {
  const out = [];
  for (const [ecu, f] of Object.entries(now || {})) for (const [k, v] of Object.entries(f)) { const was = old?.[ecu]?.[k]; if (was && was !== v) out.push({ ecu, what: k, from: was, to: v }); }
  return out;
}
export function mergeProgram(old, now) {
  const o = { ...old };
  for (const [ecu, f] of Object.entries(now)) o[ecu] = { ...o[ecu], ...f };
  return o;
}
