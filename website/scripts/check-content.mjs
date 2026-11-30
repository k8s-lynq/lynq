// Content rules that a build does not catch (CONTENT.md). Run: npm run check
//  - every <Illustration id="…"> is registered in remotion/registry.ts
//  - every page has a description (meta, llms.txt and search use it)
//  - images have alt text
import { readFileSync, readdirSync, statSync } from 'node:fs';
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
for (const file of walk(join(root, 'content'))) {
  const rel = relative(root, file);
  const text = readFileSync(file, 'utf8');
  const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  if (!/^description:\s*\S/m.test(fm)) errors.push(`${rel}: missing frontmatter description`);
  for (const m of text.matchAll(/<Illustration id="([\w-]+)"/g)) {
    if (!registered.has(m[1])) errors.push(`${rel}: illustration "${m[1]}" is not registered in remotion/registry.ts`);
  }
  for (const m of text.matchAll(/!\[\]\(([^)]+)\)/g)) errors.push(`${rel}: image ${m[1]} has no alt text`);
  for (const m of text.matchAll(/<img\b(?![^>]*\balt=)[^>]*>/g)) errors.push(`${rel}: <img> without alt: ${m[0].slice(0, 60)}`);
}

if (errors.length) {
  console.error(`check-content: ${errors.length} problem(s)\n  ` + errors.join('\n  '));
  process.exit(1);
}
console.log(`check-content: OK (${registered.size} illustrations registered)`);
