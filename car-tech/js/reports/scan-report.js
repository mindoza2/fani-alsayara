// Standalone HTML reports (open anywhere, no internet needed).
import { esc, fmtDate, fmtTime, safeImg, noFaultText } from '../common/util.js';
import { describeDtc, withDtcMake } from '../analysis/dtcdb.js';
import { profileFor } from '../makes/index.js';
import { orderOf, AREA } from '../analysis/analyst.js';
import { faultCount, kindOf } from '../analysis/verdict.js';
import { knownReason } from '../vehicle/mods.js';
import { combineReadiness, readinessStats, m6State, M6_LABEL } from '../protocol/obd.js';

const CSS = `body{font-family:"IBM Plex Sans Arabic",Tahoma,sans-serif;background:#0a101a;color:#e6eefb;margin:0;padding:24px;line-height:1.6}
.w{max-width:900px;margin:0 auto}h1{font-size:22px;margin:0}h2{font-size:17px;border-bottom:1px solid #22324d;padding-bottom:6px;margin-top:26px}
.card{background:#111b2c;border:1px solid #22324d;border-radius:14px;padding:14px 16px;margin:10px 0}.mono{font-family:Consolas,monospace;direction:ltr;display:inline-block}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 8px;border-bottom:1px solid #1a263b;text-align:start;vertical-align:top}th{color:#8394ad;font-weight:500}
.ok{color:#33e39b}.bad{color:#ff5468}.warn{color:#ffb547}.dim{color:#8394ad;font-size:13px}.tag{display:inline-block;font-size:11px;border:1px solid #3a4b68;border-radius:6px;padding:0 6px;margin-inline-start:6px}
.demo{background:#2a1d4a;border:1px solid #6b4fc9;border-radius:10px;padding:8px 12px;margin:10px 0}
@media print{body{background:#fff;color:#000}.card{background:#fff;border-color:#ccc}}`;
export const PAST = 'سابق، مو حاصل الحين';
const ecuCodes = e => [...['stored', 'pending', 'perm'].flatMap(k => (e.dtcs?.[k] || []).map(code => ({ code, kind: k }))), ...(e.dtcs?.mfr || [])];
// [colour, words] for all the codes of a scan, and for one computer
export function codesLine(v, dtcs = [], ecus = []) {
  const f = faultCount(v, dtcs), t = f.now.length ? f.text : noFaultText(ecus, f.text);
  return [f.now.length ? 'bad' : f.past.length || t !== f.text ? 'warn' : 'ok', t];
}
export function ecuState(v, e) {
  if (e.status !== 'fault') return { ok: ['ok', 'سليم'], noresp: ['dim', 'لا يرد'], unreach: ['dim', 'خارج الوصول'], partial: ['warn', 'يرد — قراءة محدودة'] }[e.status] || ['', e.status || ''];
  const f = faultCount(v, ecuCodes(e));
  return f.now.length || !(f.past.length + f.known.length) ? ['bad', 'فيه عطل'] : f.past.length ? ['warn', f.past.length > 1 ? 'أكواد سابقة' : 'كود سابق'] : [e.readError ? 'warn' : 'ok', 'أكواد معروفة وطبيعية'];
}
export const m6Lost = (rows, name) => (rows.length ? `<div class="warn">${rows.length} ما انقرأ: ما وصل رد الكمبيوتر وقت الفحص، أعد الفحص<div class="dim">${esc(rows.map(name).join('، '))}</div></div>` : '');
// One analysed fault, the same in the scan report and the session report. Older saved sessions lack the newer fields.
export function analysisCard(it, extra = []) {
  const ev = [...new Set([...(it.evidence || []), ...extra])], tests = it.tests || (it.tree || []).filter(n => n.k !== 'end').map(n => `${n.t}${n.expect ? ` — المتوقع: ${n.expect}` : ''}`), el = it.elec;
  return `<div class="card"><b>${esc(it.title)}</b> <span class="mono dim">${esc(it.codes.join(' '))}</span>${it.safety && !it.known ? ' <span class="tag bad">سلامة</span>' : ''} <span class="tag">تقديري</span>
    ${it.known ? `<div class="ok">معروف وطبيعي في هالسيارة: ${esc(it.known)}</div>` : it.state ? `<div class="${it.now ? 'bad' : 'ok'}">${esc(it.state)}</div>` : ''}
    ${it.causes.length ? `<ol>${it.causes.map((c, i) => `<li><b>${orderOf(i, it.causes.length)}:</b> ${esc(c.t)} <span class="tag">${esc(AREA[c.area]?.[0] || '')}</span>${c.why ? `<div class="dim">${esc(c.why)}</div>` : ''}</li>`).join('')}</ol>` : '<div>ما نعرف سبب هالكود.</div>'}
    ${it.links?.length ? `<div><b>مربوط به:</b>${it.links.map(l => `<div class="dim"><span class="mono">${esc(l.codes.join(' '))}</span> ${esc(l.why)}</div>`).join('')}</div>` : ''}
    ${ev.length ? `<div class="dim" style="margin-top:6px">الأدلة: ${esc(ev.join(' · '))}</div>` : ''}
    ${el?.rows?.length ? `<details open><summary>كهرب هالعطل: وش تقيس وكم المفروض</summary><table><tr><th>النقطة</th><th>المكان</th><th>المفروض</th></tr>${el.rows.map(r => `<tr><td>${esc(r.k)}</td><td>${esc(r.t)}</td><td>${esc(r.want)}</td></tr>`).join('')}</table>${el.note ? `<div class="warn">${esc(el.note)}</div>` : ''}${(el.shares || []).map(x => `<div class="dim">${esc(x)}</div>`).join('')}</details>`
      : it.path?.length ? `<div class="dim">الدائرة: ${esc(it.path.map(p => p.pin && p.pin !== p.label ? `${p.label} = ${p.pin}` : p.label).join(' · '))}</div>` : ''}
    ${tests.length ? `<details><summary>خطوات الفحص على السيارة (${tests.length})</summary><ol class="dim">${tests.map(x => `<li>${esc(x)}</li>`).join('')}</ol></details>` : ''}</div>`;
}
const CONF = { sure: 'موثوق', best: 'أفضل جهد', est: 'تقديري' };
const head = (title, demo) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="w">
<h1>${esc(title)}</h1><div class="dim">أُنشئ بواسطة «فني السيارة» — ${fmtDate(Date.now())}</div>${demo ? '<div class="demo">⚠ هذا التقرير من الوضع التجريبي ببيانات نموذجية وليس من سيارة حقيقية.</div>' : ''}`;
const vehicle = v => `<div class="card"><b>${esc([v?.make, v?.model, v?.year].filter(Boolean).join(' ') || 'سيارة غير محددة')}</b>${v?.vin ? ` — VIN <span class="mono">${esc(v.vin)}</span>` : ''}${v?.engine ? ` — ${esc(v.engine)}` : ''}</div>`;

export const scanReportHtml = (s, diag = []) => withDtcMake(profileFor(s.vehicle || {}).codes, () => buildScanReport(s, diag));
// The codes cell of the saved-scans list.
export function historyCodes(s) {
  const [c, t] = codesLine(s.vehicle, s.dtcs, s.ecus), codes = [...new Set((s.dtcs || []).map(d => d.code))];
  return `<span class="badge ${c === 'bad' ? 'err' : c}">${esc(t)}</span>${codes.length ? ` <span class="small mono">${esc(codes.slice(0, 6).join(' '))}</span>` : ''}`;
}
// Two saved scans side by side (a: the older). A code is new or gone only when its computer was read in both.
export function compareScans(a, b) {
  const codes = s => [...new Set((s.dtcs || []).map(d => d.code))], A = codes(a), B = codes(b);
  const read = (s, key) => { const e = (s.ecus || []).find(x => x.key === key); return !!e && !e.readError && !['partial', 'noresp', 'unreach'].includes(e.status); };
  // code of scan s: was every computer that gave it also read in the other scan?
  const checked = (code, s, other) => { const from = (s.ecus || []).filter(e => ecuCodes(e).some(d => d.code === code)); return from.length > 0 && from.every(e => read(other, e.key)); };
  const split = (list, s, other) => [list.filter(c => checked(c, s, other)), list.filter(c => !checked(c, s, other))];
  const [nw, nwUnread] = split(B.filter(x => !A.includes(x)), b, a), [gone, goneUnread] = split(A.filter(x => !B.includes(x)), a, b);
  const va = a.vehicle || {}, vb = b.vehicle || {}, differ = k => va[k] && vb[k] && va[k] !== vb[k];
  return { nw, nwUnread, gone, goneUnread, same: B.filter(x => A.includes(x)), other: !!(va.vin && vb.vin ? va.vin !== vb.vin : differ('make') || differ('year')) };
}
export function compareHtml(a, b) {
  const x = compareScans(a, b), list = (l, cls) => l.length ? l.map(c => `<span class="badge ${cls} mono">${esc(c)}</span>`).join(' ') : '—';
  // all emission computers together, same rule as everywhere else in the app
  const rdy = s => { const st = readinessStats(combineReadiness((s.readiness || []).map(r => [r.ecu, r]))); return st ? `${st.ready}/${st.total}` : '—'; };
  const volt = s => typeof s.voltage === 'number' ? s.voltage.toFixed(2) : '—';
  return `<div class="small" style="margin-top:10px">${fmtDate(a.t)} ← ${fmtDate(b.t)}</div>${x.other ? '<div class="warn" style="margin-top:8px">الفحصين من سيارتين مختلفتين: الفرق بينهم ما يعني إن شي تصلّح أو خرب.</div>' : ''}<dl class="kv" style="margin-top:8px">
        <dt>أعطال جديدة</dt><dd>${list(x.nw, 'err')}</dd>
        ${x.nwUnread.length ? `<dt>ظهرت، وكمبيوترها ما انقرا بالفحص الأول</dt><dd>${list(x.nwUnread, 'warn')}</dd>` : ''}
        <dt>أعطال اختفت</dt><dd>${list(x.gone, 'ok')}</dd>
        ${x.goneUnread.length ? `<dt>ما ندري عنها: كمبيوترها ما انقرا بالفحص الثاني</dt><dd>${list(x.goneUnread, 'warn')}</dd>` : ''}
        <dt>مستمرة</dt><dd>${list(x.same, 'warn')}</dd>
        <dt>الجاهزية</dt><dd>${rdy(a)} ← ${rdy(b)}</dd><dt>فولت البطارية</dt><dd class="num">${volt(a)} ← ${volt(b)}</dd></dl>`;
}
function buildScanReport(s, diag) {
  const K = { stored: 'مخزّن', pending: 'معلّق', perm: 'دائم', history: PAST }, [sumC, sumT] = codesLine(s.vehicle, s.dtcs, s.ecus);
  let h = head('تقرير فحص السيارة', s.demo) + vehicle(s.vehicle);
  h += `<div class="card">تاريخ الفحص: ${fmtDate(s.t)} · البروتوكول: ${esc(s.protocol || '—')} · فولت البطارية: ${s.voltage ? s.voltage.toFixed(2) + 'V' : '—'}</div>`;
  h += `<h2>ملخّص</h2><div class="card">الأعطال: <b class="${sumC}">${esc(sumT)}</b> · الكمبيوترات التي ترد: ${(s.ecus || []).filter(e => !['noresp', 'unreach'].includes(e.status)).length}</div>`;
  h += '<h2>الكمبيوترات والأعطال</h2>';
  for (const e of s.ecus || []) {
    const mfr = e.dtcs?.mfr || [], codes = ecuCodes(e).map(d => ({ c: d.code, k: kindOf(d), mfr: mfr.includes(d) }));
    const [stC, stT] = ecuState(s.vehicle, e), st = `<span class="${stC}">${esc(stT)}</span>`;
    h += `<div class="card"><b>${esc(e.name)}</b> <span class="mono dim">${esc(e.addr || '')}</span> — ${st} <span class="tag">${CONF[e.conf] || ''}</span>`;
    if (codes.length) h += `<table><tr><th>الكود</th><th>الحالة</th><th>الشرح</th></tr>${codes.map(x => { const d = describeDtc(x.c); return `<tr><td class="mono">${esc(x.c)}</td><td>${K[x.k] || esc(x.k)}${x.mfr ? ' (المصنّع)' : ''}${knownReason(s.vehicle, x.c) ? '<div class="ok">معروف وطبيعي</div>' : ''}</td><td>${esc(d.text)} <span class="tag">${CONF[d.conf]}</span></td></tr>`; }).join('')}</table>`;
    if (e.note) h += `<div class="dim">${esc(e.note)}</div>`;
    if (e.readError) h += `<div class="warn">${esc(e.readError)}</div>`;
    h += '</div>';
  }
  const ecuName = ecu => (s.ecus || []).find(e => e.key === 'std:' + ecu)?.name || ecu;
  const rdList = (s.readiness || []).filter(r => r && Array.isArray(r.mons));
  if (rdList.length) {
    // the car's status = all emission computers together (MIL on if any; complete only if all complete)
    const all = combineReadiness(rdList.map(r => [r.ecu, r])), st = readinessStats(all);
    h += '<h2>الجاهزية</h2>';
    h += `<div class="card"><b>السيارة ككل</b> — لمبة المكينة: ${all.mil ? '<span class="bad">مضاءة</span>' : '<span class="ok">مطفأة</span>'} · الأنظمة المكتملة: ${st.ready}/${st.total}${st.notReady.length ? ` · غير جاهز: ${st.notReady.map(m => esc(m.name)).join('، ')}` : ''}</div>`;
    for (const r of rdList) h += `<div class="card"><b>${esc(ecuName(r.ecu))}</b> — لمبة المكينة: ${r.mil ? '<span class="bad">مضاءة</span>' : '<span class="ok">مطفأة</span>'}<table>${r.mons.map(m => `<tr><td>${esc(m.name)}</td><td>${!m.sup ? '<span class="dim">غير مدعوم</span>' : m.ready ? '<span class="ok">جاهز</span>' : '<span class="warn">غير جاهز</span>'}</td></tr>`).join('')}</table></div>`;
  }
  if (s.freeze?.some(f => f.items?.length)) {
    h += '<h2>لقطة اللحظة</h2>';
    for (const f of s.freeze.filter(f => f.items?.length)) h += `<div class="card"><b>${esc(ecuName(f.ecu))}</b> — الكود المسبّب: ${f.dtc ? `<span class="mono">${esc(f.dtc)}</span>` : '<span class="dim">غير معروف (الكمبيوتر لم يذكره)</span>'}<table>${f.items.map(i => `<tr><td>${esc(i.name)}</td><td class="mono">${esc(i.text)} ${esc(i.unit || '')}</td></tr>`).join('')}</table></div>`;
  }
  // the computer's own self-test results: failed tests, catalyst tests and misfire counters
  const fmt = v => (v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));
  const m6 = (s.mode06 || []).flatMap(m => (m.rows || []).map(r => ({ ...r, ecu: m.ecu })));
  const lost = m6.filter(r => r.noAnswer);
  const m6show = m6.filter(r => !r.noAnswer && (m6State(r) === 'fail' || (r.mid >= 0x21 && r.mid <= 0x24) || (r.mid >= 0xa2 && r.mid <= 0xad && r.value > 0)));
  if (m6show.length || lost.length) h += `<h2>نتائج الاختبارات الذاتية (Mode 6)</h2>${lost.length ? `<div class="card">${m6Lost(lost, r => r.midName)}</div>` : ''}`;
  if (m6show.length) {
    h += '<div class="card"><table><tr><th>الاختبار</th><th>القيمة</th><th>الحدود</th><th>النتيجة</th></tr>';
    h += m6show.map(r => `<tr><td>${esc(r.midName)} <span class="dim">${esc(r.tidName)}${s.ecus?.some(e => e.key === 'std:' + r.ecu) && m6.some(x => x.ecu !== r.ecu) ? ' · ' + esc(ecuName(r.ecu)) : ''}</span></td><td class="mono">${fmt(r.value)} ${esc(r.unit || '')}</td><td class="mono dim">${fmt(r.min)} – ${fmt(r.max)}</td><td><span class="${M6_LABEL[m6State(r)][0]}">${M6_LABEL[m6State(r)][1]}</span></td></tr>`).join('');
    h += '</table><div class="dim">تُعرض هنا الاختبارات الراسبة واختبارات الحفاز وعدّادات الاحتراق الناقص فقط. القيمة كما يحسبها الكمبيوتر — كلما اقتربت من الحد كان الهامش أضيق.</div></div>';
  }
  const real = diag.filter(d => !d.known);
  if (real.length) {
    h += '<h2>تحليل الأعطال</h2>';
    for (const d of real.slice(0, 5)) h += analysisCard(d);
  }
  const photos = (s.photos || []).filter(p => safeImg(p.data));
  if (photos.length) h += '<h2>صور موثّقة</h2>' + photos.map(p => `<div class="card"><img src="${safeImg(p.data)}" style="max-width:100%;border-radius:10px"><div>${esc(p.note || '')}</div></div>`).join('');
  h += `<p class="dim">حالات الأكواد: «مخزّن» = عطل مؤكد تأكّد وتخزّن في الذاكرة (قد لا يكون فاشلًا هذه اللحظة) · «معلّق» = ظهر مرة وينتظر التأكيد · «دائم» = تأكّد سابقًا ولا يُمسح بالجهاز؛ يزول وحده بعد أن يعيد الكمبيوتر اختباره وينجح · «سابق» = محفوظ في الذاكرة من قبل، مو حاصل الحين.</p>`;
  h += `<p class="dim">مستويات الثقة: «موثوق» = قراءة حية أو معيار OBD، «أفضل جهد» = مكتبة مرجعية/بروتوكول المصنّع، «تقديري» = ترجيح ذكي يحتاج تأكيد. مسح الأعطال لا يصلحها.</p></div></body></html>`;
  return h;
}
export function tripReportHtml(t) {
  let h = head('تقرير ' + (t.name || 'المشوار'), t.demo) + vehicle(t.vehicle);
  if (t.partial) h += '<div class="demo">⚠ تسجيل غير مكتمل: حُفظ تلقائيًا قبل الإنهاء (قفل الشاشة أو إغلاق الصفحة أو انقطاع الاتصال). المعروض هو ما سُجّل حتى تلك اللحظة.</div>';
  h += `<div class="card">التاريخ: ${fmtDate(t.t)} · المدة: ${fmtTime(t.dur || 0)} · عدد العينات: ${t.samples?.length || 0}${t.raw?.rows ? ` · قراءات كاملة في ملف CSV: ${t.raw.rows.length}` : ''}</div>`;
  if (t.verdict) h += `<h2>النتيجة</h2><div class="card"><b class="${t.verdict.ok ? 'ok' : 'warn'}">${t.verdict.ok ? 'سليم' : 'يحتاج انتباه'}</b><ul>${t.verdict.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul><div class="dim">مبنية على القراءات المسجّلة (أفضل جهد)</div></div>`;
  h += `<h2>الخط الزمني</h2><div class="card"><table>${(t.events || []).map(e => `<tr><td class="mono">${fmtTime(e.t - t.t)}</td><td class="${e.kind === 'bad' ? 'bad' : e.kind === 'warn' ? 'warn' : ''}">${esc(e.text)}</td></tr>`).join('')}</table></div>`;
  const sm = t.samples || [];
  if (sm.length > 2) {
    const series = [['rpm', 'الدوران', '#3de0ff'], ['volt', 'الفولت', '#ffb547'], ['ltft1', 'خلطة طويلة ب1', '#a57bff']].filter(([k]) => sm.some(s => s[k] != null));
    h += '<h2>الرسوم</h2>';
    for (const [k, n, col] of series) {
      const v = sm.map(s => s[k]).filter(x => x != null); const mn = Math.min(...v), mx = Math.max(...v), sp = mx - mn || 1;
      const pts = sm.filter(s => s[k] != null).map((s, i, a) => `${(i / (a.length - 1) * 860).toFixed(1)},${(150 - (s[k] - mn) / sp * 140).toFixed(1)}`).join(' ');
      h += `<div class="card"><div>${n} <span class="dim">(${mn.toFixed(1)} – ${mx.toFixed(1)})</span></div><svg viewBox="0 0 860 155" style="width:100%"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2"/></svg></div>`;
    }
  }
  return h + '</div></body></html>';
}
