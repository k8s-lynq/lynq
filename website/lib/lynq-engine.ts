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
  skipped?: { uid: string; form?: string; reason: string }[];
  /** Set when an input could not be parsed at all (e.g. invalid YAML). */
  error?: string;
}

export type Render = (request: RenderRequest) => RenderResult;

/** A LynqHub sync against the page's table: lynqRender's request without the records. */
export type SyncRequest = Omit<RenderRequest, 'records'>;
export interface SyncResult extends RenderResult {
  /** The statement Lynq's MySQL adapter builds for this hub, as it was run on the table. */
  query?: string;
}
/** Runs `sql` on the page's table: JSON {"rows": [[value|null, ...]]} or {"error": "..."}. */
export type Query = (sql: string) => string;
export type Sync = (request: SyncRequest, query: Query) => SyncResult;

declare global {
  interface Window {
    Go?: new () => { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> };
    lynqRender?: (request: string) => string;
    lynqSync?: (request: string) => string;
    lynqQuery?: Query;
    lynqRenderReady?: () => void;
  }
}

let loading: Promise<Render> | null = null;
let loaded = false;
let fingerprint: string | undefined;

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
  void globalThis.crypto?.subtle?.digest('SHA-256', bytes).then((hash) => {
    fingerprint = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }).catch(() => undefined);
  const go = new window.Go!();
  const ready = new Promise<void>((resolve) => {
    window.lynqRenderReady = resolve;
  });
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  void go.run(instance);
  await ready;
  loaded = true;
  return (request) => JSON.parse(window.lynqRender!(JSON.stringify(request))) as RenderResult;
}

/** True once the engine has loaded: a caller can use it without waiting. */
export const engineLoaded = () => loaded;

/** Fingerprint of the locally loaded renderer, for optional case compatibility information. */
export const engineFingerprint = () => fingerprint;

/**
 * The engine's LynqHub sync: it builds the hub's query (internal/datasource/query), runs it with
 * `query` — the page's table — and renders the rows it gets back, as the controller would.
 */
export async function loadSync(): Promise<Sync> {
  await loadEngine();
  return (request, query) => {
    window.lynqQuery = query;
    try {
      return JSON.parse(window.lynqSync!(JSON.stringify(request))) as SyncResult;
    } finally {
      window.lynqQuery = undefined;
    }
  };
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
