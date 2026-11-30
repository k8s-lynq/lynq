// Content rules that a build does not catch (CONTENT.md). Run: npm run check
//  - every <Illustration id="…"> is registered in remotion/registry.ts
//  - every page has a description (meta, llms.txt and search use it)
//  - images have alt text
//  - every alert in config/prometheus/alerts.yaml has a runbook section, and its runbook_url
//    points at it
//  - every metric a page names in backticks exists in internal/metrics/metrics.go
//  - every <Captured name="…"> has a captured file (scripts/capture/capture.sh)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { parse } from 'yaml';
import { join, relative } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const registry = readFileSync(join(root, 'remotion/registry.ts'), 'utf8');
const registered = new Set();
for (const m of registry.matchAll(/import \{ \w+, (\w+Meta) \} from '\.\/compositions\/([\w-]+)'/g)) {
  const comp = readFileSync(join(root, 'remotion/compositions', `${m[2]}.tsx`), 'utf8');
  const id = comp.match(new RegExp(`${m[1]}[^=]*=\\s*\\{[\\s\\S]*?id:\\s*'([\\w-]+)'`));
  if (id && registry.includes(`[${m[1]}.id]`)) registered.add(id[1]);
}

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.mdx') ? [p] : [];
  });

const errors = [];
const repo = (p) => readFileSync(join(root, '..', p), 'utf8');

// Alerts ↔ runbooks.
const runbooks = readFileSync(join(root, 'content/docs/operate/runbooks.mdx'), 'utf8');
const headings = new Set([...runbooks.matchAll(/^###\s+(\w+)\s*$/gm)].map((m) => m[1]));
for (const g of parse(repo('config/prometheus/alerts.yaml')).spec.groups) {
  for (const r of g.rules) {
    if (!headings.has(r.alert)) errors.push(`runbooks.mdx: no "### ${r.alert}" section for an alert in config/prometheus/alerts.yaml`);
    const want = `https://lynq.sh/docs/operate/runbooks#${r.alert.toLowerCase()}`;
    if (r.annotations?.runbook_url !== want) errors.push(`config/prometheus/alerts.yaml: ${r.alert} runbook_url should be ${want}`);
  }
}

// Metric names in docs must exist. Histograms also expose _bucket, _sum and _count.
const metricNames = new Set([...repo('internal/metrics/metrics.go').matchAll(/Name:\s*"(\w+)"/g)].map((m) => m[1]));
const isMetric = (n) => metricNames.has(n) || metricNames.has(n.replace(/_(bucket|sum|count)$/, ''));
const METRIC = /`((?:lynqnode|lynqform|hub|apply)_[a-z_]+)`/g;
for (const file of walk(join(root, 'content'))) {
  const rel = relative(root, file);
  const text = readFileSync(file, 'utf8');
  const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  if (!/^description:\s*\S/m.test(fm)) errors.push(`${rel}: missing frontmatter description`);
  for (const m of text.matchAll(/<Illustration id="([\w-]+)"/g)) {
    if (!registered.has(m[1])) errors.push(`${rel}: illustration "${m[1]}" is not registered in remotion/registry.ts`);
  }
  for (const m of text.matchAll(METRIC)) if (!isMetric(m[1])) errors.push(`${rel}: unknown metric \`${m[1]}\` (not in internal/metrics/metrics.go)`);
  for (const m of text.matchAll(/<Captured name="([\w-]+)"/g)) {
    if (!existsSync(join(root, 'generated/capture', `${m[1]}.txt`))) errors.push(`${rel}: <Captured name="${m[1]}"> has no file; run scripts/capture/capture.sh`);
  }
  for (const m of text.matchAll(/!\[\]\(([^)]+)\)/g)) errors.push(`${rel}: image ${m[1]} has no alt text`);
  for (const m of text.matchAll(/<img\b(?![^>]*\balt=)[^>]*>/g)) errors.push(`${rel}: <img> without alt: ${m[0].slice(0, 60)}`);
}

if (errors.length) {
  console.error(`check-content: ${errors.length} problem(s)\n  ` + errors.join('\n  '));
  process.exit(1);
}
console.log(`check-content: OK (${registered.size} illustrations registered)`);
