// Guard: knowledge about one maker lives only in car-tech/js/makes/. Anywhere else, a make name in a
// condition, a list or an import is a bug waiting for the next car. A line that must stay (protocol
// names, a help example) carries a `make-ok:` comment saying why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const JS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'car-tech', 'js');
const walk = d => readdirSync(d).flatMap(f => { const x = join(d, f); return statSync(x).isDirectory() ? walk(x) : [x]; });
const MAKE = 'GM|Chevrolet|GMC|Cadillac|Buick|Hyundai|Kia|Genesis|Toyota|Lexus|Ford|Nissan|Honda|GMT900';
const RULES = [
  [new RegExp(`['"\`](${MAKE})\\b`), 'make name in a string'],
  [new RegExp(`/[^/\\n]*\\b(${MAKE})\\b[^/\\n]*/\\.test`), 'make name in a regex test'],
  [/\bgroup\s*[!=]==?\s*['"]/, 'condition on vehicle.group'],
  [/from\s+['"][./]*makes\/(?!index\.js)/, 'import from a make folder (use makes/index.js)'],
];

test('no make-specific code outside makes/', () => {
  const bad = [];
  for (const f of walk(JS).filter(x => x.endsWith('.js') && !x.includes(join('js', 'makes')))) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/make-ok:/.test(line)) return;
      const code = line.replace(/^\s*\/\/.*$/, '');
      for (const [re, why] of RULES) if (re.test(code)) bad.push(`${f.slice(JS.length + 1)}:${i + 1} ${why}: ${line.trim().slice(0, 90)}`);
    });
  }
  if (bad.length) console.log(bad.join('\n'));
  assert.equal(bad.length, 0, `${bad.length} make-specific lines outside makes/`);
});
