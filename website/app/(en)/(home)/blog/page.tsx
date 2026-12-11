import Link from '@/components/i18n/locale';
import type { Metadata } from 'next';
import { alternates, setLocale, t } from '@/lib/i18n/server';
import { Rich } from '@/components/i18n/rich';
import { formatDate, getPosts } from '@/lib/blog';
import { BLOG_CARD, shareMetadata } from '@/lib/og-metadata';

export async function generateMetadata({ params }: { params: Promise<{ lang?: string }> }): Promise<Metadata> {
  const locale = await setLocale(params);
  return {
    title: t('Blog'),
    description: t(BLOG_CARD.description),
    alternates: alternates('/blog'),
    ...shareMetadata({ path: BLOG_CARD.path, title: t(BLOG_CARD.title), canonical: '/blog', locale }),
  };
}

export default async function BlogIndex({ params }: { params: Promise<{ lang?: string }> }) {
  const locale = await setLocale(params);
  const posts = getPosts(locale);
  return (
    <div id="nd-page" className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">{t('Blog')}</h1>
      <p className="mt-3 text-lynq-muted">
        <Rich text={t('Tutorials, design notes and release write-ups. Subscribe with [RSS](/feed.xml).')} />
      </p>
      <ol className="mt-12 flex flex-col gap-4">
        {posts.map((post) => (
          <li key={post.slug}>
            <Link
              href={post.url}
              className="block rounded-xl border border-lynq-border bg-lynq-surface p-6 transition-colors hover:border-lynq-primary"
            >
              <time dateTime={post.date.toISOString()} className="font-mono text-xs text-lynq-muted">
                {formatDate(post.date, locale)}
              </time>
              <h2 className="mt-2 text-xl font-semibold">{post.title}</h2>
              {post.description ? <p className="mt-2 text-sm text-lynq-muted">{post.description}</p> : null}
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
