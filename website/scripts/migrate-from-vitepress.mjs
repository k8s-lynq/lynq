// One-time migration of the VitePress docs (../docs) into MDX collections (content/).
// DONE: content/ is now the source of truth and has been edited by hand since. The script is kept
// as a record of how each page was converted; it refuses to run over existing content.
// Destinations come from redirects.json (IA.md).
//
//   node scripts/migrate-from-vitepress.mjs --force   # only into an empty content/
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = join(root, '..', 'docs');
if (existsSync(join(root, 'content')) && !process.argv.includes('--force')) {
  console.error('content/ already exists and has hand edits. Refusing to overwrite it.');
  process.exit(1);
}
const redirects = JSON.parse(readFileSync(join(root, 'redirects.json'), 'utf8'));
delete redirects.$comment;

// Vue component -> MDX replacement (components are provided globally by components/mdx.tsx).
const COMPONENTS = {
  FieldIgnoreAnimation: '<Illustration id="field-ignore" />',
  RolloutAnimation: '<Illustration id="rollout-maxskew" />',
  BlastRadiusAnimation: '<Illustration id="blast-radius" />',
  DependencyAnimationCycle: '<Illustration id="dependency-cycle" />',
  DependencyAnimationParallel: '<Illustration id="dependency-parallel" />',
  DependencyAnimationWaitForReady: '<Illustration id="dependency-wait-for-ready" />',
  LynqFlowDiagram: '<Illustration id="lynq-flow" />',
  CreationPolicyVisualizer: '<Illustration id="creation-policy" />',
  DeletionPolicyVisualizer: '<Illustration id="deletion-policy" />',
  ConflictPolicyVisualizer: '<Illustration id="conflict-policy" />',
  TemplateBuilder: '<FormBuilder />',
  DependencyGraphVisualizer: '<DependencyVisualizer />',
  BlogPostMeta: '',
  BlogPostFooter: '',
};
// Tags allowed to stay as JSX in prose; any other "<" is escaped.
const KEEP_TAGS = new Set([
  'br', 'a', 'img', 'video', 'source', 'details', 'summary', 'kbd', 'sup', 'sub', 'code', 'Callout',
  'Illustration', 'FormBuilder', 'DependencyVisualizer',
]);
const CALLOUT = { tip: 'info', info: 'info', warning: 'warn', danger: 'error' };

function mapLink(href, fromBlog) {
  // ./x.md, x.md, /x, /x.md, ../x.md (from blog) -> new URL
  const m = href.match(/^(\.{0,2}\/)?([\w./-]*?)(\.md)?(#[\w-]*)?$/);
  if (!m || /^(https?:|mailto:)/.test(href)) return href;
  let path = m[2];
  const frag = m[4] ?? '';
  if (!path) return href; // pure fragment
  if (path.startsWith('blog/')) return '/' + path.replace(/\/index$/, '') + frag;
  if (fromBlog && m[1] === './') return '/blog/' + path + frag;
  path = '/' + path.replace(/^\/+/, '').replace(/\/index$/, '');
  if (path === '/') return '/' + frag;
  if (path === '/roadmap' || path.startsWith('/blog') || path.startsWith('/blog-assets')) return path + frag;
  const target = redirects[path];
  if (!target) return path + frag; // asset or unknown: leave
  // A redirect that already carries a fragment wins only when the link had none.
  return frag ? target.replace(/#.*$/, '') + frag : target;
}

function escapeProse(text) {
  // Split on inline code spans; only escape outside them.
  return text
    .split(/(`+[^`]*`+)/)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part
        .replace(/<(https?:\/\/[^>\s]+)>/g, '[$1]($1)')
        .replace(/\{/g, '\\{')
        .replace(/\}/g, '\\}')
        .replace(/<(\/?)([A-Za-z][\w-]*)?/g, (all, slash, name) =>
          name && KEEP_TAGS.has(name) ? all : '&lt;' + slash + (name ?? ''),
        );
    })
    .join('');
}

function fixHtml(line) {
  return line
    .replace(/<br\s*\/?>/g, '<br />')
    .replace(/<img([^>]*?)\s*\/?>/g, '<img$1 />')
    .replace(/<source([^>]*?)\s*\/?>/g, '<source$1 />')
    .replace(/\sclass=/g, ' className=')
    .replace(/\saria-label=/g, ' aria-label=')
    .replace(/\splaysinline\b/g, ' playsInline')
    .replace(/\spreload=/g, ' preload=')
    .replace(/\sstyle="([^"]*)"/g, (_, css) => {
      const obj = css
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const [k, ...v] = d.split(':');
          const key = k.trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return `${key}: ${JSON.stringify(v.join(':').trim())}`;
        })
        .join(', ');
      return ` style={{ ${obj} }}`;
    });
}

function convert(src, { fromBlog = false } = {}) {
  let text = src.replace(/\r\n/g, '\n');
  // Frontmatter
  let fm = '';
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (fmMatch) {
    fm = fmMatch[1];
    text = text.slice(fmMatch[0].length);
  }
  // Drop <script setup> blocks and multi-line Vue components we replace.
  text = text.replace(/<script setup>[\s\S]*?<\/script>\n?/g, '');
  text = text.replace(/<QuickstartStep[\s\S]*?\/>\n?/g, '');
  text = text.replace(/<!--([\s\S]*?)-->/g, '');
  text = text.replace(/<div id="qs-success"><\/div>\n?/g, '');
  text = text.replace(/<llm-only>\n?/g, '').replace(/<\/llm-only>\n?/g, '');
  for (const [name, repl] of Object.entries(COMPONENTS)) {
    text = text.replace(new RegExp(`<${name}\\b[^>]*?/>`, 'g'), repl);
    text = text.replace(new RegExp(`<${name}\\b[^>]*>\\s*</${name}>`, 'g'), repl);
  }

  // Title from the first H1.
  let title = (fm.match(/^title:\s*"?(.*?)"?\s*$/m) ?? [])[1];
  const h1 = text.match(/^# (.+)$/m);
  if (h1) {
    title ??= h1[1].trim();
    text = text.replace(h1[0] + '\n', '');
  }

  const out = [];
  let inFence = null;
  let codeGroup = false;
  const containerStack = [];
  for (let line of text.split('\n')) {
    const fence = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (!inFence) {
        inFence = fence[2];
        let meta = fence[3].trim();
        // ```lang [Title] {1,3}  ->  ```lang title="Title"  (or tab="Title" inside a code-group)
        const t = meta.match(/\[([^\]]+)\]/);
        meta = meta.replace(/\s*\[[^\]]+\]/, '').replace(/\s*\{[\d,\s-]+\}/, '');
        if (t) meta += codeGroup ? ` tab="${t[1]}"` : ` title="${t[1]}"`;
        out.push(`${fence[1]}${fence[2]}${meta}`);
        continue;
      }
      if (fence[2].startsWith(inFence) && !fence[3].trim()) inFence = null;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    const open = line.match(/^:::\s*(\w[\w-]*)\s*(.*)$/);
    if (open) {
      const [, kind, rest] = open;
      if (kind === 'v-pre') containerStack.push('');
      else if (kind === 'code-group') {
        codeGroup = true;
        containerStack.push('code-group');
      } else if (kind === 'details') {
        out.push('<details>', `<summary>${escapeProse(rest || 'Details')}</summary>`, '');
        containerStack.push('</details>');
      } else if (CALLOUT[kind]) {
        const titleAttr = rest ? ` title=${JSON.stringify(rest)}` : '';
        out.push(`<Callout type="${CALLOUT[kind]}"${titleAttr}>`, '');
        containerStack.push('</Callout>');
      } else throw new Error(`Unknown container ::: ${kind}`);
      continue;
    }
    if (/^:::\s*$/.test(line)) {
      const close = containerStack.pop();
      if (close === undefined) throw new Error('Unbalanced ::: close');
      if (close === 'code-group') codeGroup = false;
      else if (close) out.push('', close);
      continue;
    }
    // Links
    line = line.replace(/\]\(([^)\s]+)\)/g, (_, href) => `](${mapLink(href, fromBlog)})`);
    line = line.replace(/href="([^"]+)"/g, (_, href) => `href="${mapLink(href, fromBlog)}"`);
    out.push(fixHtml(escapeProse(line)));
  }
  if (inFence || containerStack.length) throw new Error(`Unclosed ${inFence ? 'fence ' + inFence : 'container ' + containerStack.join(',')}`);

  const description = (fm.match(/^description:\s*(.*)$/m) ?? [])[1];
  const extra = fm
    .split('\n')
    .filter((l) => /^(date|author|tags|image):/.test(l) || /^\s+-/.test(l))
    .join('\n');
  const head = ['---', `title: ${JSON.stringify(title ?? 'Untitled')}`];
  if (description) head.push(`description: ${description}`);
  if (extra) head.push(extra);
  head.push('---', '');
  return head.join('\n') + out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function write(rel, content) {
  const file = join(root, 'content', rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');

let count = 0;
const merges = [];
for (const name of readdirSync(docsDir).filter((f) => f.endsWith('.md'))) {
  const slug = '/' + name.replace(/\.md$/, '');
  if (slug === '/index') continue; // landing is app/(home)/page.tsx
  const src = readFileSync(join(docsDir, name), 'utf8');
  let dest;
  if (slug === '/roadmap') dest = 'pages/roadmap.mdx';
  else {
    const target = redirects[slug];
    if (!target) throw new Error(`No destination for ${slug} in redirects.json`);
    if (target.includes('#')) {
      merges.push({ slug, target, src });
      continue;
    }
    if (target === '/examples') dest = 'examples/index.mdx';
    else if (target.startsWith('/examples/')) dest = `examples/${target.slice(10)}.mdx`;
    else dest = `docs/${target.slice(6)}.mdx`;
  }
  try { write(dest, convert(src)); } catch (e) { throw new Error(`${name}: ${e.message}`); }
  count++;
}
// Merged pages: appended to their target as one H2 section whose id is the redirect's fragment.
for (const { slug, target, src } of merges) {
  const [path, frag] = target.split('#');
  const file = join(root, 'content', `docs/${path.slice(6)}.mdx`);
  const converted = convert(src);
  const title = converted.match(/^title: "(.*)"$/m)[1];
  if (slugify(title) !== frag) throw new Error(`${slug}: heading "${title}" does not produce #${frag}`);
  const body = converted
    .replace(/^---[\s\S]*?---\n/, '')
    .replace(/^(#{2,5}) /gm, '#$1 ');
  writeFileSync(file, readFileSync(file, 'utf8') + `\n## ${title}\n\n${body}`);
  count++;
}
for (const name of readdirSync(join(docsDir, 'blog')).filter((f) => f.endsWith('.md') && f !== 'index.md')) {
  write(`blog/${name.replace(/\.md$/, '.mdx')}`, convert(readFileSync(join(docsDir, 'blog', name), 'utf8'), { fromBlog: true }));
  count++;
}
console.log(`migrated ${count} files`);
