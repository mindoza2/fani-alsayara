// What has been changed on the car (from its saved details): changes the weight of programming causes.
export function modsOf(v = {}) {
  const m = v.mods || {}, n = String(m.notes || '');
  return {
    swap: !!m.swap || /سواب|swap|LS3|مركّب|مركب/i.test(n),
    tune: !!m.tune || /تيون|tune|برمج|HP ?Tuners|EFI/i.test(n),
    afmOff: !!m.afmOff || (/AFM|DOD|تعطيل السلندر/i.test(n) && /ملغ|بدون|delete|off|مقفل|مطفي/i.test(n)),
    rearO2Off: !!m.rearO2Off || (/O2|الأكسجين|اكسجين/i.test(n) && /خلف|ملغ|off|delete/i.test(n)),
    absKill: !!m.absKill || (/ABS/i.test(n) && /قاطع|kill|سويتش|مفصول|ملغ/i.test(n)),
    // engines that never had cam phasing (VVT) or cylinder deactivation (AFM)
    noVVT: /\bLS[1-37]\b|LQ[49]|LM7|LR4/i.test(n), noAFM: !!m.afmOff || /\bLS[1-37]\b|LQ[49]|LM7|LR4/i.test(n),
    notes: n,
  };
}
