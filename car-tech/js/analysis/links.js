// The car as one chain: power → computers and network → 5V → sensors → air and fuel → combustion → exhaust → converter,
// with oil driving the cam timing and cylinder shut-off. A fault high in the chain sets codes further down, so those are folded
// into it as its effects. How the systems depend on each other is general mechanics; GATES (makes/) is what the maker states.

// Order of work: what feeds the others comes first.
const LAYER = { power: 0, net: 1, ref5: 2, ecm: 3, sensor: 4, oil: 5, cool: 5, fuel: 6, air: 6, mis: 7, timing: 7, brake: 7, trans: 8, comp: 9, exh: 10, emis: 11, body: 12 };
const OF = { chg: 'power', net: 'net', ref5: 'ref5', ecm: 'ecm', ect: 'sensor', map: 'sensor', tps: 'sensor', app: 'sensor', maf: 'sensor', ckp: 'sensor', cmp: 'sensor', vss: 'sensor', knock: 'sensor', o2: 'sensor', eop: 'oil', afm: 'oil', pump: 'fuel', mix: 'air', mis: 'mis', inj: 'mis', coil: 'mis', vvt: 'timing', wss: 'brake', abs: 'brake', trans: 'trans', cat: 'exh', evap: 'emis', fan: 'cool' };
export const layerOf = it => LAYER[it.layer || (it.mode === 'thermo' ? 'cool' : OF[it.s]) || 'comp'];

// What part each code plays in the chain.
const ROLE = [
  ['ref5', /^P0641|^P0651|^P0697|^P06A6/], ['v3', /^P0(10[5-8]|12[0-3]|22[0-3]|45[1-4]|52[0-3])$|^P21(2[0-8]|3[58]|01)$/], ['crank', /^P03(3[5-8]|4[0-9]|6[5-6]|9[01])$/],
  ['corr', /^P001[6-9]$/], ['phase', /^P00(1[1245]|2[1245])$/], ['airmeter', /^P010[0238]$|^P0107$/], ['purge', /^P0496$/], ['pump', /^P0(230|62[7-9]|087|23[12])$|^P2635$/],
  ['lean', /^P017[14]$/], ['rich', /^P017[25]$/], ['mis', /^P03(0\d|1[0-2])$/], ['airflow', /^P0(101|106|068)$|^P050[67]$|^P1101$|^P209[6-9]$|^P0(133|153)$/],
  ['cyl', /^P0(20\d|21[0-2]|35\d|36[0-2])$/], ['oil', /^P052[1-4]$/], ['afm', /^P34(0\d|[1-8]\d|9[0-6])$/], ['ect', /^P011[5-9]$/], ['thermo', /^P012[58]$/], ['cat', /^P04[23]\d$/],
  ['rearo2', /^P0(13[6-9]|14[01]|15[6-9]|16[01]|036|056|054|060)$|^P227[0-3]$/], ['vent', /^P044[69]$/], ['leak', /^P04(40|42|55|56|57|51)$/], ['valve', /^P07(4[1267]|5[1267]|7[67]|9[67])$|^P27(14|15|23|24)$/],
  ['trflag', /^P0700$/], ['tr', /^P07[1-9]\d$|^P27\d\d$/], ['mem', /^P060[1-7]$|^P062F$/], ['wss', /^C00(3[5-9]|4\d|5\d)$/], ['wheel', /^P050[0-3]$|^P138[01]$/], ['mainrelay', /^P068[579]$/],
];
export const rolesOf = it => new Set([...it.codes.flatMap(c => ROLE.filter(([, re]) => re.test(c)).map(([r]) => r)), ...(it.s === 'chg' && it.mode !== 'high' && !it.codes.includes('P0621') ? ['charge'] : []), ...(it.link ? [it.link] : []), ...(it.s === 'net' ? ['net'] : []), ...(it.msg ? ['net'] : [])]); // P0621 لمبة الدينمو فقط، ما تنقص كهرب الكمبيوترات

const c = (area, t, why) => ({ area, t, why });
const any = (...r) => it => r.some(x => it.roles.has(x));
const cylOf = it => it.codes.map(x => /^P0(20[1-9]|21[0-2]|30[1-9]|31[0-2]|35[1-9]|36[0-2])$/.test(x) ? +x.slice(3) - (/^P035|^P036/.test(x) ? 50 : 0) : null).filter(Boolean);
// bank of a single-cylinder misfire (فردي=بنك1، زوجي=بنك2، ترتيب GM/معظم V)، و null لو مو سلندر واحد؛ وبنك كود الخلطة P017x
const misBank = it => cylOf(it).length === 1 ? (cylOf(it)[0] % 2 ? 1 : 2) : null;
const trimBank = c => /^P017[1245]$/.test(c) ? (/[45]$/.test(c) ? 2 : 1) : null;
const POWER = {
  title: 'ضعف كهرب أو أرضي يأثر على أكثر من كمبيوتر', old: true,
  why: 'الكمبيوتر اللي ينقص كهربه يفصل لحظات، فيسجّل الباقي إنه ما يرد.',
  causes: X => [c('elec', 'أطراف البطارية أو الأرضي المشترك أو كيبل الموجب: وصلة فيها مقاومة', 'سبب واحد ينزّل كهرب أكثر من كمبيوتر.'), c('elec', 'البطارية أو الشحن ضعيف تحت الحِمل', ''), ...(X.mods?.absKill ? [c('mod', 'قاطع الـABS: مفصول، أو ملامسه فيها مقاومة', 'هو مركّب مكان الفيوز، فأي مقاومة فيه تنقص كهرب الفرامل.')] : []), c('elec', 'أسلاك الشبكة نفسها', 'بعد ما تتأكد من الكهرب.')],
};
// كمبيوتر واحد يشتكي من تغذيته (مثل C0899): ابدأ منه هو، مو من البطارية. «أكثر من كمبيوتر» تحتاج أكثر من شكوى تغذية.
const OWNPOWER = {
  title: 'ضعف تغذية الكمبيوتر المتأثر — يفصله عن الشبكة لحظات', old: true,
  why: 'كمبيوتر تغذيته ضعيفة يفصل لحظات، فالباقي يسجّل إنه ما يرد. لو كمبيوتر واحد بس يشتكي من تغذيته فابدأ منه هو، مو من البطارية.',
  causes: X => [c('elec', 'تغذية أو أرضي الكمبيوتر المتأثر نفسه: فيش أو وصلة أو أرضي فيه مقاومة', 'ابدأ من هذا الكمبيوتر تحديدًا.'), c('elec', 'إذا أكثر من كمبيوتر يشتكي من تغذيته: أطراف البطارية أو الأرضي المشترك أو الموجب', 'وقتها السبب مشترك.'), ...(X.mods?.absKill ? [c('mod', 'قاطع الـABS: مفصول أو ملامسه فيها مقاومة', 'كل كهرب الفرامل يمر منه.')] : [])],
};
// root → its effects. Order matters: what feeds the others is folded first. old: also explains when the root itself is an old code.
const RULES = [
  { root: any('charge'), effect: any('net', 'power', 'mem'), ...POWER },
  { root: any('power'), effect: any('net', 'power', 'mem'), ...OWNPOWER },
  { root: any('ref5'), effect: any('v3'), why: 'بعض هالحساسات قد تكون على نفس خط الـ5 فولت (الكمبيوتر فيه خطوط A/B/C منفصلة لكل مجموعة) — راجع المخطط أي حساس على الخط المعطّل قبل ما تجزم.' },
  { root: any('crank'), effect: any('corr', 'phase'), why: 'الكمبيوتر يحسب التوقيت من نفس الحساس.' },
  { root: any('airmeter'), effect: any('lean', 'rich', 'airflow'), why: 'البنزين ينحسب من هالحساس، فقراءته الغلط تخرب الخلطة.' },
  { root: any('purge'), effect: any('lean', 'rich', 'airflow', 'mis'), why: 'الصمام المفتوح يدخل بخار وهوا ما ينحسب للمكينة.' },
  { root: any('pump'), effect: any('lean', 'mis'), why: 'ضغط البنزين الناقص يفقّر الخلطة ويسبب تفويت.' },
  { root: any('mainrelay'), effect: e => e.codes.some(x => /^P010[0-3]$|^P044[38]$|^P045[89]$|^P0(135|141|155|161)$/.test(x)), title: 'ريليه تغذية الكمبيوتر الرئيسي يقطع كهرب الحساسات والصمامات', why: 'ريليه المكينة الرئيسي يغذّي الماف وسخانات الأكسجين وصمام الكاربون — إذا فصل كلها تسجّل أعطال. افحص الريليه أول.' },
  { root: any('cyl'), effect: (e, r) => e.roles.has('mis') && cylOf(e).every(n => cylOf(r).includes(n)), why: 'نفس السلندر: بدون شرارة أو بنزين ما يحترق.' },
  // unburnt air of a dead cylinder reaches the sensor of its bank and reads as lean
  { root: it => it.roles.has('mis') && cylOf(it).length === 1 && !it.codes.includes('P0300'), effect: (e, r) => e.roles.has('lean') && e.codes.length === 1 && trimBank(e.codes[0]) === misBank(r), why: 'السلندر اللي ما يحترق يطلع هواه للعادم، فيقرا حساس نفس البنك خلطة فقيرة بالغلط.' },
  { root: any('lean', 'rich'), effect: (e, r) => (e.roles.has('mis') || e.roles.has('airflow')) && !(misBank(e) && r.codes.some(trimBank) && !r.codes.some(c => trimBank(c) === misBank(e))), why: 'نفس السبب: الهوا أو البنزين ما يطابق الحسبة.' }, // تفويت سلندر واحد ما ينطوي تحت خلطة بنك ثاني
  { root: any('oil'), effect: any('corr', 'phase', 'afm'), title: 'الزيت: ضغطه أو مستواه يأثر على توقيت الكامات', why: 'توقيت الكامات وإيقاف السلندرات يشتغلون بضغط الزيت.',
    causes: () => [c('mech', 'مستوى الزيت أو نظافته أو لزوجته', 'أسهل فحص، ويربط الأكواد كلها.'), c('elec', 'حساس ضغط الزيت أو سلكه', 'إذا الساعة قالت الضغط سليم.'), c('mech', 'ضغط الزيت ناقص فعلًا', 'قسه بساعة قبل ما تفك شي.')] },
  { root: any('corr'), effect: any('phase', 'mis'), why: 'التوقيت الغلط يخرب الاحتراق.' },
  { root: any('ect'), effect: any('thermo'), why: 'حساس الحرارة الغلط يخلي الكمبيوتر يحسبها باردة.' },
  { root: any('valve'), effect: any('valve'), why: 'أكثر من صمام سوا: الأقرب سبب مشترك مثل الضغط أو الوسخ.' },
  { root: it => it.codes.length && it.codes.every(c => /^P07(1[67]|2[23])$/.test(c)), effect: e => e.codes.length && e.codes.every(c => /^P07(1[67]|2[23])$/.test(c)), title: 'حساسات سرعة القير على نفس التغذية والأرضي الداخلي', why: 'حساس دخل القير وخرجه يشتركان في تغذية وأرضي داخل القير؛ فقدهم سوا يرجّح وصلة أو فيش مشترك، مو حساسين خربانين.' },
  { root: it => it.roles.has('tr'), effect: any('trflag'), why: 'تنبيه من كمبيوتر المكينة عن نفس عطل القير.' },
  { root: any('mem'), effect: any('mem'), why: 'كلها فحص الكمبيوتر لنفسه.' },
  { root: any('vent'), effect: any('leak'), why: 'صمام التهوية اللي ما يسكر أو ينسد يفشّل اختبار التسريب.' },
  { root: any('wss'), effect: any('wheel'), why: 'السرعة تنحسب من حساسات الكفرات.' },
  { root: any('mis', 'lean', 'rich', 'rearo2'), effect: any('cat'), why: 'لا تحكم على الدبة قبل ما ينحل هذا: التفويت والخلطة يخربون نتيجتها وممكن يتلفونها.' },
];
// items: analysed faults carrying {codes, now, roles…}. Returns the roots; each keeps what it explains in links.
export function linkFaults(items, X, gates = []) {
  let list = items;
  const stops = (root, eff) => gates.filter(g => eff.codes.some(x => g.test.test(x)) && root.codes.some(x => g.by.test(x))).map(g => ` والمصنع يوقف ${g.name} ما دام ${root.codes.filter(x => g.by.test(x)).join(' أو ')} موجود.`)[0] || '';
  for (const r of RULES) for (const root of list) {
    if (root.known || !list.includes(root) || !r.root({ ...root, roles: root.all ||= new Set(root.roles) })) continue;
    // an old fault does not explain one that is there now, except weak power, which comes and goes
    const eff = list.filter(e => e !== root && !e.known && !e.unknown && r.effect(e, root) && (r.old || root.now !== false || e.now === false));
    if (!eff.length) continue;
    for (const e of eff) {
      root.links.push({ codes: e.codes, title: e.title, state: e.state, why: r.why + stops(root, e) }, ...e.links);
      (e.all || e.roles).forEach(x => root.all.add(x)); // it now leads to what they lead to, but is still explained only by its own part
    }
    root.codes = [...new Set([...root.codes, ...eff.flatMap(e => e.codes)])];
    if (eff.some(e => e.now !== false) && root.now === false) { root.now = null; root.state = 'بعض أكواده ممكن تكون حاصلة الحين'; }
    const ownMatch = r.root({ ...root, roles: new Set(root.roles) }); // العنوان والأسباب يتبعون دور الجذر نفسه، مو الأدوار اللي امتصّها من أبنائه (5V ما ينقلب «زيت»)
    if (r.title && ownMatch) root.title = r.title;
    if (r.causes && ownMatch) root.causes = r.causes(X);
    root.safety ||= eff.some(e => e.safety);
    list = list.filter(e => !eff.includes(e));
  }
  return list;
}
