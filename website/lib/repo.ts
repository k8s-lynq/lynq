import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Read a file from the repository root at build time (e.g. examples/customer-web/*). */
export const repoFile = (path: string) => readFileSync(join(process.cwd(), '..', path), 'utf8');
