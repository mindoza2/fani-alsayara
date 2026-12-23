// Any car with no profile of its own: standard OBD-II and UDS only. Every other profile starts from this one.
export default {
  id: 'generic',
  label: 'عام (OBD-II القياسي)',
  group: null,
  match: null,
  engineFromVin: () => null,
  // classic charging: an alternator held at a fixed set point (SAE practice; confidence: sure)
  charging: () => ({ strategy: 'classic', ok: [13.5, 14.8], warn: [13.0, 15.2], note: '' }),
  addressRanges: [],
  moduleName: () => null,
  codes: {}, // the maker's own codes: {code: {text, conf, src, k?, link?, lost?}}, k = what it tests (analysis/knowledge.js)
  bulletins: () => [], // (vehicle) → the maker's bulletins that change where to look first
  gates: [], // [{test, name, by}]: which fault stops which self-test
  limits: () => null, // (vehicle) → {src, rows}: where this car's computer sets a code
  subText: null, // (hex) → meaning of the maker's own fault sub-type, for codes read with readDtcs
  readDtcs: null, // (elm, mod) → {proto, dtcs, error}: the maker's own request, for computers that refuse the standard ones
  unreachable: [],
  enhanced: null,
};

// World manufacturer identifiers (VIN positions 1–3). Source: SAE J1044 / NHTSA vPIC lists; confidence: sure.
export const WMI = { '1G1': 'Chevrolet', '1GC': 'Chevrolet (شاحنة)', '1GT': 'GMC (شاحنة)', '1GN': 'Chevrolet', '1GK': 'GMC', '1GY': 'Cadillac', '2GC': 'Chevrolet (كندا)', '2GT': 'GMC (كندا)', '3GC': 'Chevrolet (المكسيك)', '3GT': 'GMC (المكسيك)', '3GN': 'Chevrolet (المكسيك)', '1FT': 'Ford (شاحنة)', '1FA': 'Ford', '1FM': 'Ford', '1C4': 'Chrysler/Jeep', '1C6': 'Ram', '1J4': 'Jeep', '2T1': 'Toyota (كندا)', '4T1': 'Toyota (أمريكا)', '5TD': 'Toyota (أمريكا)', '5TF': 'Toyota (أمريكا)', JTD: 'Toyota', JTE: 'Toyota', JTM: 'Toyota', JTN: 'Toyota', JT2: 'Toyota', JN1: 'Nissan', JN8: 'Nissan', JHM: 'Honda', JHL: 'Honda', KMH: 'Hyundai', KNA: 'Kia', KND: 'Kia', WBA: 'BMW', WDD: 'Mercedes-Benz', WDB: 'Mercedes-Benz', WVW: 'Volkswagen', WAU: 'Audi', SAL: 'Land Rover', JM1: 'Mazda', JF1: 'Subaru', '5YJ': 'Tesla', MR0: 'Toyota (تايلند)', MHF: 'Toyota (إندونيسيا)', LVS: 'Ford (الصين)', 'KMH': 'Hyundai', 'KM8': 'Hyundai (SUV)', 'KMT': 'Genesis', 'KNA': 'Kia', 'KND': 'Kia (SUV)', '5NP': 'Hyundai (أمريكا)', '5XY': 'Kia (أمريكا)', '1N4': 'Nissan (أمريكا)', '1N6': 'Nissan (شاحنة)',
  // checked one by one in NHTSA vPIC; 6T1, MAL and LSG in the Wikibooks WMI list
  '1G4': 'Buick', '1G6': 'Cadillac', '2G1': 'Chevrolet (كندا)', '2GN': 'Chevrolet (كندا)', '6G1': 'Chevrolet (أستراليا)', KL1: 'Chevrolet (كوريا)', LSG: 'Cadillac/Buick/Chevrolet (الصين)',
  '6T1': 'Toyota (أستراليا)', NMT: 'Toyota (تركيا)', MAL: 'Hyundai (الهند)', VF3: 'Peugeot', LGX: 'BYD', ZFA: 'Fiat' };

// Make names offered when the user types the car's details by hand.
export const KNOWN_MAKES = ['Chevrolet', 'GMC', 'Cadillac', 'Ford', 'Toyota', 'Lexus', 'Nissan', 'Hyundai', 'Kia', 'Honda', 'Mazda', 'Mitsubishi', 'BMW', 'Mercedes-Benz', 'Volkswagen', 'Audi', 'Jeep', 'Dodge', 'Ram'];

// The family a make belongs to (several brands share one maker's computers and codes).
export const groupOf = m => /Chevrolet|GMC|Cadillac|Buick/.test(m) ? 'GM' : /Ford/.test(m) ? 'Ford' : /Toyota|Lexus/.test(m) ? 'Toyota' : m.split(' ')[0];
