import type { MetadataRoute } from 'next';
import { getPosts } from '@/lib/blog';
import { getComparisons } from '@/lib/compare';
import { lastModified } from '@/lib/last-modified';
import { examplesSource, getDocs, getExamples, getStandalone, source } from '@/lib/source';
import { siteUrl } from '@/lib/shared';
import { defaultLocale, locales, localeInfo, localHref, type Locale } from '@/lib/i18n/config';

export const dynamic = 'force-static';

/** `files` are the content files a locale's page is made from; a page made from code has none, so no date. */
type Page = { path: string; files?: (locale: Locale) => string[] };

export default function sitemap(): MetadataRoute.Sitemap {
  const file = (entry?: { info: { fullPath: string } }) => (entry ? [entry.info.fullPath] : []);
  const pages: Page[] = [
    { path: '/' },
    ...source.getPages().map((p) => ({ path: p.url, files: (l: Locale) => file(getDocs(l).getPage(p.slugs)?.data) })),
    ...examplesSource.getPages().map((p) => ({ path: p.url, files: (l: Locale) => file(getExamples(l).getPage(p.slugs)?.data) })),
    { path: '/blog' },
    ...getPosts().map((p) => ({ path: p.url, files: (l: Locale) => file(getPosts(l).find((x) => x.slug === p.slug)) })),
    ...(getComparisons().length ? [{ path: '/compare' }] : []),
    ...getComparisons().map((c) => ({ path: c.url, files: (l: Locale) => file(getComparisons(l).find((x) => x.slug === c.slug)?.page) })),
    { path: '/changelog', files: (l) => ['../CHANGELOG.md', ...(l === defaultLocale ? [] : [`i18n/${l}/changelog.json`])] },
    { path: '/roadmap', files: (l) => file(getStandalone(l, 'roadmap.mdx')) },
    { path: '/playground' },
  ];
  const url = (l: Locale, path: string) => `${siteUrl}${localHref(l, path)}`;
  return [
    // Every page in every locale, each listing all of them.
    ...pages.flatMap(({ path, files }) => {
      const languages = Object.fromEntries(locales.map((l) => [localeInfo[l].tag, url(l, path)]));
      return locales.map((l) => ({ url: url(l, path), lastModified: files && lastModified(...files(l)), alternates: { languages } }));
    }),
    // English only.
    { url: `${siteUrl}/notices` },
  ];
}
