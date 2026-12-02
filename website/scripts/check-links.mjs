// Checks every internal link and #fragment in the static export (out/). Run after `npm run build`.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'out');
if (!existsSync(out)) {
  console.error('check-links: out/ not found — run `npm run build` first');
  process.exit(1);
}

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.html') ? [p] : [];
  });

const files = walk(out);
const fileFor = (path) => {
  const clean = decodeURIComponent(path).replace(/\/$/, '') || '/index';
  for (const c of [`${clean}.html`, join(clean, 'index.html'), clean]) {
    const p = join(out, c);
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
};
const idsCache = new Map();
const ids = (file) => {
  if (!idsCache.has(file)) {
    idsCache.set(file, new Set([...readFileSync(file, 'utf8').matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])));
  }
  return idsCache.get(file);
};

// A Playground link may open a preset (/playground?preset=gitops): the id must be one the build has.
const presets = new Set(JSON.parse(readFileSync(join(root, 'generated/render/site.json'), 'utf8')).playground.presets.map((p) => p.id));

const broken = [];
for (const file of files) {
  const html = readFileSync(file, 'utf8');
  if (html.includes('http-equiv="refresh"')) continue; // generated redirect page
  for (const m of html.matchAll(/\shref="(\/[^"]*|#[^"]*)"/g)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (href.startsWith('//')) continue;
    const [path, frag] = href.split('#');
    const preset = /^\/(?:[a-z-]+\/)?playground\/?\?(?:.*&)?preset=([^&]*)/.exec(path)?.[1];
    if (preset !== undefined && !presets.has(preset)) broken.push(`${relative(out, file)} → ${href} (no preset "${preset}"; presets: ${[...presets].join(', ')})`);
    const target = path ? fileFor(path.split('?')[0]) : file;
    if (!target) {
      broken.push(`${relative(out, file)} → ${href} (no such page)`);
      continue;
    }
    if (frag && target.endsWith('.html') && !ids(target).has(decodeURIComponent(frag))) {
      broken.push(`${relative(out, file)} → ${href} (no #${frag} on that page)`);
    }
  }
}

const unique = [...new Set(broken)];
if (unique.length) {
  console.error(`check-links: ${unique.length} broken link(s)\n  ` + unique.join('\n  '));
  process.exit(1);
}
console.log(`check-links: OK (${files.length} pages)`);
