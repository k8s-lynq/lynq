import Link from 'next/link';
import { githubUrl, tagline } from '@/lib/shared';

const COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: 'Start',
    links: [
      { label: 'Why Lynq', href: '/docs/why' },
      { label: 'Try in your browser', href: '/docs/try' },
      { label: 'Quick Start', href: '/docs/quickstart' },
      { label: 'Install', href: '/docs/install' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { label: 'Concepts', href: '/docs/concepts/how-it-works' },
      { label: 'Examples', href: '/examples' },
      { label: 'Reference', href: '/docs/reference/api' },
      { label: 'Blog', href: '/blog' },
    ],
  },
  {
    title: 'Project',
    links: [
      { label: 'GitHub', href: githubUrl },
      { label: 'Roadmap', href: '/roadmap' },
      { label: 'Contribute', href: '/docs/contribute/development' },
      { label: 'RSS', href: '/feed.xml' },
      { label: 'llms.txt', href: '/llms.txt' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-lynq-border">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-12 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div>
          <p className="font-semibold">Lynq</p>
          <p className="mt-1 text-sm text-lynq-muted">{tagline}</p>
          <p className="mt-6 text-xs text-lynq-muted">Open source under the Apache 2.0 License.</p>
        </div>
        {COLUMNS.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <p className="text-sm font-semibold">{col.title}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {col.links.map((l) => (
                <li key={l.href}>
                  {l.href.startsWith('http') || l.href.endsWith('.xml') || l.href.endsWith('.txt') ? (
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
    </footer>
  );
}
