// Renders a paper cut-out video to a file, for places that cannot play it (the README):
//   npm run visuals:paper -- <id>     → <id>.mp4 in the system's temporary folder
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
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
const file = join(tmpdir(), `${id}.mp4`);
execFileSync(join(root, 'node_modules/.bin/remotion'), ['render', 'remotion/index.ts', `${id}-light`, file], {
  cwd: root,
  stdio: 'inherit',
});
console.log(file);
