// Serves SQLite (sql.js, compiled to WebAssembly) from /sqlite/ for the Playground's table, the way
// /engine/ serves Lynq's. Copied from node_modules before every build; never committed.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public/sqlite');
mkdirSync(out, { recursive: true });
for (const f of ['sql-wasm.js', 'sql-wasm.wasm']) copyFileSync(join(root, 'node_modules/sql.js/dist', f), join(out, f));
console.log('copy-sqlite: public/sqlite/sql-wasm.{js,wasm}');
