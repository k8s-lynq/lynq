import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import Image from 'next/image';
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
      { text: 'Blog', url: '/blog', active: 'nested-url' },
    ],
  };
}
