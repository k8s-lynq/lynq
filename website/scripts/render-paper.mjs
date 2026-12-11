// Renders a paper cut-out video (remotion/compositions/<id>.tsx, registered in Root.tsx):
//   npm run visuals:paper -- <id>                 public/visuals/<id>.mp4
//   npm run visuals:paper -- <id> --gif 23.5-77.5   also <id>.gif, of those seconds
//   npm run visuals:readme                        the one in the repository README
// The GIF is 640×360 at 10 fps, the rate the paper moves at. Keep it under 10 MB.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [id, flag, range] = process.argv.slice(2);
const seconds = /^([\d.]+)-([\d.]+)$/.exec(range ?? '');
if (!id || (flag && (flag !== '--gif' || !seconds))) {
  console.error('usage: render-paper.mjs <id> [--gif <from>-<to>]');
  process.exit(1);
}
if (process.platform !== 'darwin') {
  console.error('render-paper: the handwriting (Chalkboard SE) is a macOS font. Render on a Mac.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const visuals = join(root, 'public/visuals');
mkdirSync(visuals, { recursive: true });
const render = (file, ...args) =>
  execFileSync(
    join(root, 'node_modules/.bin/remotion'),
    ['render', 'remotion/index.ts', id, join(visuals, file), ...args],
    { cwd: root, stdio: 'inherit' },
  );

render(`${id}.mp4`);
if (seconds) {
  const [from, to] = seconds.slice(1).map((s) => Math.round(Number(s) * 30));
  render(`${id}.gif`, '--codec=gif', '--scale=0.5', '--every-nth-frame=3', `--frames=${from}-${to - 1}`);
}
