// Renders a paper cut-out video (remotion/compositions/<id>.tsx, registered in Root.tsx):
//   npm run visuals:paper -- <id>     → public/visuals/<id>.mp4, served at lynq.sh/visuals/
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [id] = process.argv.slice(2);
if (!id) {
  console.error('usage: render-paper.mjs <id>');
  process.exit(1);
}
if (process.platform !== 'darwin') {
  console.error('render-paper: the handwriting (Chalkboard SE) is a macOS font. Render on a Mac.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const visuals = join(root, 'public/visuals');
mkdirSync(visuals, { recursive: true });
execFileSync(
  join(root, 'node_modules/.bin/remotion'),
  ['render', 'remotion/index.ts', id, join(visuals, `${id}.mp4`)],
  { cwd: root, stdio: 'inherit' },
);
