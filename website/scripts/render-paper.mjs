// Renders a paper cut-out video to a file, for places that cannot play it (the README):
//   npm run visuals:paper -- <id> [locale]   → <id>[-<locale>].mp4 in the system's temporary folder
// A locale renders with website/i18n/<locale>/video.json, for the translated READMEs.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [id, locale] = process.argv.slice(2);
if (!id) {
  console.error('usage: render-paper.mjs <id> [locale]');
  process.exit(1);
}
if (process.platform !== 'darwin') {
  console.error('render-paper: the handwriting (Chalkboard SE) is a macOS font. Render on a Mac.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(tmpdir(), `${id}${locale ? `-${locale}` : ''}.mp4`);
const strings = locale ? JSON.parse(readFileSync(join(root, 'i18n', locale, 'video.json'), 'utf8'))[id] : undefined;
// The handwriting the site uses for these languages (components/illustration-fonts); Chalkboard SE has no CJK.
const font = { ko: { family: 'Gaegu', weight: 700 }, ja: { family: 'Klee One', weight: 600 }, zh: { family: 'LXGW WenKai TC', weight: 700 } }[locale];
const props = strings ? ['--props', JSON.stringify({ themeName: 'light', strings, font })] : [];
execFileSync(join(root, 'node_modules/.bin/remotion'), ['render', 'remotion/index.ts', `${id}-light`, file, ...props], {
  cwd: root,
  stdio: 'inherit',
});
console.log(file);
