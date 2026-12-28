import 'server-only';
import type { Metadata } from 'next';
import { appendFileSync } from 'node:fs';
import { cache } from 'react';
import { feedLink, siteUrl } from '@/lib/shared';
import { defaultLocale, fmt, isLocale, locales, localeInfo, localePath, localHref, type Locale } from './config';
import { serverMessages, uiMessages } from './messages';

// The locale of the page being rendered, for server components (they cannot read a React context).
const current = cache(() => ({ locale: defaultLocale }));

export const getLocale = (): Locale => current().locale;

/** Reads a route's locale and sets it for the server components below. Every page and layout calls it first. */
export async function setLocale(params: Promise<{ lang?: string }>): Promise<Locale> {
  const { lang = defaultLocale } = await params;
  return (current().locale = isLocale(lang) ? lang : defaultLocale);
}

/** `s` (English) in the page's locale, with {name} placeholders filled. */
export function t(s: string, vars: Record<string, string | number> = {}): string {
  const locale = getLocale();
  const found = uiMessages(locale)[s] ?? serverMessages(locale)[s];
  // scripts/check-i18n.mjs --build reads this: what a build could not translate.
  if (found === undefined && locale !== defaultLocale && s && process.env.I18N_MISSING) appendFileSync(process.env.I18N_MISSING, `${JSON.stringify([locale, s])}\n`);
  return fmt(found ?? s, vars);
}

/** `t` for text that may need no translation, such as a name or a value. */
export const tOptional = (s: string) => uiMessages(getLocale())[s] ?? s;

/** A site link in the page's locale. */
export const href = (path: string) => localHref(getLocale(), path);

/** Canonical, hreflang and feed links of a page; `path` is its English path. */
export function alternates(path: string): NonNullable<Metadata['alternates']> {
  const at = (l: Locale) => `${siteUrl}${path === '/' ? (l === defaultLocale ? '' : `/${l}`) : localePath(l, path)}`;
  return {
    canonical: at(getLocale()),
    languages: { ...Object.fromEntries(locales.map((l) => [localeInfo[l].tag, at(l)])), 'x-default': at(defaultLocale) },
    types: feedLink,
  };
}
