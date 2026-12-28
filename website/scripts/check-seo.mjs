// Checks what search engines read in the static export (out/). Run after `npm run build`.
// Every sitemap page: a page of ours, its own canonical, one H1, one robots tag without noindex, and
// the hreflang links the sitemap lists, which link back, and a link to the blog feed. English titles
// differ from each other. Every indexable page is in the sitemap. Every URL in the live sitemap still leads somewhere (skipped,
// with a warning, when lynq.sh cannot be reached). Every sitemap page has an og:image that is in the
// build. A long title and a long English description only warn.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = 'https://lynq.sh';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
if (!existsSync(join(out, 'sitemap.xml'))) {
  console.error('check-seo: out/sitemap.xml not found — run `npm run build` first');
  process.exit(1);
}

const errors = [];
const warnings = [];
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2]]));
const tags = (text, name) => [...text.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map((m) => attrs(m[0]));
const hreflangs = (links) => links.filter((l) => l.rel === 'alternate' && l.hreflang).map((l) => [l.hreflang, new URL(l.href).href]);
const urls = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).href);
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// The page at each URL. GitHub Pages serves /a from a.html, and / from index.html.
const pages = new Map();
for (const f of readdirSync(out, { recursive: true }).filter((f) => f.endsWith('.html'))) {
  const html = readFileSync(join(out, f), 'utf8');
  const meta = tags(html, 'meta');
  const links = tags(html, 'link');
  pages.set(new URL(f === 'index.html' ? '/' : `/${f.slice(0, -'.html'.length)}`, site).href, {
    redirect: html.includes('http-equiv="refresh"'),
    lang: /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1],
    title: /<title>([^<]*)<\/title>/.exec(html)?.[1]?.replace(/&#?\w+;/g, '_'), // an entity is one character
    description: (meta.find((m) => m.name === 'description')?.content ?? '').replace(/&#?\w+;/g, '_'),
    image: meta.find((m) => m.property === 'og:image')?.content,
    robots: meta.filter((m) => m.name === 'robots').map((m) => m.content),
    canonical: links.filter((l) => l.rel === 'canonical').map((l) => new URL(l.href).href),
    hreflang: hreflangs(links),
    feed: links.some((l) => l.rel === 'alternate' && l.type === 'application/rss+xml' && l.href === `${site}/feed.xml`),
    h1: (html.match(/<h1\b/g) ?? []).length,
  });
}

const entries = readFileSync(join(out, 'sitemap.xml'), 'utf8').split('<url>').slice(1).map((xml) => ({ url: urls(xml)[0], dated: xml.includes('<lastmod>'), hreflang: hreflangs(tags(xml, 'xhtml:link')) }));
if (!entries.length) errors.push('sitemap.xml lists no page');
if (!entries.some((e) => e.dated)) errors.push('sitemap.xml has no lastmod: the build needs git and the full history (lib/last-modified.ts)');
const titles = new Map();
for (const { url, hreflang } of entries) {
  const fail = (why) => errors.push(`${url}: ${why}`);
  const page = pages.get(url);
  if (!page || page.redirect) {
    fail(page ? 'in the sitemap, but it is a redirect' : 'in the sitemap, but there is no such page');
    continue;
  }
  if (!same(page.canonical, [url])) fail(`the canonical is ${page.canonical.join(', ') || 'missing'}, not the page itself`);
  if (!page.feed) fail('no link to the blog feed: a page that sets alternates needs `types: feedLink`');
  if (page.h1 !== 1) fail(`${page.h1} H1 headings, not 1`);
  if (page.robots.length !== 1) fail(`${page.robots.length} robots tags, not 1`);
  if (page.robots.some((r) => r.includes('noindex'))) fail('in the sitemap, but noindex');
  if (!page.image || !existsSync(join(out, new URL(page.image).pathname))) fail(`the og:image is ${page.image ? `${page.image}, which is not in this build` : 'missing'}`);
  if (page.title?.length > 65) warnings.push(`${url}: the title has ${page.title.length} characters; search results cut it near 65`);
  const listed = page.hreflang.filter(([tag]) => tag !== 'x-default');
  if (!same(listed, hreflang)) fail('its hreflang links are not the ones in the sitemap');
  if (listed.length && !listed.some(([tag, to]) => tag === page.lang && to === url)) fail(`no hreflang="${page.lang}" link to itself`);
  for (const [tag, to] of listed) {
    if (!pages.get(to)?.hreflang.some(([tag, back]) => tag !== 'x-default' && back === url)) fail(`hreflang="${tag}" leads to ${to}, which does not link back`);
  }
  if (page.lang === 'en') {
    if (!page.title) fail('no title');
    if (titles.has(page.title)) fail(`the same title as ${titles.get(page.title)}: "${page.title}"`);
    titles.set(page.title, url);
    if (page.description.length > 160) warnings.push(`${url}: the description has ${page.description.length} characters; search results cut it near 160`);
  }
}

const listed = new Set(entries.map((e) => e.url));
for (const [url, page] of pages) {
  if (!page.redirect && !listed.has(url) && !page.robots.some((r) => r.includes('noindex'))) errors.push(`${url}: indexable, but not in the sitemap`);
}

try {
  const res = await fetch(`${site}/sitemap.xml`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const live = urls(await res.text());
  if (!live.length) throw new Error('it lists no page');
  for (const url of live) if (!pages.has(url)) errors.push(`${url}: on the live site, gone from this build; add a redirect to redirects.json`);
} catch (e) {
  warnings.push(`the live sitemap was not compared: ${e.cause?.code ?? e.message}`);
}

if (warnings.length) console.warn(`check-seo: ${warnings.length} warning(s)\n  ` + warnings.join('\n  '));
if (errors.length) {
  console.error(`check-seo: ${errors.length} problem(s)\n  ` + errors.join('\n  '));
  process.exit(1);
}
console.log(`check-seo: OK (${entries.length} pages in the sitemap)`);
