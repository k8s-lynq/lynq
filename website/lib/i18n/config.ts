/** Site locales. English has no URL prefix: /docs/… (en), /ko/docs/… (ko). How translations work: website/i18n/README.md. */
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

/** The locale a URL path is in. */
export const pathLocale = (path: string): Locale => {
  const first = path.split('/')[1] ?? '';
  return isLocale(first) ? first : defaultLocale;
};

/** A page's path without its locale prefix: its English path. */
export const englishPath = (path: string) => {
  const locale = pathLocale(path);
  return locale === defaultLocale ? path : path.slice(locale.length + 1) || '/';
};

/** A site link in a locale. Files (/feed.xml), English-only pages (/notices), anchors and other sites stay as they are. */
export const localHref = (locale: Locale, href: string) => {
  if (locale === defaultLocale || !/^\/(?:$|[?#]|(?:docs|examples|blog|compare|playground|changelog|roadmap)(?:$|[/?#]))/.test(href)) return href;
  return `/${locale}${href.replace(/^\/(?=$|[?#])/, '')}`;
};

/** Marks English text that is translated later, with t(variable), so scripts/check-i18n.mjs finds it. */
export const msg = <S extends string>(s: S): S => s;

/** Fills {name} placeholders. Braces that are not a single word (e.g. Go's `{{ .uid }}`) stay. */
export const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
