// Hyundai, Kia, Genesis (Hyundai Motor Group).
import generic from '../generic.js';

// Smart charging (AMS): the computer reads a battery sensor and lowers charging on purpose when the battery
// is full, so 12.7–14.8V moving on its own is normal. Source: Hyundai service information (AMS); confidence: best.
const AMS = { strategy: 'regulated', ok: [12.6, 14.8], warn: [12.4, 15.2], note: 'الشحن الذكي (AMS) ينزّل الفولت عمدًا إذا شاف البطارية مليانة؛ الحكم الحقيقي تحت الحِمل' };

// Diagnostic addresses seen answering on a 2022 Elantra CN7 (real session reports). Confidence: best effort.
const ADDR = {
  0x7e0: 'كمبيوتر المكينة (ECM)', 0x7e1: 'كمبيوتر القير (TCM)', 0x7d1: 'كمبيوتر الفرامل ABS/ESC', 0x7d2: 'كمبيوتر الوسائد الهوائية (SRS)',
  0x7d4: 'كمبيوتر الدركسون الكهربائي (MDPS)', 0x7c6: 'لوحة العدادات', 0x7a0: 'كمبيوتر الهيكل (IBU/BCM)', 0x770: 'علبة الفيوزات الذكية (IGPM)', 0x7b3: 'كمبيوتر المكيف (FATC)',
};
// Part-number prefixes (Hyundai/Kia catalogue groups). Confidence: best effort.
const PART = [[/^58910/, 'كمبيوتر الفرامل ABS/ESC'], [/^56310/, 'كمبيوتر الدركسون الكهربائي (MDPS)'], [/^940/, 'لوحة العدادات'], [/^954/, 'كمبيوتر الهيكل (IBU/BCM)'], [/^9195/, 'علبة الفيوزات الذكية (IGPM)']];
function moduleName(req, part) {
  const p = String(part || '').replace(/[\s-]/g, '');
  const byPart = PART.find(([re]) => re.test(p));
  if (byPart) return { name: byPart[1], conf: 'best', src: 'من رقم القطعة (هيونداي/كيا)' };
  if (ADDR[req]) return { name: ADDR[req], conf: 'best', src: 'عنوان معروف في هيونداي/كيا' };
  return null;
}

// Maker codes. C1312–C1315 and C1662: Hyundai TPMS service bulletins (NHTSA-posted TSBs); C1613: Hyundai/Kia
// ESC "CAN wrong message" (repair forums + generic meaning, not an OEM page); C1663: no source found → estimate.
const S = 'نشرات هيونداي الفنية (TPMS)';
const codes = {
  C1312: { text: 'حساس ضغط الكفر الأمامي الأيسر ما يرسل (عطل قناة الإرسال)', conf: 'best', src: S, area: 'tpms', wheel: 'الأمامي الأيسر' },
  C1313: { text: 'حساس ضغط الكفر الأمامي الأيمن ما يرسل (عطل قناة الإرسال)', conf: 'best', src: S, area: 'tpms', wheel: 'الأمامي الأيمن' },
  C1314: { text: 'حساس ضغط الكفر الخلفي الأيسر ما يرسل (عطل قناة الإرسال)', conf: 'best', src: S, area: 'tpms', wheel: 'الخلفي الأيسر' },
  C1315: { text: 'حساس ضغط الكفر الخلفي الأيمن ما يرسل (عطل قناة الإرسال)', conf: 'best', src: S, area: 'tpms', wheel: 'الخلفي الأيمن' },
  C1662: { text: 'فشل التعلّم التلقائي لحساسات ضغط الكفرات (انتعلّم عدد أقل من المطلوب)', conf: 'best', src: S, area: 'tpms' },
  C1663: { text: 'عطل في تعلّم/تسجيل حساسات ضغط الكفرات — المعنى الدقيق غير مؤكد من مصدر هيونداي', conf: 'est', src: 'تقدير من عائلة الكود (TPMS)', area: 'tpms' },
  C1613: { text: 'رسالة CAN غلط أو مفقودة من كمبيوتر ثاني (غالبًا المكينة أو القير)', conf: 'best', src: 'معنى هيونداي/كيا الشائع (غير رسمي)', area: 'canmsg' },
};

export default {
  ...generic,
  id: 'hmc',
  label: 'هيونداي / كيا / جينيسس',
  group: 'Hyundai',
  match: /Hyundai|Kia|Genesis/,
  charging: () => AMS,
  moduleName,
  codes,
  // the known addresses are probed in the quick scan too (they sit inside the slow 700–7DF range)
  addressRanges: [0x725, 0x770, 0x7a0, 0x7b3, 0x7c6, 0x7d1, 0x7d2, 0x7d4].map(a => ({ id: 'hmc' + a.toString(16), name: `عنوان هيونداي/كيا 0x${a.toString(16).toUpperCase()}`, from: a, to: a, off: 8, conf: 'best', quick: true })),
};
