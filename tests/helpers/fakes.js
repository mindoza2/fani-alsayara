// Shared fakes for the tests: page globals, a scripted ELM327, and a Web Bluetooth device bridged to the app's own demo car.
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document ??= { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] };
globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {};
globalThis.window ??= globalThis; globalThis.isSecureContext = true;
const { Elm } = await import('../../car-tech/js/hw/elm.js');
const { DemoTransport } = await import('../../car-tech/js/hw/transport.js');

// answer(cmd, sent) → the adapter's text; undefined = OK for AT, NO DATA for the car
export const adapter = answer => {
  const sent = [], elm = new Elm({ write: async t => { const c = t.trim(); sent.push(c); const a = answer(c, sent) ?? (/^AT/.test(c) ? 'OK' : 'NO DATA'); setImmediate(() => elm._onData(a + '\r\r>')); } });
  elm.isCan = true; elm.proto = 6; return { elm, sent };
};
// setup(demo): change what the demo car answers. discDelay: the "disconnected" event arrives that late.
export function fakeDevice(setup = () => {}, discDelay = 0) {
  const demo = new DemoTransport(); setup(demo); demo.connected = true;
  // the demo car without its made-up delay per command
  demo.write = async text => { for (const c of text.split('\r').map(x => x.trim()).filter(Boolean)) { const out = demo.handle(c.toUpperCase().replace(/\s+/g, '')); await new Promise(setImmediate); demo.onData((demo.s.echo ? c + '\r' : '') + out + '\r\r>'); } };
  const listeners = [], notify = new Set(), enc = new TextEncoder(), dec = new TextDecoder();
  demo.onData = t => { const v = enc.encode(t); for (let i = 0; i < v.length; i += 20) for (const f of [...notify]) f({ target: { value: new DataView(v.buffer.slice(i, i + 20)) } }); };
  let q = Promise.resolve(), b = '';
  const w = { uuid: '0000fff2-0000-1000-8000-00805f9b34fb', properties: { writeWithoutResponse: true }, async writeValueWithoutResponse(p) { if (!dev.gatt.connected) throw new Error('GATT disconnected'); b += dec.decode(p); if (b.includes('\r')) { const x = b; b = ''; q = q.then(() => demo.write(x)); } } };
  const n = { uuid: '0000fff1-0000-1000-8000-00805f9b34fb', properties: { notify: true }, async startNotifications() {}, addEventListener(_, f) { notify.add(f); }, removeEventListener(_, f) { notify.delete(f); } };
  const dev = {
    name: 'FAKE', demo, handlers: notify, addEventListener(_, f) { listeners.push(f); },
    gatt: {
      connected: false, connects: 0,
      async connect() { this.connected = true; this.connects++; return { getPrimaryServices: async () => [{ uuid: '0000fff0-0000-1000-8000-00805f9b34fb', getCharacteristics: async () => [w, n] }] }; },
      disconnect() { if (!this.connected) return; this.connected = false; const f = () => listeners.forEach(x => x({})); discDelay ? setTimeout(f, discDelay) : f(); },
    },
  };
  return dev;
}
const next = [];
export const useDevice = d => next.push(d);
Object.defineProperty(globalThis.navigator, 'bluetooth', { value: { requestDevice: async () => next.shift() }, configurable: true });
// wrap the demo car's answers: over(cmd) returns text to replace its answer, or undefined to keep it
export const answers = over => demo => { const h = demo.handle.bind(demo); demo.handle = c => over(c) ?? h(c); };
// visible text of a report page
export const textOf = html => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
