import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getComparisons } from '@/lib/compare';
import { COMPARE_CARD, shareMetadata } from '@/lib/og-metadata';

export const metadata: Metadata = {
  title: 'Compare',
  description:
    'How Lynq compares with Helm, Argo CD ApplicationSets, Crossplane, Terraform and writing your own operator for running one set of Kubernetes resources per database row — including when each of them is the better choice.',
  alternates: { canonical: '/compare' },
  ...shareMetadata({ ...COMPARE_CARD, canonical: '/compare' }),
};

export default function CompareIndex() {
  const items = getComparisons();
  if (!items.length) notFound();
  return (
    <div id="nd-page" className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Lynq compared</h1>
      <p className="mt-3 text-lynq-muted">
        Lynq turns each row of a database table into a set of Kubernetes resources and keeps it in sync. Other tools can
        get you there too. Each page says what both tools are for, where they differ, when the other one is the better
        choice, and how to use them together.
      </p>
      <ul className="mt-12 flex flex-col gap-4">
        {items.map((c) => (
          <li key={c.slug}>
            <Link
              href={c.url}
              className="block rounded-xl border border-lynq-border bg-lynq-surface p-6 transition-colors hover:border-lynq-primary"
            >
              <p className="font-mono text-xs text-lynq-muted">Lynq vs {c.tool}</p>
              <h2 className="mt-2 text-xl font-semibold">{c.question}</h2>
              {c.page.description ? <p className="mt-2 text-sm text-lynq-muted">{c.page.description}</p> : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
