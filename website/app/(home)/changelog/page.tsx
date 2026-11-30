import type { Metadata } from 'next';
import Link from 'next/link';
import { InlineMarkdown } from '@/components/inline-markdown';
import { getChangelog } from '@/lib/changelog';
import { formatDate } from '@/lib/blog';
import { githubUrl } from '@/lib/shared';

export const metadata: Metadata = {
  title: 'Changelog',
  description:
    'What changed in each Lynq release: breaking changes, new features, deprecations and fixes, from CHANGELOG.md in the repository.',
  alternates: { canonical: '/changelog' },
};

// Breaking first, so it is the first thing an upgrader reads.
const TONE: Record<string, string> = {
  Breaking: 'var(--lynq-status-failed)',
  Deprecated: 'var(--lynq-status-progressing)',
};
const badge = (kind: string) =>
  TONE[kind]
    ? { borderColor: TONE[kind], background: `color-mix(in oklab, ${TONE[kind]} 12%, transparent)` }
    : undefined;

export default function ChangelogPage() {
  const releases = getChangelog();
  return (
    <div id="nd-page" className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Changelog</h1>
      <p className="mt-3 text-lynq-muted">
        What changed in each release. Read <strong>Breaking</strong> and <strong>Deprecated</strong> before you
        upgrade; the <Link href="/docs/install" className="text-lynq-primary underline-offset-2 hover:underline">install page</Link>{' '}
        covers the upgrade itself. The source is{' '}
        <a href={`${githubUrl}/blob/main/CHANGELOG.md`} className="text-lynq-primary underline-offset-2 hover:underline">
          CHANGELOG.md
        </a>
        .
      </p>
      <ol className="mt-12 flex flex-col">
        {releases.map((r) => {
          const id = r.version === 'Unreleased' ? 'unreleased' : `v${r.version}`;
          return (
            <li key={r.version} id={id} className="scroll-mt-24 border-t border-lynq-border py-10 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-2xl font-semibold tracking-tight">
                  <a href={`#${id}`} className="hover:underline">
                    {r.version === 'Unreleased' ? 'Unreleased' : `v${r.version}`}
                  </a>
                </h2>
                {r.date ? (
                  <p className="font-mono text-xs text-lynq-muted">
                    <time dateTime={r.date}>{formatDate(new Date(`${r.date}T00:00:00Z`))}</time>
                    {' · '}
                    <a href={`${githubUrl}/releases/tag/v${r.version}`} className="hover:text-lynq-fg">
                      Release on GitHub
                    </a>
                  </p>
                ) : null}
              </div>
              {r.groups
                .filter((g) => g.items.length)
                .map((g) => (
                  <section key={g.kind} className="mt-6">
                    <h3
                      className="inline-block rounded-full border border-lynq-border px-2.5 py-0.5 text-xs font-semibold"
                      style={badge(g.kind)}
                    >
                      {g.kind}
                    </h3>
                    <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-[15px] leading-relaxed marker:text-lynq-muted">
                      {g.items.map((item, i) => (
                        <li key={i}>
                          <InlineMarkdown text={item} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
