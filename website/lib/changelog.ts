import { repoFile } from './repo';

/**
 * CHANGELOG.md at the repository root, parsed for /changelog. The file is the source: release
 * PRs add their entry under `## [Unreleased]`, and cutting a release renames that heading to
 * `## [x.y.z] - YYYY-MM-DD` (the `lynq-docs-drift` skill checks it). Format:
 *
 *   ## [1.1.23] - 2026-10-26
 *   ### Fixed
 *   - One change per bullet, inline `code` and [links](https://…) allowed.
 */
export type Release = {
  version: string;
  /** ISO date, or undefined for Unreleased. */
  date?: string;
  groups: { kind: string; items: string[] }[];
};

const RELEASE = /^## \[([^\]]+)\](?:\s+-\s+(\d{4}-\d{2}-\d{2}))?\s*$/;

export function parseChangelog(text: string): Release[] {
  const releases: Release[] = [];
  let release: Release | undefined;
  let items: string[] | undefined;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const r = RELEASE.exec(line);
    if (r) {
      release = { version: r[1], date: r[2], groups: [] };
      releases.push(release);
      items = undefined;
      continue;
    }
    if (!release) continue;
    const g = /^### (.+)$/.exec(line);
    if (g) {
      items = [];
      release.groups.push({ kind: g[1].trim(), items });
      continue;
    }
    if (!items) continue;
    if (line.startsWith('- ')) items.push(line.slice(2).trim());
    // A wrapped bullet continues on an indented line.
    else if (/^\s+\S/.test(line) && items.length) items[items.length - 1] += ` ${line.trim()}`;
  }
  return releases.filter((r) => r.version !== 'Unreleased' || r.groups.some((g) => g.items.length));
}

export const getChangelog = () => parseChangelog(repoFile('CHANGELOG.md'));
