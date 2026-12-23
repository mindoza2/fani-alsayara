// General Motors (Chevrolet, GMC, Cadillac, Buick).
import generic from '../generic.js';
import * as enhanced from './enhanced.js';
import { readGmDtcs, gmSubText } from './dtc.js';
import { LIMITS_2012 } from './limits.js';
import { GM_CODES, BULLETINS, GATES } from './codes.js';

// GM full-size trucks and SUVs (GMT900, 2007–2013): the 8th character of the VIN is the engine.
// Only the codes confirmed for those years; anything else stays unknown. Source: GM VIN decoder charts; confidence: sure.
const GMT900_ENG = { X: [4.3, 6, 'LU3 4.3L V6'], A: [4.8, 8, 'L20 4.8L V8'], 0: [5.3, 8, 'LMG 5.3L V8'], 3: [5.3, 8, 'LC9 5.3L V8'], 2: [6.2, 8, 'L9H 6.2L V8'], F: [6.2, 8, 'L94 6.2L V8'] };
function engineFromVin(vin, year) {
  if (!/^[123]G[CTNK]/.test(vin) || !year || year < 2007 || year > 2013) return null;
  const c = vin[7];
  if (year < 2010 && c !== 'X') return null;
  const e = GMT900_ENG[c]; return e ? { disp: e[0], cyl: e[1], name: e[2], src: 'vin' } : null;
}

// From 2007 GM uses Regulated Voltage Control (RVC): with a charged battery and light loads the computer
// lowers charging on purpose to about 12.6–13.1V ("fuel economy mode") and raises it under load — normal
// operation, not a weak alternator. Source: GM service information, RVC description; confidence: sure.
const RVC = { strategy: 'regulated', ok: [12.6, 15.5], warn: [12.4, 16.0], fallback: 13.8, // fallback: what the alternator holds when its control wire is lost
  note: 'جنرال موتورز (نظام RVC): بين 12.6 و 13.1 فولت بدون أحمال والبطارية مشحونة طبيعي، وتحت حِمل (أنوار/مكيف/مروحة) يرتفع إلى بين 13.9 و 14.5 فولت تقريبًا؛ المصنع يسمح حتى 15.5 فولت، وفوق 16 فولت شحن زائد' };

// Diagnostic address → computer. Source: github.com/parhipov/OBDScanner gm.json (MIT); confidence: best effort.
// Only the addresses it gives for every GM car; the rest differ between models and stay unnamed.
const DIAG = { 11: 'كمبيوتر المكينة (ECM)', 18: 'كمبيوتر القير (TCM)', 28: 'كمبيوتر الفرامل (EBCM)', 40: 'كمبيوتر الهيكل (BCM)', CB: 'كمبيوتر الهجين (HPCM2)', CD: 'كمبيوتر بطارية الجهد العالي (BECM)' };

// GMT900 full-size trucks: the transfer-case computer reported this address on a real 4x4 (it stored U0121 and nothing else
// on the truck fits). Not confirmed by a maker source, so it is an estimate and only for these trucks.
const is900 = (v = {}) => v.year >= 2007 && v.year <= 2013 && /^[123]G[CTNK]/.test(v.vin || '');
export default {
  ...generic,
  id: 'gm',
  label: 'جنرال موتورز',
  group: 'GM',
  match: /Chevrolet|GMC|Cadillac|Buick/,
  engineFromVin,
  charging: year => (year || 0) >= 2007 ? RVC : generic.charging(year),
  // GMLAN high-speed diagnostic addresses (responses at +0x400). Confidence: best effort.
  addressRanges: [{ id: 'gmlan', name: 'نطاق GMLAN عالي السرعة 240–25F (رد 640–65F)', from: 0x240, to: 0x25f, off: 0x400, conf: 'best', quick: true }],
  readDtcs: readGmDtcs,
  codes: GM_CODES,
  bulletins: v => is900(v) && engineFromVin(String(v.vin || ''), v.year)?.cyl === 8 ? BULLETINS.filter(b => v.year >= b.from && v.year <= b.to) : [],
  gates: GATES,
  limits: v => v.year === 2012 && engineFromVin(String(v.vin || ''), 2012)?.cyl === 8 ? LIMITS_2012 : null,
  // a computer tells its own diagnostic address ($1A $B0), which names it on any platform (its CAN address does not)
  moduleName: (req, part, ident, v) => { const a = ident?.['1AB0'], n = DIAG[a]; if (a === '1A' && is900(v)) return { name: 'كمبيوتر الدبل (TCCM) غالبًا', conf: 'est', src: 'العنوان التشخيصي 1A على شاحنة دبل' }; return n ? { name: n, conf: 'best', src: 'العنوان التشخيصي اللي أرسله الكمبيوتر' } : null; },
  subText: gmSubText,
  // Body computers on the single-wire GMLAN (DLC pin 1): an ELM327 cannot talk on it.
  unreachable: [{ key: 'unreach:swcan', status: 'unreach', name: 'شبكة GMLAN منخفضة السرعة (طرف 1)', conf: 'best', note: 'سيارات GM تستخدم شبكة سلك واحد على الطرف 1 لبعض الكمبيوترات. محوّل ELM327 لا يصل لهذا الطرف، فالكمبيوترات عليها خارج الوصول.' }],
  // Mode $22 readings and GMLAN identification.
  enhanced: { tag: 'GM', label: 'جنرال موتورز', readBatch: enhanced.readGmBatch, pidInfo: enhanced.gmPidInfo, order: enhanced.gmOrder, reset: enhanced.resetGm, supported: enhanced.gmSupported, coverage: enhanced.gmCoverage, identify: enhanced.identify },
};
