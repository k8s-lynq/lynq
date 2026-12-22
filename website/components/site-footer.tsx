import Link from '@/components/i18n/locale';
import { LocaleLinks } from '@/components/i18n/locale-links';
import type { CSSProperties } from 'react';
import { getComparisons } from '@/lib/compare';
import { playgroundMessages } from '@/lib/i18n/playground';
import { getLocale, t, tOptional } from '@/lib/i18n/server';
import { githubUrl, tagline } from '@/lib/shared';

const columns = (): { title: string; links: { label: string; href: string }[] }[] => [

  {
    title: t('Start'),
    links: [
      { label: t('Why Lynq'), href: '/docs/why' },
      { label: t('Real cluster demo'), href: '/docs/try' },
      { label: t('Quick Start'), href: '/docs/quickstart' },
      { label: t('Install'), href: '/docs/install' },
    ],
  },
  {
    title: t('Learn'),
    links: [
      { label: t('Concepts'), href: '/docs/concepts/how-it-works' },
      { label: t('Examples'), href: '/examples' },
      { label: t('Playground'), href: '/playground' },
      { label: t('Reference'), href: '/docs/reference/api' },
      { label: t('Blog'), href: '/blog' },
    ],
  },
  {
    title: t('Project'),
    links: [
      { label: t('GitHub'), href: githubUrl },
      { label: t('Changelog'), href: '/changelog' },
      { label: t('Roadmap'), href: '/roadmap' },
      { label: t('Contribute'), href: '/docs/contribute/development' },
      { label: t('RSS'), href: '/feed.xml' },
      { label: t('llms.txt'), href: '/llms.txt' },
      { label: t('Third-party notices'), href: '/notices' },
    ],
  },
];

export function SiteFooter() {
  const compare = getComparisons(getLocale());
  const all = columns();
  const shown = compare.length
    ? [
        ...all.slice(0, 2),
        { title: t('Compare'), links: compare.map((c) => ({ label: t('vs {tool}', { tool: tOptional(c.tool) }), href: c.url })) },
        ...all.slice(2),
      ]
    : all;
  return (
    <footer className="mt-auto border-t border-lynq-border">
      <div style={{ '--cols': shown.length } as CSSProperties} className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 md:grid-cols-[1.5fr_repeat(var(--cols),1fr)]">
        <div>
          <p className="font-semibold">Lynq</p>
          <p className="mt-1 text-sm text-lynq-muted">{t(tagline)}</p>
          <p className="mt-6 text-xs text-lynq-muted">{t('Open source under the Apache 2.0 License.')}</p>
        </div>
        {shown.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <p className="text-sm font-semibold">{col.title}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {col.links.map((l) => (
                <li key={l.href}>
                  {/^https?:/.test(l.href) || l.href.endsWith('.xml') || l.href.endsWith('.txt') ? (
                    <a href={l.href} className="text-sm text-lynq-muted hover:text-lynq-fg">
                      {l.label}
                    </a>
                  ) : (
                    <Link href={l.href} className="text-sm text-lynq-muted hover:text-lynq-fg">
                      {l.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <LocaleLinks label={playgroundMessages[getLocale()].page.language} className="mx-auto max-w-6xl px-4 pb-12" />
    </footer>
  );
}
