// Renders the GIFs embedded in the repository README (GitHub plays GIFs inline but not the
// site's Remotion Player). Run after changing lynq-loop or rollout-maxskew:
//   npm run visuals:readme
// Output: public/visuals/<id>-<theme>.gif at 640×360, 15 fps (also served on lynq.sh/visuals/).
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const README_VIDEOS = ['lynq-loop', 'rollout-maxskew'];
const bin = join(root, 'node_modules/.bin/remotion');
mkdirSync(join(root, 'public/visuals'), { recursive: true });

for (const id of README_VIDEOS) {
  for (const theme of ['dark', 'light']) {
    const out = join(root, 'public/visuals', `${id}-${theme}.gif`);
    execFileSync(
      bin,
      ['render', 'remotion/index.ts', `${id}-${theme}`, out, '--codec=gif', '--scale=0.5', '--every-nth-frame=2'],
      { cwd: root, stdio: 'inherit' },
    );
  }
}
console.log('render-readme-gifs: done');
