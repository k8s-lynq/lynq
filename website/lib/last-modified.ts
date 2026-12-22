import 'server-only';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Date of the last commit of each content file, by path from the repository root. */
let dates: Map<string, Date> | undefined;

function load() {
  const found = new Map<string, Date>();
  // Newest first. --no-renames: finding renames needs file contents, which a blobless clone would download.
  const args = ['log', '--no-renames', '--format=@%cI %D', '--name-only', '--', 'CHANGELOG.md', 'website/content', 'website/i18n'];
  try {
    let date: Date | undefined;
    for (const line of execFileSync('git', args, { cwd: join(process.cwd(), '..'), encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n')) {
      // "grafted": the oldest commit of a shallow clone, where every file seems to change.
      if (line.startsWith('@')) date = /\bgrafted\b/.test(line) ? undefined : new Date(line.slice(1).split(' ')[0]);
      else if (line && date && !found.has(line)) found.set(line, date);
    }
  } catch (e) {
    console.warn(`last-modified: no page dates (${(e as Error).message.split('\n')[0]})`);
  }
  return found;
}

// These blocks are generated from the operator's code, so the page can change when its file does not.
const GENERATED = /<(?:MetricsTable|AlertsTable|ConditionsTable|EventsTable|CrdFields|TemplateFunctions)\b/;

/**
 * When a page's text last changed: the last commit of the newest of its files (paths from website/).
 * Undefined when git cannot tell, or when the files do not decide what the page says.
 */
export function lastModified(...files: string[]): Date | undefined {
  dates ??= load();
  if (files.some((f) => f.endsWith('.mdx') && GENERATED.test(readFileSync(join(process.cwd(), f), 'utf8')))) return undefined;
  const times = files.flatMap((f) => dates!.get(join('website', f))?.getTime() ?? []);
  return times.length ? new Date(Math.max(...times)) : undefined;
}
