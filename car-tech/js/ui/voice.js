// What was said → which command. The first match wins, so the narrow meanings come before the wide ones.
const SAID = [
  ['demo', /تجريبي/],
  ['clear', /(امسح|مسح)/],
  ['report', /(تقرير|سجل)/],
  ['scan', /(فحص شامل|افحص|ابدا الفحص|ابدأ الفحص)/],
  ['codes', /(اقرا|اقرأ|اعطال|أعطال|اكواد|أكواد)/],
  ['live', /(بيانات حي|الحيه|الحية|عدادات|عدّادات)/],
  ['ready', /(جاهزي)/],
  ['volt', /(فولت|بطاري)/],
  ['map', /(خريط|شبكه|شبكة)/],
  ['diag', /(تشخيص|السبب)/],
  ['connect', /(اتصل|اتصال|وصل)/],
  ['ai', /(اسال|اسأل|الفني)/],
];
export const commandOf = alts => SAID.find(([, re]) => alts.some(a => re.test(a)))?.[0] ?? null;
