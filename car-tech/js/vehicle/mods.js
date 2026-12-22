// What has been changed on the car (from its saved details): changes the weight of programming causes.
// A known build for this VIN (v.build, decrypted from vehicle/builds.js) counts as if the owner had ticked it.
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
export function modsOf(v = {}) {
  const b = v.build?.mods || {}, u = v.mods || {};
  const m = Object.fromEntries([...new Set([...Object.keys(b), ...Object.keys(u)])].map(k => [k, k === 'notes' ? u[k] : !!(b[k] || u[k])]));
  const n = [v.build?.notes, u.notes].filter(Boolean).join(' · ');
  return {
    swap: !!m.swap || /سواب|swap|LS3|مركّب|مركب/i.test(n),
    tune: !!m.tune || /تيون|tune|برمج|HP ?Tuners|EFI/i.test(n),
    afmOff: !!m.afmOff || (/AFM|DOD|تعطيل السلندر/i.test(n) && /ملغ|بدون|delete|off|مقفل|مطفي/i.test(n)),
    // catalytic converters taken out: catalyst codes and a rear sensor that mirrors the front one are expected
    catOff: !!m.catOff || (/دبات|الدبة|cat/i.test(n) && /محذوف|حذف|ملغ|مشال|delete|off/i.test(n)),
    rearO2Off: !!m.rearO2Off || (/O2|الأكسجين|اكسجين/i.test(n) && /خلف|ملغ|off|delete/i.test(n)),
    absKill: !!m.absKill || (/ABS/i.test(n) && /قاطع|kill|سويتش|مفصول|ملغ/i.test(n)),
    // engines that never had cam phasing (VVT) or cylinder deactivation (AFM)
    noVVT: /\bLS[1-37]\b|LQ[49]|LM7|LR4/i.test(n), noAFM: !!m.afmOff || /\bLS[1-37]\b|LQ[49]|LM7|LR4/i.test(n),
    notes: n,
  };
}
