// The playground must render exactly what Lynq renders. Runs the WebAssembly build
// (public/engine/lynq.wasm.gz, from `make playground-wasm`) on the inputs of the Go golden
// test (internal/render/testdata/customer-web.input.json + examples/customer-web) and fails
// unless its output equals internal/render/testdata/customer-web.golden.json.
// Run: node scripts/check-wasm.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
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

// A bad input must come back as an error, not crash the runtime.
const bad = render({ hub: 'spec: [', forms: [], records: [], namespace: '' });
if (!bad.error) {
  console.error('check-wasm: a malformed LynqHub did not return an error');
  process.exit(1);
}

console.log(`check-wasm: OK (${got.nodes.length} nodes, ${got.inactive.length} inactive, same as Go)`);
process.exit(0);
