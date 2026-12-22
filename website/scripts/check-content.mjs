// Content rules that a build does not catch (CONTENT.md). Run: npm run check
//  - every <Illustration id="…"> is registered in remotion/registry.ts
//  - every page has a description (meta, llms.txt and search use it)
//  - images have alt text
//  - every alert in config/prometheus/alerts.yaml has a runbook section, and its runbook_url
//    points at it
//  - every metric a page names in backticks exists in internal/metrics/metrics.go
//  - every <Captured name="…"> has a captured file (scripts/capture/capture.sh)
//  - tutorials (blog `kind: tutorial`) and comparison pages follow their shape in CONTENT.md; a
//    comparison's `matrix` (shape checked by lib/source.ts) says where the other tool is better,
//    how the two work together, and points only at files that exist
//  - CHANGELOG.md keeps the format lib/changelog.ts parses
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
  for (const m of text.matchAll(/<Captured(?:Events)? name="([\w-]+)"/g)) {
    if (!existsSync(join(root, 'generated/capture', `${m[1]}.txt`))) errors.push(`${rel}: <Captured name="${m[1]}"> has no file; run scripts/capture/capture.sh`);
  }
  for (const m of text.matchAll(/!\[\]\(([^)]+)\)/g)) errors.push(`${rel}: image ${m[1]} has no alt text`);
  for (const m of text.matchAll(/<img\b(?![^>]*\balt=)[^>]*>/g)) errors.push(`${rel}: <img> without alt: ${m[0].slice(0, 60)}`);
}

// Words CONTENT.md "Voice" rules out. Checked on the page shapes written from now on.
const BANNED = /\b(battle-tested|production-ready|blazing(ly)?|enterprise-grade|seamless(ly)?|powerful|effortless(ly)?)\b/i;
const voice = (rel, text) => {
  const prose = text.replace(/```[\s\S]*?```/g, '');
  const m = BANNED.exec(prose);
  if (m) errors.push(`${rel}: "${m[0]}" — show the proof instead (CONTENT.md "Voice")`);
};
const h2s = (text) => [...text.replace(/```[\s\S]*?```/g, '').matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());

// Tutorials: every H2 is a question, there is a limits section and an FAQ.
for (const file of walk(join(root, 'content/blog'))) {
  const rel = relative(root, file);
  const text = readFileSync(file, 'utf8');
  if (!/^kind:\s*tutorial\s*$/m.test(text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '')) continue;
  const hs = h2s(text);
  for (const h of hs) if (h !== 'FAQ' && !h.endsWith('?')) errors.push(`${rel}: tutorial H2 "${h}" is not a question`);
  if (!hs.some((h) => /not cover|limits/i.test(h))) errors.push(`${rel}: tutorial has no "## What does this not cover?" section`);
  if (!hs.includes('FAQ')) errors.push(`${rel}: tutorial has no "## FAQ" section`);
  voice(rel, text);
}

// Comparisons: listed in lib/compare.ts, record what they were checked against, and say when the
// other tool is the better choice.
const listed = new Set([...readFileSync(join(root, 'lib/compare.ts'), 'utf8').matchAll(/slug: '([\w-]+)'/g)].map((m) => m[1]));
const compareDir = join(root, 'content/compare');
for (const file of existsSync(compareDir) ? walk(compareDir) : []) {
  const rel = relative(root, file);
  const slug = relative(compareDir, file).replace(/\.mdx$/, '');
  const text = readFileSync(file, 'utf8');
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '').trimStart();
  if (!listed.has(slug)) errors.push(`${rel}: "${slug}" is not listed in lib/compare.ts`);
  if (!/^\{\/\*\s*checked against:/i.test(body)) errors.push(`${rel}: start the page with {/* checked against: <tool> <version>, Lynq <version> */}`);
  if (!/^title:.*Lynq vs /m.test(text)) errors.push(`${rel}: title must contain "Lynq vs <tool>" (CONTENT.md "Comparison")`);
  if (!h2s(text).some((h) => /^When .+ is the better choice\??$/.test(h))) errors.push(`${rel}: no "## When <tool> is the better choice" section`);
  matrixRules(rel, text);
  voice(rel, text);
}

// A comparison's `matrix` frontmatter (components/compare-matrix.tsx). Its shape is validated by
// the collection schema in lib/source.ts at build; these are the rules a schema cannot state.
function matrixRules(rel, text) {
  const fm = parse(text.split(/^---$/m)[1] ?? '');
  const rows = (fm?.matrix?.groups ?? []).flatMap((g) => g.rows ?? []);
  if (!rows.length) return errors.push(`${rel}: no matrix in the frontmatter (CONTENT.md "Comparison")`);
  const ids = new Set();
  for (const r of rows) {
    if (ids.has(r.id)) errors.push(`${rel}: matrix row id "${r.id}" is used twice`);
    ids.add(r.id);
    if (r.source && !existsSync(join(root, '..', r.source)) && !existsSync(join(root, r.source))) errors.push(`${rel}: matrix row "${r.id}" points at ${r.source}, which does not exist`);
  }
  if (!rows.some((r) => r.verdict === 'tool')) errors.push(`${rel}: no matrix row with verdict: tool — say where the other tool is better`);
  if (!rows.some((r) => r.verdict === 'together')) errors.push(`${rel}: no matrix row with verdict: together — say how the two are used together`);
}

// CHANGELOG.md: the headings lib/changelog.ts understands, in the order CONTENT.md gives.
const KINDS = ['Breaking', 'Added', 'Changed', 'Deprecated', 'Fixed', 'Performance'];
if (existsSync(join(root, '../CHANGELOG.md'))) {
  const log = repo('CHANGELOG.md');
  let order = -1;
  for (const [i, line] of log.split('\n').entries()) {
    const at = `CHANGELOG.md:${i + 1}`;
    if (line.startsWith('## ')) {
      order = -1;
      if (!/^## \[(Unreleased|\d+\.\d+\.\d+)\](?: - \d{4}-\d{2}-\d{2})?$/.test(line)) errors.push(`${at}: release heading must be "## [x.y.z] - YYYY-MM-DD" or "## [Unreleased]"`);
    } else if (line.startsWith('### ')) {
      const k = KINDS.indexOf(line.slice(4).trim());
      if (k < 0) errors.push(`${at}: section must be one of ${KINDS.join(', ')}`);
      else if (k < order) errors.push(`${at}: "${KINDS[k]}" comes before "${KINDS[order]}"`);
      order = Math.max(order, k);
    }
  }
  voice('CHANGELOG.md', log);
}

if (errors.length) {
  console.error(`check-content: ${errors.length} problem(s)\n  ` + errors.join('\n  '));
  process.exit(1);
}
console.log(`check-content: OK (${registered.size} illustrations registered)`);
