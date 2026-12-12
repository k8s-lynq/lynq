import { defaultLocale, localeInfo, localePath, type Locale } from './i18n/config';
import { translation } from './i18n/fresh';
import { blog, blogTr } from './source';
import { showDrafts } from './shared';

export type Post = (typeof blog.entries)[number] & { slug: string; url: string };

/** Posts newest first, in a locale where translated; the slug is the file name. Drafts only where `showDrafts`. */
export function getPosts(locale: Locale = defaultLocale): Post[] {
  return blog.entries
    .filter((e) => showDrafts || !e.draft)
    .map((e) => {
      const slug = e.info.path.replace(/\.mdx?$/, '');
      const entry = (translation(blogTr.entries, locale, `blog/${e.info.path}`) ?? e) as typeof e;
      return Object.assign(Object.create(entry) as typeof e, { slug, url: localePath(locale, `/blog/${slug}`) });
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

export function getPost(slug: string, locale: Locale = defaultLocale): Post | undefined {
  return getPosts(locale).find((p) => p.slug === slug);
}

/** Reading time at 220 words per minute, counting words outside code blocks. */
export async function readingMinutes(post: Post): Promise<number> {
  const text = (await post.getText('raw')).replace(/```[\s\S]*?```/g, '');
  return Math.max(1, Math.round(text.split(/\s+/).filter(Boolean).length / 220));
}

export const formatDate = (d: Date, locale: Locale = defaultLocale) =>
  d.toLocaleDateString(locale === defaultLocale ? 'en-US' : localeInfo[locale].tag, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
