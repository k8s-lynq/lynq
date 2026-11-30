import { llms, loader } from 'fumadocs-core/source';
import { defineCollections, defineDocs } from 'fumadocs-mdx/macro';
import { applyMdxPreset } from 'fumadocs-mdx/config';
import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins/remark-mdx-mermaid';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { z } from 'zod';
import { docsRoute } from './shared';

// Shared MDX options: languages Shiki does not ship (promql) render as plain text instead of failing;
// ```mermaid blocks become <Mermaid /> and are rendered to SVG at build time by pele.
const mdxOptions = applyMdxPreset({
  rehypeCodeOptions: { fallbackLanguage: 'plaintext' },
  remarkPlugins: (v) => [remarkMdxMermaid, ...v],
});

// Docs (/docs/*) — sidebar order lives in content/docs/**/meta.json (IA.md).
const docs = defineDocs({
  dir: 'content/docs',
  docs: { schema: pageSchema, mdxOptions, postprocess: { includeProcessedMarkdown: true } },
  meta: { schema: metaSchema },
});

export const source = loader({
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
  plugins: [],
});

// Examples gallery (/examples/*).
const examples = defineDocs({
  dir: 'content/examples',
  docs: { schema: pageSchema, mdxOptions, postprocess: { includeProcessedMarkdown: true } },
  meta: { schema: metaSchema },
});

export const examplesSource = loader({
  baseUrl: '/examples',
  source: examples.toFumadocsSource(),
});

// Blog (/blog/*).
const blogSchema = pageSchema.extend({
  date: z.coerce.date(),
  author: z.string().default('Lynq Team'),
  tags: z.array(z.string()).optional(),
  image: z.string().optional(),
  // A tutorial follows the tutorial shape in CONTENT.md, which scripts/check-content.mjs enforces.
  kind: z.enum(['post', 'tutorial']).default('post'),
  // Drafts build in `next dev` and preview builds (LYNQ_PREVIEW=1), never in production.
  draft: z.boolean().default(false),
});

export const blog = defineCollections({
  type: 'doc',
  dir: 'content/blog',
  schema: blogSchema,
  mdxOptions,
  postprocess: { includeProcessedMarkdown: true },
});

// Comparison pages (/compare/*). Which tools are compared, and in what order, lives in
// lib/compare.ts so the pages can link to each other.
export const compare = defineCollections({
  type: 'doc',
  dir: 'content/compare',
  schema: pageSchema.extend({ draft: z.boolean().default(false) }),
  mdxOptions,
  postprocess: { includeProcessedMarkdown: true },
});

// Standalone pages at the site root (/roadmap).
export const pages = defineCollections({
  type: 'doc',
  dir: 'content/pages',
  schema: pageSchema,
  mdxOptions,
  postprocess: { includeProcessedMarkdown: true },
});

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${await page.data.getText('processed')}`,
  // link to the files under `/llms.mdx`
  renderUrl: (item) => (/^\/.*\.(md|txt)$/.test(item.url) ? `/llms.mdx${item.url}` : item.url),
});
