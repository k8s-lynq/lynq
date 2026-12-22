// Renders the examples the site shows with Lynq's own rendering (the WebAssembly build of
// internal/render) and the `lynq render` CLI, before `next build`. Output: generated/render/site.json
// (gitignored; regenerated every build). Nothing on the site re-implements rendering in JS:
//   - playground: the customer-web inputs and their rendered result (shown before the engine loads)
//   - hero: the customers table schema, its seed rows, and the rendered node for every row state
//     the landing demo plays, so the demo needs no 5 MB download until a visitor types
//   - cli: a rows.csv and the CLI's real output for the CLI reference page
//   - table: the example's table as SQLite answers it, and the query Lynq runs on it: the Playground
//     shows them, with the nodes above, before SQLite and the engine load
//   - datasets: examples/datasets/*/ (rows.sql + lynqhub.yaml) for the Playground's table menu.
//     Each is loaded into SQLite (sql.js, the Playground's own build) and synced through every
//     LynqForm preset with the engine's lynqSync, as the Playground does; a row that renders with
//     an error fails the build.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import { parse, stringify } from 'yaml';
import { openSqlite } from '../lib/sim/sqlite.ts';
import { renderExampleWalkthroughs } from './lib/example-walkthroughs.mjs';
import { loadEngine, repoRoot } from './lib/lynq-engine.mjs';
import { readTableSchema } from './lib/table-schema.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const hub = read('examples/customer-web/lynqhub.yaml');
const form = read('examples/customer-web/lynqform.yaml');
const sql = read('examples/customer-web/rows.sql');
const namespace = 'customers';
// Seed rows as MySQL returns them (BOOLEAN as "1"/"0"); written by `go test ./internal/render -update`.
const { records } = JSON.parse(read('internal/render/testdata/customer-web.input.json'));

// --- schema: columns, types and defaults from CREATE TABLE --------------------------------
const { table, columns } = readTableSchema(sql, 'examples/customer-web/rows.sql');

const render = await loadEngine();
const request = (recs) => ({ hub, forms: [form], records: recs, namespace });

// --- playground ------------------------------------------------------------------------------
// Schema order (id first), not the alphabetical order the Go test writes.
const ordered = records.map((r) => Object.fromEntries(columns.map((c) => [c.name, r[c.name] ?? ''])));
const playground = { hub, forms: [form], records: ordered, namespace, result: render(request(ordered)) };
if (playground.result.error) throw new Error(`playground: ${playground.result.error}`);

// --- hero: one rendered node per row state the demo reaches -------------------------------------
const activeCol = columns.find((c) => c.boolean)?.name ?? 'active';
const withDefaults = (rec) => Object.fromEntries(columns.map((c) => [c.name, rec[c.name] ?? c.default ?? '']));
const delta = withDefaults({ id: 'delta', [activeCol]: '1' });
const heroRows = [...records.map(withDefaults), delta];
const rowKey = (rec) => JSON.stringify(columns.filter((c) => c.name !== activeCol).map((c) => rec[c.name] ?? ''));
// LynqForm presets: the same rows and hub, other infrastructure. Each must render cleanly, and each
// seed row is prerendered per preset (keyed like the hero's nodes), so opening a preset — a button,
// or a /playground?preset=<id> link — shows it without loading the engine.
// The order the Playground shows them in; a form file not listed here still appears, last.
const PRESET_ORDER = ['web', 'database', 'preview', 'jobs', 'gitops'];
const presetIds = ['web', ...readdirSync(join(repoRoot, 'examples/customer-web/forms')).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''))].sort(
  (a, b) => (PRESET_ORDER.indexOf(a) + 1 || 99) - (PRESET_ORDER.indexOf(b) + 1 || 99),
);
playground.presets = presetIds.map((id) => {
  const yaml = id === 'web' ? form : read(`examples/customer-web/forms/${id}.yaml`);
  const res = render({ hub, forms: [yaml], records: ordered, namespace });
  const broken = res.error ?? res.nodes.flatMap((n) => [n.error, ...n.objects.map((o) => o.error ?? (o.skippedFor && `${o.id} skipped`))]).find(Boolean);
  if (broken) throw new Error(`preset ${id}: ${broken}`);
  const nodes = {};
  for (const rec of records.map(withDefaults)) {
    const one = render({ hub, forms: [yaml], records: [{ ...rec, [activeCol]: '1' }], namespace });
    if (one.error || one.nodes.length !== 1) throw new Error(`preset ${id}: ${rec.id}: ${one.error ?? 'no node'}`);
    nodes[rowKey(rec)] = one.nodes[0];
  }
  return { id, yaml, kinds: [...new Set(res.nodes[0]?.objects.map((o) => o.kind) ?? [])], nodes };
});

const nodes = {};
for (const rec of heroRows) {
  const res = render(request([{ ...rec, [activeCol]: '1' }]));
  if (res.error || res.nodes.length !== 1) throw new Error(`hero: ${rec.id}: ${res.error ?? 'no node'}`);
  nodes[rowKey(rec)] = res.nodes[0];
}
const hero = { table, columns, activeColumn: activeCol, seed: records.map(withDefaults), nodes, namespace };

// --- cli: real `lynq render` output -----------------------------------------------------------
const csvCols = columns.map((c) => c.name);
const csv = [csvCols.join(','), ...records.map((r) => csvCols.map((c) => r[c]).join(','))].join('\n') + '\n';
const dir = mkdtempSync(join(tmpdir(), 'lynq-render-'));
writeFileSync(join(dir, 'rows.csv'), csv);
const cli = spawnSync(
  'go',
  ['run', './cmd/lynq', 'render', '--hub', 'examples/customer-web/lynqhub.yaml', '-f', 'examples/customer-web/lynqform.yaml', '--rows', join(dir, 'rows.csv'), '--namespace', namespace],
  { cwd: repoRoot, encoding: 'utf8' },
);
if (cli.status !== 0) throw new Error(`lynq render failed: ${cli.stderr}`);
const cliOut = {
  csv,
  command: `lynq render --hub lynqhub.yaml -f lynqform.yaml --rows rows.csv --namespace ${namespace}`,
  output: cli.stdout,
};

// --- datasets: other tables for the Playground, each with the LynqHub that maps it ---------------
const SQL = await initSqlJs();
const datasets = [
  { id: 'customers', sql, hub },
  ...readdirSync(join(repoRoot, 'examples/datasets'))
    .sort()
    .map((id) => ({ id, sql: read(`examples/datasets/${id}/rows.sql`), hub: read(`examples/datasets/${id}/lynqhub.yaml`) })),
];
for (const d of datasets) {
  const db = new SQL.Database();
  db.exec(d.sql);
  globalThis.lynqQuery = (q) => {
    try {
      const [r] = db.exec(q);
      return JSON.stringify({ rows: r ? r.values.map((v) => v.map((x) => (x === null ? null : String(x)))) : [] });
    } catch (e) {
      return JSON.stringify({ error: e.message });
    }
  };
  for (const p of playground.presets) {
    const res = JSON.parse(globalThis.lynqSync(JSON.stringify({ hub: d.hub, forms: [p.yaml], namespace })));
    const broken = res.error ?? res.nodes.flatMap((n) => [n.error, ...n.objects.map((o) => o.error ?? (o.skippedFor && `${o.id} skipped`))]).find(Boolean);
    if (broken) throw new Error(`dataset ${d.id} with preset ${p.id}: ${broken}`);
    if (!res.nodes.length) throw new Error(`dataset ${d.id}: no active rows`);
  }
  db.close();
}
playground.datasets = datasets;

// --- table: what the Playground shows, and answers from, until SQLite and the engine are here ------
globalThis.window = { initSqlJs: () => Promise.resolve(SQL) };
const live = await openSqlite(sql);
playground.table = { catalog: live.catalog(), inspected: Object.fromEntries(live.catalog().map(({ name }) => [name, live.inspect(name)])) };
live.exec(`UPDATE ${table} SET ${activeCol} = TRUE`);
globalThis.lynqQuery = live.query;
for (const p of playground.presets) {
  // A prerendered node stands in for the engine only because it is what a sync gives.
  const res = JSON.parse(globalThis.lynqSync(JSON.stringify({ hub, forms: [p.yaml], namespace })));
  assert.equal(res.error, undefined);
  assert.deepEqual(Object.fromEntries(res.nodes.map((n) => [n.name, n])), Object.fromEntries(Object.values(p.nodes).map((n) => [n.name, n])), `preset ${p.id}: prerendered nodes differ from a sync`);
  playground.table.query = res.query;
}
live.close();

const out = join(repoRoot, 'website/generated/render');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'site.json'), JSON.stringify({ playground, hero, cli: cliOut }, null, 2));
console.log(`render-examples: ${playground.result.nodes.length} playground nodes, ${playground.presets.length} presets, ${datasets.length} datasets, ${Object.keys(nodes).length} hero row states, CLI ${cliOut.output.split('\n').length} lines`);
const walkthroughSlugs = readdirSync(join(repoRoot, 'website/content/examples'))
  .filter((file) => file.endsWith('.mdx') && file !== 'index.mdx')
  .map((file) => file.slice(0, -4));
const walkthroughs = renderExampleWalkthroughs(read, render, parse, stringify, walkthroughSlugs);
writeFileSync(join(out, 'example-walkthroughs.json'), JSON.stringify(walkthroughs));
console.log(`render-examples: ${walkthroughSlugs.length} example walkthroughs`);
process.exit(0);
