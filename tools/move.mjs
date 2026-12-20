// One-off: moves car-tech/js/*.js into their sections and rewrites every import path that points at them.
// Usage: node tools/move.mjs            (git mv + rewrite)
//        node tools/move.mjs --dry      (print the plan only)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname, relative, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const JS = 'car-tech/js';
const MAP = {
  util: 'common/util', store: 'common/store',
  transport: 'hw/transport', elm: 'hw/elm',
  obd: 'protocol/obd', network: 'protocol/uds',
  'gm-enhanced': 'makes/gm/enhanced', 'wiring-gm': 'makes/gm/wiring',
  core: 'scan/core', session: 'live/session',
  analyst: 'analysis/analyst', diag: 'analysis/diag', dtcdb: 'analysis/dtcdb',
  ai: 'ai/ai',
  report: 'reports/scan-report', 'session-report': 'reports/session-report',
  app: 'ui/app', nav: 'ui/nav', widgets: 'ui/widgets',
  'views-core': 'ui/views-core', 'views-live': 'ui/views-live', 'views-tools': 'ui/views-tools',
  'views-wiring': 'ui/views-wiring', 'views-analyst': 'ui/views-analyst',
};
const dry = process.argv.includes('--dry');
const p = s => s.split('\\').join('/');
const rel = (fromFile, toFile) => { let r = p(relative(dirname(fromFile), toFile)); return r.startsWith('.') ? r : './' + r; };

// 1. move
for (const [o, n] of Object.entries(MAP)) {
  const from = `${JS}/${o}.js`, to = `${JS}/${n}.js`;
  console.log(`${from} → ${to}`);
  if (!dry) { mkdirSync(join(root, dirname(to)), { recursive: true }); execFileSync('git', ['mv', from, to], { cwd: root }); }
}
if (dry) process.exit(0);

// 2. imports inside the app: every module used flat './x.js' paths
const newPath = Object.fromEntries(Object.entries(MAP).map(([o, n]) => [o, `${JS}/${n}.js`]));
const walk = d => readdirSync(join(root, d)).flatMap(f => { const x = `${d}/${f}`; return statSync(join(root, x)).isDirectory() ? walk(x) : [x]; });
for (const file of walk(JS).filter(f => f.endsWith('.js'))) {
  const src = readFileSync(join(root, file), 'utf8');
  const out = src.replace(/(from\s*|import\s*\(\s*)(['"])\.\/([a-z-]+)\.js\2/g, (m, pre, q, name) =>
    newPath[name] ? `${pre}${q}${rel(file, newPath[name])}${q}` : m);
  if (out !== src) writeFileSync(join(root, file), out);
}
// 3. tests and audit scripts reference car-tech/js/<old>.js
for (const file of [...walk('tests'), ...walk('audit')].filter(f => /\.(m?js)$/.test(f))) {
  const src = readFileSync(join(root, file), 'utf8');
  const out = src.replace(/car-tech\/js\/([a-z-]+)\.js/g, (m, name) => newPath[name] || m);
  if (out !== src) writeFileSync(join(root, file), out);
}
// 4. entry point and offline cache list
const html = readFileSync(join(root, 'index.html'), 'utf8').replace(`${JS}/app.js`, newPath.app);
writeFileSync(join(root, 'index.html'), html);
const sw = readFileSync(join(root, 'car-tech-sw.js'), 'utf8');
const list = Object.values(newPath).map(f => `'${f}'`).join(', ');
const sw2 = sw.replace(/\.\.\.\[[^\]]*\]\.map\(f => `car-tech\/js\/\$\{f\}\.js`\)\]/, `${list}]`);
if (sw2 === sw) throw new Error('service worker FILES line not found');
writeFileSync(join(root, 'car-tech-sw.js'), sw2);
console.log('done');
