// Repoints imports after exported names moved from one module to another.
// node tools/move-names.mjs <oldModule> <newModule> name1,name2,...
//   paths relative to car-tech/js, e.g.  scan/core.js live/poll.js startLive,stopLive
// Every `import { … } from '<old>'` that pulls one of the names gets those names moved into an import of
// <new> (merged into an existing one when there is). The modules themselves are edited by hand.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const JS = join(root, 'car-tech/js');
const [oldMod, newMod, list] = process.argv.slice(2);
if (!list) { console.error('usage: move-names <old> <new> a,b,c'); process.exit(2); }
const names = new Set(list.split(','));
const abs = m => resolve(JS, m);
const p = s => s.split('\\').join('/');
const relTo = (file, target) => { const r = p(relative(dirname(file), target)); return r.startsWith('.') ? r : './' + r; };
const walk = d => readdirSync(d).flatMap(f => { const x = join(d, f); return statSync(x).isDirectory() ? walk(x) : [x]; });
const files = [...walk(JS), ...walk(join(root, 'tests', 'unit'))].filter(f => f.endsWith('.js'));
const spec = s => s.split(',').map(x => x.trim()).filter(Boolean);
let changed = 0;
for (const file of files) {
  if (abs(newMod) === file) continue; // the new module itself does not import its own names
  let src = readFileSync(file, 'utf8');
  const re = /import\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2;?/g;
  let moved = [];
  src = src.replace(re, (m, inner, q, path) => {
    if (resolve(dirname(file), path) !== abs(oldMod)) return m;
    const parts = spec(inner);
    const take = parts.filter(x => names.has(x.split(/\s+as\s+/)[0]));
    if (!take.length) return m;
    moved.push(...take);
    const keep = parts.filter(x => !take.includes(x));
    return keep.length ? `import { ${keep.join(', ')} } from ${q}${path}${q};` : '';
  });
  if (!moved.length) continue;
  const target = relTo(file, abs(newMod));
  const existing = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*(['"])${target.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\2;?`);
  if (existing.test(src)) src = src.replace(existing, (m, inner, q) => `import { ${[...spec(inner), ...moved].join(', ')} } from ${q}${target}${q};`);
  else src = src.replace(/^((?:import[^\n]*\n)*)/, `$1import { ${moved.join(', ')} } from '${target}';\n`);
  src = src.replace(/^\n(?=import)/m, '');
  writeFileSync(file, src); changed++;
  console.log(p(relative(root, file)), '←', moved.join(', '));
}
console.log(`${changed} files`);
