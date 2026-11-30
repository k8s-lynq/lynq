/**
 * Reference data read from the operator's own sources at build time, so reference tables cannot
 * drift from the code: metrics from internal/metrics/metrics.go, alerts from
 * config/prometheus/alerts.yaml, CRD fields from config/crd/bases, and template functions from
 * internal/template/engine.go. A source this parser no longer understands fails the build.
 */
import { parse } from 'yaml';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoFile } from '@/lib/repo';
import { CONDITION_ACTIONS, type ConditionAction } from '@/lib/condition-actions';

const fail = (what: string): never => {
  throw new Error(`lib/reference.ts: ${what}. Update the parser to match the source.`);
};

// ---- metrics ------------------------------------------------------------------------------------

export interface Metric {
  name: string;
  type: 'Counter' | 'Gauge' | 'Histogram' | 'Summary';
  labels: string[];
  help: string;
}

export function metrics(): Metric[] {
  const src = repoFile('internal/metrics/metrics.go');
  const re =
    /prometheus\.New(Counter|Gauge|Histogram|Summary)Vec\(\s*prometheus\.\w+Opts\{([\s\S]*?)\},\s*\[\]string\{([^}]*)\}/g;
  const out: Metric[] = [];
  for (const m of src.matchAll(re)) {
    const opts = m[2];
    const name = /Name:\s*"([^"]+)"/.exec(opts)?.[1] ?? fail('a metric without Name');
    const help = /Help:\s*"([^"]+)"/.exec(opts)?.[1] ?? fail(`metric ${name} without Help`);
    const labels = [...m[3].matchAll(/"([^"]+)"/g)].map((l) => l[1]);
    out.push({ name, type: m[1] as Metric['type'], labels, help });
  }
  const declared = (src.match(/Name:\s*"/g) ?? []).length;
  if (out.length !== declared) fail(`parsed ${out.length} of ${declared} metrics`);
  return out;
}

// ---- alerts -------------------------------------------------------------------------------------

export interface Alert {
  name: string;
  severity: string;
  expr: string;
  for?: string;
  summary: string;
  runbook?: string;
}

export function alerts(): Alert[] {
  const doc = parse(repoFile('config/prometheus/alerts.yaml')) as {
    spec: { groups: { rules: { alert: string; expr: string; for?: string; labels?: Record<string, string>; annotations?: Record<string, string> }[] }[] };
  };
  return doc.spec.groups.flatMap((g) =>
    g.rules.map((r) => ({
      name: r.alert,
      severity: r.labels?.severity ?? fail(`alert ${r.alert} without a severity label`),
      expr: String(r.expr).trim(),
      for: r.for,
      summary: r.annotations?.summary ?? '',
      runbook: r.annotations?.runbook_url,
    })),
  );
}

// ---- CRD fields ---------------------------------------------------------------------------------

export interface Field {
  path: string;
  type: string;
  required: boolean;
  default?: string;
  enum?: string[];
  description: string;
  /** Set when the same schema was already listed at this path. */
  sameAs?: string;
}

interface Schema {
  type?: string;
  description?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  required?: string[];
  default?: unknown;
  enum?: unknown[];
  format?: string;
  additionalProperties?: Schema | boolean;
  'x-kubernetes-preserve-unknown-fields'?: boolean;
  'x-kubernetes-int-or-string'?: boolean;
}

const CRD_FILES = { LynqHub: 'lynqhubs', LynqForm: 'lynqforms', LynqNode: 'lynqnodes' } as const;
export type CrdKind = keyof typeof CRD_FILES;

const typeOf = (s: Schema): string => {
  if (s['x-kubernetes-int-or-string']) return 'int or string';
  if (s['x-kubernetes-preserve-unknown-fields'] && !s.properties) return 'object (any manifest)';
  if (s.type === 'array') return `${s.items ? typeOf(s.items) : 'any'}[]`;
  if (s.type === 'object' && s.additionalProperties && typeof s.additionalProperties === 'object')
    return `map[string]${typeOf(s.additionalProperties)}`;
  return s.format ? `${s.type} (${s.format})` : (s.type ?? 'any');
};

/** First paragraph of a kubebuilder comment, on one line. */
const firstParagraph = (d = '') => d.split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();

/** Every field under spec and status, depth first. A repeated object schema is listed once. */
export function crdFields(kind: CrdKind, root: 'spec' | 'status'): Field[] {
  const doc = parse(repoFile(`config/crd/bases/operator.lynq.sh_${CRD_FILES[kind]}.yaml`)) as {
    spec: { versions: { name: string; storage?: boolean; schema: { openAPIV3Schema: Schema } }[] };
  };
  const version = doc.spec.versions.find((v) => v.storage) ?? doc.spec.versions[0];
  const top = version.schema.openAPIV3Schema.properties?.[root] ?? fail(`${kind} has no ${root}`);
  const seen = new Map<string, string>();
  const out: Field[] = [];

  const walk = (s: Schema, path: string, required: boolean) => {
    const field: Field = {
      path,
      type: typeOf(s),
      required,
      default: s.default === undefined ? undefined : JSON.stringify(s.default),
      enum: s.enum?.map(String),
      description: firstParagraph(s.description),
    };
    const obj = s.type === 'array' ? s.items : s;
    const kids = obj?.properties;
    if (kids) {
      const key = JSON.stringify(obj);
      const prev = seen.get(key);
      if (prev) {
        out.push({ ...field, sameAs: prev });
        return;
      }
      seen.set(key, path);
    }
    out.push(field);
    if (!kids) return;
    const base = s.type === 'array' ? `${path}[]` : path;
    for (const [name, child] of Object.entries(kids)) walk(child, `${base}.${name}`, obj?.required?.includes(name) ?? false);
  };
  for (const [name, child] of Object.entries(top.properties ?? {})) walk(child, `${root}.${name}`, top.required?.includes(name) ?? false);
  return out;
}

// ---- template functions -------------------------------------------------------------------------

export interface TemplateFunction {
  name: string;
  /** The Go comment above the implementation. */
  doc: string;
}

/** The functions Lynq adds on top of sprig, in registration order. */
export function templateFunctions(): TemplateFunction[] {
  const src = repoFile('internal/template/engine.go');
  const ctor = /func NewEngine\(\)[\s\S]*?\n}\n/.exec(src)?.[0] ?? fail('NewEngine not found');
  return [...ctor.matchAll(/funcMap\["(\w+)"\]\s*=\s*(\w+)/g)].map(([, name, impl]) => {
    const m = new RegExp(`((?://[^\\n]*\\n)+)func ${impl}\\(`).exec(src) ?? fail(`no comment on ${impl}`);
    // The first comment line says what it does; the rest is implementation detail.
    const doc = m[1].split('\n')[0].replace(/^\/\/\s?/, '').replace(new RegExp(`^${impl}\\s+`), '').trim();
    return { name, doc };
  });
}

// ---- events -------------------------------------------------------------------------------------

export interface LynqEvent {
  reason: string;
  type: 'Normal' | 'Warning';
  /** The controller (or package) that records it. */
  on: string;
  /** The message format from the code, with %-verbs shown as "…". Empty when built at runtime. */
  message: string;
}

/** Every non-test Go file under internal/, relative to the repository root. */
const goSources = (dir = 'internal'): string[] =>
  readdirSync(join(process.cwd(), '..', dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? goSources(`${dir}/${e.name}`) : e.name.endsWith('.go') && !e.name.endsWith('_test.go') ? [`${dir}/${e.name}`] : [],
  );

/** "LynqHub controller" for internal/controller/lynqhub_*.go, else the package path. */
const emitter = (file: string) => {
  const m = /controller\/lynq(hub|form|node)_/.exec(file);
  return m ? `Lynq${m[1][0].toUpperCase()}${m[1].slice(1)} controller` : file.replace(/\/[^/]+$/, '');
};

/** Every event reason the controllers record, once each, with the first message format found. */
export function events(): LynqEvent[] {
  const byReason = new Map<string, LynqEvent>();
  for (const file of goSources()) {
    const on = emitter(file);
    const src = repoFile(file);
    for (const m of src.matchAll(/EventType(Normal|Warning),\s*"(\w+)",?\s*(?:"((?:[^"\\]|\\.)*)")?/g)) {
      const [, type, reason, format = ''] = m;
      const message = format
        .replace(/\\"/g, '"')
        .replace(/%[-+# 0-9.]*[vsdqfgtTxX]/g, '…')
        .trim();
      const prev = byReason.get(reason);
      if (!prev || (!prev.message && message)) byReason.set(reason, { reason, type: type as LynqEvent['type'], on, message });
    }
  }
  if (byReason.size === 0) fail('no events found');
  return [...byReason.values()].sort((a, b) => (a.type === b.type ? a.reason.localeCompare(b.reason) : a.type === 'Warning' ? 1 : -1));
}

// ---- condition reasons --------------------------------------------------------------------------

export interface ConditionReason extends ConditionAction {
  reason: string;
}

/**
 * LynqNode condition reasons with what to do about each. The Degraded reasons are
 * `knownDegradedReasons` in internal/status/manager.go and the Ready=False reasons the
 * "Ready reasons" constants in the LynqNode controller; the explanations are in
 * lib/condition-actions.ts. A reason without an explanation, or an explanation for a reason the
 * code no longer contains, fails the build.
 */
export function conditionReasons(): ConditionReason[] {
  const manager = repoFile('internal/status/manager.go');
  const list = /knownDegradedReasons = \[\]string\{([\s\S]*?)\}/.exec(manager) ?? fail('knownDegradedReasons not found in internal/status/manager.go');
  const node = repoFile('internal/controller/lynqnode_controller.go');
  const readyBlock = /\/\/ Ready reasons\n([\s\S]*?)\n\n/.exec(node) ?? fail('"// Ready reasons" constants not found in lynqnode_controller.go');
  const fromCode = [
    ...[...list[1].matchAll(/"(\w+)"/g)].map((m) => m[1]),
    ...[...readyBlock[1].matchAll(/=\s*"(\w+)"/g)].map((m) => m[1]),
  ];
  for (const r of fromCode) if (!CONDITION_ACTIONS[r]) fail(`condition reason "${r}" has no entry in lib/condition-actions.ts`);
  const code = goSources().map(repoFile).join('\n');
  for (const r of Object.keys(CONDITION_ACTIONS)) {
    if (!code.includes(`"${r}"`)) fail(`lib/condition-actions.ts explains "${r}", which no longer appears in internal/`);
  }
  const rank = (c: ConditionReason) => (c.condition === 'Degraded=True' ? 0 : 2) + (c.emitted === false ? 1 : 0);
  return Object.entries(CONDITION_ACTIONS)
    .map(([reason, a]) => ({ reason, ...a }))
    .sort((a, b) => rank(a) - rank(b));
}
