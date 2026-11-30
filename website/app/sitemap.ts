import type { MetadataRoute } from 'next';
import { getPosts } from '@/lib/blog';
import { getComparisons } from '@/lib/compare';
import { examplesSource, source } from '@/lib/source';
import { siteUrl } from '@/lib/shared';
import { locales, localePath } from '@/lib/i18n/config';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const url = (path: string) => `${siteUrl}${path}`;
  return [
    { url: url('/'), priority: 1 },
    ...source.getPages().map((p) => ({ url: url(p.url), priority: 0.8 })),
    ...examplesSource.getPages().map((p) => ({ url: url(p.url), priority: 0.7 })),
    { url: url('/blog'), priority: 0.6 },
    ...getPosts().map((p) => ({ url: url(p.url), lastModified: p.date, priority: 0.6 })),
    ...(getComparisons().length ? [{ url: url('/compare'), priority: 0.7 }] : []),
    ...getComparisons().map((c) => ({ url: url(c.url), priority: 0.7 })),
    { url: url('/changelog'), priority: 0.5 },
    { url: url('/roadmap'), priority: 0.4 },
    ...locales.map((l) => ({ url: url(localePath(l, '/playground')), priority: 0.7 })),
  ];
}
