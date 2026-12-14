import type { Metadata } from 'next';
import Link from '@/components/i18n/locale';
import { notFound } from 'next/navigation';
import { alternates, setLocale, t, tOptional } from '@/lib/i18n/server';
import { getComparisons } from '@/lib/compare';
import { COMPARE_CARD, shareMetadata } from '@/lib/og-metadata';

export async function generateMetadata({ params }: { params: Promise<{ lang?: string }> }): Promise<Metadata> {
  const locale = await setLocale(params);
  return {
    title: t('Compare'),
    description: t('How Lynq compares with Helm, Argo CD ApplicationSets, Crossplane, Terraform and writing your own operator for running one set of Kubernetes resources per database row — including when each of them is the better choice.'),
    alternates: alternates('/compare'),
    ...shareMetadata({ path: COMPARE_CARD.path, title: t(COMPARE_CARD.title), canonical: '/compare', locale }),
  };
}

export default async function CompareIndex({ params }: { params: Promise<{ lang?: string }> }) {
  const items = getComparisons(await setLocale(params));
  if (!items.length) notFound();
  return (
    <div id="nd-page" className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">{t('Lynq compared')}</h1>
      <p className="mt-3 text-lynq-muted">
        {t('Lynq turns each row of a database table into a set of Kubernetes resources and keeps it in sync. Other tools can get you there too. Each page says what both tools are for, where they differ, when the other one is the better choice, and how to use them together.')}
      </p>
      <ul className="mt-12 flex flex-col gap-4">
        {items.map((c) => (
          <li key={c.slug}>
            <Link
              href={c.url}
              className="block rounded-xl border border-lynq-border bg-lynq-surface p-6 transition-colors hover:border-lynq-primary"
            >
              <p className="font-mono text-xs text-lynq-muted">{t('Lynq vs {tool}', { tool: tOptional(c.tool) })}</p>
              <h2 className="mt-2 text-xl font-semibold">{t(c.question)}</h2>
              {c.page.description ? <p className="mt-2 text-sm text-lynq-muted">{c.page.description}</p> : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
