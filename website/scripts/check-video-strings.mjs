// Keeps i18n/video.en.json (what translators work from) in step with remotion/:
//  - every string in it is still drawn by its video, or by a part the video is built from
//  - every line of narration, and every text of a video's meta, is in it
// Run: node scripts/check-video-strings.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** A source file with 'a' + 'b' joined, and `${NAME}` replaced where NAME is a number in that file. */
function read(file) {
  const src = readFileSync(join(root, file), 'utf8');
  return src
    .replace(/(['`"])\s*\+\s*\1/g, '')
    .replace(/\$\{(\w+)\}/g, (all, name) => src.match(new RegExp(`const ${name} = (\\d+)`))?.[1] ?? all);
}
const unescape = (s) => s.replace(/\\(['`"])/g, '$1');

const strings = JSON.parse(readFileSync(join(root, 'i18n/video.en.json'), 'utf8'));
const errors = [];
const kit = ['kit', 'policy', 'state-diagram', 'paper', 'compositions/restart-layout'].map((f) => read(`remotion/${f}.tsx`)).join('\n');
const ids = [...read('remotion/registry.ts').matchAll(/\w+Meta \} from '\.\/compositions\/([\w-]+)'/g)].map((m) => m[1]);
for (const id of ids) {
  const src = read(`remotion/compositions/${id}.tsx`);
  const drawn = unescape(src + kit);
  const keys = Object.keys(strings[id] ?? {});
  for (const key of keys) {
    const found = [`'${key}'`, `"${key}"`, `\`${key}\``].some((s) => drawn.includes(s)) || drawn.split(/[<>]/).some((s) => s.trim() === key);
    if (!found) errors.push(`i18n/video.en.json: ${id}: "${key}" is no longer in the video`);
  }
  for (const m of src.matchAll(/\b(say|title|caption|alt|inlineCaption|inlineAlt):\s*(['`"])((?:\\.|(?!\2).)+)\2/gs)) {
    const text = unescape(m[3]);
    if (!keys.includes(text)) errors.push(`remotion/compositions/${id}.tsx: ${m[1]} "${text}" is not in i18n/video.en.json`);
  }
}
for (const id of Object.keys(strings)) if (!ids.includes(id)) errors.push(`i18n/video.en.json: no video "${id}"`);

for (const e of errors) console.error(e);
if (errors.length) process.exit(1);
console.log(`check-video-strings: ${ids.length} videos, ${Object.values(strings).reduce((n, s) => n + Object.keys(s).length, 0)} strings`);
