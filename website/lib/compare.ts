import { defaultLocale, localePath, msg, type Locale } from './i18n/config';
import { translation } from './i18n/fresh';
import { compare, compareTr } from './source';
import { showDrafts } from './shared';

/**
 * Every comparison the site makes, in the order the index and the cross-links show them
 * (IA.md "Compare"). A tool is listed here first; its page is `content/compare/<slug>.mdx`.
 * A tool without a page yet is not shown anywhere.
 */
export const COMPARISONS = [
  {
    slug: 'helm',
    /** Column header and labels in the comparison matrix. */
    short: 'Helm',
    tool: 'Helm',
  },
  {
    slug: 'argocd-applicationset',
    short: 'ApplicationSet',
    tool: 'Argo CD ApplicationSet',
  },
  {
    slug: 'crossplane',
    short: 'Crossplane',
    tool: 'Crossplane',
  },
  {
    slug: 'custom-operator',
    short: msg('Your operator'),
    tool: msg('a custom operator'),
  },
  {
    slug: 'terraform',
    short: 'Terraform',
    tool: 'Terraform',
  },
] as const;

export type Comparison = (typeof COMPARISONS)[number] & {
  page: (typeof compare.entries)[number];
  url: string;
};

/** Comparisons that have a page, in COMPARISONS order, in a locale where translated. Drafts only where `showDrafts`. */
export function getComparisons(locale: Locale = defaultLocale): Comparison[] {
  return COMPARISONS.flatMap((c) => {
    const page = compare.entries.find((e) => e.info.path.replace(/\.mdx?$/, '') === c.slug);
    if (!page || (page.draft && !showDrafts)) return [];
    const entry = (translation(compareTr.entries, locale, `compare/${page.info.path}`) ?? page) as typeof page;
    return [{ ...c, page: entry, url: localePath(locale, `/compare/${c.slug}`) }];
  });
}

export const getComparison = (slug: string, locale: Locale = defaultLocale) => getComparisons(locale).find((c) => c.slug === slug);

/**
 * Static params for a /compare/<slug> route. `output: export` refuses a dynamic route with no
 * params, so before the first page is published the route gets one slug that renders a 404
 * (scripts/postbuild.mjs deletes its output).
 */
export const NO_COMPARISON = '_none';
export const comparisonParams = () => {
  const slugs = getComparisons().map((c) => ({ slug: c.slug }));
  return slugs.length ? slugs : [{ slug: NO_COMPARISON }];
};
