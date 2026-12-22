// Receives the live broadcast on the owner's computer. node tools/cast-listen.mjs <folder outside the repository>
// Makes the pairing code once (<folder>/code.txt), writes everything to <folder>/<day>.ndjson, prints only what matters.
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RELAYS, room, relay, seal, open, newCode } from '../car-tech/js/common/relay.js';

const dir = process.argv[2]; if (!dir) { console.error('folder?'); process.exit(2); }
mkdirSync(dir, { recursive: true });
const cf = join(dir, 'code.txt'); if (!existsSync(cf)) writeFileSync(cf, newCode());
const { topic, key } = await room(readFileSync(cf, 'utf8').trim()), seen = new Set(), next = {};
const time = t => new Date(t).toTimeString().slice(0, 8), say = (t, ...a) => console.log(time(t), ...a);
let chain = Promise.resolve(); const shown = new Set();
const got = async d => {
  let m; try { m = await open(key, d); } catch { return; }
  const k = m.sid + m.seq; if (seen.has(k)) return; seen.add(k);
  if (next[m.sid] != null && m.seq > next[m.sid]) say(Date.now(), `فجوة: ضاعت ${m.seq - next[m.sid]} دفعة`);
  next[m.sid] = Math.max(next[m.sid] ?? 0, m.seq + 1);
  appendFileSync(join(dir, new Date().toISOString().slice(0, 10) + '.ndjson'), m.q.map(([t, kind, v]) => JSON.stringify({ t, sid: m.sid, kind, v })).join('\n') + '\n');
  for (const [t, kind, v] of m.q) {
    if (['start', 'stop', 'error', 'console', 'conn', 'page'].includes(kind)) say(t, kind, JSON.stringify(v).slice(0, 400));
    if (kind === 'toast' && v.kind !== 'ok') say(t, 'toast', v.msg);
    if (kind === 'state' && v.verdictError) say(t, 'verdict error', v.verdictError.slice(0, 400));
    if (kind === 'screen') for (const f of v.faults) { const id = v.where + f; if (!shown.has(id)) { shown.add(id); say(t, 'screen', v.where, f); } }
  }
};
// the phone picks either relay, so listen on both; the relay keeps messages for this name while the line is down
const lines = RELAYS.map((u, i) => relay({ urls: [u], subs: [topic], keep: true, id: 'fl' + topic.slice(3, 21), onMsg: (_, d) => { chain = chain.then(() => got(d)); }, onState: up => say(Date.now(), up ? 'جاهز' : 'انقطع', 'وسيط', i + 1) }));
const here = async () => { const b = await seal(key, { here: Date.now() }); for (const l of lines) if (l.up) l.publish(topic + '/here', b); };
setInterval(here, 12000); setTimeout(here, 3000);
