// Cuts lines [from..to] (1-based, inclusive) out of one module and appends them to another.
// node tools/extract.mjs <src> <dst> <from> <to>      paths relative to car-tech/js
// Imports are fixed afterwards (by hand inside the two modules, tools/move-names.mjs for the callers).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const JS = join(dirname(fileURLToPath(import.meta.url)), '..', 'car-tech/js');
const [src, dst, a, b] = process.argv.slice(2);
const lines = readFileSync(join(JS, src), 'utf8').split('\n');
const cut = lines.splice(+a - 1, +b - +a + 1);
writeFileSync(join(JS, src), lines.join('\n'));
mkdirSync(dirname(join(JS, dst)), { recursive: true });
const before = existsSync(join(JS, dst)) ? readFileSync(join(JS, dst), 'utf8').replace(/\n*$/, '\n\n') : '';
writeFileSync(join(JS, dst), before + cut.join('\n') + '\n');
console.log(`${cut.length} lines ${src} → ${dst}: ${cut[0].slice(0, 60)} … ${cut.at(-1).slice(0, 60)}`);
