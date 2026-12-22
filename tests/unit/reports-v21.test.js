// What the reports say about known codes, past codes, the mixture and self-tests that never answered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionReportHtml } from '../../car-tech/js/reports/session-report.js';
import { scanReportHtml } from '../../car-tech/js/reports/scan-report.js';

const T0 = 1_700_000_000_000, N = 400;
const truck = { make: 'GMC', group: 'GM', year: 2012, build: { mods: { catOff: true }, notes: 'LS3 6.2' } };
const ser = (pid, f) => ['7E8:' + pid, { pid, ecu: '7E8', name: 'p' + pid, unit: '', pts: Array.from({ length: N }, (_, i) => [T0 + i * 1000, f(i)]) }];
const rec = (list = [], more = {}) => ({ t: T0, tEnd: T0 + N * 1000, vehicle: truck, series: Object.fromEntries(list), volt: [], codes: {}, scans: [], events: [], logErr: {}, ...more });
const text = h => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/href="data:[^"]*"/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const section = (h, title) => { const i = h.indexOf(title); assert.ok(i >= 0, title); const j = h.indexOf('<h2>', i + 1); return h.slice(i, j < 0 ? undefined : j); };

/* ---- fuel trims ---- */
const drive = (idle, cruise) => [ser(0x0c, i => (i < 200 ? 650 : 1800)), ser(0x0d, i => (i < 200 ? 0 : 80)), ser(0x05, () => 90), ser(0x04, i => (i < 200 ? 22 : 35)), ser(0x07, i => (i < 200 ? idle : cruise))];
const lastPart = { n: 9, idle1: 14, cruise1: 2, hasBank2: false, pattern: 'vacuum' };
const fuel = r => text(section(sessionReportHtml(r), 'البطارية والشحن'));

test('the mixture line comes from the whole recording, not from the end of the drive', () => {
  const t = fuel(rec(drive(6.5, 5.5), { trims: lastPart }));
  assert.match(t, /خمول بنك1 6\.50% · سير بنك1 5\.50%/);
  assert.doesNotMatch(t, /يشبه تسريب هواء/);
});
test('each pattern is named only when the mixture really is lean there', () => {
  assert.match(fuel(rec(drive(12, 2))), /يشبه تسريب هواء/);
  assert.match(fuel(rec(drive(1, 12))), /يشبه ضعف وقود/);
  for (const [a, b] of [[-1, -10], [-10, -1]]) assert.doesNotMatch(fuel(rec(drive(a, b))), /يشبه|فقير/);
});
test('no road reading: said as missing, and no pattern', () => {
  const idleOnly = [ser(0x0c, () => 650), ser(0x0d, () => 0), ser(0x05, () => 90), ser(0x07, () => 12)];
  for (const r of [rec(idleOnly, { trims: lastPart }), rec([], { trims: { idle1: 14, cruise1: null, pattern: 'vacuum' } })]) {
    const t = fuel(r); assert.match(t, /سير بنك1 ما توفّر/); assert.doesNotMatch(t, /يشبه|نمط/);
  }
});
test('the saved figures are used only without a recording, and say what they cover', () => {
  const t = fuel(rec([], { trims: lastPart })); assert.match(t, /يشبه تسريب هواء/); assert.match(t, /آخر جزء/);
});

/* ---- known and past codes ---- */
const std = codes => ({ stored: codes, pending: [], perm: [], mfr: [] });
const old = { code: 'U0121', kind: 'history', status: 0x28, sub: '71' };
const ecus = [
  { key: 'std:7E8', name: 'المكينة', status: 'fault', dtcs: std(['P0430', 'P3401']) },
  { key: 'mod:1', name: 'الدبل', status: 'fault', dtcs: { ...std([]), mfr: [old] } },
  { key: 'mod:2', name: 'الهيكل', status: 'partial', dtcs: std([]), readError: 'رفض' },
];
const dtcs = [{ code: 'P0430', kind: 'stored' }, { code: 'P3401', kind: 'stored' }, old];
const code = (c, kinds, more) => ({ code: c, text: '', first: T0, last: T0, kinds, modules: ['م'], present: true, gone: [], ...more });
const codes = () => ({ P0430: code('P0430', ['مخزّن']), P3401: code('P3401', ['مخزّن']), U0121: code('U0121', ['سابق'], { status: 0x28 }) });
const scan = more => ({ t: T0, dtcs, ecus, ...more });
const rowOf = (h, name) => h.match(/<tr>.*?<\/tr>/gs).find(x => x.includes(name));

test('session: a module with known codes only is normal, with a past code is not «faulty», an unread one stays unread', () => {
  const h = section(sessionReportHtml(rec([], { scans: [scan()], codes: codes() })), 'تغطية القراءة');
  assert.match(rowOf(h, 'المكينة'), /class="ok">أكواد معروفة وطبيعية/);
  assert.match(rowOf(h, 'الدبل'), /class="warn">كود سابق/);
  assert.match(rowOf(h, 'الهيكل'), /أعطاله غير مقروءة/);
  assert.doesNotMatch(h, /فيه عطل/);
});
test('session: one real fault next to known ones is still a fault', () => {
  const e = [{ ...ecus[0], dtcs: std(['P0430', 'P0300']) }];
  assert.match(section(sessionReportHtml(rec([], { scans: [scan({ ecus: e })] })), 'تغطية القراءة'), /class="bad">فيه عطل/);
});
test('session: a past code is said to be old, not a fault of this session', () => {
  const h = sessionReportHtml(rec([], { scans: [scan()], codes: codes() })), t = text(h);
  assert.doesNotMatch(t, /كود عطل ظهر|\d عطل/);
  assert.match(text(section(h, 'الخلاصة')), /U0121.*محفوظ.*مو حاصل الحين/);
  assert.doesNotMatch(h, /<h2>الأعطال خلال الجلسة/);
  const row = rowOf(section(h, '<h2>الأكواد المسجّلة'), 'U0121');
  assert.match(row, /سابق، مو حاصل الحين/); assert.doesNotMatch(row, /مخزّن|موجود عند النهاية/);
  assert.match(text(section(h, '<h2>الفحوصات')), /ما ظهر عطل جديد · كود سابق واحد · كودين معروفة وطبيعية.*غير مقروءة/);
});
test('session: the status byte decides when an older recording called the same code stored', () => {
  const was = { ...old, kind: 'stored' };
  const r = rec([], { scans: [scan({ dtcs: [was], ecus: [{ ...ecus[1], dtcs: { ...std([]), mfr: [was] } }] })], codes: { U0121: code('U0121', ['مخزّن'], { status: 0x28 }) } });
  const t = text(sessionReportHtml(r)); assert.match(t, /سابق، مو حاصل الحين/); assert.doesNotMatch(t, /فيه عطل|كود عطل ظهر|مخزّن/);
});
test('session: a code another computer reports as stored is a present fault, whatever the old copy says', () => {
  const both = [old, { code: 'U0121', kind: 'stored' }];
  const h = sessionReportHtml(rec([], { scans: [scan({ dtcs: both })], codes: { U0121: code('U0121', ['سابق', 'مخزّن'], { status: 0x28 }) } }));
  assert.match(text(h), /1 كود عطل ظهر/); assert.match(h, /<h2>الأعطال خلال الجلسة/);
});
test('known analysis comes last, named as known and never in the fault colour', () => {
  const it = (title, c) => ({ title, codes: [c], causes: [], now: true, state: 'حاصل الحين' });
  const h = section(sessionReportHtml(rec([], { analysis: { items: [it('المعروف', 'P0430'), it('الجديد', 'P0300')] } })), '<h2>تحليل الأعطال');
  assert.ok(h.indexOf('الجديد') < h.indexOf('المعروف'));
  const known = h.slice(h.indexOf('المعروف')); assert.match(known, /class="ok">معروف وطبيعي/); assert.doesNotMatch(known, /class="bad"/);
});
test('scan report: the same words and the same count', () => {
  const h = scanReportHtml({ t: T0, vehicle: truck, ecus, dtcs }), t = text(h);
  assert.match(t, /ما ظهر عطل جديد · كود سابق واحد · كودين معروفة وطبيعية.*غير مقروءة/);
  assert.doesNotMatch(h, /class="bad"/);
  assert.match(h, /class="ok">أكواد معروفة وطبيعية/); assert.match(h, /class="warn">كود سابق/); assert.match(t, /سابق، مو حاصل الحين/);
  assert.match(scanReportHtml({ t: T0, vehicle: {}, ecus: [ecus[0]], dtcs }), /class="bad">فيه عطل/);
});
test('scan report: no empty analysis heading when every code is known', () => {
  assert.doesNotMatch(scanReportHtml({ t: T0, vehicle: truck, ecus, dtcs }, [{ title: 'x', codes: ['P0430'], causes: [], known: true }]), /<h2>تحليل الأعطال/);
});

/* ---- self-tests that never answered ---- */
const lost = { mid: 0x21, tid: null, midName: 'اختبارضائع', tidName: '', noAnswer: true };
const good = { mid: 0x41, tid: 1, midName: 'سخان', tidName: 'x', value: 5, min: 0, max: 9, unit: 'V', pass: true };
test('a self-test that never answered is listed as unread in both reports, never as a result', () => {
  for (const rows of [[lost], [good, lost]]) {
    const mode06 = [{ ecu: '7E8', rows }];
    const s = section(sessionReportHtml(rec([], { scans: [scan({ mode06 })] })), 'نتائج الاختبارات الذاتية'), c = section(scanReportHtml({ t: T0, vehicle: truck, ecus, dtcs: [], mode06 }), 'نتائج الاختبارات الذاتية');
    for (const h of [s, c]) {
      assert.match(text(h), /ما انقرأ: ما وصل رد الكمبيوتر وقت الفحص، أعد الفحص/); assert.match(h, /اختبارضائع/);
      assert.ok(!(h.match(/<tr>.*?<\/tr>/gs) || []).some(x => x.includes('اختبارضائع')), 'not a result row');
      assert.doesNotMatch(text(h), /NaN|undefined|null|راسب/); assert.doesNotMatch(h, /class="bad"/);
    }
    if (rows.length === 1) assert.doesNotMatch(s, /ناجحة/); else assert.match(text(s), /1 اختبار اشتغل: كلها ناجحة/);
  }
});
test('catalyst evidence says the self-test was not read', () => {
  const r = rec([], { scans: [scan({ mode06: [{ ecu: '7E8', rows: [{ ...lost, mid: 0x22 }] }] })], analysis: { items: [{ title: 'دبة', codes: ['P0430'], causes: [] }] } });
  const t = text(section(sessionReportHtml(r), '<h2>تحليل الأعطال')); assert.match(t, /للبنك 2: ما انقرأ/); assert.doesNotMatch(t, /راسب|—/);
});

/* ---- adapter voltage that never moves ---- */
test('a frozen adapter voltage is said even when its number is not known', () => {
  const volt = stats => text(section(sessionReportHtml({ ...rec(), series: undefined, stats }), '<h2>البطارية والشحن'));
  assert.match(volt({ atrvFlat: 12.8, atrvFrozen: true, vFrom: 'ecm' }), /فولت القطعة ثابت على 12\.8/);
  const lost = volt({ atrvFlat: null, atrvFrozen: true, vFrom: 'ecm' }); assert.match(lost, /فولت القطعة ثابت ما يتغير.*من كمبيوتر المكينة/); assert.doesNotMatch(lost, /ثابت على|—V/);
  assert.doesNotMatch(volt({ atrvFlat: null, atrvFrozen: false }), /فولت القطعة ثابت/);
});
