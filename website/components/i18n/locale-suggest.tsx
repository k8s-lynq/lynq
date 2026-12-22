'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { isLocale, localeInfo, localePath, locales, type Locale } from '@/lib/i18n/config';

/** One line in each language: shown to visitors whose browser prefers a locale this page has. */
export const OFFER: Record<Locale, string> = {
  en: 'This page is also available in English.',
  ko: '이 페이지는 한국어로도 볼 수 있습니다.',
  ja: 'このページは日本語でもご覧いただけます。',
  zh: '此页面也提供简体中文版。',
  es: 'Esta página también está disponible en español.',
  de: 'Diese Seite gibt es auch auf Deutsch.',
  fr: 'Cette page est aussi disponible en français.',
  pt: 'Esta página também está disponível em português.',
};

const preferred = (): Locale | null => {
  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLocale(base)) return base;
  }
  return null;
};
const noop = () => () => {};

/** The visitor's language when this page has it and it is not the one shown; null on the server. */
export function useSuggestedLocale(locale: Locale): Locale | null {
  const want = useSyncExternalStore(noop, preferred, () => null);
  return want && want !== locale ? want : null;
}

/**
 * Offers the visitor's language on a page that has it — never redirects, so links, crawlers and
 * people who chose English keep the page they asked for.
 */
export function LocaleSuggest({ locale, path, compact = false }: { locale: Locale; path: string; compact?: boolean }) {
  const want = useSuggestedLocale(locale);
  // Every offer is in the page, so the right one can show from the first paint (arrivalScript sets
  // data-offer on <html>) instead of pushing the page down when React arrives.
  if (compact)
    return locales.filter((l) => l !== locale).map((l) => (
      <Link
        key={l}
        data-offer-link={l}
        style={{ display: l === want ? undefined : 'none' }}
        href={localePath(l, path)}
        lang={localeInfo[l].tag}
        title={OFFER[l]}
        className="rounded-full border border-lynq-primary/50 bg-lynq-accent px-3 py-1 text-xs font-medium text-lynq-primary hover:border-lynq-primary"
      >
        {localeInfo[l].name} →
      </Link>
    ));
  if (!want) return null;
  return (
    <p lang={localeInfo[want].tag} className="rounded-lg border border-lynq-border bg-lynq-accent px-3 py-2 text-sm">
      {OFFER[want]}{' '}
      <Link href={localePath(want, path)} className="font-medium text-lynq-primary hover:underline">
        {localeInfo[want].name} →
      </Link>
    </p>
  );
}
