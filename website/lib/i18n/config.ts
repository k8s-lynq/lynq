/**
 * Site locales. Only the Playground is translated today; docs stay English. The shape follows
 * Fumadocs' i18n (`defineI18n`: languages + defaultLanguage, default locale without a URL prefix),
 * so docs can adopt the same list and URLs later: /playground (en), /ko/playground, /ko/docs/… .
 */
export const locales = ['en', 'ko', 'ja', 'zh', 'es', 'de', 'fr', 'pt'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'en';

/** Native name for the switcher, and the BCP 47 tag for `lang` and hreflang. */
export const localeInfo: Record<Locale, { name: string; tag: string }> = {
  en: { name: 'English', tag: 'en' },
  ko: { name: '한국어', tag: 'ko' },
  ja: { name: '日本語', tag: 'ja' },
  zh: { name: '简体中文', tag: 'zh-Hans' },
  es: { name: 'Español', tag: 'es' },
  de: { name: 'Deutsch', tag: 'de' },
  fr: { name: 'Français', tag: 'fr' },
  pt: { name: 'Português (Brasil)', tag: 'pt-BR' },
};

export const isLocale = (v: string): v is Locale => (locales as readonly string[]).includes(v);

/** URL of a page in a locale: the default locale has no prefix. */
export const localePath = (locale: Locale, path: string) => (locale === defaultLocale ? path : `/${locale}${path}`);

/** Fills {name} placeholders. Braces that are not a single word (e.g. Go's `{{ .uid }}`) stay. */
export const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
