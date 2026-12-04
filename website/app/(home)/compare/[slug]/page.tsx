import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DocsBody } from 'fumadocs-ui/layouts/docs/page';
import { getMDXComponents } from '@/components/mdx';
import { JsonLd } from '@/components/json-ld';
import { CompareMatrix } from '@/components/compare-matrix';
import { comparisonParams, getComparison, getComparisons } from '@/lib/compare';
import { appName, siteUrl } from '@/lib/shared';
import { shareMetadata } from '@/lib/og-metadata';

export function generateStaticParams() {
  return comparisonParams();
}

export async function generateMetadata(props: PageProps<'/compare/[slug]'>): Promise<Metadata> {
  const { slug } = await props.params;
  const c = getComparison(slug);
  if (!c) notFound();
  return {
    title: c.page.title,
    description: c.page.description,
    alternates: { canonical: c.url },
    ...shareMetadata({ path: `/og/compare/${c.slug}/image.png`, title: c.page.title, canonical: c.url, article: {} }),
  };
}

export default async function ComparePage(props: PageProps<'/compare/[slug]'>) {
  const { slug } = await props.params;
  const c = getComparison(slug);
  if (!c) notFound();
  const MDX = c.page.body;
  const others = getComparisons().filter((o) => o.slug !== c.slug);

  return (
    <div id="nd-page" className="mx-auto w-full max-w-6xl px-4 py-16">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'TechArticle',
          headline: c.page.title,
          description: c.page.description,
          publisher: { '@type': 'Organization', name: appName, logo: `${siteUrl}/logo.png` },
          mainEntityOfPage: `${siteUrl}${c.url}`,
        }}
      />
      <Link href="/compare" className="text-sm text-lynq-muted hover:text-lynq-fg">
        ← All comparisons
      </Link>
      <h1 className="mt-6 max-w-4xl text-4xl font-semibold tracking-tight">{c.page.title}</h1>
      {c.page.description ? <p className="mt-4 max-w-3xl text-lg text-lynq-muted">{c.page.description}</p> : null}
      <CompareMatrix matrix={c.page.matrix} tool={c.short} />
      <DocsBody className="mt-16 max-w-3xl">
        <MDX components={getMDXComponents()} />
      </DocsBody>
      <aside className="mt-16 max-w-3xl rounded-xl border border-lynq-border bg-lynq-surface p-6">
        <p className="font-semibold">See it on your own rows</p>
        <p className="mt-1 text-sm text-lynq-muted">
          Edit a table and a LynqForm in the browser, rendered by Lynq&apos;s own engine. No cluster needed.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href="/playground"
            className="rounded-full bg-lynq-primary px-4 py-2 text-sm font-medium text-[var(--lynq-primary-foreground)]"
          >
            Open the Playground →
          </Link>
          <Link href="/docs/quickstart" className="rounded-full border border-lynq-border px-4 py-2 text-sm">
            Quick Start
          </Link>
        </div>
      </aside>
      {others.length ? (
        <nav aria-label="Other comparisons" className="mt-10 max-w-3xl">
          <p className="text-sm font-semibold">Other comparisons</p>
          <ul className="mt-3 flex flex-col gap-2">
            {others.map((o) => (
              <li key={o.slug}>
                <Link href={o.url} className="text-sm text-lynq-muted hover:text-lynq-fg">
                  Lynq vs {o.tool}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}
