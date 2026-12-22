// A small encrypted pipe over public MQTT relays (WebSocket). The relay only carries sealed bytes: the topic and the
// key both come from the pairing code, which never leaves the two ends.
export const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const te = new TextEncoder(), td = new TextDecoder();
const sha = s => crypto.subtle.digest('SHA-256', te.encode(s));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const through = async (d, S) => new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(S)).arrayBuffer());

export const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');
export const goodCode = c => /^[\w-]{32}$/.test(c || '');
// What a person really pasted → { code }, or { why } in words. The code itself is never repeated: messages are recorded.
export function cleanCode(raw) {
  let s = String(raw ?? '').replace(/[\s\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff"'`´«»\u2018-\u201f]/g, '');
  s = (s.match(/[?&]cast=([^&#]*)/)?.[1] ?? s).replace(/[\u2010\u2011\u2212]/g, '-');
  if (!s) return { why: 'خانة الرمز فاضية، الصق رمز البث' };
  if (/[^\w–—-]/.test(s)) return { why: 'الرمز فيه حرف مو مسموح. المسموح: حروف إنجليزية وأرقام و - و _' };
  // iPhones turn - and -- into one long dash: taken only when a single reading gives 32
  const dash = (s.match(/[–—]/g) || []).length, miss = 32 - s.length;
  if (miss > 0 && miss < dash) return { why: 'الجوال غيّر الشرطات (-) اللي في الرمز، انسخه من جديد' };
  if (miss && miss !== dash) return { why: `الرمز ${s.length} حرف، والمفروض 32` };
  return { code: s.replace(/[–—]/g, miss ? '--' : '-') };
}
export async function room(code) {
  if (!goodCode(code)) throw new Error('رمز البث غير صحيح');
  const id = [...new Uint8Array(await sha('fani-cast-topic|' + code))].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join('');
  return { topic: 'fc/' + id, key: await crypto.subtle.importKey('raw', await sha('fani-cast-key|' + code), 'AES-GCM', false, ['encrypt', 'decrypt']) };
}
export async function seal(key, obj) {
  const zip = typeof CompressionStream !== 'undefined'; // older iPhones send it unpacked
  const raw = te.encode(JSON.stringify(obj)), iv = crypto.getRandomValues(new Uint8Array(12));
  const body = cat([zip ? 1 : 0], zip ? await through(raw, new CompressionStream('gzip')) : raw);
  return cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body)));
}
export async function open(key, box) {
  const d = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.slice(0, 12) }, key, box.slice(12)));
  return JSON.parse(td.decode(d[0] ? await through(d.slice(1), new DecompressionStream('gzip')) : d.slice(1)));
}

/* ---------- MQTT 3.1.1, only what is needed ---------- */
const str = s => { const b = te.encode(s); return cat([b.length >> 8, b.length & 255], b); };
const pkt = (head, ...parts) => { const b = cat(...parts), len = []; let n = b.length; do { len.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return cat([head], len, b); };
// Whole packets out of a stream that may cut them anywhere; the rest waits in state.buf.
export function packets(state, chunk) {
  state.buf = cat(state.buf, new Uint8Array(chunk)); const out = [];
  for (;;) {
    let n = 0, i = 1, m = 1, done = false;
    for (; i < state.buf.length && i < 5; i++) { n += (state.buf[i] & 127) * m; m *= 128; if (!(state.buf[i] & 128)) { done = true; i++; break; } }
    if (!done || state.buf.length < i + n) return out;
    const raw = state.buf.slice(0, i + n), body = raw.slice(i), p = { type: raw[0] >> 4, raw, body };
    if (p.type === 3) { const l = body[0] << 8 | body[1], q = raw[0] >> 1 & 3; p.topic = td.decode(body.slice(2, 2 + l)); p.id = q ? body[2 + l] << 8 | body[3 + l] : 0; p.data = body.slice(2 + l + (q ? 2 : 0)); }
    if (p.type === 4) p.id = body[0] << 8 | body[1];
    out.push(p); state.buf = state.buf.slice(i + n);
  }
}
// Keeps one line open for good: reconnects, swaps relays, and repeats what the relay did not confirm.
export function relay({ urls = RELAYS, subs = [], id = 'fc' + newCode().replace(/\W/g, '').slice(0, 18), keep = false, retry = 2000, onMsg, onState, WS = WebSocket }) {
  const MAX = 900; let ws = null, n = 0, next = 1, stopped = false, last = 0, timer = null, fails = 0; const wait = [];
  const r = { up: false, url: '', lost: 0, get waiting() { return wait.length; }, publish, stop, wake };
  const set = up => { if (r.up !== up) { r.up = up; onState?.(up); } };
  const push = () => { if (r.up) for (const q of wait.slice(0, 20)) if (!q.sent) { q.sent = true; ws.send(pkt(0x32, str(q.topic), [q.id >> 8, q.id & 255], q.data)); } };
  function publish(topic, data) {
    wait.push({ topic, data, id: next, sent: false }); next = next % 65535 + 1;
    if (wait.length > MAX) { wait.shift(); r.lost++; }
    push();
  }
  function dial() {
    if (stopped) return;
    const s = ws = new WS(r.url = urls[n % urls.length], 'mqtt'), st = { buf: new Uint8Array(0) }; let over = false; s.binaryType = 'arraybuffer'; last = Date.now();
    const end = () => { if (over) return; over = true; set(false); for (const q of wait) q.sent = false; if (stopped) return; n++; timer = setTimeout(dial, Math.min(retry * 2 ** Math.min(fails++, 3), 15000)); };
    s.end = end;
    s.onopen = () => s.send(pkt(0x10, str('MQTT'), [4, keep ? 0 : 2, 0, 60], str(id)));
    s.onclose = s.onerror = () => { try { s.close(); } catch {} end(); };
    s.onmessage = e => {
      last = Date.now();
      for (const p of packets(st, e.data)) {
        if (p.type === 2) { if (p.body[1]) { s.close(); return; } fails = 0; subs.forEach((t, i) => s.send(pkt(0x82, [0, i + 1], str(t), [1]))); set(true); push(); }
        if (p.type === 4) { const i = wait.findIndex(q => q.id === p.id); if (i >= 0) wait.splice(i, 1); push(); }
        if (p.type === 3) { if (p.id) s.send(new Uint8Array([0x40, 2, p.id >> 8, p.id & 255])); onMsg?.(p.topic, p.data); }
      }
    };
  }
  const beat = setInterval(() => { if (!ws || stopped) return; if (Date.now() - last > 45000) { last = Date.now(); const s = ws; try { s.close(); } catch {} s.end(); } else if (r.up) ws.send(new Uint8Array([0xc0, 0])); }, 15000);
  // back from the background: a socket the phone froze looks open and is dead
  function wake() { if (!stopped && r.up && Date.now() - last > 20000) { const s = ws; try { s.close(); } catch {} s.end(); } }
  function stop() { stopped = true; clearInterval(beat); clearTimeout(timer); try { if (r.up) ws.send(new Uint8Array([0xe0, 0])); ws?.close(); } catch {} set(false); }
  dial(); return r;
}
