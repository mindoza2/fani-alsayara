// One line for the whole car. It never says «clean» unless everything that could hide a fault was checked:
// every reachable computer gave its codes, the self-tests are complete and the codes were not cleared lately.
import { knownReason } from '../vehicle/mods.js';

const count = n => n === 1 ? 'عطل واحد' : n === 2 ? 'عطلين' : n <= 10 ? `${n} أعطال` : `${n} عطل`;
// → { level: 'none' | 'bad' | 'warn' | 'ok', t, why: [..], known: 'P0430 (…)' | '' }
export function carVerdict({ scanned, partial, vehicle = {}, dtcs = [], ecus = [], rs = null, mil = false, km = null, warmups = null }) {
  if (!scanned) return { level: 'none', t: 'السيارة ما انفحصت بعد', why: ['شغّل الفحص الشامل عشان يطلع الحكم.'], known: '' };
  const byCode = new Map(); for (const d of dtcs) byCode.set(d.code, (byCode.get(d.code) || []).concat(d.kind));
  const known = [], now = [], past = [];
  for (const [code, kinds] of byCode) { const why = knownReason(vehicle, code); if (why) known.push(`${code} (${why})`); else (kinds.every(k => k === 'history') ? past : now).push(code); }
  const out = { known: known.join('، ') };
  const unread = ecus.filter(e => e.status !== 'unreach' && (e.readError || e.ghost));
  const gaps = [];
  if (past.length) gaps.push(`أكواد سابقة ما هي نشطة: ${past.join('، ')}`);
  if (mil && !byCode.size) gaps.push('لمبة المكينة مضاءة وما انقرا كود يفسرها');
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
