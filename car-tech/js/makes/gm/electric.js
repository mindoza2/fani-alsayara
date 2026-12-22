// The electricity of a fault on these trucks, from the battery to the ground: relay → fuse → wire → part → ground,
// what each point must read, and what else hangs on the same fuse or ground. Fuses, relays, grounds and pins: the
// 2012 GM upfitter manual and the 2012 system diagrams (same sources as wiring.js).
import { FUSES, RELAYS, GROUNDS, MODULES } from './wiring.js';

const V = { feed: 'نفس فولت البطارية والقطعة شغالة (الفرق أقل من 0.5 فولت)', gnd: 'فرق أقل من 0.1 فولت عن سالب البطارية والقطعة شغالة', ref: 'بين 4.8 و5.2 فولت والسويتش ON', cmd: 'قريب من الصفر لما الكمبيوتر يأمر، وفولت البطارية لما يوقف' };
const ref5 = sig => ({ ref: true, wires: [[sig, 'بين 0.2 و4.8 فولت ويتحرك مع القراءة']] });
// Circuits the drawings do not cover, or cover for another part. First match wins.
const OWN = [
  [/^P04(46|49)$/, { fuses: ['14'], wires: [['أمر صمام التهوية · WHT 1310 · ECM X1-61', V.cmd]] }],
  [/^P04(43|58|59|96)$/, { fuses: ['4'], wires: [['أمر صمام التنقية · DK GRN/WHT 428 · ECM X2-8', V.cmd]] }],
  [/^P045[0-4]$/, ref5('إشارة ضغط الخزان · DK GRN 890 · ECM X1-24')],
  [/^P04(40|42|55|56|57)$/, { fuses: ['4', '14'], wires: [['أمر صمام التنقية · DK GRN/WHT 428 · ECM X2-8', V.cmd], ['أمر صمام التهوية · WHT 1310 · ECM X1-61', V.cmd]] }],
  [/^P046[0-4]$|^P206[6-8]$/, { wires: [['إشارة عوامة البنزين · PPL 1589 · ECM X1-16', 'يتغير مع مستوى البنزين']] }],
  [/^P052[0-4]$/, ref5('إشارة ضغط الزيت · TAN/WHT 331 · ECM X2-50')],
  [/^P212[0-3]$/, ref5('دعسة البنزين 1 · DK BLU 1161 · ECM X1-29')], [/^P212[5-8]$/, ref5('دعسة البنزين 2 · LT BLU 1162 · ECM X1-32')],
  [/^P2138$/, { ref: true, wires: [['دعسة البنزين 1 · DK BLU 1161 · ECM X1-29', 'يرتفع مع الدعس'], ['دعسة البنزين 2 · LT BLU 1162 · ECM X1-32', 'يرتفع مع الدعس ونسبته من الأول ثابتة']] }],
  [/^P057[CD]$/, { wires: [['تغذية حساس الفرامل · WHT 5359 · ECM X1-54', V.ref], ['إشارة حساس الفرامل · YEL 5361 · ECM X1-26', 'يتغير مع الدعس']] }],
  [/^P048[01]$/, { fuses: ['57', '60'], relays: ['FAN LO', 'FAN HI', 'FAN CNTRL'], grounds: ['G100'], wires: [['أمر المروحة الواطي · DK GRN 335 · ECM X1-58', V.cmd], ['أمر المروحة العالي · DK BLU/WHT 473 · ECM X1-17', V.cmd]] }],
  [/^P06(8[5-9]|90)$|^P1682$/, { fuses: ['5', '12', '56'], relays: ['PWR/TRN'], grounds: ['G102'], wires: [['أمر الريليه الرئيسي · YEL 5991 · ECM X1-59', V.cmd], ['التغذية بعد الريليه · PNK/BLK 1339 · ECM X1-47', V.feed]] }],
  [/^P0(53[0-4])$/, ref5('إشارة ضغط الفريون · ORN/BLK 380 · ECM X1-12')],
  [/^P2771$/, { fuses: ['67', '43'], mod: 'TCCM' }],
  [/^P34/, { fuses: ['4'], wires: [['أوامر صمامات إيقاف السلندرات · DK BLU 5491، LT GRN/BLK 5492، GRY 5493، ORN 5494 · ECM X2-10، X2-14، X2-9، X2-11', V.cmd]] }],
];
// Faults that are not about one circuit still have circuits behind them.
const BEHIND = { lean: ['maf', 'fuelpump', 'injector'], fuelpump: ['fuelpump'], coil: ['coil', 'injector'], canbus: ['canbus'] };
const fuseOf = n => FUSES.find(f => f.n === n), gndOf = g => GROUNDS.find(x => x.g === g);
const relayOf = n => RELAYS.find(r => new RegExp(`(^|[^\\d])${n}([^\\d]|$)`).test(r.feeds) && /فيوز/.test(r.feeds));
// "1: X2-20 · 2: X2-37" → only the part about this cylinder or this oxygen sensor
const only = (pin, key) => {
  if (!key) return pin;
  const head = pin.split(' · ').filter(x => !/^(B\dS\d|\d): /.test(x) && !/^(KS\d)/.test(x)), hit = pin.split(' · ').find(x => x.startsWith(key + ': '));
  return hit ? [...head, hit].join(' · ') : pin;
};
// codes → { rows: [{k, t, want}], shares: [text] }. sheet(id) draws a circuit; cyl and o2 ("B1S1") narrow it to the part itself.
export function gmElectric({ codes, sheetId, sheet, cyl = null, o2 = null, mods = [] }) {
  const rows = [], shares = [], fuses = [], gnds = [], relays = [];
  const add = (k, t, want) => { if (t && !rows.some(r => r.t === t)) rows.push({ k, t, want }); };
  const own = OWN.find(([re]) => re.test(codes[0] || ''))?.[1];
  const wires = [], refs = [];
  const eat = o => { fuses.push(...(o.fuses || [])); relays.push(...(o.relays || [])); gnds.push(...(o.grounds || [])); wires.push(...(o.wires || [])); if (o.ref) refs.push('خط 5 فولت من الكمبيوتر'); };
  const module = id => { const m = MODULES.find(x => x.id === id); if (!m) return; eat({ fuses: m.fuses.filter(f => f !== '59'), grounds: m.grounds.length ? m.grounds : (m.gtext || '').match(/G\d{3}/g) || [] }); for (const p of m.pins) if (/إيقاظ|تفعيل/.test(p[1])) wires.push([`${m.id}: ${p[1].split(' (')[0]} · ${p[2]} ${p[3]}${p[0] === '—' ? '' : ` · ${p[0]}`}`, 'فولت البطارية والسويتش ON']); };
  if (own) { eat(own); if (own.mod) module(own.mod); }
  else {
    for (const id of BEHIND[sheetId] || (sheetId ? [sheetId] : [])) {
      if (id.startsWith('mod:')) { module(id.slice(4)); continue; }
      for (const w of sheet(id)?.wires || []) {
        if (w.quiet || /لا تُقاس/.test(w.expect || '')) continue;
        const pin = only(w.pin || w.label, cyl || o2);
        const f = FUSES.filter(x => pin.includes(`${x.name} ${x.n}`)).map(x => x.n);
        const side = cyl ? f.filter(n => n === (cyl % 2 ? '24' : '13')) : o2 ? f.filter(n => n === (o2.endsWith('S1') ? '18' : '8')) : f;
        if (f.length) fuses.push(...(side.length ? side : f));
        const g = pin.match(/G\d{3}/g);
        if (g) gnds.push(...g);
        else if (w.role === 'ref5') refs.push('خط 5 فولت من الكمبيوتر');
        else if (['sig', 'ctrl', 'can'].includes(w.role) && !f.length && w.expect) wires.push([pin, w.expect]);
      }
    }
    for (const id of mods) module(id);
  }
  const uf = [...new Set(fuses)], ug = [...new Set(gnds)];
  for (const n of [...new Set([...relays, ...uf.map(x => relayOf(x)?.name).filter(Boolean)])]) { const r = RELAYS.find(x => x.name === n); add('ريليه', `${r.name} — أمره من ${r.by}`, 'يطق مع السويتش أو الأمر، وطرف خروجه نفس فولت البطارية'); }
  for (const n of uf) { const f = fuseOf(n); add('فيوز', `${f.name} رقم ${f.n.replace('IP', '')} (${f.a} أمبير) — ${f.where}`, V.feed); shares.push(`فيوز ${f.name} ${f.n.replace('IP', '')} يغذي: ${f.feeds}`); }
  for (const t of [...new Set(refs)]) add('تغذية', t, V.ref);
  for (const [t, want] of wires) add('سلك', t, want);
  for (const g of ug) { const x = gndOf(g); if (!x) continue; add('أرضي', `${g} — ${x.loc}`, V.gnd); shares.push(`أرضي ${g} عليه: ${x.on}`); }
  if (refs.length && !ug.length) add('أرضي', 'طرف Low ref عند الحساس، يرجع للكمبيوتر نفسه', V.gnd);
  return { rows, shares };
}
