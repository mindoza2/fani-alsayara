// Vehicle identity from the VIN: maker, model year, check digit, and the engine where the VIN says it.
import { makeFromVin, groupOf, profileFor } from '../makes/index.js';
export function decodeVin(vin) {
  vin = String(vin || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
  if (vin.length !== 17) return { valid: false, vin };
  const map = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
  const w = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  let s = 0; for (let i = 0; i < 17; i++) s += (/\d/.test(vin[i]) ? +vin[i] : map[vin[i]]) * w[i];
  const cd = s % 11 === 10 ? 'X' : String(s % 11);
  const yc = 'ABCDEFGHJKLMNPRSTVWXY123456789';
  const yi = yc.indexOf(vin[9]);
  let year = yi >= 0 ? 1980 + yi : null;
  // North-American convention: a letter in position 7 means the 2010–2039 cycle
  if (year && /[A-Z]/.test(vin[6]) && year + 30 <= new Date().getFullYear() + 1) year += 30;
  const make = makeFromVin(vin);
  return { valid: true, vin, checkOk: vin[8] === cd, make, group: make ? groupOf(make) : null, year, wmi: vin.slice(0, 3), serial: vin.slice(11), engine: profileFor({ make }).engineFromVin(vin, year) };
}
