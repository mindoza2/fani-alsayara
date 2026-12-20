// Known builds: cars whose owner told us what is really in them. Whoever reads the car's VIN gets the
// real engine and modifications, so the analysis and the reports judge the car that exists, not the one
// the VIN describes. Stored encrypted (this repository is public): the key comes from the VIN itself
// (PBKDF2 → AES-GCM) and the entry is found by a hash of the VIN, so neither the VIN nor the details
// appear here in plain text. Anyone who has the VIN can read its entry — that is the point.
const ENC = {
  '97cf2bf2411a41cf38fca21001ef3aee7afc647d052f28c72912525b18918590': 'nfyQOgP625j5IhNmxsqVt3Z4/9LN3YJDFDKOPQTdBu0wYciRKqnDTd4j+nBBQJd3H0wUjdizxC5i7w+ja4/dm/otvywM6AVIBxyP9bcIfhkH8QeCbVqdlIyy3nCXxglgN580lIHSOv0v/705yBPqc+fQKnFKRqqCH4IAuUPqGtdOA+5Z1k/oaUl9oxw3An9Kb0WBZRalHok9nOEDK6+H1lf3akqLmqefKIgGKDAj8ex4p8PVEIn3ykvyvK44Y0Y0VU5mdjT14zk5OBSXYvIbo4KJ+n0mwFrfwbRnZvx9QnbnVoi7ZR4j+gnw/3YxD2l528aMlPZB7mryN1Yhj7YnmZGbflEMU1RAxjIVzUtqNdBUWH7/1JZ2W7SF/fppsn3dTIhM0jdO3w1X1GPvKQldz+g6cZcZcY+rj3K4JP6FWEZvwjfQ+ZenmXghDHPfCs3UCmxVGFKrGZgN/XVxxkjPi+g5aWY8znzkF5x/89hcRtyWj4EdRDOwL+mgQJTIMsgR5sKgHDQ5BMEK6cPaMmgQsDeCYpw0ZFvQEZl9ecw7QL6Xc1ESLo8QRHkfpmLi2J7bdRYSFNphnJBWROLmayjYe+pVq2oWoSjwmYRwj6I57T4j446JZegro2nqJ4RBBzdimB/kN5dYqJ/DQlLH2RVb9oeaBT9ZscUJxm0O7QPhBh/FgKaBp/Frkaa80KEmXxFH02GEKtnmtFKmSslUBL+KVWcR+eNXwmcLq0u8l21EtsKG9qN6rIUylN0GQM0HUqH736OhFXA0Ym2H+i2E/Y0Z8mwENKaG1jVN4vT8MIzwf/xdfFOTuifCZV20q0Myu342+hQFjRSwE+c90kMgqWE/d6BUDwvss0o0Dsd8WMRoaI74mpwTAwdF7ao/ln+CYpA5C1N6n9yjz6j9veBakiA3Yo0G/Vh/Y6N3en9f8KNJxNDZmJme9BGBjbkYnj6a8QG/Mev49AAoFjDQO7Vf9430j5UxHHKsP/DgX3PxogS2mgpiy18TSnT4bDinfnf+mXhHLxsXP6MH7vJmSvgO1ckENPmWT7yI0TSDn5vHrSOgKT28rBiXRUEXLaxyCN3n4CEFGBD3SI/AlEQdvxOB/P4b81HqXy51PidGRqgbZONmzQ2q1EmQKt8/v2UJo4vyN4CO6vkhyf0WIUNNzm/fSDdovyfZ2AOftoKDpofQ+/W59XvpGWDRIVtFBvI3apuj+Igne5DCYDkJ8kBmszOXeo9ri6h26dPnaXJf+SyP0hfREMdaK8L4bQn/m8L9/QD8HLQapOaDVLos7BjbvcIfEMPdnh9EfuRWkome3ZOfPkV/7CPuiwZllu6fji4tTzcEqpHZfO/fGaIOCkovz2Hk7c0IdKV8ckXlU/5IQjz4eZVViBefmrogG9uFO7vAGZ/30Pi/DYKKn3JU+SFpC7/E3Sah1jvnRH/wDfqiBQU/eS96674Q/lo4jcx8DoUOC7cgEPpT6p6LcoA89D0t/HzDQGtxY9D7y3OZysRfasfflZfAc3FvAHVUAnccbxUngTIgBRzHZEz+468pvgcLDbnIX5N/G3TFEfHVBVcOl8l9ByR/iHiPU4llU9mQbebJChs+XZmfj6ags3DsOQY6B01t/gA1HJVtG51DU+x/FV4Fh89skuzbXFK1/aqljQS/DBG6+yB0qgW9eDMr0RQTovNHCbJBiHo8AGft9Qs0XyC0A5r9wGTOkvaENbQVw5xbRxpd',
};
const te = new TextEncoder(), cache = new Map();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
// Resolves to the build of this VIN, or null. Never throws (no WebCrypto, wrong data → null).
export function loadBuild(vin) {
  vin = String(vin || '').trim().toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return Promise.resolve(null);
  if (!cache.has(vin)) cache.set(vin, (async () => {
    try {
      const c = globalThis.crypto?.subtle; if (!c) return null;
      const data = ENC[hex(await c.digest('SHA-256', te.encode('fani-build-id|' + vin)))];
      if (!data) return null;
      const raw = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
      const base = await c.importKey('raw', te.encode(vin), 'PBKDF2', false, ['deriveKey']);
      const key = await c.deriveKey({ name: 'PBKDF2', salt: te.encode('fani-build-v1'), iterations: 150000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      return JSON.parse(new TextDecoder().decode(await c.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12))));
    } catch { return null; }
  })());
  return cache.get(vin);
}
