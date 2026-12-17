// The playground must render exactly what Lynq renders. Runs the WebAssembly build
// (public/engine/lynq.wasm.gz, from `make playground-wasm`) on the inputs of the Go golden
// test (internal/render/testdata/customer-web.input.json + examples/customer-web) and fails
// unless its output equals internal/render/testdata/customer-web.golden.json.
//
// It also runs lynqSync, the Playground's hub sync: the example's rows.sql loaded into SQLite
// (sql.js, the build the Playground serves), read with the query Lynq's MySQL adapter builds
// (internal/datasource/query). The result must be the same golden output, and the query the
// adapter's.
// Run: node scripts/check-wasm.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import initSqlJs from 'sql.js';
import { loadEngine, repoRoot } from './lib/lynq-engine.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const render = await loadEngine();

const input = JSON.parse(read('internal/render/testdata/customer-web.input.json'));
const got = render({
  hub: read('examples/customer-web/lynqhub.yaml'),
  forms: [read('examples/customer-web/lynqform.yaml')],
  records: input.records,
  namespace: input.namespace,
});
const want = JSON.parse(read('internal/render/testdata/customer-web.golden.json'));

if (!isDeepStrictEqual(got, want)) {
  console.error('check-wasm: the WebAssembly build renders differently from Go.');
  console.error('got:', JSON.stringify(got, null, 2).slice(0, 2000));
  process.exit(1);
}

// The Playground's sync: Lynq's query on SQLite, loaded from the example's rows.sql.
const SQL = await initSqlJs();
const db = new SQL.Database();
db.exec(read('examples/customer-web/rows.sql'));
globalThis.lynqQuery = (sql) => {
  try {
    const [r] = db.exec(sql);
    return JSON.stringify({ rows: r ? r.values.map((v) => v.map((x) => (x === null ? null : String(x)))) : [] });
  } catch (e) {
    return JSON.stringify({ error: e.message });
  }
};
const synced = JSON.parse(
  globalThis.lynqSync(JSON.stringify({ hub: read('examples/customer-web/lynqhub.yaml'), forms: [read('examples/customer-web/lynqform.yaml')], namespace: input.namespace })),
);
const { query, ...syncedResult } = synced;
if (!isDeepStrictEqual(syncedResult, want)) {
  console.error('check-wasm: lynqSync on rows.sql renders differently from Go.');
  console.error('got:', JSON.stringify(synced, null, 2).slice(0, 2000));
  process.exit(1);
}
const wantQuery = 'SELECT `id`, `active`, `image`, `plan` FROM `customers`';
if (query !== wantQuery) {
  console.error(`check-wasm: lynqSync ran ${JSON.stringify(query)}, want the adapter's ${JSON.stringify(wantQuery)}`);
  process.exit(1);
}

// A bad input must come back as an error, not crash the runtime.
const bad = render({ hub: 'spec: [', forms: [], records: [], namespace: '' });
if (!bad.error) {
  console.error('check-wasm: a malformed LynqHub did not return an error');
  process.exit(1);
}

console.log(`check-wasm: OK (${got.nodes.length} nodes, ${got.inactive.length} inactive, same as Go; lynqSync on rows.sql too)`);
process.exit(0);
