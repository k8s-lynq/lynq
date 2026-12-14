// Translated strings, keyed by the English text itself. When the English changes its key changes,
// so an old translation can never show: the new English does, until it is translated.
import 'server-only';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultLocale, type Locale } from './config';

export type Messages = Record<string, string>;

function read<T extends object>(locale: Locale, file: string): T {
  const path = join(process.cwd(), 'i18n', locale, file);
  return locale !== defaultLocale && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : ({} as T);
}

const cached = <T>(load: (locale: Locale) => T) => {
  const seen = new Map<Locale, T>();
  return (locale: Locale): T => {
    if (process.env.NODE_ENV !== 'production' || !seen.has(locale)) seen.set(locale, load(locale));
    return seen.get(locale)!;
  };
};

/** Site text, also sent to client components (components/i18n/locale.tsx). */
export const uiMessages = cached((l) => read<Messages>(l, 'ui.json'));
/** Text that only server components render: generated references and the changelog. */
export const serverMessages = cached((l) => ({ ...read<Messages>(l, 'reference.json'), ...read<Messages>(l, 'changelog.json') }));
/** Text in a concept video, by illustration id. */
const videos = cached((l) => read<Record<string, Messages>>(l, 'video.json'));
export const videoMessages = (locale: Locale, id: string): Messages => videos(locale)[id] ?? {};
