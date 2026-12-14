import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import Image from 'next/image';
import { href, t } from './i18n/server';
import { getComparisons } from './compare';
import { appName, githubUrl } from './shared';

/** Top navigation shared by the landing, docs and blog layouts (IA.md "Top navigation"). */
export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2 font-semibold">
          <Image src="/logo-128.png" alt="" width={24} height={24} priority />
          {appName}
        </span>
      ),
      url: href('/'),
    },
    githubUrl,
    links: [
      { text: t('Docs'), url: href('/docs/why'), active: 'nested-url' },
      { text: t('Examples'), url: href('/examples'), active: 'nested-url' },
      { text: t('Playground'), url: href('/playground'), active: 'url' },
      // Shown once the first comparison page is published.
      ...(getComparisons().length ? [{ text: t('Compare'), url: href('/compare'), active: 'nested-url' as const }] : []),
      { text: t('Blog'), url: href('/blog'), active: 'nested-url' },
    ],
  };
}
