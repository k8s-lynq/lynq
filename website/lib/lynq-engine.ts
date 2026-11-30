/**
 * Lynq's rendering in the browser: internal/render compiled to WebAssembly (cmd/playground-wasm,
 * served from /engine/). It loads once, on demand — about 5 MB gzipped — and is decompressed
 * here with DecompressionStream so it works on any static host, whether or not it compresses
 * .wasm itself.
 */

export interface RenderRequest {
  hub: string;
  forms: string[];
  records: Record<string, string>[];
  namespace: string;
}

export interface RenderedObject {
  id: string;
  kind: string;
  name: string;
  namespace: string;
  dependIds?: string[];
  manifest?: Record<string, unknown>;
  error?: string;
  /** The failed dependency this resource is skipped for on apply. */
  skippedFor?: string;
  /** The failed dependency this resource is applied despite (skipOnDependencyFailure: false). */
  proceedsDespite?: string;
}

export interface RenderedNode {
  name: string;
  namespace: string;
  uid: string;
  form: string;
  objects: RenderedObject[];
  levels?: string[][];
  error?: string;
}

export interface RenderResult {
  inactive: string[];
  nodes: RenderedNode[];
  /** Set when an input could not be parsed at all (e.g. invalid YAML). */
  error?: string;
}

export type Render = (request: RenderRequest) => RenderResult;

declare global {
  interface Window {
    Go?: new () => { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> };
    lynqRender?: (request: string) => string;
    lynqRenderReady?: () => void;
  }
}

let loading: Promise<Render> | null = null;

const loadScript = (src: string) =>
  new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`could not load ${src}`));
    document.head.appendChild(s);
  });

async function load(): Promise<Render> {
  if (!window.Go) await loadScript('/engine/wasm_exec.js');
  const res = await fetch('/engine/lynq.wasm.gz');
  if (!res.ok || !res.body) throw new Error(`could not download Lynq's engine (${res.status})`);
  const bytes = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const go = new window.Go!();
  const ready = new Promise<void>((resolve) => {
    window.lynqRenderReady = resolve;
  });
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  void go.run(instance);
  await ready;
  return (request) => JSON.parse(window.lynqRender!(JSON.stringify(request))) as RenderResult;
}

/** Loads the engine once; later calls share the same promise. A failed load can be retried. */
export function loadEngine(): Promise<Render> {
  if (!loading) {
    loading = load().catch((err: unknown) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}
