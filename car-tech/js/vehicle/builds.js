// Known builds: cars whose owner told us what is really in them. Whoever reads the car's VIN gets the
// real engine and modifications, so the analysis and the reports judge the car that exists, not the one
// the VIN describes. Stored encrypted (this repository is public): the key comes from the VIN itself
// (PBKDF2 → AES-GCM) and the entry is found by a hash of the VIN, so neither the VIN nor the details
// appear here in plain text. Anyone who has the VIN can read its entry — that is the point.
const ENC = {
  '97cf2bf2411a41cf38fca21001ef3aee7afc647d052f28c72912525b18918590': 'xmhWrJ3LhchG5FAaHrROuM0BKxnA99fbHiRsoAOuo0ylveOECeG6JojNKtWLe5BEx89CWQejxAYXK47cIaR38q4tHpZRKiE1QKrwEKfXI0VMuEZc8BcIYZoB6KMONNOL/F3t78FjoVtBmcGEWhRaYdiGHfkyl15nai6Y0O1lAEb8A/ZRbQTLYuFSUO2+efG+0crwHk4wEd90PrGWY+/vE5RcMOTQPABKcVsvDyszyigv37X+6Wy6F+D7ukmI2ipiLS5nObK43OqQ8AkQs3/LShBvJhm1Q0bMLiJ0e/xJCwsalHU9P9m7DjfwWivaQxzp6NQxky0szVK1fKFzjA6gtuz0o8N0E6ZAXBh7cOLuzagtXTncVhoSDZJjI3bErbLTv8KcgfGU5a99yE7g8zVBKItHAv9VSYHwIROcqCgZm8i8XSG+SWo2A5h0XYp6e0QY2sazyELuUv3xCse57bXRZpiMOBzCarg8imMKpsyRcIfIj8SMBi1DdKb4NxhqFxfMbmrOMo5fW3a8r7UbFiaT5eUn7IRMoKYccEU17CgHbfjiSBWYklfGgxtURDUyp4pHfmwIAUmoLqP77ri8YUsZSzZWOfCbSMSDpRIrVEoQaFtwKRn1vtfT4v8g3X+xyxdTb0vuFzFor8UUAijd996XarVLZsI2QldgXF7dXTINm25X1IgvOUvheQLHI4YuaRfrX5eLMUlx4/SPifyl8Gz+VgjWLjLSa954/TWOHOOAlFrCzBX02Verlhc7MCB1pT0df2Ei0a2ZEJLH6w5S6X7TM9yr5TvffdbKDzifrutuCHdqy3WIfPmFxBE0X3gMSrqPkFOhvbRaFrb+lV3tqJF4HXP+mOGiQ3A8yFjGa9dJvuMJHUdMB9gqAixg7xtmI0KPIMUhANUtfrlPyT6Kpehy0xf5s5T1ZRenzPAa1uiNpmZ/4rDMi68pBFpRRs+pt1RdWRZv9A/EOpJaumFkCiMGfcjdv2f3rLBAZjx97C4FEvfnmAOU3Ccgv02z3IC4NFZOfeaZqdZcgCOoOajwloQHQU5i2YP2Px3lKnvXc1iC5NUQuxNLcJVkXJ7ChaH6lecEKZ/8AM1O31yTzKDMLj96RtMZ0MbrZvwU7trlcZyRrikaET54Q/26BDBmIp0/3Ad8BgGwiPd2KijSL++e+TgieqrAPyBnjdmra8zwJ0rSxJ8MBiRxdcJojHaGtdzN3y2u7Qx4Ar9s2OGkHb0EXaBUrgGvkMEiz9w6a3a3aN6OEWH1mltnPgg3pIdcg+fqBmdm4ABKo3rVgC4UJd/y1nmXgoBbquodbkJiVvKCXkzKZ3WOQfLCB9yhQn0fcLA7t9BfPyVjKPSu+vRNJ5LZE5kKWQRWovh73vAOUi32ZKCMdAI2sMELEw40J3DYUscUqCUH9gN1N9lLwFLFunxZE4zN9+Qx0HFy+UWdgV8PN4jsDzv75MIyBU0G5rYT0/Wz0CWH8t9M0yBcCBUqyII1ycsg3XgVhMLW/bEA6dDed40YfVjdOFUNexFKjJTw61HCaWZDIUi4vhWPHK/F4PgyUW7c9krM75X5w/upkKQy2PDg++rOX5WRdESi39PBMXhxrllKaQWrd58tQis1PRCBfPZnP1nm5Ykw2JwOxOyEIclPJcxcfh7/BnlZI2d0Y15HK6nvnETgUfiqncXyCd1OipQQUb5w3YHj0bnPFm/x6WVtRIaTAs8bk6HgTrQddMTym6W9exgfyiUXWvoqSAZD',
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
