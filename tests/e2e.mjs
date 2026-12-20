// Runs every audit/ browser script one at a time on the phone and desktop views and counts passed checks.
// node tests/e2e.mjs            → writes tests/baseline.json
// node tests/e2e.mjs --compare  → fails if any script passes fewer checks than the baseline
// node tests/e2e.mjs session    → only the named scripts
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const compare = args.includes('--compare');
const only = args.filter(a => !a.startsWith('--'));
const names = only.length ? only : readdirSync(join(root, 'audit')).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3));
const basePath = join(root, 'tests', 'baseline.json');
const base = existsSync(basePath) ? JSON.parse(readFileSync(basePath, 'utf8')) : {};
const out = {};
let worse = 0;
for (const n of names) for (const vp of ['mobile', 'desktop']) {
  const run = () => spawnSync(process.execPath, [join(root, 'audit', n + '.js')], { cwd: root, env: { ...process.env, VP: vp === 'desktop' ? 'desktop' : '' }, encoding: 'utf8', timeout: 600000 });
  let r = run();
  // the first page load sometimes stalls on the external font request; one retry, never more
  if (r.status !== 0 && /page\.goto: Timeout/.test((r.stdout || '') + (r.stderr || ''))) r = run();
  const log = (r.stdout || '') + (r.stderr || '');
  const pass = (log.match(/✓/g) || []).length;
  // the scripts report failures in different shapes: "✗ …", JSON "ASSERT …", "<NAME> FAIL", or a crash stack
  const fails = [...new Set([
    ...[...log.matchAll(/^✗ ([^{\n]*)/gm)].map(m => m[1].trim()),
    ...[...log.matchAll(/"ASSERT ([^"]*)"/g)].map(m => 'ASSERT ' + m[1].replace(/: \d+$/, '')),
    ...[...log.matchAll(/^([A-Z ]+ FAIL)$/gm)].map(m => m[1]),
    ...(r.status !== 0 && /Node\.js v\d/.test(log) ? ["CRASH"] : []),
  ])].sort();
  const key = `${n}-${vp}`;
  out[key] = { pass, exit: r.status, fails };
  writeFileSync(join(root, '.superpowers', `e2e-${key}.log`), log);
  const b = base[key];
  const newFails = b ? fails.filter(f => !b.fails?.includes(f)) : [];
  const flag = compare && b && (pass < b.pass || newFails.length) ? `  ✗ أسوأ من خط الأساس (pass ${b.pass}) ${newFails.join(' | ')}` : '';
  if (flag) worse++;
  console.log(`${key.padEnd(20)} pass=${String(pass).padStart(3)} exit=${r.status} fails=${fails.length}${flag}`);
}
if (!compare) writeFileSync(basePath, JSON.stringify({ ...base, ...out }, null, 1) + '\n');
process.exit(worse ? 1 : 0);
