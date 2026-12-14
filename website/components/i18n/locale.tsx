'use client';

import Link from 'next/link';
import { createContext, use, useCallback, useEffect, type ComponentProps } from 'react';
import { defaultLocale, fmt, localeInfo, localHref, type Locale } from '@/lib/i18n/config';

const Context = createContext<{ locale: Locale; messages: Record<string, string> }>({ locale: defaultLocale, messages: {} });

export function LocaleProvider({ locale, messages, children }: { locale: Locale; messages: Record<string, string>; children: React.ReactNode }) {
  // The static file already has the right lang (scripts/postbuild.mjs); this keeps it on client navigation.
  useEffect(() => {
    document.documentElement.lang = localeInfo[locale].tag;
  }, [locale]);
  return <Context value={{ locale, messages }}>{children}</Context>;
}

export const useLocale = () => use(Context).locale;

/** `t` for client components: English text in the page's locale. */
export function useT() {
  const { messages } = use(Context);
  return useCallback((s: string, vars: Record<string, string | number> = {}) => fmt(messages[s] ?? s, vars), [messages]);
}

/** next/link, to the same page in the reader's locale. */
export default function LocaleLink({ href, ...props }: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }) {
  return <Link href={localHref(useLocale(), href)} {...props} />;
}
