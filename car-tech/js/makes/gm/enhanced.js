// GM manufacturer readings (Mode $22) and computer identification (GMLAN $1A) for GM CAN cars
// (E38/E67-class engine computer, 6L80-class transmission computer, body computer). Read during a
// recorded session on top of the standard values. Each reading is probed once: the ones the car
// refuses are dropped, so a car (or a V6) that lacks one simply never shows it. Scaling comes from
// community sources (see the research notes): «best» = checked against captured answers or a
// gauge by more than one source, «est» = one source / unverified — the report says which.
import { hex2, hex3 } from '../../common/util.js';
import { STD_DIDS, ascii, idNumber } from '../../protocol/uds.js';
import { requestAgain } from '../../protocol/obd.js';
import { lufiValue } from '../../protocol/lufi.js';
import { canFrame } from '../../hw/elm.js';
import { rawExchange, rawId } from './dtc.js';
import { settings } from '../../common/store.js';
// The app state is handed in by scan/core.js (bindApp) instead of imported: importing it closed 4 import cycles.
let app = { conn: {}, ecus: new Map() };
export function bindApp(a) { app = a; }

const hex4 = n => n.toString(16).toUpperCase().padStart(4, '0');
const u16 = b => (b[0] << 8) | b[1];
const s16 = b => { const v = u16(b); return v & 0x8000 ? v - 0x10000 : v; };
const ECM = { m: 'كمبيوتر المكينة', req: 0x7e0, res: 0x7e8 }, TCM = { m: 'كمبيوتر القير', req: 0x7e2, res: 0x7ea }, BCM = { m: 'كمبيوتر الهيكل', req: 0x241, res: 0x641 };
const P = (mod, did, n, u, f, l = 'est', extra = {}) => ({ ...mod, did, n, u, f, l, ...extra });
// The brake computer gives its live values in packets, not to $22: pk = the packet, at = the first byte in it.
const EBCM = { m: 'كمبيوتر الفرامل', req: 0x243, res: 0x643, svc: '2C' };
const B = (pk, at, did, n, u, f, d, x = {}) => P(EBCM, did, n, u, f, 'est', { pk, at, len: 1, d, ...x });
export const GM_PIDS = [
  P(ECM, 0x1470, 'ضغط زيت المكينة', 'kPa', b => b[0] * 4, 'best', { rg: { ok: [100, 700], warn: [60, 800], when: 'running' }, d: 'ضغط الزيت الفعلي من الحساس. ×0.145 = psi. على الخمول الحار عادة 100 kPa (15 psi) أو أكثر.' }),
  P(ECM, 0x1154, 'حرارة زيت المكينة', '°C', b => b[0] - 40, 'best', { rg: { ok: [20, 125], warn: [0, 135], when: 'warm' }, d: 'حرارة الزيت داخل المكينة. الزيت يتأخر عن الماء بين 10 و 20 دقيقة، فالزيت البارد والماء حار مو عطل — الحد المهم هو الأعلى.' }),
  P(ECM, 0x1141, 'فولت تغذية التشغيل (Ignition 1)', 'V', b => b[0] / 10, 'est', { rg: { ok: [11.5, 15.5], warn: [10.5, 16], when: 'running' }, d: 'الفولت الواصل للكمبيوتر من خط التشغيل — فرقه عن فولت البطارية يكشف هبوط في التغذية.' }),
  P(ECM, 0x1192, 'الخمول المطلوب من الكمبيوتر', 'rpm', b => b[0] * 12.5, 'est', { d: 'الدوران اللي يستهدفه الكمبيوتر على الخمول؛ قارنه بالدوران الفعلي.' }),
  P(ECM, 0x119E, 'نسبة الهواء/الوقود المطلوبة', 'AFR', b => b[0] / 10, 'est', { d: 'الخلطة اللي يطلبها الكمبيوتر (14.7 = مثالية للبنزين).' }),
  P(ECM, 0x11A6, 'سحب التوقيت بسبب الطَّرق (Knock retard)', '°', b => b[0] * 0.09, 'est', { d: 'كم درجة يأخر الكمبيوتر الشرارة لأنه سمع طرق. المقياس غير مؤكد — المهم: صفر طبيعي، وأي رقم ثابت عالي يعني طرق أو حساس طرق يلقط ضجيج.' }),
  P(ECM, 0x1161, 'حرارة الجو (من حساس السيارة)', '°C', b => b[0] - 40, 'est'),
  P(ECM, 0x1564, 'ضغط غاز المكيف — الجهة العالية', 'psi', b => b[0] * 2.02, 'est', { d: 'ضغط الفريون في الجهة العالية والمكيف شغال (يعتمد على الجو).' }),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(c => P(ECM, c < 8 ? 0x1192 + c : 0x129a, `زمن فتح البخاخ — سلندر ${c}`, 'ms', b => u16(b) / 65.5, 'est', { cyl: c, d: 'مدة فتح البخاخ في كل دورة؛ البخاخات المتقاربة طبيعي.' })),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(c => P(ECM, [0x1206, 0x1205, 0x1207, 0x1208, 0x11ea, 0x11eb, 0x11ec, 0x11ed][c - 1], `احتراق ناقص الآن — سلندر ${c}`, 'عدّة', b => b[0], c <= 4 ? 'best' : 'est', { cyl: c, rg: { ok: [0, 2], warn: [0, 10], when: 'running' }, d: 'عدد مرات الاحتراق الناقص الحالية لهذا السلندر.' })),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(c => P(ECM, c <= 4 ? 0x1200 + c : 0x11f3 + c, `سجل الاحتراق الناقص — سلندر ${c}`, 'عدّة', b => u16(b), 'est', { cyl: c, d: 'مجموع الاحتراق الناقص المسجّل لهذا السلندر.' })),
  P(TCM, 0x1940, 'حرارة زيت القير', '°C', b => b[0] - 40, 'best', { rg: { ok: [-40, 105], warn: [-40, 120], when: 'running' }, d: 'حرارة زيت القير. البارد طبيعي أول التشغيل ويسخن مع المشي؛ فوق 120°C ضرر على الزيت والقير.' }),
  P(TCM, 0x199A, 'الغيار الحالي', '', b => b[0], 'best', { d: 'رقم الغيار اللي القير فيه الآن (جلسة السييرا الحقيقية: 6 على 90 كم/س، 1 وهي واقفة — الرقم الخام هو الغيار).' }),
  P(TCM, 0x1991, 'انزلاق كلتش محوّل العزم', 'rpm', b => s16(b) / 8, 'est', { d: 'الفرق بين دوران المكينة ودخل القير. مع قفل الكلتش على السرعة الثابتة حوالي 20 لفة (لين ~50 طبيعي)، مو صفر؛ المشكلة لو عالٍ أو يتذبذب. وهي واقفة أو على غيار واطي القراءة ما تنحكم — اقرأها وأنت ماشي بسرعة ثابتة.' }),
  P(TCM, 0x1992, 'زمن آخر تبديل غيار', 's', b => b[0] / 40, 'est', { d: 'كم استغرق آخر تبديل؛ الأطول من الطبيعي يعني انزلاق.' }),
  P(TCM, 0x199E, 'تيار صولونويد الضغط — الفعلي', 'A', b => b[0] * 0.0195, 'est'),
  P(TCM, 0x199F, 'تيار صولونويد الضغط — المطلوب', 'A', b => b[0] * 0.0195, 'est'),
  // from the Lufi gauge GM pack (one source each, so «est»): oil pressure on other platforms, newer gearboxes, doors
  P(ECM, 0x2476, 'حرارة البطارية', '°C', b => b[0] - 40, 'est', { d: 'حرارة البطارية من حساسها (السيارات اللي فيها حساس بطارية).' }),
  ...[0x2345, 0x2344, 0x1c1b].map(did => P(ECM, did, 'ضغط زيت المكينة (منصة ثانية)', 'kPa', b => b[0] * 4, 'est', { rg: { ok: [100, 600], warn: [70, 700], when: 'warm' }, d: 'نفس ضغط الزيت لكن بعنوان منصات GM الأحدث (من ملفات لوفي).' })),
  P(ECM, 0x1a2d, 'عزم المكينة', 'Nm', b => s16(b) / 4 - 40, 'est', { d: 'العزم اللي يحسبه الكمبيوتر (من ملفات لوفي).' }),
  P(TCM, 0x210a, 'حرارة زيت القير (قيرات أحدث)', '°C', b => b[0] - 50, 'est', { rg: { ok: [-40, 105], warn: [-40, 120], when: 'running' }, d: 'حرارة زيت القير بعنوان القيرات الأحدث (من ملفات لوفي).' }),
  P(TCM, 0x3201, 'الغيار الحالي (قيرات أحدث)', '', b => ((b[0] << 24) >> 24) - 2, 'est', { d: 'من ملفات لوفي: رقم موجب = غيار التقدم.' }),
  P(ECM, 0x1b30, 'الغيار الحالي (قير 8 سرعات)', '', b => b[0] - 3, 'est', { t: v => ({ '-2': 'N', '-1': 'P', 0: 'R' })[v] ?? String(v), d: 'من ملفات لوفي: P و R و N أو رقم الغيار.' }),
  ...[['أمامي يسار', 0x8085], ['أمامي يمين', 0x8086], ['خلفي يسار', 0x8087], ['خلفي يمين', 0x8088]].map(([w, did]) => P(BCM, did, `باب ${w}`, '', b => b[0], 'est', { d: 'حساس الباب (من ملفات لوفي). افتح الباب وشوف الرقم يتغير؛ أي رقم يعني مفتوح ما تأكدنا منه.' })),
  ...[1, 2, 3, 4].map(k => P(BCM, 0x5004 + k, `ضغط الكفر ${k}`, 'kPa', b => u16(b) / 16, 'best', { rg: { ok: [220, 320], warn: [180, 360] }, d: 'من حساسات ضغط الكفرات عبر كمبيوتر الهيكل (×0.145 = psi). ترتيب الكفرات حسب برمجة السيارة.' })),
  // In every variant of this engine and gearbox family in KDIAG's open GM table; names and scales from OBDb (one source). Not yet tried on a car.
  P(ECM, 0x12d9, 'مجموع سحب التوقيت بسبب الطرق', '°', b => b[0] * 0.45, 'est', { d: 'كم درجة يأخر الكمبيوتر الشرارة لكل المكينة. صفر طبيعي.' }),
  P(ECM, 0x1200, 'مجموع التفويت الحالي (كل السلندرات)', 'عدّة', b => b[0], 'est', { d: 'مجموع عدّادات التفويت الحالية.' }),
  ...[1, 2].map(k => P(ECM, 0x12c2 + k, `زمن فتح البخاخات — الجهة ${k}`, 'ms', b => u16(b) * 0.015, 'est', { d: 'متوسط مدة فتح بخاخات الجهة. الجهتين المتقاربتين طبيعي.' })),
  P(ECM, 0x115c, 'فولت حساس ضغط الزيت', 'V', b => b[0] * 5 / 255, 'est', { d: 'الفولت الخام من الحساس، يفيد إذا شكيت بالحساس نفسه مو بالضغط.' }),
  P(ECM, 0x1144, 'فولت حساس ضغط المكيف', 'V', b => b[0] * 5 / 255, 'est', { d: 'الفولت الخام من حساس ضغط الفريون.' }),
  P(ECM, 0x13af, 'أمر مروحة التبريد', '%', b => b[0] * 100 / 255, 'est', { d: 'كم يطلب الكمبيوتر من المروحة.' }),
  P(ECM, 0x2020, 'لمبة المكينة من الكمبيوتر (1 = شغالة)', '', b => (b[0] >> 6) & 1, 'est'),
  P(ECM, 0x135f, 'رقم سبب لمبة المكينة (خام)', '', b => b[0], 'est', { d: 'رقم داخلي من الكمبيوتر، معناه غير معروف عندنا.' }),
  P(TCM, 0x1941, 'سرعة عمود دخل القير', 'rpm', b => s16(b) / 4, 'est', { d: 'قارنها بدوران المكينة: الفرق هو انزلاق محوّل العزم.' }),
  // Owner's truck, KDIAG log of 24 Dec 2026. Vacuum and voltage scales: one point each against KDIAG's screen (-49 = -0.26 kPa, 182 = 12.18 V).
  B(0xfe, 1, 0x404e, 'فاكيوم معزز الفرامل', 'kPa', b => s16(b) * 0.0053, 'الشفط داخل معزز الفرامل: المتوقع سالب واضح والمكينة شغالة، ويخف مع ضغطات البريك بعد ما تطفى. المقياس من نقطة وحدة، فالاتجاه أهم من الرقم.', { len: 2 }),
  B(0xfe, 3, 0x402d, 'فولت كمبيوتر الفرامل', 'V', b => b[0] * 0.06692, 'الفولت الواصل لكمبيوتر الفرامل. قارنه بفولت الكمبيوتر الرئيسي. المقياس من نقطة وحدة.', { t: v => v.toFixed(1) }),
  B(0xfd, 1, 0x404c, 'علامات أعطال الفرامل (0 = ولا علامة)', '', b => b[0], 'رقم خام: 1 = ABS، ‏2 = مانع الانزلاق، ‏16 = الثبات، وتنجمع. المعنى أفضل جهد، والأكواد هي الحكم.'),
  B(0xfd, 2, 0x404d, 'تدخّل الفرامل الآن (0 = ما يتدخل)', '', b => b[0], 'رقم خام: 4 = ABS، ‏8 = مانع الانزلاق، ‏32 = الثبات، وتنجمع. المعنى أفضل جهد.'),
  ...[[0xfc, 1, 0x4053, 'خلفي يمين'], [0xfc, 2, 0x4054, 'خلفي يسار'], [0xfb, 1, 0x4051, 'أمامي يسار'], [0xfb, 2, 0x4052, 'أمامي يمين']].map(([pk, at, did, w]) =>
    B(pk, at, did, `حساس سرعة كفر ${w} (خام)`, '', b => b[0], 'المقياس غير معروف: قارن الكفرات ببعضها وأنت ماشي سيدا. إذا كفر واحد بقى صفر أو يقطع والباقي يمشي، افحص حساسه وسلكه.')),
];
const pidOf = p => (p.svc || '22') + hex4(p.did), key = p => `${hex3(p.res)}:${pidOf(p)}`;
const sup = new Map(), fails = new Map(), zeros = new Map(), silent = new Set();
let cursor = 0, pcursor = 0, rot = 0;
// a misfire counter that keeps reading 0 is asked only every 4th round: the time goes to readings that move
const quiet = p => /احتراق ناقص/.test(p.n) && (zeros.get(key(p)) || 0) >= 3 && rot % 4 !== 0;
// the ones that matter most are read on every round; the rest take turns
const PRIORITY = new Set([0x1470, 0x1154, 0x1940, 0x199a, 0x1991, 0x11a6, 0x1141]);
// Readings imported from Lufi INI files (Settings) work on any make; a built-in one with the same address wins.
const imported = () => (settings().lufiPids || []).map(q => ({ m: 'قراءة مستوردة (لوفي)', ...q, f: b => lufiValue(q, b), l: 'est', lufi: true, rg: null }));
export const lufiCount = () => (settings().lufiPids || []).length;
const table = () => { const own = app.vehicle?.group === 'GM' ? GM_PIDS : [], have = new Set(own.map(key)); return [...own, ...imported().filter(p => !have.has(key(p)))]; };
const all = () => { const have = new Set(GM_PIDS.map(key)); return [...GM_PIDS, ...imported().filter(p => !have.has(key(p)))]; };
export const gmPidInfo = k => all().find(p => key(p) === k || pidOf(p) === k);
// position in the list above (the report keeps this order: cylinders 1, 2, 3…)
export const gmOrder = k => { const i = all().findIndex(p => key(p) === k || pidOf(p) === k); return i < 0 ? 999 : i; };
// readings for cylinders the engine does not have are never asked for (a V6 has no cylinder 7)
const cylOk = p => { const n = app.cylinders?.(); return !p.cyl || !n || p.cyl <= n; };
// one live entry, or null when the bytes make no number
const entry = (p, b) => { const v = p.f(b); return Number.isFinite(v) ? { key: key(p), ecu: hex3(p.res), pid: pidOf(p), name: p.n, unit: p.u, value: v, text: p.t ? p.t(v) : Math.abs(v) < 10 ? v.toFixed(2) : v.toFixed(0), gm: true, lufi: p.lufi || undefined, conf: p.l, mod: p.m } : null; };

// $2C says which readings go in a packet (it stays in the computer's working memory only), $AA 01 asks for the packets
// once, and each comes as a raw frame on 543: "<packet> <bytes>". Never $AA 03/04: those keep streaming.
async function readBrakes(elm, brakes) {
  const by = new Map(); for (const p of brakes) by.set(p.pk, [...(by.get(p.pk) || []), p]);
  const drop = ps => ps.forEach(p => sup.set(key(p), false));
  const lost = () => { const n = (fails.get('brakes') || 0) + 1; fails.set('brakes', n); if (n >= 2 && !brakes.some(p => sup.get(key(p)))) { drop(brakes); silent.add(brakes.map(key).join(' ')); } return []; };
  await elm.physical(EBCM.req, EBCM.res);
  for (const [pk, ps] of by) {
    const r = await elm.request('2C' + hex2(pk) + ps.map(p => hex4(p.did)).join(''), 700), m = r.msgs.find(x => parseInt(x.ecu, 16) === EBCM.res);
    if (!m) return r.garbled ? [] : lost();
    if (m.neg) { if (m.nrc === 0x78) return []; drop(ps); by.delete(pk); }
  }
  if (!by.size) return [];
  const cmd = hex2(by.size + 2) + 'AA01' + [...by.keys()].map(hex2).join(''), out = [];
  let any = false;
  for (const line of elm.lines(await rawExchange(elm, EBCM, cmd, { st: '32', timeout: 3000 }), cmd)) {
    const f = canFrame(line, false); if (!f) continue;
    const id = parseInt(f.id, 16), d = f.data; any = true;
    if (id === EBCM.res && d[1] === 0x7f && d[2] === 0xaa && d[3] !== 0x78) { drop(brakes); return []; }
    if (id !== rawId(EBCM)) continue;
    // whole (8 bytes) or cut to its content; any other length lost bytes on the way and its values may have moved
    const ps = by.get(d[0]) || [], need = Math.max(...ps.map(p => p.at + p.len));
    if (d.length !== 8 && d.length !== need) continue;
    for (const p of ps) { sup.set(key(p), true); const e = entry(p, d.slice(p.at, p.at + p.len)); if (e) out.push(e); }
  }
  if (!any) return lost();
  if (out.length) fails.delete('brakes');
  return out;
}

// Reads a few of the readings (rotating), from inside the live poll. Returns live entries.
export async function readGmBatch(max = 3) {
  const elm = app.conn.elm;
  if (!elm?.isCan || elm.is29) return [];
  if (rot++ % 10 === 9 && silent.size) { const [k] = silent; silent.delete(k); for (const x of k.split(' ')) sup.delete(x); } // silence is not a refusal: now and then one of them is asked again
  const open = table().filter(p => sup.get(key(p)) !== false && cylOk(p)), brakes = open.filter(p => p.svc), list = open.filter(p => !p.svc);
  // the brakes take a whole round of their own, one in four
  if (brakes.length && rot % 4 === 2) try { return await readBrakes(elm, brakes); } finally { try { await elm.clearPhysical(); await elm.functional(); } catch {} }
  if (!list.length) return [];
  const pri = list.filter(p => PRIORITY.has(p.did)), rest = list.filter(p => !PRIORITY.has(p.did) && !quiet(p));
  const batch = [];
  if (pri.length) batch.push(pri[pcursor++ % pri.length]);
  while (batch.length < max && rest.length && batch.length < list.length) { const p = rest[cursor++ % rest.length]; if (batch.includes(p)) break; batch.push(p); }
  if (batch.length < max && pri.length > 1) batch.push(pri[pcursor++ % pri.length]);
  batch.sort((a, b) => a.req - b.req); // one switch per computer
  const out = [];
  try {
    for (const p of batch) {
      await elm.physical(p.req, p.res);
      const r = await elm.request('22' + hex4(p.did), 700);
      const m = r.msgs.find(x => parseInt(x.ecu, 16) === p.res);
      if (!m && r.garbled) continue; // damaged on the way: says nothing about the car
      if (!m) { const n = (fails.get(key(p)) || 0) + 1; fails.set(key(p), n); if (n >= 2 && sup.get(key(p)) !== true) { sup.set(key(p), false); silent.add(key(p)); } continue; } // one that answered before stays: a lost answer is the link's
      if (m.neg) { if (m.bytes[2] === 0x78) continue; sup.set(key(p), false); continue; } // 78 = الكمبيوتر يعالج الطلب، مو «غير مدعوم» — لا تكتمه
      if (m.bytes[0] !== 0x62 || ((m.bytes[1] << 8) | m.bytes[2]) !== p.did || m.bytes.length < 4) continue;
      sup.set(key(p), true); fails.delete(key(p)); // نجح: صفّر عدّاد الإخفاق عشان إخفاق قديم ما يكتمه
      const e = entry(p, m.bytes.slice(3));
      if (!e) continue;
      zeros.set(key(p), e.value === 0 ? (zeros.get(key(p)) || 0) + 1 : 0);
      out.push(e);
    }
  } finally {
    try { await elm.clearPhysical(); await elm.functional(); } catch {}
  }
  return out;
}
export const gmSupported = () => table().filter(p => sup.get(key(p)) === true && cylOk(p)).length;
export const gmCoverage = () => table().filter(cylOk).map(p => ({ name: p.n, mod: p.m, state: sup.get(key(p)) ?? null }));
export function resetGm() { sup.clear(); fails.clear(); zeros.clear(); silent.clear(); cursor = 0; rot = 0; }

/* ---------------- identification ---------------- */
const IDS = { 0x90: 'رقم الهيكل VIN', 0x92: 'المورّد', 0x97: 'اسم النظام / نوع المكينة', 0x98: 'رمز الورشة / جهاز البرمجة', 0x99: 'تاريخ البرمجة', 0x9a: 'معرّف بيانات التشخيص', 0xb0: 'عنوان التشخيص', 0xb4: 'رقم التتبع', 0xc1: 'رقم برنامج 1', 0xc2: 'رقم برنامج 2', 0xc3: 'رقم برنامج 3', 0xc4: 'رقم برنامج 4', 0xc5: 'رقم برنامج 5', 0xc6: 'رقم برنامج 6', 0xcb: 'رقم القطعة النهائي (End model)', 0xcc: 'رقم القطعة الأساسي (Base model)' };
const printable = b => b.length >= 3 && b.every(x => x >= 0x20 && x < 0x7f);
export function decodeId(did, b) {
  if (!b.length || b.every(x => x === 0xff) || b.every(x => x === 0)) return ''; // empty / never programmed
  if (did === 0x99 && b.length >= 4) { const h = b.slice(0, 4).map(hex2).join(''); return /^\d{8}$/.test(h) ? `${h.slice(0, 4)}-${h.slice(4, 6)}-${h.slice(6, 8)}` : h; }
  const num = idNumber(did, b); if (num) return num;
  const txt = b.slice(0, b.findLastIndex(x => x !== 0) + 1); // text is padded with zeros
  if (printable(txt)) return String.fromCharCode(...txt).trim();
  return b.map(hex2).join(' ');
}
// The same, as a step inside an operation that already owns the adapter (the full scan).
// A VIN field that is not a valid 17-character VIN (padding, zeros) means the computer was never given one.
const vinOrBlank = v => /^[A-HJ-NPR-Z0-9]{17}$/.test(String(v).trim()) ? String(v).trim() : 'غير مبرمج (القيمة ليست رقم هيكل صالح)';
const STD_ID = [0xf190, 0xf187, 0xf18c, 0xf189, 0xf18b];
// gmlan: run the GM $1A identifiers (GM cars only); standard UDS identifiers fill in whatever they leave empty.
// shortcut: the standard part lives here with the GM part it falls back from; move it to protocol/ when a second maker adds its own.
export async function identify(step = () => {}, alive = () => {}, { gmlan = true, nameOf = () => null } = {}) {
  {
    const elm = app.conn.elm, out = [];
    if (!elm?.isCan || elm.is29) return null;
    // every standard computer that actually answered (7E8–7EF), not only the engine and transmission ones
    const targets = [...app.ecus.values()].filter(e => e.std && /^7E[89A-F]$/i.test(e.ecu)).map(e => { const res = parseInt(e.ecu, 16); return res === ECM.res ? ECM : res === TCM.res ? TCM : { m: e.name || `كمبيوتر 0x${e.ecu}`, req: res - 8, res }; });
    let k = 0;
    try {
      for (const t of targets) {
        const fields = [];
        await elm.physical(t.req, t.res);
        for (const did of gmlan ? Object.keys(IDS).map(Number) : []) {
          alive(); step(++k / (targets.length * 16), `${t.m}: ${IDS[did]}`);
          const r = await requestAgain(elm, '1A' + hex2(did), 800, t.res);
          const m = r.msgs.find(x => parseInt(x.ecu, 16) === t.res);
          if (m && !m.neg && m.bytes[0] === 0x5a && m.bytes[1] === did) { const v = decodeId(did, m.bytes.slice(2)); if (v) fields.push([IDS[did], v]); }
          if (m?.neg && m.nrc === 0x11) break; // this computer does not speak GMLAN identification
        }
        if (!fields.length) for (const did of STD_ID) {
          alive();
          const r = await requestAgain(elm, '22' + hex4(did), 800, t.res);
          const m = r.msgs.find(x => parseInt(x.ecu, 16) === t.res);
          if (m && !m.neg && m.bytes[0] === 0x62) { const b = m.bytes.slice(3); const v = b.every(x => x === 0xff) || b.every(x => !x) ? '' : ascii(b) || b.map(hex2).join(' '); if (v) fields.push([STD_DIDS[did], did === 0xf190 ? vinOrBlank(v) : v]); }
          if (m?.neg && m.nrc === 0x11) break;
        }
        for (const f of fields) if (f[0] === IDS[0x90]) f[1] = vinOrBlank(f[1]);
        // a standard computer known by its OBD number only gets the name its own diagnostic address gives
        const e = app.ecus.get('std:' + hex3(t.res)), nm = gmlan && nameOf({ '1AB0': fields.find(f => f[0] === IDS[0xb0])?.[1] });
        if (nm && e && !e.nameFromEcu && e.conf === 'est') Object.assign(e, { name: nm.name, conf: nm.conf });
        out.push({ ecu: hex3(t.res), name: e?.name || t.m, fields });
      }
    } finally { try { await elm.clearPhysical(); await elm.functional(); } catch {} }
    // what the module scan already read from the other computers
    for (const e of app.ecus.values()) {
      if (!e.ident || e.std) continue;
      const fields = Object.entries(e.ident).filter(([x, v]) => x !== 'noUds' && !/^(FF ?)+$|^(00 ?)+$/i.test(String(v))).map(([x, v]) => [/^1A/.test(x) ? IDS[parseInt(x.slice(2), 16)] || x : { 61840: 'VIN', 61847: 'اسم النظام', 61836: 'الرقم التسلسلي', 61845: 'إصدار البرنامج', 61831: 'رقم القطعة', 61834: 'المورّد' }[x] || x, x === '61840' || x === '1A90' ? vinOrBlank(v) : String(v)]);
      if (fields.length) out.push({ ecu: e.addr || e.key, name: e.name, fields });
    }
    app.idents = out;
    return out;
  }
}
