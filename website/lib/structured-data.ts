import { href, t } from './i18n/server';
import { appName, siteUrl } from './shared';

/** BreadcrumbList from the home page to a page; `url` is the page's path in its locale. */
export function breadcrumbs(section: 'Docs' | 'Examples' | 'Blog', page: { title: string; url: string }) {
  // The sections and links of the top navigation. A docs folder has no page of its own, so it is not a step.
  const sections = { Docs: '/docs/why', Examples: '/examples', Blog: '/blog' };
  const steps = [
    { name: appName, url: href('/') },
    { name: t(section), url: href(sections[section]) },
    { name: page.title, url: page.url },
  ].filter((s, i) => i !== 1 || s.url !== page.url);
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: steps.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.name, item: `${siteUrl}${s.url}` })),
  };
}
