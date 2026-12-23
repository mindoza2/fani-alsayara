// Safety: what this app must never send to a car, and what needs the user's confirmation first.
// Kept apart so a change here is always a deliberate one (see CLAUDE.md §8).
// Routines that must never be started from this app (safety / programming).
export function routineBlocked(rid) {
  if (rid >= 0xe200 && rid <= 0xe2ff) return 'معرّفات ISO 26021 لإطلاق الوسائد الهوائية/الشدّادات (للتخلّص من السيارة) — محظورة نهائيًا';
  if (rid === 0xff00 || rid === 0xff01) return 'روتين برمجة/مسح ذاكرة — خارج نطاق هذا البرنامج (يحتاج أدوات برمجة منفصلة)';
  return null;
}

// Raw commands typed in the terminal: refuse what this app must never send, ask before anything
// that changes the car, and flag adapter settings the app restores before its next request.
const TERM_DANGER = {
  0x04: 'مسح أعطال الانبعاثات ولقطة اللحظة وتصفير الجاهزية', 0x08: 'تشغيل اختبار تحكّم في السيارة', 0x10: 'تغيير جلسة التشخيص في الكمبيوتر',
  0x11: 'إعادة تشغيل كمبيوتر', 0x14: 'مسح أعطال', 0x27: 'طلب وصول أمني', 0x28: 'إيقاف/تشغيل اتصال الكمبيوترات ببعضها',
  0x2e: 'كتابة بيانات في الكمبيوتر (تهيئة/ترميز)', 0x2f: 'تشغيل قطعة مباشرة', 0x31: 'تشغيل روتين في الكمبيوتر', 0x3b: 'كتابة بيانات (KWP/GMLAN)',
  0x85: 'إيقاف/تشغيل تسجيل الأعطال', 0xae: 'التحكم بجهاز (GMLAN)',
  0x30: 'تشغيل قطعة مباشرة (KWP)', 0x39: 'تغيير بيانات تعريف الكمبيوتر (KWP)', 0x3a: 'كتابة بيانات (KWP)',
  0x84: 'نقل بيانات مؤمّن', 0x87: 'تغيير سرعة اتصال الكمبيوتر',
};
export function terminalCheck(cmd) {
  if (cmd.startsWith('AT')) {
    const a = cmd.slice(2);
    // CAF0: with auto-formatting off the first byte typed is a length, so the checks below would read the wrong service
    if (/^(@3|MA$|MR|MT|PP(?!S$)|BR[DT]|LP$|SD|CAF0)/.test(a)) return { block: 'هذا الأمر يغيّر إعدادات القطعة الدائمة أو يوقفها عن الرد (مراقبة مستمرة / سرعة الاتصال / وضع النوم) — غير مسموح من هنا' };
    return { dirty: !/^(I|@1|@2|RV|DP|DPN|CS|BD|PPS|IGN|RD)$/.test(a) };
  }
  if (cmd.startsWith('ST')) {
    // STPX sends any raw request past the checks below, others change speed or sleep for good: only the ones that just identify the chip
    return /^ST(DIX?|IX?|MFR|SN)$/.test(cmd) ? { dirty: false } : { block: 'أوامر شريحة STN غير مسموحة من هنا (ترسل طلبات خام أو تغيّر سرعة القطعة ونومها)، إلا أوامر التعريف' };
  }
  // whole bytes only: ELM327 reads one extra hex digit as a response count and still sends the bytes before it
  if (!/^([0-9A-F]{2})+$/.test(cmd)) return { block: 'اكتب الأمر بايتات كاملة (خانتين لكل بايت) — غير ذلك لا يُرسل' };
  const b = cmd.match(/../g).map(x => parseInt(x, 16)), sid = b[0];
  if ([0x34, 0x35, 0x36, 0x37, 0x3d, 0xa5].includes(sid) || sid === 0x38 || (sid === 0x10 && [0x02, 0x82, 0x85].includes(b[1]))) return { block: 'أوامر البرمجة وكتابة الذاكرة خارج نطاق هذا البرنامج — محظورة' };
  if (sid === 0x31 && b.length >= 4) { const bl = routineBlocked((b[2] << 8) | b[3]); if (bl) return { block: bl }; }
  return TERM_DANGER[sid] ? { danger: TERM_DANGER[sid] } : {};
}
