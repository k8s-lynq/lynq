'use client';
import SearchDialog from '@/components/search';
import { LocaleProvider } from '@/components/i18n/locale';
import { defaultLocale, locales, localeInfo, localHref, pathLocale, type Locale } from '@/lib/i18n/config';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode } from 'react';

const LOCALES = locales.map((l) => ({ locale: l, name: localeInfo[l].name }));

/** `messages` also holds Fumadocs' own interface strings (its keys look like "Search(search dialog)"). */
export function Provider({ locale, messages, children }: { locale: Locale; messages: Record<string, string>; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const onLocaleChange = (to: string) => {
    const from = pathLocale(path);
    const english = from === defaultLocale ? path : path.slice(from.length + 1) || '/';
    const href = localHref(to as Locale, english);
    // A page that exists only in English: the other locale's home.
    router.push(href === english && to !== defaultLocale ? `/${to}` : href);
  };
  return (
    <RootProvider search={{ SearchDialog }} i18n={{ locale, locales: LOCALES, translations: messages, onLocaleChange }}>
      <LocaleProvider locale={locale} messages={messages}>{children}</LocaleProvider>
    </RootProvider>
  );
}
