// What has been changed on the car (from its saved details): changes the weight of programming causes.
// A known build for this VIN (v.build, saved on the phone only) counts as if the owner had ticked it.
// Why this code is normal on this car: its owner ticked it, or a modification explains it. null = treat it as a fault.
export function knownReason(v, code) {
  if (v?.known?.includes(code)) return 'صاحب السيارة علّمه كمعروف';
  const m = modsOf(v || {});
  if (/^P34(0\d|[1-8]\d|9[0-6])$/.test(code) && m.noAFM) return 'نظام إيقاف السلندرات مو موجود في هالمكينة';
  if (/^P04[23][0-4]$/.test(code) && m.catOff) return 'الدبات الأمامية محذوفة';
  return null;
}
// The same for a self-test (Mode 6 monitor id): 35–38 cam phasing, 21–24 catalyst.
export function knownTest(v, mid) {
  const m = modsOf(v || {});
  return mid >= 0x35 && mid <= 0x38 && m.noVVT ? 'توقيت الكامات المتغير VVT مو موجود في هالمكينة' : mid >= 0x21 && mid <= 0x24 && m.catOff ? 'الدبات الأمامية محذوفة' : null;
}
// The owner's notes are free text: a word right after «بدون / ما فيها / no / not» says the opposite.
// shortcut: «بدون سواب وتيون» still reads the second word as present; the tick boxes on the car page settle it.
const NOT = /(?:^|[\s(])(?:و?بدون|و?بلا|من غير|و?ما|و?لا|و?مو|و?مب|و?مش|و?ليس|و?ليست|و?لم|و?غير|no|not|non|without|never)\s+(?:(?:فيها|فيه|عليها|عليه|لها|له|عندها|يوجد|أي|اي|نظام|كود|تم|يتم|سويت|سوينا|سواب|مكينة|any|has|have|been|swap|engine)\s+){0,3}$/i;
// every mention of re in the text: true = plainly said, false = denied
const mentions = (n, re) => [...n.matchAll(new RegExp(re.source, 'gi'))].map(m => !NOT.test(n.slice(0, m.index).replace(/\S*$/, '')));
const said = (n, re) => mentions(n, re).includes(true);
// a part said to be off, clause by clause: «AFM delete» or «بدون AFM», but not «لا يوجد AFM delete» nor «AFM مو ملغي»
const off = (n, part, gone) => n.split(/[،,؛;·\n|]|\.(?=\s|$)/).some(c => { const p = mentions(c, part), g = mentions(c, gone); return p.length > 0 && (g.length ? g.includes(true) && p.includes(true) : !p.includes(true)); });
export function modsOf(v = {}) {
  const b = v.build?.mods || {}, u = v.mods || {};
  const m = Object.fromEntries([...new Set([...Object.keys(b), ...Object.keys(u)])].map(k => [k, k === 'notes' ? u[k] : !!(b[k] || u[k])]));
  const n = [v.build?.notes, u.notes].filter(Boolean).join(' · '), AFM = /AFM|DOD|تعطيل السلندر/i, OLD_V8 = /\bLS[1-37]\b|LQ[49]|LM7|LR4/i;
  const afmOff = !!m.afmOff || off(n, AFM, /ملغ|delete|off|مقفل|مطفي|محذوف/i);
  return {
    swap: !!m.swap || said(n, /سواب|swap|LS3|مركّب|مركب/i),
    tune: !!m.tune || said(n, /تيون|tune|برمج|HP ?Tuners|EFI/i),
    afmOff,
    // catalytic converters taken out: catalyst codes and a rear sensor that mirrors the front one are expected
    catOff: !!m.catOff || off(n, /دبات|الدبة|cat/i, /محذوف|حذف|ملغ|مشال|delete|off/i),
    rearO2Off: !!m.rearO2Off || (/O2|الأكسجين|اكسجين/i.test(n) && /خلف|ملغ|off|delete/i.test(n)),
    absKill: !!m.absKill || (/ABS/i.test(n) && said(n, /قاطع|kill|سويتش|مفصول|ملغ/i)),
    // engines that never had cam phasing (VVT) or cylinder deactivation (AFM)
    noVVT: said(n, OLD_V8), noAFM: afmOff || said(n, OLD_V8),
    notes: n,
  };
}
