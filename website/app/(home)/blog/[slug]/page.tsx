import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { DocsBody } from 'fumadocs-ui/layouts/docs/page';
import { getMDXComponents } from '@/components/mdx';
import { JsonLd } from '@/components/json-ld';
import { formatDate, getPost, getPosts, readingMinutes } from '@/lib/blog';
import { appName, siteUrl } from '@/lib/shared';
import { shareMetadata } from '@/lib/og-metadata';

export function generateStaticParams() {
  return getPosts().map((p) => ({ slug: p.slug }));
}

export async function generateMetadata(props: PageProps<'/blog/[slug]'>): Promise<Metadata> {
  const { slug } = await props.params;
  const post = getPost(slug);
  if (!post) notFound();
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: post.url },
    ...shareMetadata({
      path: post.image || `/og/blog/${post.slug}/image.png`,
      title: post.image ? undefined : post.title,
      canonical: post.url,
      article: { publishedTime: post.date.toISOString(), authors: [post.author] },
    }),
  };
}

export default async function PostPage(props: PageProps<'/blog/[slug]'>) {
  const { slug } = await props.params;
  const post = getPost(slug);
  if (!post) notFound();
  const MDX = post.body;
  const minutes = await readingMinutes(post);

  return (
    <div id="nd-page" className="mx-auto w-full max-w-3xl px-4 py-16">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          description: post.description,
          datePublished: post.date.toISOString(),
          author: { '@type': 'Person', name: post.author },
          publisher: { '@type': 'Organization', name: appName, logo: `${siteUrl}/logo.png` },
          mainEntityOfPage: `${siteUrl}${post.url}`,
        }}
      />
      <Link href="/blog" className="text-sm text-lynq-muted hover:text-lynq-fg">
        ← All posts
      </Link>
      <h1 className="mt-6 text-4xl font-semibold tracking-tight">{post.title}</h1>
      <p className="mt-4 font-mono text-xs text-lynq-muted">
        <time dateTime={post.date.toISOString()}>{formatDate(post.date)}</time> · {post.author} · {minutes} min read
      </p>
      <DocsBody className="mt-10">
        <MDX components={getMDXComponents()} />
      </DocsBody>
      <aside className="mt-16 rounded-xl border border-lynq-border bg-lynq-surface p-6">
        <p className="font-semibold">Try Lynq on your own data</p>
        <p className="mt-1 text-sm text-lynq-muted">
          Turn each row of a table into a set of Kubernetes resources in about five minutes.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href="/docs/quickstart"
            className="rounded-full bg-lynq-primary px-4 py-2 text-sm font-medium text-[var(--lynq-primary-foreground)]"
          >
            Start the Quick Start →
          </Link>
          <Link href="/blog" className="rounded-full border border-lynq-border px-4 py-2 text-sm">
            All posts
          </Link>
        </div>
      </aside>
    </div>
  );
}
