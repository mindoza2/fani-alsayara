// Facts about the car that is connected now, whichever way they are known.
import { app } from '../scan/core.js';
import { settings } from '../common/store.js';
import { decodeVin } from './vin.js';
// Engine size of the car that is connected now (kept per vehicle: two cars must not share it).
// Entered by hand first; else what the VIN says (not for a swapped engine); else the old setting.
export function vehDisplacement() {
  const v = app.vehicle;
  if (v.displacement != null && v.displacement !== '') return v.displacement;
  if (v.build?.disp) return v.build.disp;
  const e = !v.mods?.swap && v.vin ? decodeVin(v.vin).engine : null;
  if (e) return e.disp;
  return v.vin ? null : settings().displacement ?? null;
}
// Number of cylinders: from the engine computer's own misfire self-tests (one per cylinder), else
// the VIN's engine code (not for a swapped engine). null = unknown.
export function vehCylinders() {
  const m6 = app.mode06?.map ? [...app.mode06.map.values()].flat() : [];
  const mis = m6.filter(r => r.mid >= 0xa2 && r.mid <= 0xad).map(r => r.mid - 0xa1);
  if (mis.length >= 3) return Math.max(...mis);
  const v = app.vehicle;
  if (v.build?.cyl) return v.build.cyl;
  const e = !v.mods?.swap && v.vin ? decodeVin(v.vin).engine : null;
  return e?.cyl || null;
}
