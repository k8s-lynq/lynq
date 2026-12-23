import type { Metadata } from 'next';
import { localeInfo, localePath, msg, type Locale } from '@/lib/i18n/config';
import { en } from '@/lib/i18n/playground/en';
import { appName, siteUrl } from '@/lib/shared';

export const OG_SIZE = { width: 1200, height: 630 };

export const HOME_CARD = {
  path: '/og-image.png',
  title: msg('Provision Kubernetes resources from database rows.'),
  description: msg('Lynq is a Kubernetes operator. It creates a stack from your template for each active row, applies changes as rows and templates change, and removes the stack when the row is deactivated or deleted.'),
  section: 'Infrastructure as Data',
};

export const BLOG_CARD = {
  path: '/og/blog/image.png',
  title: msg('Lynq Blog'),
  description: msg('Tutorials, design notes and release write-ups from the Lynq project.'),
  section: 'Blog',
};

export const COMPARE_CARD = {
  path: '/og/compare/image.png',
  title: msg('Lynq compared'),
  description: msg('Compare ways to provision and reconcile Kubernetes resources for every active database row.'),
  section: 'Compare',
};

export const PLAYGROUND_CARD = {
  path: '/og/playground/image.png',
  title: en.meta.title,
  description: en.meta.description,
  section: 'Playground',
};

export function shareMetadata({
  path, title, socialTitle, canonical, article, locale = 'en',
}: {
  /** Locale of the page; `canonical` is its English path. The image is English. */
  locale?: Locale;
  path: string;
  title?: string;
  socialTitle?: string;
  canonical?: string;
  article?: { publishedTime?: string; authors?: string[] };
}): Pick<Metadata, 'openGraph' | 'twitter'> {
  // A supplied cover keeps its own intrinsic dimensions.
  const url = new URL(path, siteUrl);
  const image = title ? { url, ...OG_SIZE, type: 'image/png', alt: `Lynq | ${title}` } : { url };
  const common = {
    siteName: appName,
    locale: locale === 'en' ? 'en_US' : localeInfo[locale].tag.replace('-', '_'),
    title: socialTitle,
    url: canonical ? new URL(canonical === '/' && locale !== 'en' ? `/${locale}` : localePath(locale, canonical), siteUrl) : undefined,
    images: [image],
  };

  return {
    openGraph: article ? { ...common, type: 'article', ...article } : { ...common, type: 'website' },
    twitter: { card: 'summary_large_image', title: socialTitle, images: [image] },
  };
}
