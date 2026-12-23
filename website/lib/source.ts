import { llms, loader } from 'fumadocs-core/source';
import { defineCollections, defineDocs } from 'fumadocs-mdx/macro';
import { applyMdxPreset } from 'fumadocs-mdx/config';
import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins/remark-mdx-mermaid';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { z } from 'zod';
import { docsRoute } from './shared';
import { localePath, locales, type Locale } from './i18n/config';
import { translation } from './i18n/fresh';
import { serverMessages, uiMessages } from './i18n/messages';

// Shared MDX options: languages Shiki does not ship (promql) render as plain text instead of failing;
// ```mermaid blocks become <Mermaid /> and are rendered to SVG at build time by pele.
const mdxOptions = applyMdxPreset({
  rehypeCodeOptions: { fallbackLanguage: 'plaintext' },
  remarkPlugins: (v) => [remarkMdxMermaid, ...v],
});

// `seoTitle` is the page's <title> and social title when `title` (H1, sidebar, share card) is not what people search for.
const titledSchema = pageSchema.extend({ seoTitle: z.string().optional() });

// Docs (/docs/*) — sidebar order lives in content/docs/**/meta.json (IA.md).
const docs = defineDocs({
  dir: 'content/docs',
  docs: { schema: titledSchema, mdxOptions, postprocess: { includeProcessedMarkdown: true } },
  meta: { schema: metaSchema },
});

export const source = loader({
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
  plugins: [],
});

// Translated docs and examples: i18n/<locale>/{docs,examples}/…, at the English page's path.
const translated = { source: z.string() };
const pagesTr = defineCollections({
  type: 'doc',
  dir: 'i18n',
  files: ['*/docs/**/*.mdx', '*/examples/**/*.mdx', '*/pages/**/*.mdx'],
  schema: titledSchema.extend(translated),
  mdxOptions,
  postprocess: { includeProcessedMarkdown: true },
});

/** The English files with every page and sidebar title that has an up-to-date translation replaced by it. */
function inLocale<F extends { files: { type: string; path: string; data: unknown }[] }>(english: F, locale: Locale, dir: string): F {
  const tr = (s: string) => uiMessages(locale)[s] ?? serverMessages(locale)[s] ?? s;
  return {
    ...english,
    files: english.files.map((f) => {
      if (f.type === 'page') return { ...f, data: translation(pagesTr.entries, locale, `${dir}/${f.path}`) ?? f.data };
      const meta = f.data as { title?: string; pages?: string[] };
      return { ...f, data: { ...meta, title: meta.title && tr(meta.title), pages: meta.pages?.map((p) => p.replace(/^---(.+)---$/, (_, s: string) => `---${tr(s)}---`)) } };
    }),
  };
}

const perLocale = <T>(make: (locale: Locale) => T) => Object.fromEntries(locales.map((l) => [l, make(l)])) as Record<Locale, T>;

const docsSources = perLocale((l) => (l === 'en' ? source : loader({ baseUrl: localePath(l, docsRoute), source: inLocale(docs.toFumadocsSource(), l, 'docs') })));
export const getDocs = (locale: Locale) => docsSources[locale];

// Examples gallery (/examples/*).
const examples = defineDocs({
  dir: 'content/examples',
  docs: { schema: titledSchema, mdxOptions, postprocess: { includeProcessedMarkdown: true } },
  meta: { schema: metaSchema },
});

export const examplesSource = loader({
  baseUrl: '/examples',
  source: examples.toFumadocsSource(),
});

const exampleSources = perLocale((l) => (l === 'en' ? examplesSource : loader({ baseUrl: localePath(l, '/examples'), source: inLocale(examples.toFumadocsSource(), l, 'examples') })));
export const getExamples = (locale: Locale) => exampleSources[locale];

// Blog (/blog/*).
const blogSchema = titledSchema.extend({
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

export const blogTr = defineCollections({
  type: 'doc',
  dir: 'i18n',
  files: ['*/blog/*.mdx'],
  schema: blogSchema.extend(translated),
  mdxOptions,
  postprocess: { includeProcessedMarkdown: true },
});

// Comparison pages (/compare/*). Which tools are compared, and in what order, lives in
// lib/compare.ts so the pages can link to each other. The comparison itself is `matrix` in the
// frontmatter, rendered by components/compare-matrix.tsx; the MDX body holds what does not fit a
// row (when the other tool is better, using them together, migrating). Shape: CONTENT.md.
// A code line starts with its marker: `$ ` command, `> ` SQL, `+ ` added line, `| ` changed line
// without a prompt, `# ` comment, `. ` unchanged context, `~ ` nothing to type on this side.
const codeLine = z.string().regex(/^[$>+|#.~](?: |$)/, 'a code line starts with "$ ", "> ", "+ ", "| ", "# ", ". " or "~ "');
const compareSide = z.object({
  /** auto: built in · script: you run or script it · none: not available · together: works with the other tool */
  glyph: z.enum(['auto', 'script', 'none', 'together']),
  title: z.string(),
  sub: z.string(),
  code: z.array(codeLine).min(1),
  /** How the job turns out on this side: done for you, left to you, or not possible. */
  result: z.enum(['yes', 'manual', 'no']),
  note: z.string(),
});
const compareRow = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  topic: z.string(),
  /** Who comes out ahead: lynq, tool (the other tool), same (same job or same idea, different way), together. */
  verdict: z.enum(['lynq', 'tool', 'same', 'together']),
  chip: z.string(),
  /** Repository file the Lynq side is taken from. */
  source: z.string().optional(),
  tool: compareSide,
  lynq: compareSide,
});
export const compareMatrix = z.object({
  /** Versions the rows were checked against, shown in the column headers. */
  versions: z.object({ tool: z.string(), lynq: z.string() }),
  groups: z.array(z.object({ title: z.string(), rows: z.array(compareRow).min(1) })).min(1),
});
export type CompareMatrix = z.infer<typeof compareMatrix>;

export const compare = defineCollections({
  type: 'doc',
  dir: 'content/compare',
  schema: titledSchema.extend({ draft: z.boolean().default(false), matrix: compareMatrix }),
  mdxOptions,
  postprocess: { includeProcessedMarkdown: true },
});

export const compareTr = defineCollections({
  type: 'doc',
  dir: 'i18n',
  files: ['*/compare/*.mdx'],
  schema: titledSchema.extend({ draft: z.boolean().default(false), matrix: compareMatrix, ...translated }),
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

/** A standalone page in a locale: pages.get('roadmap.mdx'). */
export const getStandalone = (locale: Locale, file: string) => translation(pagesTr.entries, locale, `pages/${file}`) ?? pages.get(file)!;

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${await page.data.getText('processed')}`,
  // link to the files under `/llms.mdx`
  renderUrl: (item) => (/^\/.*\.(md|txt)$/.test(item.url) ? `/llms.mdx${item.url}` : item.url),
});
