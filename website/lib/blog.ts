import { blog } from './source';
import { showDrafts } from './shared';

export type Post = (typeof blog.entries)[number] & { slug: string; url: string };

/** Posts newest first; the slug is the file name. Drafts only where `showDrafts`. */
export function getPosts(): Post[] {
  return blog.entries
    .filter((e) => showDrafts || !e.draft)
    .map((e) => {
      const slug = e.info.path.replace(/\.mdx?$/, '');
      return Object.assign(e, { slug, url: `/blog/${slug}` });
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

export function getPost(slug: string): Post | undefined {
  return getPosts().find((p) => p.slug === slug);
}

/** Reading time at 220 words per minute, counting words outside code blocks. */
export async function readingMinutes(post: Post): Promise<number> {
  const text = (await post.getText('raw')).replace(/```[\s\S]*?```/g, '');
  return Math.max(1, Math.round(text.split(/\s+/).filter(Boolean).length / 220));
}

export const formatDate = (d: Date) =>
  d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
