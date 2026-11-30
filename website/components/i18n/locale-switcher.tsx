'use client';

import { useRouter } from 'next/navigation';
import { locales, localeInfo, localePath, type Locale } from '@/lib/i18n/config';

/** Switches a page between its locales. `path` is the page's path without a locale prefix. */
export function LocaleSwitcher({ locale, path, label }: { locale: Locale; path: string; label: string }) {
  const router = useRouter();
  return (
    <label className="inline-flex items-center gap-2 text-sm text-lynq-muted">
      <span aria-hidden>🌐</span>
      <span className="sr-only">{label}</span>
      <select
        value={locale}
        onChange={(e) => router.push(localePath(e.target.value as Locale, path))}
        className="w-auto rounded-full border border-lynq-border bg-lynq-surface px-2.5 py-1 text-xs text-lynq-fg focus:border-lynq-primary focus:outline-none"
      >
        {locales.map((l) => (
          <option key={l} value={l} lang={localeInfo[l].tag}>
            {localeInfo[l].name}
          </option>
        ))}
      </select>
    </label>
  );
}
