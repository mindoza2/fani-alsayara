// One line for the whole car. It never says «clean» unless everything that could hide a fault was checked:
// every reachable computer gave its codes, the self-tests are complete and the codes were not cleared lately.
import { knownReason } from '../vehicle/mods.js';

const count = n => n === 1 ? 'عطل واحد' : n === 2 ? 'عطلين' : n <= 10 ? `${n} أعطال` : `${n} عطل`;
// The status byte wins over the reported kind: a code kept in memory that is not failing is past, and was once saved as «stored».
export const kindOf = d => (typeof d.status === 'number' && !(d.status & 0x07) ? 'history' : d.kind === 'perm' ? 'history' : d.kind); // «دائم» وحده (بدون «مخزّن» لنفس الكود) = تأكّد سابقًا وما أعاد الكمبيوتر اختباره — مو عطل نشط الآن؛ لو العطل حاصل فعلًا يرجع «مخزّن» معه ويُحسب
// The codes sorted once for every screen and report: new faults, past ones, and those normal on this car.
export function faultCount(vehicle, dtcs = []) {
  const byCode = new Map(); for (const d of dtcs) byCode.set(d.code, (byCode.get(d.code) || []).concat(kindOf(d)));
  const now = [], past = [], known = [];
  for (const [code, kinds] of byCode) (knownReason(vehicle, code) ? known : kinds.every(k => k === 'history') ? past : now).push(code);
  const codes = n => n === 1 ? 'كود' : n === 2 ? 'كودين' : n <= 10 ? `${n} أكواد` : `${n} كود`;
  const text = !byCode.size ? 'ما ظهرت أكواد' : [now.length ? count(now.length) : 'ما ظهر عطل جديد',
    past.length && (past.length === 1 ? 'كود سابق واحد' : `${codes(past.length)} سابقة`),
    known.length && (known.length === 1 ? 'كود معروف وطبيعي' : `${codes(known.length)} معروفة وطبيعية`)].filter(Boolean).join(' · ');
  return { now, past, known, text };
}
// → { level: 'none' | 'bad' | 'warn' | 'ok', t, why: [..], known: 'P0430 (…)' | '' }
export function carVerdict({ scanned, partial, vehicle = {}, dtcs = [], ecus = [], rs = null, mil = false, km = null, warmups = null }) {
  if (!scanned) return { level: 'none', t: 'السيارة ما انفحصت بعد', why: ['شغّل الفحص الشامل عشان يطلع الحكم.'], known: '' };
  const { now, past, known: knownCodes } = faultCount(vehicle, dtcs), known = knownCodes.map(c => `${c} (${knownReason(vehicle, c)})`);
  const out = { known: known.join('، ') };
  const unread = ecus.filter(e => e.status !== 'unreach' && (e.readError || e.ghost));
  const gaps = [];
  if (past.length) gaps.push(`أكواد سابقة ما هي نشطة: ${past.join('، ')}`);
  if (mil && !dtcs.length) gaps.push('لمبة المكينة مضاءة وما انقرا كود يفسرها');
  if (partial) gaps.push('الفحص الشامل ما تشغّل، انقرت الأكواد القياسية فقط');
  if (!ecus.some(e => !e.ghost && e.status !== 'unreach')) gaps.push('ما ردّ أي كمبيوتر');
  if (unread.length) gaps.push(`أعطاله غير مقروءة: ${unread.map(e => e.name).join('، ')}`);
  if (!rs?.total) gaps.push('الجاهزية ما انقرت'); else if (rs.ready < rs.total) gaps.push(`اختبارات ما اكتملت: ${rs.notReady.map(m => m.name).join('، ')}`);
  if (km == null && warmups == null) gaps.push('ما انعرف متى انمسحت الأكواد آخر مرة');
  else if ((km != null && km <= 20) || (warmups != null && warmups <= 2)) gaps.push('الأكواد ممسوحة من وقت قريب');
  if (now.length) return { ...out, level: 'bad', t: `فيها ${count(now.length)}${mil ? ' ولمبة المكينة مضاءة' : ''}`, why: [now.join(' · '), ...gaps] };
  if (gaps.length) return { ...out, level: 'warn', t: 'ما ظهر عطل جديد، لكن ما أقدر أحكم إنها سليمة', why: gaps };
  return { ...out, level: 'ok', t: `ما لقيت ${known.length ? 'عطل جديد' : 'عطل'} في كل كمبيوتر توصله القطعة`, why: ['الجاهزية مكتملة والأكواد مو ممسوحة قريب.'] };
}
