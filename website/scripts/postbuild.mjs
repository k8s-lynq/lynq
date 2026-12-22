// Runs after `next build` (static export in out/).
// 1. Writes a redirect page for every old URL in redirects.json. GitHub Pages has no server-side
//    redirects, so each is an HTML page with meta refresh + canonical, plus a JS redirect that
//    keeps the #fragment. No robots noindex: search engines read an instant refresh as a permanent
//    redirect, and noindex would contradict it. scripts/check-links.mjs checks the result.
// 2. Fails if a redirect would overwrite a real page, or points at a page that does not exist.
// 3. Deletes the placeholder /compare/_none output (lib/compare.ts NO_COMPARISON), and the
//    /compare index, which renders a 404, in every locale, while no comparison is published.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'out');
const redirects = JSON.parse(readFileSync(join(root, 'redirects.json'), 'utf8'));
delete redirects.$comment;

const TAGS = { ko: 'ko', ja: 'ja', zh: 'zh-Hans', es: 'es', de: 'de', fr: 'fr', pt: 'pt-BR' };

const pageExists = (path) =>
  path === '/' || existsSync(join(out, `${path}.html`)) || existsSync(join(out, path, 'index.html'));

for (const p of ['compare/_none.html', 'compare/_none.txt', 'compare/_none', 'og/compare/_none']) {
  rmSync(join(out, p), { recursive: true, force: true });
}
if (!readdirSync(join(out, 'compare')).some((f) => f.endsWith('.html'))) {
  for (const p of ['compare.html', 'compare.txt', 'compare', 'og/compare']) rmSync(join(out, p), { recursive: true, force: true });
  for (const l of Object.keys(TAGS)) for (const p of ['compare.html', 'compare.txt', 'compare']) rmSync(join(out, l, p), { recursive: true, force: true });
}

// 4. Sets <html lang> in the translated pages: the one root layout says "en".
for (const [locale, tag] of Object.entries(TAGS)) {
  const files = readdirSync(join(out, locale), { recursive: true }).map((f) => join(out, locale, f));
  for (const f of [join(out, `${locale}.html`), ...files].filter((f) => f.endsWith('.html')))
    writeFileSync(f, readFileSync(f, 'utf8').replace('<html lang="en"', `<html lang="${tag}"`));
}

const errors = [];
let written = 0;
for (const [from, to] of Object.entries(redirects)) {
  const target = to.split('#')[0];
  if (!pageExists(target)) {
    errors.push(`${from} → ${to}: target page does not exist`);
    continue;
  }
  if (from === to) continue; // a page that kept its URL
  const file = join(out, `${from}.html`);
  if (existsSync(file)) {
    errors.push(`${from}: a real page already exists there; remove the redirect`);
    continue;
  }
  mkdirSync(dirname(file), { recursive: true });
  const href = JSON.stringify(to);
  writeFileSync(
    file,
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Moved to ${to}</title>
<link rel="canonical" href="https://lynq.sh${target}">
<meta http-equiv="refresh" content="0; url=${to}">
<script>location.replace(${href} + (location.hash && !${href}.includes('#') ? location.hash : ''));</script>
</head>
<body><p>This page moved to <a href="${to}">${to}</a>.</p></body>
</html>
`,
  );
  written++;
}
if (errors.length) {
  console.error('postbuild: redirect errors:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(`postbuild: wrote ${written} redirect pages`);
