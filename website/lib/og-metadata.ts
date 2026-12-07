import type { Metadata } from 'next';
import { appName, siteUrl } from '@/lib/shared';

export const OG_SIZE = { width: 1200, height: 630 };

export const HOME_CARD = {
  path: '/og-image.png',
  title: 'Provision Kubernetes resources from rows in your datasource.',
  description: 'Define a template once. Lynq creates, updates and removes each customer’s stack as their database row changes.',
  section: 'Infrastructure as Data',
};

export const BLOG_CARD = {
  path: '/og/blog/image.png',
  title: 'Lynq Blog',
  description: 'Tutorials, design notes and release write-ups from the Lynq project.',
  section: 'Blog',
};

export const COMPARE_CARD = {
  path: '/og/compare/image.png',
  title: 'Lynq compared',
  description: 'Compare ways to provision and reconcile Kubernetes resources for every active database row.',
  section: 'Compare',
};

export function shareMetadata({
  path, title, socialTitle, canonical, article,
}: {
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
    locale: 'en_US',
    title: socialTitle,
    url: canonical ? new URL(canonical, siteUrl) : undefined,
    images: [image],
  };

  return {
    openGraph: article ? { ...common, type: 'article', ...article } : { ...common, type: 'website' },
    twitter: { card: 'summary_large_image', title: socialTitle, images: [image] },
  };
}
