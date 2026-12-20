// Vehicle identity from the VIN: maker, model year, check digit, and the engine where the VIN says it.
const WMI = { '1G1': 'Chevrolet', '1GC': 'Chevrolet (شاحنة)', '1GT': 'GMC (شاحنة)', '1GN': 'Chevrolet', '1GK': 'GMC', '1GY': 'Cadillac', '2GC': 'Chevrolet (كندا)', '2GT': 'GMC (كندا)', '3GC': 'Chevrolet (المكسيك)', '3GT': 'GMC (المكسيك)', '3GN': 'Chevrolet (المكسيك)', '1FT': 'Ford (شاحنة)', '1FA': 'Ford', '1FM': 'Ford', '1C4': 'Chrysler/Jeep', '1C6': 'Ram', '1J4': 'Jeep', '2T1': 'Toyota (كندا)', '4T1': 'Toyota (أمريكا)', '5TD': 'Toyota (أمريكا)', '5TF': 'Toyota (أمريكا)', JTD: 'Toyota', JTE: 'Toyota', JTM: 'Toyota', JTN: 'Toyota', JT2: 'Toyota', JN1: 'Nissan', JN8: 'Nissan', JHM: 'Honda', JHL: 'Honda', KMH: 'Hyundai', KNA: 'Kia', KND: 'Kia', WBA: 'BMW', WDD: 'Mercedes-Benz', WDB: 'Mercedes-Benz', WVW: 'Volkswagen', WAU: 'Audi', SAL: 'Land Rover', JM1: 'Mazda', JF1: 'Subaru', '5YJ': 'Tesla', MR0: 'Toyota (تايلند)', MHF: 'Toyota (إندونيسيا)', LVS: 'Ford (الصين)', '5NP': 'Hyundai (أمريكا)', '5XY': 'Kia (أمريكا)', '1N4': 'Nissan (أمريكا)', '1N6': 'Nissan (شاحنة)' };
const MAKE_GROUP = m => /Chevrolet|GMC|Cadillac|Buick/.test(m) ? 'GM' : /Ford/.test(m) ? 'Ford' : /Toyota|Lexus/.test(m) ? 'Toyota' : m.split(' ')[0];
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
  const make = WMI[vin.slice(0, 3)] || WMI[vin.slice(0, 2)] || null;
  return { valid: true, vin, checkOk: vin[8] === cd, make, group: make ? MAKE_GROUP(make) : null, year, wmi: vin.slice(0, 3), serial: vin.slice(11), engine: gmTruckEngine(vin, year) };
}
// GM full-size trucks and SUVs (GMT900, 2007–2013): the 8th character of the VIN is the engine.
// Only the codes confirmed for those years; anything else stays unknown.
const GMT900_ENG = { X: [4.3, 6, 'LU3 4.3L V6'], A: [4.8, 8, 'L20 4.8L V8'], 0: [5.3, 8, 'LMG 5.3L V8'], 3: [5.3, 8, 'LC9 5.3L V8'], 2: [6.2, 8, 'L9H 6.2L V8'], F: [6.2, 8, 'L94 6.2L V8'] };
function gmTruckEngine(vin, year) {
  if (!/^[123]G[CTNK]/.test(vin) || !year || year < 2007 || year > 2013) return null;
  const c = vin[7];
  if (year < 2010 && c !== 'X') return null;
  const e = GMT900_ENG[c]; return e ? { disp: e[0], cyl: e[1], name: e[2], src: 'vin' } : null;
}
