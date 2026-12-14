import 'server-only';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultLocale, type Locale } from './config';

/** Hash of an English page. scripts/check-i18n.mjs computes the same one. */
export const sourceHash = (path: string) => createHash('sha256').update(readFileSync(join(process.cwd(), 'content', path))).digest('hex').slice(0, 12);

/**
 * The translation of an English page, or undefined when there is none or it was made from an older
 * English page: the site then shows the English one. A translation is never out of date on the site.
 */
export function translation<T extends { source: string; info: { path: string } }>(entries: readonly T[], locale: Locale, path: string): T | undefined {
  if (locale === defaultLocale) return undefined;
  const entry = entries.find((e) => e.info.path === `${locale}/${path}`);
  return entry && entry.source === sourceHash(path) ? entry : undefined;
}
