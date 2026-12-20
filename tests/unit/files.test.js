// The offline cache must list exactly the app's files, and every relative import must point at a real file:
// a wrong path is a white screen on the iPhone, a missing cache entry is a broken update.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = d => readdirSync(join(root, d)).flatMap(f => { const x = `${d}/${f}`; return statSync(join(root, x)).isDirectory() ? walk(x) : [x]; });
const appJs = walk('car-tech/js').filter(f => f.endsWith('.js'));
const sw = readFileSync(join(root, 'car-tech-sw.js'), 'utf8');
const cached = [...sw.matchAll(/'((?:index\.html|car-tech\/)[^']*)'/g)].map(m => m[1]);

test('every cached path exists', () => {
  for (const f of cached) assert.ok(existsSync(join(root, f)), `missing: ${f}`);
});
test('every app module is cached', () => {
  for (const f of appJs) assert.ok(cached.includes(f), `not cached: ${f}`);
});
test('every relative import resolves to a file', () => {
  for (const f of appJs) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const m of src.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      assert.ok(existsSync(resolve(join(root, dirname(f)), m[1])), `${f}: ${m[1]}`);
    }
  }
});
test('index.html loads an existing entry module', () => {
  const src = readFileSync(join(root, 'index.html'), 'utf8').match(/<script type="module" src="([^"]+)"/)[1];
  assert.ok(existsSync(join(root, src)), src);
});
