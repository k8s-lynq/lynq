'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale } from '@/components/i18n/locale';
import { cn } from '@/lib/cn';
import { englishPath, locales, localeInfo, localHref } from '@/lib/i18n/config';

/** Links to this page in every language, for readers without JavaScript and for crawlers, which do not use the switchers. */
export function LocaleLinks({ label, className }: { label: string; className?: string }) {
  const current = useLocale();
  const path = englishPath(usePathname());
  // A page that exists only in English.
  if (localHref('ko', path) === path) return null;
  return (
    <nav aria-label={label} className={cn('w-full', className)}>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t border-lynq-border pt-6 text-sm">
        {locales.map((l) => (
          <li key={l}>
            <Link
              href={localHref(l, path)}
              hrefLang={localeInfo[l].tag}
              lang={localeInfo[l].tag}
              prefetch={false}
              aria-current={l === current ? 'page' : undefined}
              className="text-lynq-muted hover:text-lynq-fg aria-[current=page]:font-medium aria-[current=page]:text-lynq-fg"
            >
              {localeInfo[l].name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
