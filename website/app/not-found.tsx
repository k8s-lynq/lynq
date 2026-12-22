import type { Metadata } from 'next';
import Link from 'next/link';
import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { Provider } from '@/components/provider';
import { SkipLink } from '@/components/skip-link';

// Next.js adds its own noindex to this page; null drops the root layout's "index, follow".
export const metadata: Metadata = { title: 'Page not found', robots: null };

export default function NotFound() {
  return (
    <Provider locale="en" messages={{}}>
      <SkipLink />
      <HomeLayout {...baseOptions()}>
      <div id="nd-page" className="mx-auto flex w-full max-w-2xl flex-col items-start px-4 py-24">
        <p className="font-mono text-sm text-lynq-primary">404</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">This page does not exist.</h1>
        <p className="mt-4 text-lynq-muted">
          It may have moved when the docs were reorganized. Search with <kbd className="font-mono">⌘K</kbd>, or start
          from one of these:
        </p>
        <ul className="mt-6 flex flex-col gap-2">
          <li>
            <Link className="text-lynq-primary underline underline-offset-4" href="/docs/why">
              Why Lynq
            </Link>
          </li>
          <li>
            <Link className="text-lynq-primary underline underline-offset-4" href="/docs/quickstart">
              Quick Start
            </Link>
          </li>
          <li>
            <Link className="text-lynq-primary underline underline-offset-4" href="/">
              Home
            </Link>
          </li>
        </ul>
      </div>
      </HomeLayout>
    </Provider>
  );
}
