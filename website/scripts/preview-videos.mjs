// Contact sheets of the concept videos in a language, to see whether the translated text fits:
//   node scripts/preview-videos.mjs <locale> [id] [--out <dir>]   → <dir>/<id>.png (and -<scenario>)
// A frame every 1.25 s (2.5 s in a long video), read left to right. <locale> may also be the path of a video.json.
// The paper video is drawn in a system font here; the site's is components/illustration-fonts.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { bundle } from '@remotion/bundler';
import { getCompositions, openBrowser, renderStill } from '@remotion/renderer';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values, positionals: [locale, only] } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' } } });
if (!locale) {
  console.error('usage: preview-videos.mjs <locale> [id] [--out <dir>]');
  process.exit(1);
}
const file = locale.endsWith('.json') ? locale : join(root, 'i18n', locale, 'video.json');
if (locale !== 'en' && !existsSync(file)) throw new Error(`no ${file}`);
const strings = locale === 'en' ? {} : JSON.parse(readFileSync(file, 'utf8'));
const out = values.out ?? join(tmpdir(), `lynq-videos-${locale}`);
mkdirSync(out, { recursive: true });

const [COLS, W, H] = [4, 480, 270];
const serveUrl = await bundle({ entryPoint: join(root, 'remotion/index.ts'), publicDir: join(root, 'public') });
const browser = await openBrowser('chrome');
try {
  const videos = (await getCompositions(serveUrl, { puppeteerInstance: browser })).filter((c) => c.id.endsWith('-light'));
  for (const video of videos) {
    const id = video.id.replace(/-light$/, '');
    if (only && id !== only) continue;
    const src = readFileSync(join(root, `remotion/compositions/${id}.tsx`), 'utf8');
    const scenarios = [...src.matchAll(/\{ id: '(\w+)', label:/g)].map((m) => m[1]);
    for (const scenario of scenarios.length ? scenarios : [undefined]) {
      const props = { themeName: 'light', scenario, strings: strings[id] ?? {} };
      const frames = [];
      const step = (video.durationInFrames > 60 * video.fps ? 2.5 : 1.25) * video.fps;
      for (let f = step * 0.6; f < video.durationInFrames - 1; f += step) frames.push(Math.round(f));
      const tiles = [];
      const work = frames.entries();
      await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 2) }, async () => {
        for (const [i, frame] of work) {
          const { buffer } = await renderStill({ composition: { ...video, props }, serveUrl, inputProps: props, frame, scale: 0.5, puppeteerInstance: browser });
          tiles.push({ input: await sharp(buffer).resize(W, H).toBuffer(), left: (i % COLS) * (W + 4), top: Math.floor(i / COLS) * (H + 4) });
        }
      }));
      const png = join(out, `${id}${scenario ? `-${scenario}` : ''}.png`);
      await sharp({ create: { width: COLS * (W + 4), height: Math.ceil(frames.length / COLS) * (H + 4), channels: 3, background: '#888' } }).composite(tiles).png().toFile(png);
      console.log(png);
    }
  }
} finally {
  await browser.close({ silent: true });
}
