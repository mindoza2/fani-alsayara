// The knowledge test: the analyst must answer like a mechanic who read the factory document, link faults that
// share a cause, and give the same answer everywhere. factory-codes.json: the 250 codes of GM 12OBDG07 (2012),
// grouped by what the computer tests ("odm" = the command did not match the circuit, "volt" = voltage outside its limits).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { analyze, analysisCtx } = await import('../../car-tech/js/analysis/analyst.js');
const { describeDtc, setDtcMake } = await import('../../car-tech/js/analysis/dtcdb.js');
const { profileFor } = await import('../../car-tech/js/makes/index.js');
const { sessionTrims, sessionLowVolt, liveFindings } = await import('../../car-tech/js/analysis/session-findings.js');
const { programChanges } = await import('../../car-tech/js/vehicle/program.js');
const { app, finalizeStatuses } = await import('../../car-tech/js/scan/core.js');
const { Elm } = await import('../../car-tech/js/hw/elm.js');

const FACTORY = JSON.parse(readFileSync(new URL('./factory-codes.json', import.meta.url), 'utf8'));
const truck = { make: 'GMC', group: 'GM', year: 2012, vin: '1GTN29E01CZ900001' };
setDtcMake(profileFor(truck).codes);
const run = (codes, o = {}) => analyze({ vehicle: truck, ecus: [], live: {}, displacement: 5.3, ...o, dtcs: codes.map(c => typeof c === 'string' ? { code: c, kind: 'stored' } : c) });
const past = code => ({ code, kind: 'history', status: 0x08 });
const first = (code, o) => { const it = run([code], o).items[0]; return it.causes[0]?.t || ''; };

test('all 250 factory codes: a real description and no stock answer', () => {
  const bad = [];
  for (const c of Object.values(FACTORY).flat()) {
    const it = run([c]).items[0], txt = it.causes.map(x => x.t).join(' | ');
    if (/لا يوجد شرح|كود خاص بالمصنّع/.test(describeDtc(c).text)) bad.push(`${c} no description`);
    if (!it.causes.length || it.unknown) bad.push(`${c} unknown`);
    if (/^الفيش أو الأسلاك \| القطعة نفسها/.test(txt)) bad.push(`${c} stock answer`);
  }
  assert.deepEqual(bad, []);
});
test('an electrical code never starts with a mechanical part or the fuel cap', () => {
  const bad = [];
  for (const c of [...FACTORY.odm, ...FACTORY.volt]) { const it = run([c]).items[0]; if (it.causes.some(x => /غطا/.test(x.t)) || it.causes[0]?.area !== 'elec') bad.push(`${c}: ${it.causes[0]?.t}`); }
  assert.deepEqual(bad, []);
});
test('a code nobody documented says so instead of guessing', () => {
  const it = run(['P1999']).items[0];
  assert.ok(it.unknown); assert.equal(it.causes.length, 0);
});
test('first suspect per code follows what the computer really tested', () => {
  const want = { P0016: /جنزير/, P0017: /جنزير/, P0011: /زيت/, P0014: /زيت/, P0010: /سلك|ملف/, P0496: /صمام التنقية/, P0446: /صمام التهوية/, P0134: /مفتوحة|مقطوع|فيش/, P0140: /مفتوحة|مقطوع|فيش/,
    P0601: /برمجة|ذاكرة/, P0602: /برمجة/, P0700: /كمبيوتر القير/, P2771: /سويتش/, P0506: /ثروتل/, P0507: /هوا/, P0315: /تعلّم/, P0068: /هوا/,
    P0711: /حساس/, P0717: /حساس/, P0741: /التورك/, P0776: /صمام/, P0461: /عوامة/, P0128: /ثرموستات/i, P0455: /غطا/ };
  for (const [c, re] of Object.entries(want)) assert.match(first(c), re, c);
});

test('an old code is not judged like a current one', () => {
  for (const c of ['P0301', 'U0121', 'P0171', 'P0107']) {
    const a = run([{ code: c, kind: 'stored', status: 0x09 }]).items[0], b = run([past(c)]).items[0];
    assert.equal(a.now, true, c); assert.equal(b.now, false, c);
    assert.match(b.state, /مو حاصل الحين/); assert.equal(b.tree[0].id, 'now');
  }
});
test('the reading decides: healthy trims clear a lean code, idle alone does not', () => {
  const ok = run(['P0171'], { trims: { n: 50, idle1: 2, cruise1: 3, idle2: 1, cruise2: 2, all1: 2.5, all2: 1.5, hasBank2: true, pattern: 'flat' } }).items[0];
  assert.equal(ok.now, false);
  const idle = run(['P0171'], { trims: { n: 50, idle1: 2, cruise1: null, idle2: 1, cruise2: null, all1: 2, all2: 1, hasBank2: true } }).items[0];
  assert.notEqual(idle.now, false); assert.ok(idle.evidence.some(e => /السير ما انقاس/.test(e)));
  assert.equal(run(['P0118'], { live: { 5: 88 } }).items[0].now, false);
  assert.notEqual(run(['P0118'], { live: { 5: -40 } }).items[0].now, false);
});

const one = (codes, re, o) => { const a = run(codes, o); assert.equal(a.items.length, 1, `${codes}: ${a.items.map(i => i.title)}`); assert.match(a.items[0].title + ' ' + a.items[0].causes[0].t, re); for (const c of codes) assert.ok(a.items[0].codes.includes(typeof c === 'string' ? c : c.code)); return a.items[0]; };
test('one cause, many codes: each is one fault with its effects', () => {
  const p = one(['U0121', 'U0101', 'P0562', 'C0899'], /كهرب/); assert.ok(p.links.length);
  one(['P0496', 'P0171', 'P0101'], /التنقية/);
  one(['P0522', 'P0011'], /زيت/);
  one(['P0171', 'P0174', 'P0300', 'P0420', 'P0507'], /خلطة|هوا/);
  one(['P0351', 'P0301'], /كويل/);
  one(['P0627', 'P0171', 'P0174'], /طرمبة/);
  one(['P0641', 'P0107', 'P0452', 'P0522'], /5/);
  one(['P0117', 'P0128'], /حرارة/);
  one(['P0700', 'P0741'], /التورك/);
});
test('faults that do not explain each other stay apart, and an old fault does not explain a current one', () => {
  assert.equal(run(['P0443', 'P0325']).items.length, 2);
  assert.equal(run([past('P0171'), { code: 'P0420', kind: 'stored', status: 0x09 }]).items.length, 2);
});
test('one weak cylinder can make its bank read lean: the misfire leads', () => assert.match(run(['P0301', 'P0171']).items[0].title, /سلندر 1/));
test('the chain starts from the power, and known codes never lead or link', () => {
  const a = run(['P0325', 'P0443', 'P0562']); assert.ok(a.items[0].codes.includes('P0562'));
  const v = { ...truck, known: ['P3401', 'P0430'] };
  const b = run(['P3401', 'P0430', 'P0522'], { vehicle: v }); assert.deepEqual(b.items[0].codes, ['P0522']); assert.ok(b.items.at(-1).known);
});
test('the factory link: which fault stops which self-test', () => {
  const it = run(['P0300', 'P0420']).items[0];
  assert.ok(it.links.some(l => /P0420/.test(l.codes.join()) && /فحص الدبة/.test(l.why)));
});
test('U0121 while the brake computer answers: weak supply and the cut-out switch, not a blown fuse', () => {
  const ecus = [{ key: 'm', name: 'كمبيوتر الفرامل (EBCM)', status: 'ok' }], vehicle = { ...truck, mods: { absKill: true } };
  const it = run([past('U0121')], { ecus, vehicle }).items[0];
  assert.equal(it.now, false); assert.match(it.causes[0].t, /يضعف|هبوط/); assert.ok(it.causes.slice(0, 3).some(c => /قاطع/.test(c.t)));
  assert.ok(!it.causes.some(c => /فيوز.*محروق/.test(c.t)));
  const dead = run(['U0121'], { ecus: [], vehicle }).items[0]; assert.match(dead.causes[0].t, /قاطع/);
});

const T0 = Date.UTC(2026, 11, 22), ser = (pid, f, n = 120) => [`7E8:${pid}`, { pid, ecu: '7E8', name: 'p' + pid, unit: '', pts: Array.from({ length: n }, (_, i) => [T0 + i * 1000, f(i)]) }];
const rec = list => ({ t: T0, tEnd: T0 + 120000, vehicle: truck, series: Object.fromEntries(list), events: [], scans: [], codes: {}, volt: [] });
const drive = [ser(0x0c, i => i < 60 ? 650 : 2000), ser(0x0d, i => i < 60 ? 0 : 80), ser(0x05, () => 90), ser(0x04, () => 30), ser(0x06, i => i < 60 ? 1 : 4), ser(0x07, i => i < 60 ? 1 : 12), ser(0x08, i => i < 60 ? 1 : 3), ser(0x09, i => i < 60 ? 1 : 10)];
test('the recorded session enters the verdict: lean only while driving points at fuel, not at a vacuum leak', () => {
  const t = sessionTrims(rec(drive));
  assert.equal(Math.round(t.idle1), 2); assert.equal(Math.round(t.cruise1), 16); assert.equal(t.pattern, 'delivery');
  assert.match(run(['P0171', 'P0174'], { trims: t }).items[0].causes[0].t, /وقود|MAF/);
  app.recorded = () => rec(drive);
  try { assert.equal(analysisCtx(app).trims.pattern, 'delivery'); } finally { app.recorded = null; }
});

/* ---------- the six faults of the 22 Dec session ---------- */
test('a brake computer that answered is not also listed as silent', () => {
  app.ecus.clear();
  app.ecus.set('mod:1', { key: 'mod:1', name: 'كمبيوتر الفرامل (EBCM)', dtcs: { mfr: [] } });
  app.ecus.set('std:7E8', { key: 'std:7E8', name: 'كمبيوتر المكينة (ECM)', dtcs: { mfr: [{ code: 'U0121', kind: 'history' }, { code: 'U0101', kind: 'history' }] } });
  finalizeStatuses();
  assert.ok(!app.ecus.has('ghost:U0121')); assert.ok(app.ecus.has('ghost:U0101'), 'one that did not answer still is');
  app.ecus.clear();
});
test('the same program number read as bytes, then as text, is not a new program', () => {
  const o = s => ({ '7E8': { 'رقم برنامج 1': s } });
  assert.deepEqual(programChanges(o('33 39 33 36 33 35 32 39 35 00'), o('393635295')), []);
  assert.equal(programChanges(o('393635295'), o('393635296')).length, 1);
});
test('the computer at address 1A is named on these trucks only, as an estimate', () => {
  const n = v => profileFor(v).moduleName(0x7e4, null, { '1AB0': '1A' }, v);
  assert.match(n(truck).name, /الدبل/); assert.equal(n(truck).conf, 'est'); assert.equal(n({ ...truck, year: 2020 }), null);
});
test('a long answer cut after its first frame is asked for again with a longer wait', async () => {
  const sent = []; let slow = false;
  const elm = new Elm({ write: async t => {
    const c = t.trim(); sent.push(c); let out = 'OK';
    if (c === 'ATSTFF') slow = true; else if (c === 'ATST32') slow = false;
    else if (c === '1A99') out = slow ? '7EC 10 0A 5A 99 31 32 33 34\r7EC 21 35 36 37 38 00 00 00' : '7EC 10 0A 5A 99 31 32 33 34';
    setTimeout(() => elm._onData(out + '\r\r>'), 0);
  } });
  elm.isCan = true; elm.proto = 6;
  const r = await elm.request('1A99');
  assert.equal(r.msgs.length, 1); assert.equal(r.msgs[0].bytes.length, 10);
  assert.ok(sent.lastIndexOf('ATST32') > sent.lastIndexOf('ATSTFF') && sent.lastIndexOf('ATAT1') > sent.lastIndexOf('ATAT0'), 'timing restored');
});
test('a shaky idle does not blame an air leak while the trims are healthy', () => {
  const base = trim => rec([ser(0x0c, i => 650 + 60 * (i % 2)), ser(0x0d, () => 0), ser(0x05, () => 90), ser(0x04, () => 25), ser(0x06, () => trim), ser(0x07, () => trim), ser(0x08, () => trim), ser(0x09, () => trim)]);
  const idle = r => liveFindings(r).find(f => /يتذبذب/.test(f.t)).d;
  assert.doesNotMatch(idle(base(1)), /تسريب هواء،/); assert.match(idle(base(1)), /الخلطة سليمة/); assert.match(idle(base(8)), /تسريب هواء/);
});

/* ---------- the electricity is part of every verdict ---------- */
const elec = (c, o) => run([c], o).items[0].elec, flat = e => e.rows.map(r => `${r.k} ${r.t}`).join(' | ');
test('each fault carries its own fuse, relay, wire and ground, not the neighbour’s', () => {
  const a = flat(elec('P0351')); assert.match(a, /INJ-A رقم 24/); assert.match(a, /PWR\/TRN/); assert.match(a, /X2-70/); assert.match(a, /G102/); assert.doesNotMatch(a, /رقم 13|X2-73/);
  assert.match(flat(elec('P0352')), /INJ-B رقم 13.*X2-73/);
  assert.match(flat(elec('P0134')), /O2-A SNSR رقم 18/); assert.match(flat(elec('P0140')), /O2-B SNSR رقم 8/);
  assert.match(flat(elec('P0449')), /رقم 14.*X1-61/); assert.match(flat(elec('P0443')), /رقم 4 .*X2-8/);
  assert.match(flat(elec('P2122')), /X1-29/); assert.doesNotMatch(flat(elec('P2122')), /X2-65/);
  assert.match(flat(elec('P0522')), /5 فولت.*X2-50/);
  assert.match(flat(elec('P0171')), /ENG رقم 4.*FSCM رقم 21/);
});
test('the brake computer: both fuses, both grounds, and who shares them', () => {
  const e = elec('U0121'); assert.match(flat(e), /رقم 61.*رقم 9 .*G201.*G300/); assert.ok(e.shares.some(s => /G300.*طرمبة البنزين/.test(s)));
});
test('every factory code with an electrical suspect says what each point must read', () => {
  const bad = [];
  for (const c of Object.values(FACTORY).flat()) { const it = run([c]).items[0]; if (it.causes.some(x => x.area === 'elec') && !it.elec.rows.length) bad.push(c); for (const r of it.elec.rows) if (!r.want || /undefined|null/.test(r.t)) bad.push(`${c}: ${r.t}`); }
  assert.deepEqual(bad, []);
});
test('airbag circuits are never measured', () => assert.match(flat(elec('B0012')), /ما تنقاس/));
test('the lowest supply voltage of the session is evidence for power and network faults', () => {
  const r = rec([ser(0x0c, i => i < 5 ? 0 : 700), ser(0x42, i => i < 5 ? 9.8 : i === 60 ? 11.1 : 12.8)]);
  assert.equal(sessionLowVolt(r), 11.1, 'cranking and engine-off dips do not count');
  const it = run(['U0121'], { lowVolt: 11.1 }).items[0]; assert.ok(it.evidence.some(e => /11\.1/.test(e)));
  assert.match(it.causes[0].t, /يضعف/);
});

/* ---------- found by reading the verdicts one by one ---------- */
test('the pump driver and the vent valve talk about their own part and wire', () => {
  const p = run(['P0627']).items[0]; assert.ok(p.causes.every(c => !/حساس/.test(c.t)), p.causes[0].t);
  const v = run(['P0449']).items[0]; assert.ok(v.causes.every(c => !/Purge|ENG 4/.test(c.t)));
  assert.ok(!run(['P0443', 'P0449']).shared.some(s => /ENG/.test(s.t)), 'they are on different fuses');
  assert.ok(run(['P0443', 'P0102']).shared.some(s => /ENG/.test(s.t)), 'these two share one');
});
test('a warning-only code does not drag unrelated gearbox faults into one', () => {
  const a = run(['P0700', 'P0717', 'P0741']); assert.equal(a.items.length, 2);
  assert.ok(!a.items.some(i => i.codes.includes('P0717') && i.codes.includes('P0741')));
  const b = run(['P0627', 'P0496', 'P0171']); assert.ok(!b.items.some(i => i.codes.includes('P0627') && i.codes.includes('P0496')));
});
test('the ABS switch is a measuring point on a car that has one', () => {
  assert.match(flat(elec('U0121', { vehicle: { ...truck, mods: { absKill: true } } })), /قاطع الـABS/); assert.doesNotMatch(flat(elec('U0121')), /قاطع/);
});
