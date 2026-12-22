// The one door to everything that depends on who made the car. Code outside makes/ asks here and never
// names a make itself (tests/unit/no-makes-outside.test.js). A new make = one file + one line in PROFILES.
import generic, { WMI, KNOWN_MAKES, groupOf } from './generic.js';
import gm from './gm/index.js';
import hyundai from './hyundai/index.js';
import { lufiCount } from './gm/enhanced.js';

const PROFILES = [gm, hyundai];

export { groupOf };
export const MAKES = KNOWN_MAKES;
export const makeFromVin = vin => { vin = String(vin || '').toUpperCase(); return WMI[vin.slice(0, 3)] || WMI[vin.slice(0, 2)] || null; };

// vehicle: anything with group / make / vin (a live app.vehicle, a saved session, a report). Never null.
export function profileFor(v = {}) {
  v = v || {};
  const make = v.make || makeFromVin(v.vin) || '';
  return PROFILES.find(p => (v.group && v.group === p.group) || p.match.test(make || v.group || '')) || generic;
}

// Manufacturer readings carry their profile's tag in saved sessions (s.gm = true for GM, kept as is).
const enhancedOf = s => s?.gm ? gm.enhanced : null;
export const enhancedPidInfo = s => enhancedOf(s)?.pidInfo(s.pid) || null;
export const enhancedOrder = (s, k) => enhancedOf(s)?.order(k) ?? 0;
export const enhancedTag = s => enhancedOf(s)?.tag || '';
export const enhancedLabel = s => enhancedOf(s)?.label || '';
// The car's own manufacturer readings; any car gets the reader when Lufi files were imported (they carry their own addresses).
export const enhancedFor = v => profileFor(v).enhanced || (lufiCount() ? gm.enhanced : null);
// Every maker reading of this car: did it answer (true), refuse or stay silent (false), or was its turn never reached (null)?
export const enhancedCoverage = v => enhancedFor(v)?.coverage() || [];
// The sub-type byte of a code read with the maker's own request. Its table is not the standard (SAE) one.
export const subText = (v, sub) => `الرمز الفرعي ${sub}${(t => t ? ' = ' + t : '')(profileFor(v).subText?.(sub))}`;
export const resetEnhanced = () => PROFILES.forEach(p => p.enhanced?.reset());
export const enhancedSupported = () => PROFILES.reduce((n, p) => n + (p.enhanced?.supported() || 0), 0);
// Identification: GM $1A identifiers only on GM cars; every car gets the standard UDS ones.
export { bindApp } from './gm/enhanced.js';
export const identifyModules = (v, step, alive) => gm.enhanced.identify(step, alive, { gmlan: profileFor(v) === gm, nameOf: ident => gm.moduleName(null, null, ident, v) });

// Wiring diagrams: GM GMT900 is the only platform drawn so far.
// shortcut: one platform, so its names pass straight through here; give profiles a `wiring` field when a second platform arrives.
export * from './gm/wiring.js';
export { gmElectric } from './gm/electric.js';

// Manufacturer address ranges to scan: every profile's when the make is unknown or a full scan was asked for.
export const makeRanges = (v, all) => all ? PROFILES.flatMap(p => p.addressRanges) : profileFor(v).addressRanges;
// Engine from the VIN: each profile checks its own VIN pattern, so this works even when the WMI table lacks the maker.
export const engineFromVin = (vin, year) => PROFILES.reduce((e, p) => e || p.engineFromVin(vin, year), null);
