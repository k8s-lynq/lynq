import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import Image from 'next/image';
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
      url: '/',
    },
    githubUrl,
    links: [
      { text: 'Docs', url: '/docs/why', active: 'nested-url' },
      { text: 'Examples', url: '/examples', active: 'nested-url' },
      { text: 'Playground', url: '/playground', active: 'url' },
      // Shown once the first comparison page is published.
      ...(getComparisons().length ? [{ text: 'Compare', url: '/compare', active: 'nested-url' as const }] : []),
      { text: 'Blog', url: '/blog', active: 'nested-url' },
    ],
  };
}
