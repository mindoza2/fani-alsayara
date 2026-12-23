// What a recorded session says: the numbers (computeStats) and the verdicts on them (liveFindings).
// Pure functions over a saved recording, so old sessions and reports are judged the same way.
import { PIDS, chargeRange, chargeState, combineReadiness, readinessStats, m6State, midName } from '../protocol/obd.js';
import { maxOf, minOf } from '../common/util.js';
import { modsOf, knownTest } from '../vehicle/mods.js';
import { enhancedPidInfo, enhancedOrder, profileFor } from '../makes/index.js';
const byPid = (r, pid, ecu) => { const all = Object.values(r.series || {}).filter(s => s.pid === pid && !s.text && s.pts.length && (!ecu || s.ecu === ecu)); return all.find(s => s.ecu === '7E8') || all.sort((a, b) => b.pts.length - a.pts.length)[0] || null; };
function at(s, t, win = 15000) { // value of a series at time t (last point before t, within 15 s)
  if (!s) return null; let lo = 0, hi = s.pts.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.pts[m][0] <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  return k >= 0 && t - s.pts[k][0] <= win ? s.pts[k][1] : null;
}
const spanOf = v => v.length ? maxOf(v) - minOf(v) : 0;
const startsOf = rpm => { const s = (rpm?.pts || []).filter((p, i, a) => i && p[1] > 400 && a[i - 1][1] <= 400).map(p => p[0]); return t => s.some(x => t >= x && t - x < 5000); };
const median = v => [...v].sort((a, b) => a - b)[v.length >> 1];
// Hard launches (sign 1) and stops (-1), each manoeuvre once. A value is stamped when its whole poll ends, and one poll
// in five is much longer than the rest, so the time between two points can be recorded far too short. The change really
// began after the previous poll had ended: only one that is hard even over that longest possible time counts.
function hardMoves(r, spd, sign, limit) {
  const polls = [...new Set(Object.values(r.series || {}).flatMap(s => s.pts.map(p => p[0])))].sort((a, b) => a - b), P = spd.pts;
  let n = 0, end = -Infinity, k = 0;
  for (let i = 0; i < P.length; i++) {
    while (polls[k] < P[i][0]) k++;
    if (!k) continue; // no earlier poll: how long the first change took is unknown
    const from = polls[k - 1];
    for (let j = i + 1; j < P.length && P[j][0] - P[i][0] <= 3000; j++) {
      if (sign * (P[j][1] - P[i][1]) / ((P[j][0] - from) / 1000) < limit) continue;
      if (P[i][0] - end > 3000) n++;
      end = Math.max(end, P[j][0]);
    }
  }
  return n;
}
export function computeStats(r) {
  const S = { dur: (r.tEnd || Date.now()) - r.t };
  const spd = byPid(r, 0x0d), rpm = byPid(r, 0x0c), ect = byPid(r, 0x05) || byPid(r, 0x67), rt = byPid(r, 0x1f), dclr = byPid(r, 0x31);
  // where nothing was read: the page was frozen (screen locked, app in the background) or the link was down
  const gaps = (r.gaps || []).map(g => [...g]);
  if (rpm) for (let i = 1; i < rpm.pts.length; i++) if (rpm.pts[i][0] - rpm.pts[i - 1][0] > 20000) gaps.push([rpm.pts[i - 1][0], rpm.pts[i][0]]);
  gaps.sort((a, b) => a[0] - b[0]);
  const merged = []; for (const g of gaps) { const l = merged.at(-1); if (l && g[0] <= l[1] + 3000) l[1] = Math.max(l[1], g[1]); else merged.push(g); }
  S.gaps = merged.filter(g => g[1] - g[0] > 15000);
  S.gapTotal = S.gaps.reduce((a, g) => a + (g[1] - g[0]), 0);
  // the engine computer's own run-time counter tells whether the engine kept running across a gap
  const ranThrough = (a, b) => { if (!rt) return null; const v0 = at(rt, a, 30000), v1 = rt.pts.find(p => p[0] >= b)?.[1]; if (v0 == null || v1 == null) return null; const exp = (b - a) / 1000; return v1 - v0 >= exp * 0.75 - 5 && v1 - v0 <= exp * 1.25 + 10; };
  const stayed = (a, b) => { if (!dclr) return null; const v0 = at(dclr, a, 60000), v1 = dclr.pts.find(p => p[0] >= b)?.[1]; return v0 == null || v1 == null ? null : v1 - v0 < 1; };
  for (const g of S.gaps) { g[2] = ranThrough(g[0], g[1]); g[3] = stayed(g[0], g[1]); }
  let dist = 0, moving = 0, idle = 0, run = 0, maxSpd = 0, maxRpm = 0, idleGap = 0, runGap = 0;
  if (spd) for (let i = 1; i < spd.pts.length; i++) {
    const [t0, v0] = spd.pts[i - 1], [t1, v1] = spd.pts[i], dt = (t1 - t0) / 1000;
    if (dt <= 0 || dt > 15) continue;
    dist += ((v0 + v1) / 2) * dt / 3600;
    if (v0 > 3) moving += dt;
  }
  const hardA = spd ? hardMoves(r, spd, 1, 12) : 0, hardB = spd ? hardMoves(r, spd, -1, 14) : 0;
  if (spd) maxSpd = Math.max(0, ...spd.pts.map(p => p[1]));
  if (rpm) {
    maxRpm = Math.max(0, ...rpm.pts.map(p => p[1]));
    for (let i = 1; i < rpm.pts.length; i++) {
      const [t0, v0] = rpm.pts[i - 1], dt = (rpm.pts[i][0] - t0) / 1000; if (dt <= 0 || dt > 15) continue;
      if (v0 > 400) { run += dt; if ((at(spd, t0) ?? 0) < 3) idle += dt; }
    }
  }
  // a gap the engine ran through counts as running; as idling too when the car did not move
  for (const [a, b, ran, still] of S.gaps) if (ran) { runGap += (b - a) / 1000; if (still && (at(spd, a, 30000) ?? 0) < 3 && (spd?.pts.find(p => p[0] >= b)?.[1] ?? 0) < 3) idleGap += (b - a) / 1000; }
  Object.assign(S, { dist, moving, idle: idle + idleGap, run: run + runGap, runSeen: run, idleGap, runGap, hardA, hardB, maxSpd, maxRpm, avgSpd: moving > 0 ? dist / (moving / 3600) : 0 });
  if (rt) { S.rtFirst = rt.pts[0][1]; S.rtLast = rt.pts.at(-1)[1]; }
  if (ect) { S.maxEct = maxOf(ect.pts.map(p => p[1])); S.hotSec = 0; for (let i = 1; i < ect.pts.length; i++) { const dt = (ect.pts[i][0] - ect.pts[i - 1][0]) / 1000; if (dt > 0 && dt <= 15 && ect.pts[i - 1][1] > 108) S.hotSec += dt; } }
  const engineOn = t => { const x = at(rpm, t); if (x != null) return x > 400; const g = S.gaps.find(g => t >= g[0] && t <= g[1]); return g && g[2] ? true : null; };
  // the first seconds after a start (the starter's voltage dip, the flare to ~1500 rpm) are neither charging nor idling
  const starting = startsOf(rpm);
  const settled = t => engineOn(t) === true && !starting(t);
  // battery: the adapter's reading — unless it never moved while the engine computer's did
  const ecmV = byPid(r, 0x42, '7E8') || byPid(r, 0x42);
  const ad = (r.volt || []).filter(p => !p[2] || p[2] === 'adapter').map(p => p[1]);
  S.atrvFrozen = !!r.voltFrozen || !!(ad.length >= 8 && spanOf(ad) < 0.05 && ecmV && spanOf(ecmV.pts.map(p => p[1])) >= 0.15);
  S.atrvFlat = S.atrvFrozen ? r.rawVolt ?? ad.at(-1) ?? null : null; // the number it is stuck on, when known
  const vsrc = S.atrvFrozen && ecmV ? ecmV.pts.map(p => [p[0], p[1]]) : (r.volt || []).filter(p => !(S.atrvFrozen && (!p[2] || p[2] === 'adapter')));
  S.vFrom = S.atrvFrozen || (vsrc.length && vsrc.every(p => p[2] === 'ecm')) ? 'ecm' : 'adapter';
  const vRun = [], vOff = [];
  for (const [t, v] of vsrc) { if (settled(t)) vRun.push(v); else if (engineOn(t) === false) vOff.push(v); }
  if (vRun.length) { S.vRunMin = minOf(vRun); S.vRunMax = maxOf(vRun); S.vRunAvg = vRun.reduce((a, b) => a + b, 0) / vRun.length; }
  if (vOff.length) { S.vOffMin = minOf(vOff); S.vOffMax = maxOf(vOff); }
  // the engine computer's supply while running, and whether it sank over the session
  if (ecmV) {
    const P = ecmV.pts.filter(p => settled(p[0]));
    if (P.length >= 5) {
      const v = P.map(p => p[1]);
      S.ecmV = { min: minOf(v), max: maxOf(v), avg: v.reduce((a, b) => a + b, 0) / v.length, n: v.length, ecu: ecmV.ecu };
      const span = (P.at(-1)[0] - P[0][0]) / 60000;
      if (span >= 8) {
        // falling = it kept going down from each third of the time to the next; one step down and flat after it is not
        const m = [0, 1, 2].map(k => median(P.filter(p => Math.min(2, Math.floor((p[0] - P[0][0]) / (span * 20000))) === k).map(p => p[1])));
        const drop = m[0] - m[2]; S.ecmV.spanMin = span; S.ecmV.fall10 = drop / (span * 2 / 3) * 10;
        S.ecmV.falling = S.ecmV.fall10 > 0.12 && Math.min(m[0] - m[1], m[1] - m[2]) > drop / 4;
      }
      const first = P.filter(p => p[0] - P[0][0] < 120000).map(p => p[1]), last = P.filter(p => P.at(-1)[0] - p[0] < 120000).map(p => p[1]);
      S.ecmV.firstAvg = first.reduce((a, b) => a + b, 0) / first.length; S.ecmV.lastAvg = last.reduce((a, b) => a + b, 0) / last.length;
    }
  }
  // every value: min / avg / max / last, and how much of the time it was outside its range
  S.series = Object.entries(r.series || {}).map(([k, s]) => {
    if (s.text) return { k, pid: s.pid, ecu: s.ecu, name: s.name, unit: s.unit, text: true, n: s.pts.length, values: [...new Set(s.pts.map(p => p[1]))].slice(0, 8), last: s.pts.at(-1)?.[1] };
    const v = s.pts.map(p => p[1]); if (!v.length) return null;
    let rg = PIDS[s.pid]?.[7] || (s.gm ? enhancedPidInfo(s)?.rg : null); let bad = 0, warn = 0, n = 0;
    if (s.pid === 0x42) { const cr = chargeRange(r.vehicle, s.ecu); rg = { ok: cr.ok, warn: cr.warn, when: 'running', rvc: cr.rvc }; }
    // coolant is judged from the moment it first reaches its range: on the way up it is only warming
    const from = rg && [0x05, 0x67].includes(s.pid) ? s.pts.find(p => p[1] >= rg.ok[0])?.[0] ?? Infinity : 0;
    if (rg) for (const [t, x] of s.pts) {
      if (t < from || (rg.when === 'running' && !settled(t))) continue;
      if (rg.when === 'warm' && (!((at(ect, t) ?? 0) > 75) || engineOn(t) === false)) continue;
      n++;
      if (x < rg.warn[0] || x > rg.warn[1]) bad++; else if (x < rg.ok[0] || x > rg.ok[1]) warn++;
    }
    return { k, pid: s.pid, ecu: s.ecu, name: s.name, unit: s.unit, gm: !!s.gm, conf: s.conf || null, n: v.length, min: minOf(v), max: maxOf(v), avg: v.reduce((a, b) => a + b, 0) / v.length, last: v[v.length - 1], judged: n, bad, warn, range: rg || null };
  }).filter(Boolean).sort((a, b) => (a.gm - b.gm) || (a.gm ? enhancedOrder(a, a.k) - enhancedOrder(b, b.k) || String(a.ecu).localeCompare(String(b.ecu)) : (a.pid - b.pid) || String(a.ecu).localeCompare(String(b.ecu))));
  S.codes = Object.keys(r.codes || {}).length;
  return S;
}

// The same readings split by what the engine was doing, as a technician compares them.
export const STATES = { off: 'المكينة طافية', cold: 'خمول بارد', idle: 'خمول حار', rev: 'تدويس وهي واقفة', cruise: 'سير عادي', load: 'حِمل قوي' };
export function stateStats(r) {
  const rpm = byPid(r, 0x0c), spd = byPid(r, 0x0d), ect = byPid(r, 0x05) || byPid(r, 0x67), ld = byPid(r, 0x04);
  const secs = {}, rows = [];
  if (!rpm) return { secs, rows };
  const starting = startsOf(rpm);
  const stateAt = t => {
    const n = at(rpm, t); if (n == null) return null;
    if (n < 100) return 'off';
    if (n < 400 || starting(t)) return null; // cranking, starting or stalling
    if ((at(ld, t) ?? 0) >= 70) return 'load';
    if ((at(spd, t) ?? 0) >= 3) return 'cruise';
    return n >= 1200 ? 'rev' : (at(ect, t, 60000) ?? 90) < 70 ? 'cold' : 'idle';
  };
  for (const [k, s] of Object.entries(r.series || {})) {
    if (s.text) continue;
    const by = {};
    s.pts.forEach(([t, v], i) => {
      const st = stateAt(t); if (!st) return;
      // a value is stored when it changes: each one counts for as long as it lasted
      const w = Math.min(15000, Math.max(1, (s.pts[i + 1]?.[0] ?? t + 1000) - t)) / 1000;
      const b = by[st] ||= { min: v, max: v, sum: 0, w: 0 };
      b.min = Math.min(b.min, v); b.max = Math.max(b.max, v); b.sum += v * w; b.w += w;
    });
    for (const [st, b] of Object.entries(by)) { b.avg = b.sum / b.w; if (s === rpm) secs[st] = b.w; }
    if (Object.keys(by).length) rows.push({ k, by });
  }
  return { secs, rows };
}

// Fuel trims of the whole recording by engine state, in the shape trimAnalysis gives: how the mixture behaves
// at a warm idle against how it behaves on the road. null when neither was recorded.
export function sessionTrims(r) {
  const pids = new Set([0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0c, 0x0d, 0x67]);
  const { rows } = stateStats({ series: Object.fromEntries(Object.entries(r.series || {}).filter(([, s]) => pids.has(s.pid) && !s.gm)) });
  const avg = (pid, st) => rows.find(x => r.series[x.k].pid === pid)?.by[st]?.avg ?? null;
  const tot = (b, st) => { const l = avg(b === 1 ? 0x07 : 0x09, st); return l == null ? null : l + (avg(b === 1 ? 0x06 : 0x08, st) || 0); };
  const o = { n: 0, session: true };
  for (const b of [1, 2]) { o['idle' + b] = tot(b, 'idle'); o['cruise' + b] = tot(b, 'cruise') ?? tot(b, 'rev') ?? tot(b, 'load'); const v = [o['idle' + b], o['cruise' + b]].filter(x => x != null); o['all' + b] = v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; }
  if (o.all1 == null) return null;
  o.hasBank2 = o.all2 != null;
  if (o.idle1 != null && o.cruise1 != null) { const d = o.idle1 - o.cruise1; o.pattern = (o.idle1 > 5 && d > 5) ? 'vacuum' : (o.cruise1 > 5 && d < -5) ? 'delivery' : 'flat'; }
  return o;
}

// The lowest voltage the engine computer got while the engine was running (cranking dips are normal). null = not recorded.
export function sessionLowVolt(r) {
  const of = pid => Object.values(r.series || {}).find(s => s.pid === pid && !s.gm)?.pts || [];
  const rpm = of(0x0c); let i = 0, low = null;
  for (const [t, v] of of(0x42)) {
    while (i < rpm.length - 1 && rpm[i + 1][0] <= t) i++;
    if (rpm[i] && Math.abs(rpm[i][0] - t) < 5000 && rpm[i][1] > 400 && v > 5 && (low == null || v < low)) low = v;
  }
  return low;
}

/* ------------------------------ what the readings say ------------------------------ */
// The times the engine was revved while standing (a tap on the throttle with its rise and return) or was pulling away:
// [[from, to]]. Swings that keep coming back (three within 90 s of each other) are hunting, not taps, and stay in.
// shortcut: three taps that close count as hunting, use the pedal position (PID 0x49) if that ever misleads
function revsOver(pts, isIdle) {
  const idle = pts.map(isIdle), v = pts.filter((_, i) => idle[i]).map(p => p[1]);
  if (!v.length) return [];
  const mid = median(v), runs = []; let run = null;
  pts.forEach(([, x], i) => {
    if (!idle[i] || x <= mid + 60) { run = null; return; }
    if (!run) runs.push(run = { a: i, b: i, top: x });
    run.b = i; run.top = Math.max(run.top, x);
  });
  const high = runs.filter(o => o.top > mid + 150), t = i => pts[i][0];
  const edge = o => idle[o.a - 1] === false || idle[o.b + 1] === false;
  const inside = high.filter(o => !edge(o));
  const again = o => inside.filter(q => Math.abs(t(q.a) - t(o.a)) <= 90000).length >= 3;
  return high.filter(o => edge(o) || (!again(o) && (t(o.b) - t(o.a) < 10000 || o.top >= 1200))).map(o => [t(o.a), t(o.b)]);
}
// Findings from the recorded values themselves (no fault code needed): warm-up, charging, an
// adapter whose voltage is frozen, codes cleared a moment ago, misfire counts, gaps in the reading.
// [{ kind: 'bad'|'warn'|'info', area: 'mech'|'elec'|'soft'|'mod', t: title, d: details }]
export function liveFindings(r, S = computeStats(r)) {
  const out = [], ser = (pid, ecu) => byPid(r, pid, ecu);
  const n1 = v => v == null ? '—' : Number.isInteger(v) || Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1), n2 = v => v == null ? '—' : v.toFixed(2);
  const mins = sec => { const m = Math.floor(sec / 60), x = Math.round(sec % 60); return m ? `${m} د${x ? ` ${x} ث` : ''}` : `${x} ث`; };
  const runFor = S.rtLast ?? (S.run || 0);
  // 1. gaps
  if (S.gapTotal > 20000) {
    const rel = t => { const s = Math.round((t - r.t) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    out.push({ kind: 'warn', area: null, t: `القراءة وقفت ${mins(S.gapTotal / 1000)} خلال الجلسة`, d: `${S.gaps.map(g => `من ${rel(g[0])} إلى ${rel(g[1])}${g[2] ? ' (المكينة كانت شغالة طوالها حسب عدّاد الكمبيوتر)' : ''}`).join('، ')} — الشاشة انقفلت أو Bluefy راح للخلفية أو انقطع البلوتوث. خلّ الشاشة مفتوحة وBluefy قدّام وعطّل القفل التلقائي وقت الفحص.` });
  }
  // 2. codes cleared a moment ago → "no faults" is not a verdict yet
  const dc = ser(0x31)?.pts.at(-1)?.[1], wu = ser(0x30)?.pts.at(-1)?.[1];
  const sc = (r.scans || []).at(-1) || r.final;
  const rd = (sc?.readiness || []).filter(x => x && Array.isArray(x.mons)), rs = rd.length ? readinessStats(combineReadiness(rd.map(x => [x.ecu, x]))) : null;
  if ((dc != null && dc <= 20) || (wu != null && wu <= 2)) out.push({ kind: 'warn', area: null, t: 'الأكواد ممسوحة من وقت قريب — «ما فيه أعطال» مو حكم نهائي', d: `المسافة منذ المسح ${dc ?? '—'} كم ودورات التسخين ${wu ?? '—'}${rs ? `؛ الجاهزية ${rs.ready} من ${rs.total}${rs.notReady.length ? ` (ما اكتملت: ${rs.notReady.map(x => x.name).join('، ')})` : ''}` : ''}. الكمبيوتر يعيد اختباراته مع المشاوير (خمول + سرعة ثابتة على الخط + تبريد ليلة)، وأي عطل حقيقي يرجع كود معلّق ثم مخزّن.` });
  // 3. warm-up: the engine ran long enough and the coolant never reached working temperature
  const ect = ser(0x05) || ser(0x67);
  if (ect && runFor >= 900 && S.maxEct != null && S.maxEct < 82) {
    const tEnd = ect.pts.at(-1)[0], tail = ect.pts.filter(p => tEnd - p[0] <= 180000).map(p => p[1]);
    const flat = tail.length >= 3 && spanOf(tail) <= 2.5;
    const oil = byPid(r, '221154'), oilT = oil?.pts.at(-1)?.[1], amb = ser(0x46)?.pts.at(-1)?.[1] ?? ser(0x0f)?.pts[0]?.[1];
    out.push({ kind: 'warn', area: 'mech', t: `حرارة المكينة ${flat ? 'ثبتت على' : 'ما تعدّت'} ${n1(S.maxEct)}°C وما وصلت حرارة التشغيل (حوالي 90°C)`, d: `المكينة شغالة من ${mins(runFor)}${amb != null ? ` والجو ${n1(amb)}°C` : ''}${flat ? ' والحرارة ثابتة آخر 3 دقائق' : ''} — ${S.maxEct < 75 ? 'الأرجح الثرموستات (بلف الحرارة) عالق مفتوح، والكمبيوتر يسجّل له P0128 مع الوقت.' : 'قد تكون المكينة ما كمّلت التسخين بعد (فوق 75°C، أي فوق حدّ كود الثرموستات P0128)، أو الثرموستات يفتح بدري — راقب أطول قبل الجزم.'}${oilT != null ? ` حرارة الزيت ${n1(oilT)}°C ${Math.abs(oilT - S.maxEct) <= 10 ? 'قريبة منها، يعني حساس الحرارة غالبًا صادق' : 'بعيدة عنها — افحص حساس حرارة الماء نفسه'}.` : ''} التأكيد: الخرطوم العلوي للرديتر يسخن بدري والمكينة لسا باردة = الثرموستات مفتوح.` });
  }
  // 4. the adapter's voltage never moved
  if (S.atrvFrozen) out.push({ kind: 'info', area: 'elec', t: S.atrvFlat != null ? `فولت القطعة ثابت على ${n1(S.atrvFlat)} فولت طول الجلسة — القطعة ما تقيس الفولت فعليًا` : 'القطعة ما تقيس الفولت فعليًا — رقمها ثابت ما يتغير', d: `${S.ecmV ? `كمبيوتر المكينة في نفس الوقت قرا بين ${n2(S.ecmV.min)} و ${n2(S.ecmV.max)} فولت. ` : ''}أرقام الشحن في هذا التقرير من كمبيوتر المكينة، وللدقة قِس بملتيميتر على أطراف البطارية.` });
  // 5. charging, from the engine computer
  if (S.ecmV) {
    const e = S.ecmV, cr = chargeRange(r.vehicle, e.ecu), rvc = cr.rvc, low = e.lastAvg < (rvc ? 12.3 : 13.2);
    // regulated charging goes down on purpose inside its band: only under the band is it a fault
    const sink = e.spanMin && e.lastAvg < e.firstAvg - 0.15 && (low || (e.falling && (!rvc || e.lastAvg < cr.ok[0])));
    if (sink) out.push({ kind: 'bad', area: 'elec', t: `${e.falling ? 'الفولت ينزل مع الوقت' : 'الفولت نزل وما رجع'} والمكينة شغالة (من ${n2(e.firstAvg)} إلى ${n2(e.lastAvg)} فولت)`, d: `${e.falling ? `خلال ${mins(e.spanMin * 60)} نزل تقريبًا ${n2(e.fall10)} فولت كل 10 دقائق` : 'آخر الجلسة تحت المدى الطبيعي للشحن'} — الدينمو ما يغطي الأحمال: افحص سير الدينمو وأطرافه والأرضي، ثم الدينمو نفسه.` });
    else {
      const st = chargeState(cr, e.avg, e.max), range = `بين ${n2(e.min)} و ${n2(e.max)} فولت (متوسط ${n2(e.avg)}) حسب كمبيوتر المكينة`, trend = e.lastAvg != null && e.firstAvg != null ? `؛ أول الجلسة ${n2(e.firstAvg)} وآخرها ${n2(e.lastAvg)} فولت` : '';
      const usual = cr.note || `المتوقع والمكينة شغالة بين ${n1(cr.ok[0])} و ${n1(cr.ok[1])} فولت حسب كمبيوتر المكينة`;
      if (st === 'high' || st === 'above') out.push({ kind: st === 'high' ? 'bad' : 'warn', area: 'elec', t: `${st === 'high' ? 'شحن زائد' : 'الشحن أعلى من المعتاد'}: ${range}`, d: `الطبيعي لهالسيارة لين ${n1(cr.ok[1])} فولت، وفوق ${n1(cr.warn[1])} عطل${trend}. افحص منظّم الدينمو${rvc ? ' وحساس البطارية على الكيبل السالب' : ''}${st === 'above' ? '. لو البطارية فاضية أو الجو بارد جدًا يصير لحظات، فأعد القياس بعد مشوار' : ''}.` });
      else if (rvc) out.push({ kind: st === 'low' ? 'warn' : 'info', area: 'elec', t: `الشحن والمكينة شغالة: ${range}`, d: `${st === 'low' ? 'أقل من المتوقع حتى للشحن الذكي' : e.avg >= 13.4 ? 'الدينمو يشحن فعليًا (البطارية تتعبّى أو فيه أحمال شغالة)' : 'هذا وضع توفير الوقود: الكمبيوتر منزّل الشحن عمدًا'}${trend}. ${cr.note}. الحكم الحقيقي باختبار الأحمال: شغّل الأنوار العالية والمروحة على الأعلى ومزيل الضباب 20 ثانية — ${e.avg >= 13.4 ? 'لازم يثبت فوق 13.5 فولت وما ينزل مع الأحمال' : 'لازم يرتفع الفولت معها'}.` });
      else if (st === 'low') out.push({ kind: 'bad', area: 'elec', t: `الشحن ضعيف: متوسط ${n2(e.avg)} فولت والمكينة شغالة`, d: `${usual}. افحص سير الدينمو وأطرافه والأرضي ثم الدينمو.` });
      else out.push({ kind: 'info', area: 'elec', t: `شحن طبيعي: بين ${n2(e.min)} و ${n2(e.max)} فولت والمكينة شغالة (متوسط ${n2(e.avg)})`, d: `${usual}.` });
    }
  }
  const rpmS = ser(0x0c), ranAt = rpmS ? rpmS.pts.some(p => p[1] > 400) : null;
  if (rpmS && !ranAt) out.push({ kind: 'info', area: null, t: 'المكينة ما اشتغلت طول الجلسة', d: 'الدوران ما تعدّى 400 لفة: أحكام الشحن والحساسات اللي تحتاج مكينة شغالة ما تنطبق على هالجلسة.' });
  // battery with the key ON and the engine off, from the engine computer
  const ecmV = ser(0x42, '7E8') || ser(0x42);
  if (ecmV && rpmS) {
    const off = ecmV.pts.filter(([t]) => { const x = at(rpmS, t); return x != null && x < 100; }).map(p => p[1]);
    if (off.length >= 3) {
      // the engine computer reads about 0.2 V under the battery through its wiring
      const v = off.reduce((a, b) => a + b, 0) / off.length, d = 0.2;
      out.push(v >= 12.6 - d ? { kind: 'info', area: 'elec', t: `البطارية والسويتش ON والمكينة طافية: ${n2(v)} فولت — مشحونة`, d: 'قراءة كمبيوتر المكينة (يقرا أقل من البطارية بحوالي 0.2 فولت).' }
        : v >= 12.4 - d ? { kind: 'warn', area: 'elec', t: `البطارية والسويتش ON والمكينة طافية: ${n2(v)} فولت — ناقصة شحن`, d: `بين ${n2(12.4 - d)} و ${n2(12.6 - d)} فولت حسب كمبيوتر المكينة. اشحنها أو سوق مشوار طويل، وأعد القياس بعد ما توقف السيارة ساعة.` }
        : { kind: 'bad', area: 'elec', t: `البطارية والسويتش ON والمكينة طافية: ${n2(v)} فولت — ضعيفة`, d: `أقل من ${n2(12.4 - d)} فولت حسب كمبيوتر المكينة. افحص البطارية (اختبار تحميل) وتأكد إن ما فيه سحب وهي طافية.` });
    }
  }
  // a rear O2 sensor that sits near its 0.45 V bias the whole time the engine runs (fuel cut included) is dead or unwired
  for (const [pid, bank] of [[0x15, 1], [0x19, 2]]) {
    const o2 = ser(pid, '7E8') || ser(pid); if (!o2 || !rpmS) continue;
    const v = o2.pts.filter(([t]) => (at(rpmS, t) || 0) > 400).map(p => p[1]);
    if (v.length < 30) continue;
    const lo = minOf(v), hi = maxOf(v);
    if (hi - lo < 0.1 && lo > 0.35 && hi < 0.55) out.push({ kind: 'warn', area: 'elec', t: `حساس الأكسجين الخلفي — البنك ${bank} متجمّد قرب 0.45 فولت (بين ${n2(lo)} و ${n2(hi)})`, d: `هذا فولت الانحياز اللي يطلعه الكمبيوتر لما الحساس ما يرد: غالبًا الحساس نفسه خربان أو سلكه/سخّانه مقطوع. حكم الدبة (Mode 6 وأكواد P042x/P043x) لهالبنك ما يعتمد عليه لين ينصلح الحساس.${modsOf(r.vehicle).catOff ? ' دبات سيارتك محذوفة، فالحساس الخلفي السليم لازم يتذبذب مثل الأمامي — ثباته هنا عطل حساس أو سلك، أو إنه ملغى من البرمجة.' : ''} ثقة: أفضل جهد.` });
  }
  // oil pressure under its range for 10 s with the engine running (the first seconds after a start do not count)
  const oilP = byPid(r, '221470'), oilR = oilP && enhancedPidInfo(oilP)?.rg;
  if (oilR && rpmS) {
    const starting = startsOf(rpmS); let from = null, held = 0, low = null, was = null;
    for (const [t, x] of oilP.pts) {
      if (x >= oilR.ok[0] || !((at(rpmS, t) || 0) > 400) || starting(t)) { from = null; continue; }
      from ??= t; held = Math.max(held, t - from); if (low == null || x < low) { low = x; was = at(rpmS, t); }
    }
    if (held >= 10000) out.push({ kind: low < oilR.warn[0] ? 'bad' : 'warn', area: 'mech', t: `ضغط الزيت ${low < oilR.warn[0] ? 'واطي جدًا' : 'واطي'}: نزل إلى ${n1(low)} كيلوباسكال (${n1(low * 0.145)} psi) على ${n1(was)} لفة`, d: `${low < oilR.warn[0] ? 'لا تشغّل المكينة لين تتأكد. ' : ''}شيّك مستوى الزيت أول، وبعده قِس الضغط بساعة على المكينة: لو الساعة تقرا طبيعي فالحساس أو سلكه هو الخربان، ولو واطي فالطرمبة أو المصفّى أو السبايك. المعتاد بين ${n1(oilR.ok[0])} و ${n1(oilR.ok[1])} كيلوباسكال [أفضل جهد].` });
  }
  // near the point where this car's own computer sets a code, held for 10 s with the engine running
  const lim = profileFor(r.vehicle).limits(r.vehicle || {});
  for (const L of lim?.rows || []) {
    const s = ser(L.pid); if (!s) continue;
    const past = (x, y) => L.below ? x <= y : x >= y;
    let from = null, held = 0, worst = null;
    for (const [t, x] of s.pts) {
      if (!past(x, L.near) || !((at(rpmS, t) || 0) > 400)) { from = null; continue; }
      from ??= t; held = Math.max(held, t - from); if (worst == null || past(x, worst)) worst = x;
    }
    if (held < 10000) continue;
    const hit = past(worst, L.at);
    out.push({ kind: hit ? 'bad' : 'warn', area: null, t: `${PIDS[L.pid]?.[0] || s.name} ${hit ? 'تعدّى' : 'قريب من'} حد الكود ${L.code}`, d: `وصل ${n2(worst)} ${s.unit || ''}، والمصنع يطلّع الكود عند ${L.at}. الحد من ${lim.src}؛ إذا الكمبيوتر مبرمج ممكن حدّه تغيّر.` });
  }
  // failed self-tests (Mode 6) belong with the top findings, not only in the table at the end
  const m6all = ((r.final?.mode06 || (r.scans || []).at(-1)?.mode06) || []).flatMap(x => x.rows || []).filter(x => m6State(x) === 'fail');
  const m6 = m6all.filter(x => !knownTest(r.vehicle, x.mid)), m6known = m6all.filter(x => knownTest(r.vehicle, x.mid));
  if (m6known.length) out.push({ kind: 'info', area: null, t: 'اختبار راسب معروف وطبيعي في هالسيارة (Mode 6)', d: m6known.map(x => `${x.midName || midName(x.mid)}: ${knownTest(r.vehicle, x.mid)}`).join(' · ') });
  if (m6.length) out.push({ kind: 'warn', area: null, t: `${m6.length === 1 ? 'اختبار ذاتي راسب' : m6.length + ' اختبارات ذاتية راسبة'} في الكمبيوتر (Mode 6)`, d: m6.slice(0, 5).map(x => `${x.midName || midName(x.mid)}: ${n2(x.value)} والحد بين ${n2(x.min)} و ${n2(x.max)}`).join(' · ') + ' — نتيجة الكمبيوتر نفسه (موثوق)، والسبب يحتاج تشخيص.' });
  // the engine had been running before the first reading
  if (S.rtFirst > 120) out.push({ kind: 'info', area: null, t: `المكينة كانت شغالة ${mins(S.rtFirst)} قبل أول قراءة`, d: 'إذا فيه شكوى وقت التشغيل البارد، سجّل جلسة من لحظة تشغيل المكينة.' });
  // idle quality: stopped, engine warm
  const spdS = ser(0x0d), spk = ser(0x0e), mixT = sessionTrims(r), idleMix = mixT?.idle1 == null ? null : [mixT.idle1, mixT.idle2 ?? 0].sort((a, b) => Math.abs(b) - Math.abs(a))[0];
  if (rpmS && ect) {
    const stopped = t => (at(spdS, t) ?? 0) < 1 && (at(ect, t) ?? 0) > 75;
    const notIdle = revsOver(rpmS.pts, ([t, x]) => x > 400 && stopped(t));
    const idleAt = t => stopped(t) && !notIdle.some(([a, b]) => t >= a && t <= b);
    const ir = rpmS.pts.filter(([t, x]) => x > 400 && idleAt(t)).map(p => p[1]);
    if (ir.length >= 20) {
      const avg = ir.reduce((a, b) => a + b, 0) / ir.length, sd = Math.sqrt(ir.reduce((a, b) => a + (b - avg) ** 2, 0) / ir.length);
      const sp = spk ? spk.pts.filter(([t]) => idleAt(t) && (at(rpmS, t) ?? 0) > 400).map(p => p[1]) : [];
      const spkSpan = sp.length >= 10 ? spanOf(sp) : 0, lo = minOf(ir);
      if (sd > 20 || spkSpan > 15 || lo < 600) out.push({ kind: 'warn', area: 'mech', t: `الخمول يتذبذب: بين ${n1(lo)} و ${n1(maxOf(ir))} لفة`, d: `الانحراف المعياري ${n1(sd)} لفة${sp.length >= 10 ? `، والشرارة تتحرك بين ${n1(minOf(sp))} و ${n1(maxOf(sp))} درجة` : ''}، وأقل دوران عند الوقوف ${n1(lo)}. الكمبيوتر يطارد الخمول بالشرارة. ${idleMix != null && Math.abs(idleMix) <= 5 ? `الخلطة سليمة على الخمول (${n1(idleMix)}%)، فتهريب الهوا بعيد. ابدأ ببوابة متّسخة` : 'الأسباب الشائعة: تسريب هواء، بوابة متّسخة'}، أو خمول واطي في البرمجة (خصوصًا بعد السواب).` });
    }
    // a load that comes back at regular intervals at idle (compressor, fan): MAF peaks
    const maf = ser(0x10), ld = ser(0x04), mp = ser(0x0b);
    if (maf) {
      const P = maf.pts.filter(([t]) => idleAt(t) && (at(rpmS, t) ?? 0) > 400);
      if (P.length >= 30) {
        const vals = P.map(p => p[1]), base = [...vals].sort((a, b) => a - b)[Math.floor(vals.length * 0.3)], top = maxOf(vals);
        const thr = base + (top - base) * 0.5, starts = [];
        for (let i = 1; i < P.length; i++) if (P[i][1] >= thr && P[i - 1][1] < thr) starts.push(P[i][0]);
        const iv = starts.slice(1).map((t, i) => (t - starts[i]) / 1000).filter(x => x > 3 && x < 90);
        if (top - base >= 1.5 && iv.length >= 4) {
          const m = iv.reduce((a, b) => a + b, 0) / iv.length, cv = Math.sqrt(iv.reduce((a, b) => a + (b - m) ** 2, 0) / iv.length) / m;
          if (cv < 0.25) {
            const rng = s => { const v = s ? s.pts.filter(([t]) => idleAt(t)).map(p => p[1]) : []; return v.length ? `بين ${n1(minOf(v))} و ${n1(maxOf(v))}` : null; };
            const parts = [`MAF ${rng(maf)} g/s`, ld && rng(ld) && `الحِمل ${rng(ld)}%`, mp && rng(mp) && `MAP ${rng(mp)} kPa`].filter(Boolean);
            out.push({ kind: 'info', area: 'mech', t: `حِمل دوري على الخمول كل ${m.toFixed(0)} ثانية تقريبًا (بين ${n1(minOf(iv))} و ${n1(maxOf(iv))})`, d: `${parts.join('، ')}. غالبًا كمبروسر المكيف أو المروحة — راقب إذا الرجفة تصير مع هالقفزات.` });
          }
        }
      }
    }
  }
  // 6. misfire counters (GM) — small numbers at idle are normal, a growing one points at a cylinder
  const mis = Object.values(r.series || {}).filter(x => x.gm && /احتراق ناقص/.test(x.name) && x.pts.length).map(x => ({ cyl: +(x.name.match(/سلندر (\d+)/) || [])[1], hist: /سجل/.test(x.name), max: maxOf(x.pts.map(p => p[1])), first: x.pts[0][1], last: x.pts.at(-1)[1] })).filter(x => x.cyl && (!r.cyl || x.cyl <= r.cyl));
  const hits = mis.filter(x => x.max > 0);
  if (hits.length) {
    const worst = hits.reduce((a, b) => (b.max > a.max ? b : a));
    const big = hits.some(x => x.hist ? x.last - x.first >= 20 : x.max >= 10);
    out.push({ kind: big ? 'warn' : 'info', area: 'mech', t: `عدّات احتراق ناقص: ${[...new Set(hits.map(x => x.cyl))].sort((a, b) => a - b).map(c => `سلندر ${c}`).join('، ')}`, d: `${hits.map(x => `${x.hist ? 'السجل' : 'الحالي'} سلندر ${x.cyl}: ${x.max}`).join(' · ')} — ${big ? `رقم يكبر على سلندر ${worst.cyl}: بدّل الكويل/البوجي بين السلندرات وشوف هل العدّ ينتقل معه.` : 'أرقام بسيطة على الخمول تُعتبر طبيعية ما دام ما ظهر كود P030x ولا تزيد.'}` });
  } else if (mis.length) out.push({ kind: 'info', area: 'mech', t: 'ما فيه احتراق ناقص', d: `عدّات الاحتراق الناقص صفر على ${new Set(mis.map(x => x.cyl)).size} سلندر.` });
  return out;
}
