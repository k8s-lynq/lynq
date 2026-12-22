import type { Metadata } from 'next';
import Link from '@/components/i18n/locale';
import { notFound } from 'next/navigation';
import { alternates, setLocale, t } from '@/lib/i18n/server';
import { getComparisons } from '@/lib/compare';
import { COMPARE_CARD, shareMetadata } from '@/lib/og-metadata';

export async function generateMetadata({ params }: { params: Promise<{ lang?: string }> }): Promise<Metadata> {
  const locale = await setLocale(params);
  return {
    title: t('Lynq vs Helm and Argo CD ApplicationSet'),
    description: t('How Lynq compares with Helm and Argo CD ApplicationSet for running one set of Kubernetes resources per database row, and when each of them is the better choice.'),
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
        {t('Each page compares one tool with Lynq for running a set of Kubernetes resources per database row: where they differ, when the other tool is the better choice, and how to use them together.')}
      </p>
      <ul className="mt-12 flex flex-col gap-4">
        {items.map((c) => (
          <li key={c.slug}>
            <Link
              href={c.url}
              className="block rounded-xl border border-lynq-border bg-lynq-surface p-6 transition-colors hover:border-lynq-primary"
            >
              <h2 className="text-xl font-semibold">{c.page.title}</h2>
              {c.page.description ? <p className="mt-2 text-sm text-lynq-muted">{c.page.description}</p> : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
