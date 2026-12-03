import { compare } from './source';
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
    question: 'Why not a Helm chart and a script that installs one release per row?',
  },
  {
    slug: 'argocd-applicationset',
    short: 'ApplicationSet',
    tool: 'Argo CD ApplicationSet',
    question: 'Why not an ApplicationSet with a generator per customer?',
  },
  {
    slug: 'crossplane',
    short: 'Crossplane',
    tool: 'Crossplane',
    question: 'Why not a Crossplane Composition with one claim per row?',
  },
  {
    slug: 'custom-operator',
    short: 'Your operator',
    tool: 'a custom operator',
    question: 'Why not write our own operator?',
  },
  {
    slug: 'terraform',
    short: 'Terraform',
    tool: 'Terraform',
    question: 'Why not a Terraform module with a for_each over the rows?',
  },
] as const;

export type Comparison = (typeof COMPARISONS)[number] & {
  page: (typeof compare.entries)[number];
  url: string;
};

/** Comparisons that have a page, in COMPARISONS order. Drafts only where `showDrafts`. */
export function getComparisons(): Comparison[] {
  return COMPARISONS.flatMap((c) => {
    const page = compare.entries.find((e) => e.info.path.replace(/\.mdx?$/, '') === c.slug);
    if (!page || (page.draft && !showDrafts)) return [];
    return [{ ...c, page, url: `/compare/${c.slug}` }];
  });
}

export const getComparison = (slug: string) => getComparisons().find((c) => c.slug === slug);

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
