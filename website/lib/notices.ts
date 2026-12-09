import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Third-party code the site redistributes, written by scripts/gen-notices.mjs before every build:
 * npm packages in the production dependency tree, and the Go modules compiled into the
 * Playground engine. Each distinct license text is stored once in `texts`.
 */
export type NoticeEntry = {
  name: string;
  version: string;
  /** The package's declared license (SPDX id), empty for a Go module. */
  license: string;
  url: string;
  /** Keys into `texts`: the package's own LICENSE files, verbatim. */
  licenseIds: string[];
  /** The package's NOTICE files, verbatim. */
  notices: string[];
};

export type Notices = { npm: NoticeEntry[]; go: NoticeEntry[]; texts: Record<string, string> };

export function getNotices(): Notices {
  return JSON.parse(readFileSync(join(process.cwd(), 'generated/notices.json'), 'utf8')) as Notices;
}
