// Shell: navigation, responsive layout, status bar, router, voice control.
import { $, $$, esc, bus, toast, h, modal, shareFile } from '../common/util.js';
import { app, loadLibrary, fullScan, connectDemo, requireConn } from '../scan/core.js';
import { settings, store } from '../common/store.js';
import { go, speak } from './nav.js';
import { chargeRange } from '../protocol/obd.js';
import * as V1 from './views-core.js';
import * as V2 from './views-live.js';
import * as V3 from './views-tools.js';
import * as V4 from './views-wiring.js';
import * as V5 from './views-analyst.js';
import { faultCount } from '../analysis/verdict.js';
import { initSession, session } from '../live/session.js';
import { initCast } from '../live/cast.js';
import { sessionReportHtml, openReport } from '../reports/session-report.js';
// registered before anything touches storage, so the first failure is never missed
addEventListener('car-tech-storefail', () => toast('المتصفح ما سمح بالتخزين الدائم — الجلسات والفحوصات تنحفظ لين تسكّر الصفحة بس', 'warn'), { once: true });

// Line icons (inline SVG, one stroke style) instead of emoji and text symbols that every phone draws differently.
const I = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  dash: I('<path d="M4 13a8 8 0 0 1 16 0"/><path d="M12 13l4-4"/><path d="M4 17h16"/>'),
  connect: I('<path d="M7 7l10 10-5 5V2l5 5-10 10"/>'),
  map: I('<circle cx="5" cy="12" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 12h6l4-5M13 12l4 5"/>'),
  scan: I('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  codes: I('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.5"/>'),
  ready: I('<path d="M5 12l4 4 10-10"/>'),
  live: I('<path d="M3 12h4l3-7 4 14 3-7h4"/>'),
  trip: I('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M10 2h4"/>'),
  sensors: I('<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>'),
  diag: I('<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>'),
  wiring: I('<path d="M4 6h6v12h10M4 18h3M17 6h3"/><circle cx="10" cy="6" r="1.5"/><circle cx="17" cy="6" r="1.5"/>'),
  twin: I('<path d="M3 17l5-5 4 3 8-8"/><path d="M15 7h5v5"/>'),
  ai: I('<path d="M4 5h16v11H9l-5 4z"/>'),
  services: I('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>'),
  reports: I('<path d="M6 2h9l4 4v16H6z"/><path d="M9 11h7M9 15h7M9 19h4"/>'),
  settings: I('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  more: I('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
};
// Five groups, in the order a mechanic works: home, read the faults, watch it live, work out why, the rest.
export const ROUTES = [
  { id: 'dash', ic: ICON.dash, t: 'لوحة القيادة', g: 'الرئيسية', v: V1.dashboard },
  { id: 'connect', ic: ICON.connect, t: 'الاتصال والقطعة', g: 'الرئيسية', v: V1.connectView },
  { id: 'scan', ic: ICON.scan, t: 'الفحص الشامل', g: 'الفحص والأعطال', v: V1.scanView },
  { id: 'codes', ic: ICON.codes, t: 'الأعطال وأوضاع OBD', g: 'الفحص والأعطال', v: V1.codesView },
  { id: 'ready', ic: ICON.ready, t: 'الجاهزية', g: 'الفحص والأعطال', v: V1.readyView },
  { id: 'map', ic: ICON.map, t: 'خريطة الشبكة', g: 'الفحص والأعطال', v: V1.mapView },
  { id: 'live', ic: ICON.live, t: 'البيانات الحية', g: 'القراءات الحية', v: V2.liveView },
  { id: 'trip', ic: ICON.trip, t: 'مسجّل المشوار', g: 'القراءات الحية', v: V2.tripView },
  { id: 'sensors', ic: ICON.sensors, t: 'حساسات الجوال', g: 'القراءات الحية', v: V2.sensorsView },
  { id: 'diag', ic: ICON.diag, t: 'محلّل الأعطال', g: 'التحليل', v: V5.diagView },
  { id: 'wiring', ic: ICON.wiring, t: 'المخططات الكهربائية', g: 'التحليل', v: V4.wiringView },
  { id: 'twin', ic: ICON.twin, t: 'المتابعة التنبّؤية', g: 'التحليل', v: V2.twinView },
  { id: 'ai', ic: ICON.ai, t: 'اسأل الفني', g: 'التحليل', v: V3.aiView },
  { id: 'services', ic: ICON.services, t: 'الخدمات والتحكّم', g: 'المزيد', v: V3.servicesView },
  { id: 'reports', ic: ICON.reports, t: 'التقارير والسجل', g: 'المزيد', v: V3.reportsView },
  { id: 'settings', ic: ICON.settings, t: 'الإعدادات', g: 'المزيد', v: V3.settingsView },
];
const castText = k => 'بث مباشر · ' + (!k.up ? 'جارٍ الاتصال' : k.listening ? 'كمبيوترك يستقبل' : 'ننتظر كمبيوترك');
const BOTTOM = ['dash', 'scan', 'live', 'diag'];
let cleanup = null, current = null, routeSeq = 0;

function buildNav() {
  const nav = $('#nav'); let g = '';
  nav.innerHTML = ROUTES.map(r => { const head = r.g !== g ? `<div class="nav-group">${(g = r.g)}</div>` : ''; return `${head}<a href="#/${r.id}" data-r="${r.id}"><span class="ic">${r.ic}</span><span>${r.t}</span><span class="badge err hidden" data-badge="${r.id}"></span></a>`; }).join('');
  const SHORT = { dash: 'الرئيسية', scan: 'الفحص', live: 'الحية', diag: 'التحليل' };
  $('#bottombar').innerHTML = BOTTOM.map(id => `<a href="#/${id}" data-r="${id}"><span class="ic">${ROUTES.find(x => x.id === id).ic}</span>${SHORT[id]}</a>`).join('') + `<a href="#" id="moreBtn"><span class="ic">${ICON.more}</span>المزيد</a>`;
  $('#moreSheet').innerHTML = `<div class="sheet-grid">${ROUTES.map(r => `<a href="#/${r.id}"><span class="ic">${r.ic}</span>${r.t}</a>`).join('')}</div>`;
  const openSheet = e => { e.preventDefault(); $('#moreSheet').classList.remove('hidden'); $('#sheetBackdrop').classList.remove('hidden'); };
  $('#moreBtn').onclick = openSheet; $('#menuBtn').onclick = openSheet;
  const closeSheet = () => { $('#moreSheet').classList.add('hidden'); $('#sheetBackdrop').classList.add('hidden'); };
  addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  $('#sheetBackdrop').onclick = closeSheet; $('#moreSheet').addEventListener('click', e => { if (e.target.closest('a')) closeSheet(); });
  $('#sidebarFoot').innerHTML = `التخزين محلي على هذا الجهاز فقط.<br>كل معلومة تحمل مستوى ثقة: <span class="conf c-sure">موثوق</span> <span class="conf c-best">أفضل جهد</span> <span class="conf c-est">تقديري</span>`;
}
async function route() {
  const my = ++routeSeq;
  const id = (location.hash.match(/^#\/([\w-]+)/) || [])[1] || 'dash';
  const r = ROUTES.find(x => x.id === id) || ROUTES[0];
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  current = r.id;
  $$('[data-r]').forEach(a => a.classList.toggle('active', a.dataset.r === r.id));
  $('#pageTitle').textContent = r.t;
  document.title = r.t + ' — فني السيارة';
  const host = $('#content'); host.innerHTML = ''; host.scrollTop = 0; window.scrollTo(0, 0);
  // every visit renders into its own container: work that finishes after the person has moved on
  // (a scan, a reply from Claude, a timer) lands in a detached element, never over the new page
  const c = document.createElement('div'); c.className = 'view'; host.appendChild(c);
  let fn = null;
  try { fn = (await r.v(c)) || null; } catch (e) { console.error(e); c.innerHTML = `<div class="danger">حدث خطأ في عرض الصفحة: ${esc(e.message)}</div>`; }
  if (my !== routeSeq) { if (typeof fn === 'function') try { fn(); } catch (e) { console.error(e); } return; } // left while it was loading
  cleanup = typeof fn === 'function' ? fn : null;
}
export function rerender() { route(); }

function statusBar() {
  const chip = $('#connChip'), dot = chip.querySelector('.dot'), txt = $('#connText');
  const upd = ({ state, msg } = { state: app.conn.state }) => {
    dot.className = 'dot ' + ({ on: 'on', connecting: 'busy', reconnecting: 'busy', adapter: 'busy', err: 'err' }[state] || '');
    txt.textContent = { on: app.demo ? 'متصل (تجريبي)' : 'متصل', connecting: 'جارٍ الاتصال…', reconnecting: 'إعادة اتصال…', adapter: 'القطعة فقط', err: 'خطأ اتصال', off: 'غير متصل' }[state] || state;
    chip.title = msg || '';
  };
  bus.on('conn', upd); upd();
  chip.onclick = () => go('connect');
  const vEl = $('#voltVal'), vDot = $('#voltChip .dot');
  bus.on('volt', v => {
    vEl.textContent = v == null ? '--.-' : v.toFixed(1);
    const running = app.running(), cr = chargeRange(app.vehicle, app.conn.voltSrc === 'ecm' ? '7E8' : null); // GM RVC lowers charging on purpose
    vDot.className = 'dot ' + (v == null ? '' : running ? (v >= cr.ok[0] && v <= cr.ok[1] ? 'on' : v >= cr.warn[0] && v <= cr.warn[1] ? 'busy' : 'err') : v >= 12.3 ? 'on' : v >= 11.9 ? 'busy' : 'err');
  });
  bus.on('voltsrc', d => { if (d.frozen) toast(`القطعة تعطي فولت ثابت (${d.adapter.toFixed(1)}V) ما يتغير، بينما كمبيوتر المكينة يقرا بين ${d.ecmMin.toFixed(2)} و ${d.ecmMax.toFixed(2)}V — صار الفولت من كمبيوتر المكينة`, 'warn'); });
  bus.on('demo', d => $('#demoFlag').classList.toggle('hidden', !d));
  const badges = () => {
    const n = faultCount(app.vehicle, app.allDtcs()).now.length;
    $$('[data-badge="codes"],[data-badge="scan"]').forEach(b => { b.textContent = n; b.classList.toggle('hidden', !n); });
  };
  bus.on('data', badges);
  // the operation that owns the adapter (scan, module scan, clearing…) is visible on every page
  const bb = $('#busyBar');
  const busy = () => {
    const b = app.busy; bb.classList.toggle('hidden', !b);
    if (!b) return;
    bb.querySelector('i').style.width = Math.round((b.p || 0) * 100) + '%';
    bb.querySelector('span').textContent = `${b.label}${b.p ? ' — ' + Math.round(b.p * 100) + '%' : ''}${b.t ? ' · ' + b.t : ''}`;
  };
  bus.on('scan', busy); bus.on('progress', busy);
  // never broadcast without a visible sign
  bus.on('cast', k => { const b = $('#castBar'); b.classList.toggle('hidden', !k.on); b.classList.toggle('ok', k.up && k.listening); b.textContent = castText(k); });
  // automatic session recording: a chip while it records, the report as soon as it ends
  const chip2 = document.createElement('button');
  chip2.className = 'stat-chip rec-chip hidden'; chip2.id = 'recChip'; chip2.title = 'تسجيل الجلسة — يطلع التقرير لما تفصل القطعة';
  chip2.innerHTML = '<span class="dot err"></span><span>تسجيل</span><span class="num" id="recTime">00:00</span>';
  $('#connChip').before(chip2);
  chip2.onclick = () => go('reports');
  const clock = ms => { const s = Math.floor(ms / 1000); return `${s >= 3600 ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  bus.on('session', async ({ state, id, recovered }) => {
    const r0 = session.rec;
    chip2.classList.toggle('hidden', !r0);
    if (r0) $('#recTime').textContent = clock(Date.now() - r0.t);
    if (state !== 'done') return;
    const r = await store.get('sessions', id).catch(() => null);
    if (!r) return;
    const html = sessionReportHtml(r);
    const name = `car-session-${new Date(r.t).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.html`;
    const nCodes = Object.keys(r.codes || {}).length, nVals = (r.stats?.series || []).length;
    const pick = await modal(recovered ? 'تقرير الجلسة السابقة جاهز' : 'تقرير الجلسة جاهز',
      `<p>سجّلت ${clock((r.tEnd || r.t) - r.t)} من أول فحص لين ${esc(r.endedBy || 'النهاية')}: ${nVals} قيمة حية، ${nCodes} كود، ${(r.events || []).length} حدث${r.stats?.dist ? `، ${r.stats.dist.toFixed(1)} km` : ''}.</p><p class="small dim">التقرير محفوظ في «التقارير والسجل».</p>`,
      [{ label: 'اعرض التقرير', value: 'view', cls: 'primary' }, { label: 'مشاركة / حفظ', value: 'share' }, { label: 'لاحقًا', value: null }]);
    if (pick === 'view') openReport(html, () => shareFile(name, html));
    else if (pick === 'share') shareFile(name, html);
  });
}

/* ---------------- voice control (Arabic) ---------------- */
const COMMANDS = [
  { re: /(فحص شامل|افحص|ابدا الفحص|ابدأ الفحص)/, run: async () => { go('scan'); if (!requireConn()) return; speak('بدأت الفحص الشامل'); const r = await fullScan({}); speak(`انتهى الفحص. ${V1.scanSummary(app.vehicle, r.ecus, r.dtcs).say}`); } },
  { re: /(اقرا|اقرأ|اعطال|أعطال|اكواد|أكواد)/, run: () => { go('codes'); const d = app.allDtcs(), s = V1.scanSummary(app.vehicle, [...app.ecus.values()], d); speak(!d.length && !app.lastScan ? 'لم يتم الفحص بعد' : s.now.length ? `الأعطال: ${s.now.map(x => x.split('').join(' ')).join('، ')}. ${s.say}` : s.say); } },
  { re: /(بيانات حي|الحيه|الحية|عدادات|عدّادات)/, run: () => go('live') },
  { re: /(جاهزي)/, run: () => { go('ready'); const s = app.readinessSummary(); speak(s || 'لم تقرأ الجاهزية بعد'); } },
  { re: /(فولت|بطاري)/, run: () => speak(app.conn.voltage ? `فولت البطارية ${app.conn.voltage.toFixed(1)}` : 'الفولت غير متاح، القطعة غير متصلة') },
  { re: /(خريط|شبكه|شبكة)/, run: () => go('map') },
  { re: /(تشخيص|السبب)/, run: () => go('diag') },
  { re: /(تجريبي|عرض)/, run: async () => { await connectDemo(); go('dash'); speak('شغّلت الوضع التجريبي'); } },
  { re: /(اتصل|وصل)/, run: () => go('connect') },
  { re: /(اسال|اسأل|الفني)/, run: () => go('ai') },
  { re: /(امسح|مسح)/, run: () => { go('scan'); speak('للمسح اضغط زر المسح وأكّد بيدك، لأسباب السلامة لا أمسح بالأمر الصوتي فقط'); } },
  { re: /(تقرير|سجل)/, run: () => go('reports') },
];
function voice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return; // no button when unsupported (honesty)
  const btn = $('#voiceBtn'); btn.classList.remove('hidden');
  let rec = null;
  btn.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = settings().voiceLang || 'ar-SA'; rec.interimResults = false; rec.maxAlternatives = 3;
    btn.classList.add('listening');
    rec.onresult = e => {
      const alts = [...e.results[0]].map(a => a.transcript.trim());
      const said = alts[0];
      const cmd = COMMANDS.find(c => alts.some(a => c.re.test(a)));
      if (cmd) { toast('🎙 ' + said, 'ok'); cmd.run().catch?.(err => toast(err.message, 'err')); }
      else { toast(`🎙 «${said}» — لم أفهم الأمر. جرّب: افحص، الأعطال، البيانات الحية، الجاهزية، الفولت`, 'warn'); speak('لم أفهم الأمر'); }
    };
    rec.onerror = e => toast('التعرّف الصوتي: ' + (e.error === 'not-allowed' ? 'لم يُسمح باستخدام المايك' : e.error), 'warn');
    rec.onend = () => { btn.classList.remove('listening'); rec = null; };
    rec.start();
  };
}

async function boot() {
  buildNav(); statusBar(); voice(); initSession(); initCast();
  try { await loadLibrary(); } catch (e) { console.warn('library', e); }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('car-tech-sw.js').catch(() => {});
  window.addEventListener('online', () => bus.emit('net')); window.addEventListener('offline', () => bus.emit('net'));
}
export const currentRoute = () => current;
boot();
