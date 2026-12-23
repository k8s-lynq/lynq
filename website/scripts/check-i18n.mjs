// Keeps the translations (website/i18n/<locale>/, docs/i18n/README.<locale>.md) equal to the English.
// How it all works: website/i18n/README.md.
//
//   node scripts/check-i18n.mjs                  fail on a missing, out-of-date or broken translation
//   node scripts/check-i18n.mjs --todo ko        what Korean still needs, as JSON
//   node scripts/check-i18n.mjs --sync <file>…   finish translated pages: copy the English code blocks
//                                                and heading ids in, and stamp the English page's hash
//   I18N_MISSING=/tmp/missing npm run build && node scripts/check-i18n.mjs --built /tmp/missing
//                                                also fail on text a build could not translate
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import GithubSlugger from 'github-slugger';
import { parse } from 'yaml';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = ['ko', 'ja', 'zh', 'es', 'de', 'fr', 'pt'];
const read = (p) => readFileSync(p, 'utf8');
const json = (p) => (existsSync(p) ? JSON.parse(read(p)) : {});
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12);
const walk = (dir, ext) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? (f === 'node_modules' ? [] : walk(p, ext)) : ext.test(p) ? [p] : [];
  });

// ---------------------------------------------------------------- pages

const README = join(root, '../README.md');
const pages = [README, ...walk(join(root, 'content'), /\.mdx$/)];
const pathOf = (page, locale) => (page === README ? join(root, `../docs/i18n/README.${locale}.md`) : join(root, 'i18n', locale, relative(join(root, 'content'), page)));
const rel = (p) => relative(join(root, '..'), p);
const stampOf = (text) => text.match(/^(?:source: ["']?|<!-- source: )([0-9a-f]{12})/m)?.[1];

const FENCE = /^([ \t]*)(`{3,})(.*)\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm;
/** A page in parts. Mermaid blocks count as prose: their labels are translated. */
function parts(text) {
  const code = [];
  const mermaid = [];
  const prose = text
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(FENCE, (m, _indent, _ticks, info) => {
      (/^mermaid/.test(info) ? mermaid : code).push(m);
      return '';
    });
  const headings = [...prose.matchAll(/^(#{1,6}) +(.+?)(?: +\[#([\w.-]+)\])? *$/gm)].map((m) => ({ level: m[1].length, text: m[2], id: m[3] }));
  // Fumadocs' ids: an explicit [#id], or the heading's slug.
  const slugger = new GithubSlugger();
  for (const h of headings) h.slug = h.id ?? slugger.slug(h.text.replace(/`|\*\*?|\[([^\]]*)\]\([^)]*\)/g, '$1').trim());
  return { code, mermaid, prose, headings, frontmatter: parse(text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '{}') };
}

const sorted = (list) => [...list].sort();
const diff = (a, b) => {
  const rest = [...b];
  return a.filter((x) => {
    const i = rest.indexOf(x);
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
};
const links = (prose) => sorted([...prose.matchAll(/(?:\]\(|href="|src(?:set)?=")([^)"\s]+)/g)].map((m) => m[1]));
const components = (prose) => [...prose.matchAll(/<\/?([A-Z]\w+)/g)].map((m) => m[0]);
const spans = (prose) => new Set([...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]));
const ids = (prose) => [...prose.matchAll(/\b(?:id|name|path|kind|part)="([^"]+)"/g)].map((m) => m[1]);

/** What is wrong with a translated page, compared with its English one. */
function pageErrors(page, file) {
  const en = parts(read(page));
  const tr = parts(read(file));
  const errors = [];
  const same = (what, a, b) => {
    const [missing, extra] = [diff(a, b), diff(b, a)];
    if (missing.length || extra.length) errors.push(`${what}: ${missing.length ? `missing ${JSON.stringify(missing.slice(0, 5))}` : ''}${missing.length && extra.length ? ', ' : ''}${extra.length ? `not in the English ${JSON.stringify(extra.slice(0, 5))}` : ''}`);
  };
  same('code blocks differ (run --sync)', en.code.map((c) => c.trim()), tr.code.map((c) => c.trim()));
  if (en.mermaid.map((m) => m.split('\n').length).join() !== tr.mermaid.map((m) => m.split('\n').length).join()) errors.push('mermaid diagrams: keep every line, translate only labels');
  if (page === README) same('heading levels', en.headings.map((h) => h.level), tr.headings.map((h) => h.level));
  else same('heading ids (run --sync)', en.headings.map((h) => `${h.level}#${h.slug}`), tr.headings.map((h) => `${h.level}#${h.slug}`));
  same('links', links(en.prose).map((l) => (page === README ? basename(l) : l)), links(tr.prose).map((l) => (page === README ? basename(l) : l)));
  same('components', components(en.prose), components(tr.prose));
  same('component ids', ids(en.prose), ids(tr.prose));
  // A translation may add a span (a word the language needs in code form), never lose one.
  const lost = [...spans(en.prose)].filter((x) => !spans(tr.prose).has(x));
  if (lost.length) errors.push(`\`code\` spans missing: ${JSON.stringify(lost.slice(0, 5))}`);
  if (page !== README) {
    const { source: _, ...keys } = tr.frontmatter;
    // A translation may have a seoTitle of its own, when only its title is too long for a search result.
    if (!en.frontmatter.seoTitle) delete keys.seoTitle;
    same('frontmatter keys', Object.keys(en.frontmatter), Object.keys(keys));
    for (const k of ['date', 'author', 'image', 'kind', 'draft', 'full', 'tags']) if (JSON.stringify(en.frontmatter[k]) !== JSON.stringify(tr.frontmatter[k])) errors.push(`frontmatter "${k}" must stay as in the English`);
    if (en.frontmatter.matrix) {
      const fixed = (m) => JSON.stringify(m, (k, v) => (['title', 'topic', 'chip', 'sub', 'note', 'code'].includes(k) ? undefined : v));
      if (fixed(en.frontmatter.matrix) !== fixed(tr.frontmatter.matrix)) errors.push('matrix: ids, verdicts, glyphs, results, sources and versions must stay as in the English');
    }
  }
  if (/—/.test(tr.prose) && !/—/.test(en.prose)) errors.push('an em-dash the English does not have');
  return errors;
}

function sync(file) {
  const page = pages.find((p) => LOCALES.some((l) => pathOf(p, l) === file));
  if (!page) throw new Error(`${file} is not where a translation of an English page goes`);
  const en = parts(read(page));
  let text = read(file);
  let n = 0;
  text = text.replace(FENCE, (m, _indent, _ticks, info) => (/^mermaid/.test(info) ? m : (en.code[n++] ?? m)));
  if (n !== en.code.length) throw new Error(`${rel(file)}: ${n} code blocks, the English page has ${en.code.length}`);
  // Heading ids, outside code blocks.
  let h = 0;
  const fences = [];
  text = text.replace(FENCE, (m) => `\uE000${fences.push(m) - 1}\uE000`);
  const front = text.match(/^---\n[\s\S]*?\n---\n/)?.[0] ?? '';
  let body = text.slice(front.length);
  if (page !== README)
    body = body.replace(/^(#{1,6}) +(.+?)(?: +\[#([\w.-]+)\])? *$/gm, (m, marks, title) => {
      const english = en.headings[h++];
      return english && english.level === marks.length ? `${marks} ${title} [#${english.slug}]` : m;
    });
  const stamp = hash(page);
  const stamped = page === README ? '' : /^source:/m.test(front) ? front.replace(/^source:.*$/m, `source: "${stamp}"`) : front.replace(/\n---\n$/, `\nsource: "${stamp}"\n---\n`);
  if (page === README) body = /^<!-- source: /m.test(body) ? body.replace(/^<!-- source: .*$/m, `<!-- source: ${stamp} -->`) : `<!-- source: ${stamp} -->\n${body}`;
  text = (stamped + body).replace(/\uE000(\d+)\uE000/g, (_, i) => fences[i]);
  writeFileSync(file, text);
  const errors = pageErrors(page, file);
  console.log(errors.length ? `${rel(file)}:\n  ${errors.join('\n  ')}` : `${rel(file)}: OK`);
  return errors.length;
}

// ---------------------------------------------------------------- strings

/** Site text: literals given to t() and msg(), Fumadocs' interface and the sidebar's section names. */
function uiStrings() {
  const found = new Set();
  for (const p of ['app', 'components', 'lib'].flatMap((d) => walk(join(root, d), /\.tsx?$/))) {
    if (/stories\.tsx$|lib\/i18n\/(?:server|playground)|components\/repl\/(?!cluster-overview)/.test(p)) continue;
    for (const m of read(p).matchAll(/\b(?:t|msg)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) found.add((m[1] ?? m[2]).replace(/\\(['"])/g, '$1'));
  }
  const keys = read(join(root, 'node_modules/fumadocs-ui/dist/.translations/keys.json.js'));
  for (const k of JSON.parse(keys.match(/\[[\s\S]*?\]/)[0])) if (k !== 'displayName') found.add(k);
  for (const p of walk(join(root, 'content'), /meta\.json$/)) {
    const meta = json(p);
    found.add(meta.title);
    for (const s of meta.pages ?? []) if (/^---(.+)---$/.test(s)) found.add(s.slice(3, -3));
  }
  found.delete('');
  return [...found];
}

const VIDEO = json(join(root, 'i18n/video.en.json'));
const placeholders = (s) => sorted(s.match(/\{\w+\}/g) ?? []).join();

function todo(locale) {
  const list = { pages: { missing: [], outOfDate: [] }, ui: [], video: {}, broken: [] };
  for (const page of pages) {
    const file = pathOf(page, locale);
    if (!existsSync(file)) list.pages.missing.push(rel(page));
    else if (stampOf(read(file)) !== hash(page)) list.pages.outOfDate.push(rel(page));
    else list.broken.push(...pageErrors(page, file).map((e) => `${rel(file)}: ${e}`));
  }
  const ui = json(join(root, 'i18n', locale, 'ui.json'));
  const expected = uiStrings();
  list.ui = expected.filter((s) => !ui[s]);
  for (const s of Object.keys(ui)) if (!expected.includes(s)) list.broken.push(`i18n/${locale}/ui.json: no longer used: ${JSON.stringify(s)}`);
  const video = json(join(root, 'i18n', locale, 'video.json'));
  for (const [id, strings] of Object.entries(VIDEO)) {
    const missing = Object.keys(strings).filter((s) => !video[id]?.[s]);
    if (missing.length) list.video[id] = missing;
    for (const s of Object.keys(video[id] ?? {})) if (!(s in strings)) list.broken.push(`i18n/${locale}/video.json: ${id}: no longer used: ${JSON.stringify(s)}`);
  }
  for (const [file, strings] of [['ui.json', ui], ['reference.json', json(join(root, 'i18n', locale, 'reference.json'))], ['changelog.json', json(join(root, 'i18n', locale, 'changelog.json'))], ...Object.values(video).map((v) => ['video.json', v])])
    for (const [en, tr] of Object.entries(strings)) {
      if (placeholders(en) !== placeholders(tr)) list.broken.push(`i18n/${locale}/${file}: {placeholders} differ: ${JSON.stringify(en)}`);
      const [a, b] = [links(en), links(tr)];
      if (a.join() !== b.join()) list.broken.push(`i18n/${locale}/${file}: links differ: ${JSON.stringify(en)}`);
    }
  return list;
}

// ---------------------------------------------------------------- run

const [mode, ...args] = process.argv.slice(2);
if (mode === '--sync') {
  let bad = 0;
  for (const f of args) bad += sync(resolve(f));
  process.exit(bad ? 1 : 0);
}
if (mode === '--todo') {
  console.log(JSON.stringify(todo(args[0]), null, 1));
  process.exit(0);
}
const errors = [];
for (const locale of LOCALES) {
  const { pages: p, ui, video, broken } = todo(locale);
  for (const s of p.missing) errors.push(`${locale}: ${s}: not translated`);
  for (const s of p.outOfDate) errors.push(`${locale}: ${s}: the English changed after it was translated`);
  for (const s of ui) errors.push(`${locale}: ui.json: ${JSON.stringify(s)}: not translated`);
  for (const [id, list] of Object.entries(video)) for (const s of list) errors.push(`${locale}: video.json: ${id}: ${JSON.stringify(s)}: not translated`);
  errors.push(...broken);
}
if (mode === '--built' && existsSync(args[0])) for (const line of new Set(read(args[0]).trim().split('\n').filter(Boolean))) {
  const [locale, s] = JSON.parse(line);
  errors.push(`${locale}: ${JSON.stringify(s)}: a page shows it in English`);
}
if (errors.length) {
  console.error(`check-i18n: ${errors.length} problem(s). Fix them with the lynq-translate skill; until then the site shows these in English.\n  ${errors.slice(0, 60).join('\n  ')}${errors.length > 60 ? `\n  … and ${errors.length - 60} more` : ''}`);
  process.exit(1);
}
console.log(`check-i18n: OK (${pages.length} pages in ${LOCALES.length} languages)`);
