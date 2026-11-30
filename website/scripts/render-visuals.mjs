// Renders the poster frame of every registered illustration, in both themes, to
// public/visuals/<id>-<theme>.png. Posters are used where a player cannot run (RSS, OG, README).
// Run: npm run visuals:render   (needs Chrome Headless Shell: npx remotion browser ensure)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(readFileSync(join(root, 'tokens/lynq.json'), 'utf8'));
const registry = readFileSync(join(root, 'remotion/registry.ts'), 'utf8');

// Read ids and poster times from the composition files the registry imports.
const entries = [];
for (const m of registry.matchAll(/import \{ \w+, (\w+Meta) \} from '\.\/compositions\/([\w-]+)'/g)) {
  const src = readFileSync(join(root, 'remotion/compositions', `${m[2]}.tsx`), 'utf8');
  const id = src.match(/id:\s*'([\w-]+)'/)[1];
  const posterSeconds = Number(src.match(/posterSeconds:\s*([\d.]+)/)[1]);
  entries.push({ id, frame: Math.round(posterSeconds * tokens.motion.fps) });
}

const outDir = join(root, 'public/visuals');
mkdirSync(outDir, { recursive: true });
const bin = join(root, 'node_modules/.bin/remotion');
for (const { id, frame } of entries) {
  for (const theme of ['dark', 'light']) {
    const file = join(outDir, `${id}-${theme}.png`);
    execFileSync(bin, ['still', 'remotion/index.ts', `${id}-${theme}`, file, `--frame=${frame}`], {
      cwd: root,
      stdio: 'inherit',
    });
  }
}
console.log(`render-visuals: ${entries.length * 2} posters in public/visuals/`);
