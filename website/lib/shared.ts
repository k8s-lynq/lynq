import { msg } from './i18n/config';
import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'Lynq';
export const siteUrl = 'https://lynq.sh';
export const tagline = msg('Infrastructure as Data');
/** One-line definition from POSITIONING.md. Used for meta description, llms.txt and OG cards. */
export const definition =
  msg('Lynq is a Kubernetes operator that provisions and reconciles a set of Kubernetes resources for every active row in your database.');
export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';
export const killercodaUrl = 'https://killercoda.com/lynq-operator/course/killercoda/lynq-quickstart';

export const gitConfig = {
  user: 'k8s-lynq',
  repo: 'lynq',
  branch: 'main',
  /** Content lives under website/ in the repo. */
  contentRoot: 'website/content',
};

export const githubUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, 'image.png'];

  return { segments, url: getImageUrl(segments, page.locale) };
}

/**
 * Drafts (frontmatter `draft: true`) are built by `next dev` and by preview builds
 * (`LYNQ_PREVIEW=1 npm run build`, which the Website Check workflow uploads for review), and left
 * out of production. CONTENT.md "How content ships": a page is reviewed as a draft, then merged.
 */
export const showDrafts = process.env.NODE_ENV !== 'production' || process.env.LYNQ_PREVIEW === '1';

/**
 * The blog feed's auto-discovery link. Next.js replaces the root layout's `alternates` with a page's
 * own, so every page that sets `alternates` repeats this in it (scripts/check-seo.mjs checks).
 * The path is the VitePress site's, so existing subscribers keep working.
 */
export const feedLink = { 'application/rss+xml': [{ url: '/feed.xml', title: 'Lynq Blog' }] };
