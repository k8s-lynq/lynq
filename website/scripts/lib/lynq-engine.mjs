// Loads Lynq's rendering (cmd/playground-wasm, built by `make playground-wasm`) in Node, so build
// scripts render with the same code the controllers and the browser playground run.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const engineDir = join(repoRoot, 'website/public/engine');

/** Builds the engine with `make playground-wasm` when it is missing (needs Go). */
export function ensureEngine() {
  if (existsSync(join(engineDir, 'lynq.wasm.gz'))) return;
  console.log('lynq-engine: building with `make playground-wasm`');
  const r = spawnSync('make', ['playground-wasm'], { cwd: repoRoot, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('`make playground-wasm` failed; the site build needs Go to render examples');
}

/** @returns {Promise<(request: {hub: string, forms: string[], records: Record<string,string>[], namespace: string}) => any>} */
export async function loadEngine() {
  ensureEngine();
  // wasm_exec.js defines globalThis.Go; Node 24 has the browser-like globals it expects.
  new Function(readFileSync(join(engineDir, 'wasm_exec.js'), 'utf8'))();
  const go = new globalThis.Go();
  const ready = new Promise((resolve) => {
    globalThis.lynqRenderReady = resolve;
  });
  const bytes = gunzipSync(readFileSync(join(engineDir, 'lynq.wasm.gz')));
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  go.run(instance);
  await ready;
  return (request) => JSON.parse(globalThis.lynqRender(JSON.stringify(request)));
}
