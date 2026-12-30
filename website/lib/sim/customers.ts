import { dependencySkippedMessage, groupRenderIssues, isRenderDegraded, type RenderIssueGroup } from './render-diagnostics';
import type { PlaygroundCase } from './playground-case';
/**
 * The landing demo's simulated datasource table and cluster. Nothing here renders resources: every
 * object comes from Lynq's engine (precomputed at build by scripts/render-examples.mjs, or the
 * WebAssembly build in the browser). This file only keeps the table, decides which rows are
 * active (the hub's rule), and prints SQL and kubectl output in their usual shapes, with column
 * layouts taken from website/generated/capture.
 */
import { parse, stringify } from 'yaml';
import type { RenderedNode, RenderedObject, RenderResult } from '@/lib/lynq-engine';
import type { ObservedWorkloads } from './customer-workloads';
import type { GridEntry, GridMutation, GridResult, SqliteTable } from './sqlite';

/** Ends the first line of `kubectl get <kind> <name> -o yaml`; the terminal shows that line translated. */
export const RENDERED_NOTE = ' as rendered by Lynq (desired manifest).';

export type Row = Record<string, string>;
export interface Column {
  name: string;
  type: string;
  boolean: boolean;
  primary: boolean;
  default: string | null;
}
export interface Schema {
  table: string;
  columns: Column[];
  activeColumn: string;
  namespace: string;
  hubName: string;
  formName: string;
  /** The applied LynqForm's spec.hubId, when it is not hubName (the form is not linked). */
  formHubId?: string;
}

/** The names the applied manifests give: the LynqHub's, the LynqForm's and the hub it references. */
export interface ManifestNames {
  hubName: string;
  formName: string;
  formHubId: string;
}
export function manifestNames(applied: Files, schema: Schema): ManifestNames {
  const read = (text: string) => {
    try {
      return parse(text) as { metadata?: { name?: string }; spec?: { hubId?: string } } | null;
    } catch {
      return null;
    }
  };
  const hub = read(applied['lynqhub.yaml']);
  const form = read(applied['lynqform.yaml']);
  return {
    hubName: hub?.metadata?.name || schema.hubName,
    formName: form?.metadata?.name || schema.formName,
    formHubId: form?.spec?.hubId ?? '',
  };
}

/** Which table the applied LynqHub reads and which of its columns hold the uid, activate and extras. */
export interface TableMapping {
  table: string;
  uid: string;
  activate: string;
  /** Template variable → column. */
  extra: Record<string, string>;
}

/** The applied LynqHub's mapping; the example's schema when the hub cannot be read. */
export function hubMapping(hubYaml: string, schema: Schema): TableMapping {
  const fallback: TableMapping = {
    table: schema.table,
    uid: schema.columns.find((c) => c.primary)?.name ?? 'id',
    activate: schema.activeColumn,
    extra: {},
  };
  try {
    const spec = (parse(hubYaml) as { spec?: { source?: Partial<Record<'mysql' | 'postgresql' | 'sqlite', { table?: string }>>; valueMappings?: { uid?: string; activate?: string }; extraValueMappings?: Record<string, string> } })?.spec;
    return {
      table: spec?.source?.mysql?.table || spec?.source?.postgresql?.table || spec?.source?.sqlite?.table || fallback.table,
      uid: spec?.valueMappings?.uid || fallback.uid,
      activate: spec?.valueMappings?.activate || fallback.activate,
      extra: spec?.extraValueMappings ?? {},
    };
  } catch {
    return fallback;
  }
}

const TRUTHY = new Set(['1', 'true', 'TRUE', 'True', 'yes', 'YES', 'Yes']);
/** The key of a row in the LynqNodes rendered at build: its values but the activate column's. */
export const rowKey = ({ columns, activeColumn }: Schema, r: Row) => JSON.stringify(columns.filter((c) => c.name !== activeColumn).map((c) => r[c.name] ?? ''));
export const isActive = (v: string | undefined) => TRUTHY.has(v ?? '');

export interface ClusterNode {
  node: RenderedNode;
  createdAt: number;
}

/** The two manifests a session can edit. `applied` is what the cluster runs; `draft` is the file. */
export type FileName = 'lynqform.yaml' | 'lynqhub.yaml';
export interface Files {
  'lynqform.yaml': string;
  'lynqhub.yaml': string;
}

/** A pod as the landing hero's picture shows it. */
export interface DemoPod {
  pod: string;
  ready: string;
  status: string;
  age: string;
}

export interface State {
  rows: Row[];
  nodes: Map<string, ClusterNode>;
  hubCreatedAt: number;
  applied: Files;
  draft: Files;
  /** True once a manifest differs from the example, so prerendered nodes no longer apply. */
  customized: boolean;
  /** The last sync's parse error (e.g. invalid YAML applied), shown by kubectl describe lynqhub. */
  hubError?: string;
  desired?: number;
}

export const initialState = (seed: Row[], files: Files, now: number): State => ({
  rows: seed.map((r) => ({ ...r })),
  nodes: new Map(),
  hubCreatedAt: now,
  applied: { ...files },
  draft: { ...files },
  customized: false,
});

// ---- SQL ------------------------------------------------------------------------------------------

export type DemoDatasource = 'mysql' | 'postgresql' | 'sqlite';

export interface SqlResult {
  lines: string[];
  /** True when the statement changed the table (the hub will pick it up on its next sync). */
  wrote: boolean;
}

const err = (code: string, state: string, msg: string): SqlResult => ({ lines: [`ERROR ${code} (${state}): ${msg}`], wrote: false });
const syntax = (near: string) =>
  err('1064', '42000', `You have an error in your SQL syntax near '${near.slice(0, 40)}'. This demo understands SELECT, INSERT, UPDATE and DELETE.`);

/** Splits a comma list, respecting quotes. */
function splitList(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (const ch of s) {
    if (q) {
      cur += ch;
      if (ch === q) q = null;
    } else if (ch === "'" || ch === '"') {
      q = ch;
      cur += ch;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** A SQL literal as the MySQL client returns it: BOOLEAN as 1/0, NULL as "". */
function literal(v: string, col?: Column): string | null {
  const t = v.trim();
  if (/^'(?:[^'\\]|''|\\.)*'$/s.test(t) || /^"(?:[^"\\]|""|\\.)*"$/s.test(t)) return t.slice(1, -1).replace(/''/g, "'");
  if (/^true$/i.test(t)) return '1';
  if (/^false$/i.test(t)) return '0';
  if (/^null$/i.test(t)) return '';
  if (/^-?\d+(\.\d+)?$/.test(t)) return col?.boolean ? (Number(t) ? '1' : '0') : t;
  return null;
}

function where(clause: string | undefined, schema: Schema): ((r: Row) => boolean) | SqlResult {
  if (!clause) return () => true;
  const m = /^(\w+)\s*=\s*(.+)$/s.exec(clause.trim());
  if (!m) return syntax(clause);
  const col = schema.columns.find((c) => c.name === m[1]);
  if (!col) return err('1054', '42S22', `Unknown column '${m[1]}' in 'where clause'`);
  const v = literal(m[2], col);
  if (v === null) return syntax(m[2]);
  return (r) => r[col.name] === v;
}

function table(rows: Row[], cols: Column[]): string[] {
  if (rows.length === 0) return ['Empty set'];
  const w = cols.map((c) => Math.max(c.name.length, ...rows.map((r) => (r[c.name] ?? 'NULL').length)));
  const sep = '+' + w.map((n) => '-'.repeat(n + 2)).join('+') + '+';
  const line = (vals: string[]) => '| ' + vals.map((v, i) => v.padEnd(w[i])).join(' | ') + ' |';
  return [sep, line(cols.map((c) => c.name)), sep, ...rows.map((r) => line(cols.map((c) => r[c.name] ?? 'NULL'))), sep, `${rows.length} row${rows.length === 1 ? '' : 's'} in set`];
}

export function execSql(state: State, schema: Schema, input: string, datasource: DemoDatasource = 'mysql'): SqlResult {
  const s = input.trim().replace(/;\s*$/, '');
  const tableRe = new RegExp(`^${schema.table}$`, 'i');
  function affected(command: string, count: number): string[] {
    if (datasource === 'sqlite') return []; // sqlite3 prints no result for a write.
    if (datasource === 'postgresql') return [`${command} ${count}`];
    return [`Query OK, ${count} row${count === 1 ? '' : 's'} affected`];
  }
  const pk = schema.columns.find((c) => c.primary)?.name ?? 'id';

  let m: RegExpExecArray | null;
  if ((m = /^select\s+\*\s+from\s+(\w+)(?:\s+where\s+(.+))?$/is.exec(s))) {
    if (!tableRe.test(m[1])) return err('1146', '42S02', `Table 'lynq_demo.${m[1]}' doesn't exist`);
    const f = where(m[2], schema);
    if (typeof f !== 'function') return f;
    const rows = state.rows.filter(f);
    if (datasource === 'sqlite') return { lines: rows.map(r => schema.columns.map(c => r[c.name]).join('|')), wrote: false };
    if (datasource === 'postgresql') {
      const values = rows.map(r => schema.columns.map(c => c.boolean ? (isActive(r[c.name]) ? 't' : 'f') : r[c.name]));
      const widths = schema.columns.map((c, i) => Math.max(c.name.length, ...values.map(row => row[i].length)));
      const format = (row: string[]) => row.map((v, i) => v.padEnd(widths[i])).join(' | ');
      return { lines: [format(schema.columns.map(c => c.name)), widths.map(w => '-'.repeat(w)).join('-+-'), ...values.map(format), `(${rows.length} row${rows.length === 1 ? '' : 's'})`], wrote: false };
    }
    return { lines: table(rows, schema.columns), wrote: false };
  }
  if ((m = /^insert\s+into\s+(\w+)\s*(?:\(([^)]*)\))?\s*values\s*(.+)$/is.exec(s))) {
    if (!tableRe.test(m[1])) return err('1146', '42S02', `Table 'lynq_demo.${m[1]}' doesn't exist`);
    const names = m[2] ? splitList(m[2]) : schema.columns.map((c) => c.name);
    for (const n of names) if (!schema.columns.some((c) => c.name === n)) return err('1054', '42S22', `Unknown column '${n}' in 'field list'`);
    const tuples = [...m[3].matchAll(/\(([^()]*)\)/g)].map((t) => splitList(t[1]));
    if (tuples.length === 0) return syntax(m[3]);
    const added: Row[] = [];
    for (const t of tuples) {
      if (t.length !== names.length) return err('1136', '21S01', "Column count doesn't match value count at row 1");
      const row: Row = Object.fromEntries(schema.columns.map((c) => [c.name, c.default ?? '']));
      for (let i = 0; i < names.length; i++) {
        const col = schema.columns.find((c) => c.name === names[i])!;
        const v = literal(t[i], col);
        if (v === null) return syntax(t[i]);
        row[col.name] = v;
      }
      if (!row[pk]) return err('1364', 'HY000', `Field '${pk}' doesn't have a default value`);
      if ([...state.rows, ...added].some((r) => r[pk] === row[pk]))
        return err('1062', '23000', `Duplicate entry '${row[pk]}' for key '${schema.table}.PRIMARY'`);
      added.push(row);
    }
    state.rows.push(...added);
    return { lines: affected('INSERT 0', added.length), wrote: true };
  }
  if ((m = /^update\s+(\w+)\s+set\s+(.+?)(?:\s+where\s+(.+))?$/is.exec(s))) {
    if (!tableRe.test(m[1])) return err('1146', '42S02', `Table 'lynq_demo.${m[1]}' doesn't exist`);
    const sets = new Map<string, string>();
    for (const a of splitList(m[2])) {
      const p = /^(\w+)\s*=\s*(.+)$/s.exec(a);
      if (!p) return syntax(a);
      const col = schema.columns.find((c) => c.name === p[1]);
      if (!col) return err('1054', '42S22', `Unknown column '${p[1]}' in 'field list'`);
      const v = literal(p[2], col);
      if (v === null) return syntax(p[2]);
      sets.set(col.name, v);
    }
    const f = where(m[3], schema);
    if (typeof f !== 'function') return f;
    const matchedRows = state.rows.filter(f);
    const primaryValue = sets.get(pk);
    if (primaryValue !== undefined && matchedRows.length > 0) {
      if (!primaryValue) return err('1048', '23000', `Column '${pk}' cannot be null`);
      if (matchedRows.length > 1 || state.rows.some((row) => row !== matchedRows[0] && row[pk] === primaryValue)) {
        return err('1062', '23000', `Duplicate entry '${primaryValue}' for key '${schema.table}.PRIMARY'`);
      }
    }
    const matched = matchedRows.length;
    let changed = 0;
    const assignments = [...sets];
    for (const row of matchedRows) {
      if (assignments.some(([column, value]) => row[column] !== value)) changed++;
      for (const [column, value] of assignments) row[column] = value;
    }
    const lines = affected('UPDATE', datasource === 'postgresql' ? matched : changed);
    if (datasource === 'mysql') lines.push(`Rows matched: ${matched}  Changed: ${changed}  Warnings: 0`);
    return { lines, wrote: changed > 0 };
  }
  if ((m = /^delete\s+from\s+(\w+)(?:\s+where\s+(.+))?$/is.exec(s))) {
    if (!tableRe.test(m[1])) return err('1146', '42S02', `Table 'lynq_demo.${m[1]}' doesn't exist`);
    const f = where(m[2], schema);
    if (typeof f !== 'function') return f;
    const before = state.rows.length;
    state.rows = state.rows.filter((r) => !f(r));
    return { lines: affected('DELETE', before - state.rows.length), wrote: before !== state.rows.length };
  }
  return syntax(s);
}

// ---- the hub's sync ------------------------------------------------------------------------------

/** Renders every row through the applied manifests: the same call the LynqHub controller makes. */
export type RenderAll = (rows: Row[], files: Files) => SyncedResult | Promise<SyncedResult>;
/** A render, plus the statement the hub ran on the table when the engine read it (lynqSync). */
export type SyncedResult = RenderResult & { query?: string };

/** One LynqHub sync against the applied manifests. */
async function sync(state: State, schema: Schema, render: RenderAll, now: number, isCurrent: () => boolean) {
  const res = await render(state.rows, state.applied);
  if (!isCurrent()) return null;
  if (res.error) {
    state.hubError = res.error;
    return { created: [] as string[], deleted: [] as string[], error: res.error, query: res.query };
  }
  state.hubError = undefined;
  const created: string[] = [];
  const deleted: string[] = [];
  const wanted = new Map(res.nodes.map((n) => [n.name, n]));
  state.desired = wanted.size;
  const { hubName, formName, formHubId } = manifestNames(state.applied, schema);
  const keep = new Set(res.skipped?.filter((entry) => !entry.form || entry.form === formName).map((entry) => entry.uid));
  for (const [name, { node }] of state.nodes) {
    if (!wanted.has(name) && !(formHubId === hubName && node.form === formName && keep.has(node.uid))) {
      state.nodes.delete(name);
      deleted.push(name);
    }
  }
  for (const [name, node] of wanted) {
    const prev = state.nodes.get(name);
    state.nodes.set(name, { node, createdAt: prev?.createdAt ?? now });
    if (!prev) created.push(name);
  }
  return { created, deleted, query: res.query, skipped: res.skipped };
}

// ---- kubectl -------------------------------------------------------------------------------------

export function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 120) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 && m < 10 ? `${s % 60}s` : ''}`;
  return `${Math.floor(m / 60)}h`;
}

function columns(header: string[], rows: string[][]): string[] {
  const w = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmt = (vals: string[]) => vals.map((v, i) => (i === vals.length - 1 ? v : v.padEnd(w[i] + 3))).join('').trimEnd();
  return [fmt(header), ...rows.map(fmt)];
}

const ip = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `10.96.${(h >>> 8) % 255}.${(h % 254) + 1}`;
};

const applied = (o: RenderedObject) => !o.error && !o.skippedFor;
const nodeOk = (n: RenderedNode) => !n.error && n.objects.every(applied);

type Obj = { node: ClusterNode; o: RenderedObject };
function objectsOf(state: State, kind: string): Obj[] {
  return [...state.nodes.values()]
    .flatMap((n) => n.node.objects.filter((o) => o.kind.toLowerCase() === kind.toLowerCase() && applied(o)).map((o) => ({ node: n, o })))
    .sort((a, b) => a.o.name.localeCompare(b.o.name));
}

/** kubectl resource names → canonical plural; anything else is matched on the objects' kinds. */
const ALIASES = new Map(Object.entries({
  lynqnode: 'lynqnodes', lynqnodes: 'lynqnodes', ln: 'lynqnodes',
  lynqhub: 'lynqhubs', lynqhubs: 'lynqhubs',
  lynqform: 'lynqforms', lynqforms: 'lynqforms',
  deployment: 'Deployment', deployments: 'Deployment', deploy: 'Deployment',
  service: 'Service', services: 'Service', svc: 'Service',
  pod: 'Pod', pods: 'Pod', po: 'Pod',
  replicaset: 'ReplicaSet', replicasets: 'ReplicaSet', rs: 'ReplicaSet',
  endpointslice: 'EndpointSlice', endpointslices: 'EndpointSlice',
  configmap: 'ConfigMap', configmaps: 'ConfigMap', cm: 'ConfigMap',
  secret: 'Secret', secrets: 'Secret',
  ingress: 'Ingress', ingresses: 'Ingress', ing: 'Ingress',
  serviceaccount: 'ServiceAccount', serviceaccounts: 'ServiceAccount', sa: 'ServiceAccount',
  job: 'Job', jobs: 'Job', cronjob: 'CronJob', cronjobs: 'CronJob',
  statefulset: 'StatefulSet', statefulsets: 'StatefulSet', sts: 'StatefulSet',
  persistentvolumeclaim: 'PersistentVolumeClaim', persistentvolumeclaims: 'PersistentVolumeClaim', pvc: 'PersistentVolumeClaim',
}));
const PLURAL = new Map(Object.entries({ Deployment: 'deployment.apps', Service: 'service', ConfigMap: 'configmap', Secret: 'secret', Ingress: 'ingress.networking.k8s.io' }));

const notFound = (kind: string, name: string) => {
  const [resource, ...group] = (PLURAL.get(kind) ?? kind.toLowerCase()).split('.');
  return `Error from server (NotFound): ${[resource + (resource.endsWith('s') ? 'es' : 's'), ...group].join('.')} "${name}" not found`;
};

/** `deploy`, `deployments` or `deployment.apps` → Deployment. A kind without an alias is found by the objects Lynq rendered. */
function canonicalKind(state: State, word: string): string {
  const resource = word.split('.')[0].toLowerCase();
  return ALIASES.get(resource) ?? [...state.nodes.values()].flatMap(({ node }) => node.objects.map(({ kind }) => kind))
    .find((kind) => [kind, `${kind}s`, `${kind}es`].some((form) => form.toLowerCase() === resource)) ?? word;
}

function parseArgs(args: string[], schema: Schema) {
  let ns = schema.namespace;
  let output: string | undefined;
  let unsupported: string | undefined;
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-n' || a === '--namespace') ns = args[++i];
    else if (a.startsWith('--namespace=')) ns = a.slice(12);
    else if (a === '-o' || a === '--output') output = args[++i];
    else if (a.startsWith('--output=')) output = a.slice(9);
    else if (a.startsWith('-o')) output = a.slice(2).replace(/^=/, '');
    else if (a === '-A' || a === '--all-namespaces') ns = schema.namespace;
    else if (a.startsWith('-')) unsupported ??= a;
    else words.push(a);
  }
  if (output !== undefined && !['yaml', 'name', 'wide'].includes(output)) unsupported ??= `-o ${output}`;
  return { ns, output, words, unsupported };
}

const observedResources = (observed: ObservedWorkloads) => ({
  ConfigMap: observed.topology.configMaps ?? [],
  Deployment: observed.topology.deployments,
  Pod: observed.topology.pods,
  ReplicaSet: observed.topology.replicasets,
  Service: observed.topology.services,
});
const isObserved = (item: RenderedObject, observed: ObservedWorkloads) =>
  observedResources(observed)[item.kind as keyof ReturnType<typeof observedResources>]
    ?.some((resource) => resource.name === item.name && (!item.namespace || resource.namespace === item.namespace)) ?? false;

const observedNodeReady = (node: RenderedNode, observed?: ObservedWorkloads) =>
  nodeOk(node) && (!observed || observed.apps[node.name]?.phase === 'ready' && !observed.apps[node.name]?.plannedOnly);
const observedNodeFailed = (node: RenderedNode, observed?: ObservedWorkloads) =>
  !nodeOk(node) || observed?.apps[node.name]?.phase === 'failed';

/** The cluster holds one LynqHub and one LynqForm: asked for by another name, they do not exist. */
function wrongName(schema: Schema, kind: string, name?: string): string[] | undefined {
  const only = { lynqhubs: schema.hubName, lynqforms: schema.formName }[kind];
  if (only && name && name !== only) return [`Error from server (NotFound): ${kind}.operator.lynq.sh "${name}" not found`];
}

function getKind(state: State, schema: Schema, kind: string, name: string | undefined, now: number, multi: boolean, observed?: ObservedWorkloads, pods?: DemoPod[]): string[] {
  const pre = (k: string) => (multi ? `${k}/` : '');
  const missing = wrongName(schema, kind, name);
  if (missing) return missing;
  if (kind === 'lynqnodes') {
    const rows = [...state.nodes.entries()]
      .filter(([n]) => !name || n === name)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([n, c]) => {
        const ready = observedNodeReady(c.node, observed);
        const ok = c.node.objects.filter((item) => applied(item) && (!observed || isObserved(item, observed))).length;
        const condition = ready ? 'Reconciled' : observedNodeFailed(c.node, observed) ? 'ResourcesFailed' :
          observed?.unavailable ? 'Unavailable' : observed?.renderOnly ? 'RenderedOnly' :
            observed?.apps[c.node.name]?.phase === 'ready' ? 'PartiallyProvisioned' : 'NotAllResourcesReady';
        const skipped = c.node.objects.filter((o) => o.skippedFor).length;
        return [pre('lynqnode.operator.lynq.sh') + n, c.node.uid, c.node.form, String(ok), String(c.node.objects.length), skipped ? String(skipped) : '', 'False', condition, age(now - c.createdAt)];
      });
    if (!rows.length) return [name ? `Error from server (NotFound): lynqnodes.operator.lynq.sh "${name}" not found` : `No resources found in ${schema.namespace} namespace.`];
    return columns(['NAME', 'UID', 'FORM', 'READY', 'DESIRED', 'SKIPPED', 'CONFLICTED', 'CONDITIONS', 'AGE'], rows);
  }
  if (kind === 'lynqhubs') {
    const n = state.desired ?? state.nodes.size;
    const ready = [...state.nodes.values()].filter((c) => observedNodeReady(c.node, observed)).length;
    const failed = [...state.nodes.values()].filter((c) => observedNodeFailed(c.node, observed)).length;
    const linked = !schema.formHubId || schema.formHubId === schema.hubName;
    return columns(['NAME', 'TEMPLATES', 'DESIRED', 'READY', 'FAILED', 'CONDITIONS', 'AGE'], [
      [pre('lynqhub.operator.lynq.sh') + schema.hubName, linked ? '1' : '0', String(n), String(ready), failed ? String(failed) : '', state.hubError ? 'DatabaseConnectionFailed' : 'DatabaseConnected', age(now - state.hubCreatedAt)],
    ]);
  }
  if (kind === 'lynqforms') {
    const n = state.nodes.size;
    const ready = [...state.nodes.values()].filter((c) => observedNodeReady(c.node, observed)).length;
    return columns(['NAME', 'HUB', 'TOTAL', 'READY', 'ROLLOUT', 'UPDATING', 'APPLIED', 'AGE'], [
      [pre('lynqform.operator.lynq.sh') + schema.formName, schema.formHubId || schema.hubName, String(n), String(ready), '', '', ready === n ? 'True' : 'False', age(now - state.hubCreatedAt)],
    ]);
  }
  if (kind === 'Pod' && pods) {
    const rows = pods.filter(({ pod }) => !name || pod === name).sort((a, b) => (a.pod < b.pod ? -1 : 1));
    if (rows.length) return columns(['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'], rows.map(({ pod, ready, status, age }) => [pre('pod') + pod, ready, status, '0', age]));
  }
  const list = objectsOf(state, kind).filter((x) => !name || x.o.name === name);
  const label = PLURAL.get(kind) ?? kind.toLowerCase();
  if (!list.length) return [name ? notFound(kind, name) : `No resources found in ${schema.namespace} namespace.`];
  if (kind === 'Deployment') {
    return columns(['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE'], list.map(({ node, o }) => {
      const r = String((o.manifest?.spec as { replicas?: number } | undefined)?.replicas ?? 1);
      return [pre(label) + o.name, `${r}/${r}`, r, r, age(now - node.createdAt)];
    }));
  }
  if (kind === 'Service') {
    return columns(['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE'], list.map(({ node, o }) => {
      const spec = o.manifest?.spec as { type?: string; ports?: { port: number; protocol?: string }[] } | undefined;
      const ports = (spec?.ports ?? []).map((p) => `${p.port}/${p.protocol ?? 'TCP'}`).join(',') || '<none>';
      return [pre(label) + o.name, spec?.type ?? 'ClusterIP', ip(o.name), '<none>', ports, age(now - node.createdAt)];
    }));
  }
  if (kind === 'ConfigMap' || kind === 'Secret') {
    return columns(['NAME', 'DATA', 'AGE'], list.map(({ node, o }) => {
      const m = o.manifest as { data?: object; stringData?: object } | undefined;
      return [pre(label) + o.name, String(Object.keys(m?.data ?? m?.stringData ?? {}).length), age(now - node.createdAt)];
    }));
  }
  return columns(['NAME', 'AGE'], list.map(({ node, o }) => [pre(label) + o.name, age(now - node.createdAt)]));
}

function describeNode(c: ClusterNode, now: number, observed?: ObservedWorkloads): string[] {
  const n = c.node;
  const out = [`Name:         ${n.name}`, `Namespace:    ${n.namespace}`, `UID:          ${n.uid}`, `Form:         ${n.form}`, 'Status:'];
  out.push(`  Conditions:`, `    Type: Ready     Status: ${observedNodeReady(n, observed) ? 'True' : 'False'}`, `    Type: Degraded  Status: ${observedNodeFailed(n, observed) ? 'True' : 'False'}`);
  const manifests = n.objects.filter(applied);
  const details = (o: RenderedObject) => `    ${o.kind}/${o.namespace || n.namespace}/${o.name}@${o.id}`;
  if (observed?.renderOnly) out.push('  Rendered Resources:', ...manifests.map(details));
  else {
    out.push('  Applied Resources:', ...n.objects.filter((o) => observed ? isObserved(o, observed) : applied(o)).map(details));
    const pending = observed && manifests.filter((o) => !isObserved(o, observed));
    if (pending?.length) out.push('  Rendered Resources (not observed):', ...pending.map(details));
  }
  out.push('Events:');
  const ev: string[][] = [];
  if (n.error) ev.push(['Warning', 'TemplateRenderError', n.error]);
  for (const o of n.objects) {
    if (o.error) ev.push(['Warning', 'TemplateRenderError', `Failed to render resource ${o.id}: ${o.error}`]);
    if (o.skippedFor) ev.push(['Warning', 'DependencySkipped', dependencySkippedMessage(o.id, o.skippedFor)]);
    if (o.proceedsDespite) ev.push(['Warning', 'DependencyFailedButProceeding', `Dependency '${o.proceedsDespite}' failed, but creating resource '${o.id}' anyway (skipOnDependencyFailure=false)`]);
  }
  if (observedNodeReady(n, observed)) ev.push(['Normal', 'TemplateAppliedSuccess', `Successfully applied LynqForm '${n.form}'. All ${n.objects.length} resources reconciled successfully.`]);
  out.push(...columns(['  Type', 'Reason', 'Age', 'Message'], ev.map(([t, r, m]) => [`  ${t}`, r, age(now - c.createdAt), m])));
  return out;
}

function observedKind(view: ObservedWorkloads, kind: string, name: string | undefined, namespace: string, multi: boolean) {
  if (!['Pod', 'Deployment', 'Service', 'ConfigMap', 'ReplicaSet', 'EndpointSlice'].includes(kind)) return;
  if (view.unavailable) return [`error: ${view.unavailable}`];
  const label = kind.toLowerCase();
  const qualified = (value: string) => multi ? `${PLURAL.get(kind) ?? label}/${value}` : value;
  const seen = (created?: number) => created ? age(Date.now() - created) : '<unknown>';
  const print = <T extends { name: string }>(headers: string[], resources: T[], row: (item: T) => string[]) => {
    const rows = resources.filter((item) => !name || item.name === name).sort((a, b) => a.name.localeCompare(b.name));
    return rows.length ? columns(headers, rows.map(row)) : [name
      ? notFound(kind, name)
      : `No resources found in ${namespace} namespace.`];
  };
  if (kind === 'Pod') {
    return print(['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'], view.pods,
      (o) => [qualified(o.name), `${o.ready}/${o.total}`, o.phase, String(o.restarts), seen(o.createdAt)]);
  }
  if (kind === 'Deployment') {
    return print(['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE'], view.deployments,
      (o) => [qualified(o.name), `${o.ready}/${o.replicas}`, String(o.updated), String(o.available), seen(o.createdAt)]);
  }
  if (kind === 'ConfigMap') return print(['NAME', 'DATA', 'AGE'], view.topology.configMaps ?? [],
    (o) => [qualified(o.name), String(Object.keys(o.manifest.data ?? {}).length), seen(o.createdAt)]);
  if (kind === 'EndpointSlice') {
    const slices = Object.keys(view.manifests ?? {}).filter((key) => key.startsWith(`EndpointSlice/${namespace}/`))
      .map((key) => ({ name: key.split('/').at(-1)! }));
    return print(['NAME'], slices, (item) => [qualified(item.name)]);
  }
  if (kind === 'ReplicaSet') return print(['NAME', 'AGE'], view.topology.replicasets.filter((item) => item.namespace === namespace),
    (o) => [qualified(o.name), seen(o.createdAt)]);
  return print(['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE'], view.services,
    (o) => [qualified(o.name), o.type, o.ip, '<none>', o.ports, seen(o.createdAt)]);
}

/** The manifests of a kind: what the cluster holds, else what Lynq rendered. By name. */
function manifestsOf(state: State, kind: string, ns: string, observed?: ObservedWorkloads): [string, unknown][] {
  const prefix = `${kind}/${ns}/`;
  const found = new Map<string, unknown>(objectsOf(state, kind).map(({ o }) => [o.name, o.manifest ?? {}]));
  for (const [key, manifest] of Object.entries(observed?.manifests ?? {})) {
    if (key.startsWith(prefix)) found.set(key.slice(prefix.length), manifest);
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b));
}

export function kubectl(state: State, schema: Schema, args: string[], now: number, observed?: ObservedWorkloads, pods?: DemoPod[]): string[] {
  const { ns, output, words, unsupported } = parseArgs(args, schema);
  const verb = words[0];
  if (verb !== 'get' && verb !== 'describe') {
    if (verb === 'apply') return ['error: apply needs a file: kubectl apply -f lynqform.yaml'];
    return [`This playground runs kubectl get, describe and apply -f. Try: kubectl get lynqnodes`];
  }
  if (!words[1]) return ['error: You must specify the type of resource to get.'];
  if (unsupported) return [`error: this playground does not support ${unsupported}. It supports -n, -A and -o yaml, name or wide.`];
  if (words.length > 3) return ['error: this playground takes one name at a time.'];
  if (ns !== schema.namespace) return [`No resources found in ${ns} namespace.`];
  let [kinds, name] = [words[1], words[2]];
  if (kinds.includes('/') && !name) [kinds, name] = kinds.split('/');
  const list = kinds === 'all' && !name ? ['Pod', 'Service', 'Deployment', 'ReplicaSet', 'StatefulSet', 'Job', 'CronJob']
    : kinds.split(',').map((k) => canonicalKind(state, k));

  if (list[0] === 'Pod' && (verb === 'describe' || output === 'yaml') && pods?.some(({ pod }) => !name || pod === name)) {
    return ['error: this demo only lists pods. Try: kubectl get pods'];
  }
  if (verb === 'describe') {
    const missing = wrongName(schema, list[0], name);
    if (missing) return missing;
    if (list[0] === 'lynqnodes') {
      const targets = [...state.nodes.values()].filter((c) => !name || c.node.name === name);
      if (!targets.length) return [`Error from server (NotFound): lynqnodes.operator.lynq.sh "${name}" not found`];
      return targets.flatMap((c, i) => [...(i ? [''] : []), ...describeNode(c, now, observed)]);
    }
    if (list[0] === 'lynqhubs') {
      return [`Name:         ${schema.hubName}`, `Namespace:    ${schema.namespace}`, 'Status:', `  Desired:  ${state.desired ?? state.nodes.size}`, `  Ready:    ${[...state.nodes.values()].filter((c) => observedNodeReady(c.node, observed)).length}`, '  Conditions:', state.hubError ? `    Type: Ready  Status: False  Reason: DatabaseConnectionFailed  Message: ${state.hubError}` : '    Type: Ready  Status: True  Reason: DatabaseConnected'];
    }
    if (list[0] === 'lynqforms') {
      return [`Name:         ${schema.formName}`, `Namespace:    ${schema.namespace}`, `Hub:          ${schema.formHubId || schema.hubName}`, 'Status:', `  Total Nodes:  ${state.nodes.size}`, `  Ready Nodes:  ${[...state.nodes.values()].filter((c) => observedNodeReady(c.node, observed)).length}`];
    }
    const kind = list[0];
    if (!name) {
      const all = manifestsOf(state, kind, ns, observed);
      if (!all.length) return [`No resources found in ${ns} namespace.`];
      return all.flatMap(([each], i) => [...(i ? ['', ''] : []), ...kubectl(state, schema, ['describe', kind, each], now, observed, pods)]);
    }
    const live = observed?.manifests?.[`${kind}/${ns}/${name}`];
    if (live) {
      const events = observed?.events?.filter((event) => event.namespace === ns && event.object === `${kind}/${name}`) ?? [];
      return [`Name:         ${name}`, `Namespace:    ${ns}`, `Kind:         ${kind}`, '',
        ...stringify(live).trimEnd().split('\n'), 'Events:',
        ...columns(['TYPE', 'REASON', 'MESSAGE'], events.map((event) => [event.warning ? 'Warning' : 'Normal', event.reason, event.message ?? '']))];
    }
    const rendered = objectsOf(state, kind).find(({ o }) => o.name === name)?.o;
    if (rendered) return [`# ${kind} ${name} as rendered by Lynq. No corresponding resource was observed.`,
      ...stringify(rendered.manifest ?? {}).trimEnd().split('\n')];
    return [notFound(kind, name)];
  }

  if (output === 'yaml' && name) {
    const kind = list[0];
    if (kind === 'lynqhubs' || kind === 'lynqforms') {
      const file = kind === 'lynqhubs' ? 'lynqhub.yaml' : 'lynqform.yaml';
      return wrongName(schema, kind, name) ?? [`# ${file} as applied.`, ...state.applied[file].trimEnd().split('\n')];
    }
    if (kind === 'lynqnodes' && state.nodes.has(name)) {
      return [`error: this demo does not keep a LynqNode's YAML. Try: kubectl describe lynqnode ${name}`];
    }
    const manifest = observed?.manifests?.[`${kind}/${ns}/${name}`];
    if (manifest) return stringify(manifest).trimEnd().split('\n');
    if (observed && !observed.renderOnly && ['ConfigMap', 'Pod', 'ReplicaSet', 'EndpointSlice'].includes(kind)) {
      return [notFound(kind, name)];
    }
    const hit = objectsOf(state, kind).find((x) => x.o.name === name);
    if (!hit) return getKind(state, schema, kind, name, now, false);
    return [`# ${hit.o.kind} ${name}${RENDERED_NOTE}`, ...stringify(hit.o.manifest ?? {}).trimEnd().split('\n')];
  }
  if (output === 'yaml') {
    if (list[0] === 'lynqhubs' || list[0] === 'lynqforms') {
      return kubectl(state, schema, ['get', list[0], list[0] === 'lynqhubs' ? schema.hubName : schema.formName, '-o', 'yaml'], now, observed, pods);
    }
    if (list[0] === 'lynqnodes') return ["error: this demo does not keep a LynqNode's YAML. Try: kubectl describe lynqnodes"];
    const items = list.flatMap((kind) => manifestsOf(state, kind, ns, observed).map(([, manifest]) => manifest));
    return stringify({ apiVersion: 'v1', items, kind: 'List' }, { aliasDuplicateObjects: false }).trimEnd().split('\n');
  }
  const out: string[] = [];
  if (output === 'name') {
    // The first column of the table; kubectl prints nothing when there is no resource.
    for (const kind of list) {
      const lines = (observed && observedKind(observed, kind, name, ns, true)) ?? getKind(state, schema, kind, name, now, true, observed, pods);
      out.push(...(lines[0].startsWith('NAME') ? lines.slice(1).map((line) => line.split(' ')[0]) : lines.filter((line) => /^error/i.test(line))));
    }
    return out;
  }
  for (const kind of list) {
    const live = observed && observedKind(observed, kind, name, ns, list.length > 1);
    const lines = live ?? getKind(state, schema, kind, name, now, list.length > 1, observed, pods);
    if (!live && observed && !['lynqnodes', 'lynqforms', 'lynqhubs'].includes(kind) &&
        objectsOf(state, kind).some(({ o }) => !name || o.name === name)) {
      lines.unshift('# Rendered manifests only; no runtime observation for this resource kind.');
    }
    // Of several kinds, kubectl prints only those with resources.
    if (list.length > 1 && lines[0].startsWith('No resources found')) continue;
    out.push(...(out.length ? [''] : []), ...lines);
  }
  return out.length ? out : [`No resources found in ${ns} namespace.`];
}

// ---- store for React (useSyncExternalStore) -------------------------------------------------------

export interface View {
  /** The applied LynqHub's table and columns: what the topology lays out. */
  mapping: TableMapping;
  /** The applied manifests' names, as the cluster would show them. */
  names: ManifestNames;
  /** Every table in the database, read by the hub or not. */
  catalog?: GridEntry[];
  tables: { name: string; rows: number | null }[];
  nodes: RenderedNode[];
  inactive: number;
  customized: boolean;
  hubError?: string;
  rows: Row[];
  draft: Files;
  applied: Files;
  reconciled: boolean;
  resetId: number;
  configurationId: number;
  /** Browser cluster lifetime. An ordinary manifest apply keeps this environment. */
  environmentId: number;
  /** Form that produced the last successful desired snapshot in this environment. */
  renderedForm?: string;
  databaseReplaced: boolean;
  caseRestored: boolean;
  renderActivities?: { id: number; at: number; error?: string; workloads: number; degraded?: number; issues?: RenderIssueGroup[]; databaseRows?: number }[];
}

/**
 * The table and the simulated cluster as an external store: handlers drive it, React reads views.
 * The table is a small JS one (the landing hero) until a SQLite table is attached (the Playground);
 * then SQL runs there and `rows` mirrors it.
 */
export class SimStore {
  private state: State;
  private view: View;
  private listeners = new Set<() => void>();
  private sqlite: SqliteTable | null = null;
  private revision = 0;
  private reconciled = false;
  private resetId = 0;
  private configurationId = 0;
  private environmentId = 0;
  private renderedForm?: string;
  private databaseReplaced = false;
  private caseRestored = false;
  private activityVersion = 0;
  private renderActivities: NonNullable<View['renderActivities']> = [];
  /** Something changed since the example started: worth keeping in this browser. */
  touched = false;

  constructor(
    private readonly schema: Schema,
    private readonly seed: () => State,
    /** The seed's LynqNodes are what the engine gave for it at build: it starts synced, not waiting. */
    rendered = false,
  ) {
    this.state = seed();
    if (rendered) {
      this.reconciled = true;
      this.renderedForm = this.state.applied['lynqform.yaml'];
    }
    this.view = this.makeView();
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getSnapshot = () => this.view;
  get customized() {
    return this.state.customized;
  }

  /** The SQLite table, when one is attached. */
  get table() {
    return this.sqlite;
  }
  attach(table: SqliteTable) {
    this.revision++;
    this.sqlite = table;
    this.refreshRows();
    this.emit();
  }
  detach(table: SqliteTable) {
    if (this.sqlite !== table) return;
    this.revision++;
    this.sqlite = null;
  }
  /** The applied LynqHub's table and columns. */
  mapping(): TableMapping {
    return hubMapping(this.state.applied['lynqhub.yaml'], this.schema);
  }
  /** The rows mirror: the applied hub's table, read from SQLite. */
  private refreshRows() {
    if (this.sqlite) this.state.rows = this.sqlite.rows(this.mapping().table);
  }
  /** Replaces the table's contents (a .sql text or a SQLite file). */
  load(source: string | Uint8Array) {
    this.revision++;
    this.sqlite?.load(source);
    this.environmentId++;
    this.renderedForm = undefined;
    this.reconciled = false;
    this.databaseReplaced = true;
    this.touched = true;
    this.refreshRows();
    this.emit();
  }
  /** Puts back a saved session's manifests (the table comes with `attach`). */
  restoreFiles(draft: Files, applied: Files, caseRestored = false) {
    this.revision++;
    this.environmentId++;
    this.renderedForm = undefined;
    this.databaseReplaced = true;
    this.caseRestored = caseRestored;
    this.configurationId++;
    this.renderActivities = [];
    this.reconciled = false;
    this.state.draft = { ...draft };
    this.state.applied = { ...applied };
    this.state.customized = Object.keys(applied).some((k) => applied[k as FileName] !== this.seed().applied[k as FileName]);
    this.touched = true;
    this.refreshRows();
    this.emit();
  }
  /** Validate the isolated DB first, then publish one replacement workspace. */
  replaceCase({ database, applied, draft }: PlaygroundCase) {
    if (!this.sqlite) throw new Error('Wait for SQLite to open, then try this case again.');
    const next = initialState([], applied, performance.now());
    next.draft = { ...draft };
    next.customized = Object.keys(applied).some((file) => applied[file as FileName] !== this.seed().applied[file as FileName]);
    this.sqlite.replace(database);
    this.revision++;
    this.environmentId++;
    this.renderedForm = undefined;
    this.resetId++;
    this.configurationId++;
    this.databaseReplaced = true;
    this.caseRestored = true;
    this.renderActivities = [];
    this.reconciled = false;
    this.touched = true;
    this.state = next;
    this.refreshRows();
    this.emit();
  }
  reset() {
    this.revision++;
    this.environmentId++;
    this.renderedForm = undefined;
    this.resetId++;
    this.configurationId++;
    this.renderActivities = [];
    this.reconciled = false;
    this.sqlite?.reset();
    this.databaseReplaced = false;
    this.caseRestored = false;
    this.state = this.seed();
    this.refreshRows();
    this.touched = false;
    this.emit();
  }
  sql(statement: string, datasource?: DemoDatasource): SqlResult;
  sql(statement: GridMutation): GridResult;
  sql(statement: string | GridMutation, datasource: DemoDatasource = 'mysql'): GridResult {
    const before = this.state.rows;
    const res = typeof statement === 'string'
      ? this.sqlite?.exec(statement) ?? execSql(this.state, this.schema, statement, datasource)
      : this.sqlite?.mutate(statement) ?? { wrote: false, lines: ['ERROR: SQLite is not ready.'], error: 'SQLite is not ready.' };
    this.refreshRows();
    if (this.sqlite && !res.wrote && res.lines[0]?.startsWith('ERROR') &&
        JSON.stringify(before) !== JSON.stringify(this.state.rows)) {
      res.wrote = true;
    }
    if (this.sqlite && res.wrote && !res.lines[0]?.startsWith('ERROR')) {
      const key = this.mapping().uid;
      const oldRows = new Map(before.map((row) => [row[key], JSON.stringify(row)]));
      const newRows = new Map(this.state.rows.map((row) => [row[key], JSON.stringify(row)]));
      const databaseRows = [...new Set([...oldRows.keys(), ...newRows.keys()])]
        .filter((id) => oldRows.get(id) !== newRows.get(id)).length;
      if (databaseRows) this.renderActivities = [
        { id: ++this.activityVersion, at: Date.now(), databaseRows, workloads: this.state.nodes.size }, ...this.renderActivities.slice(0, 7),
      ];
    }
    if (res.wrote) {
      this.revision++;
      this.touched = true;
    }
    this.emit();
    return res;
  }
  kubectl(args: string[], observed?: ObservedWorkloads, pods?: DemoPod[]): string[] {
    const names = manifestNames(this.state.applied, this.schema);
    return kubectl(this.state, { ...this.schema, ...names }, args, performance.now(), observed, pods);
  }
  file(name: FileName) {
    return this.state.draft[name];
  }
  saveDraft(name: FileName, text: string) {
    this.state.draft[name] = text;
    this.touched = true;
    this.emit();
  }
  /** kubectl apply -f: the draft becomes what the cluster runs. Returns false when unchanged. */
  apply(name: FileName): boolean {
    if (this.state.applied[name] === this.state.draft[name]) return false;
    this.revision++;
    this.configurationId++;
    this.renderActivities = [];
    this.reconciled = false;
    this.state.applied[name] = this.state.draft[name];
    this.state.customized = true;
    this.refreshRows(); // a LynqHub may name another table
    this.emit();
    return true;
  }
  async sync(render: RenderAll) {
    // A render can be waiting for WASM when a write, reset or newer sync supersedes it.
    const revision = ++this.revision;
    const isCurrent = () => revision === this.revision;
    try {
      const res = await sync(this.state, this.schema, render, performance.now(), isCurrent);
      if (res) {
        if (!res.error) {
          this.reconciled = true;
          this.renderedForm = this.state.applied['lynqform.yaml'];
        }
        if (this.sqlite) {
          const affected = res.error ? [] : [...this.state.nodes.values()].map(({ node }) => node).filter(isRenderDegraded);
          this.renderActivities = [
            { id: ++this.activityVersion, at: Date.now(), error: res.error, workloads: this.state.nodes.size,
              degraded: affected.length, issues: groupRenderIssues(affected) }, ...this.renderActivities.slice(0, 7),
          ];
        }
        this.emit();
      }
      return res;
    } catch (error) {
      if (isCurrent()) throw error;
      return null;
    }
  }

  private emit() {
    this.view = this.makeView();
    for (const l of this.listeners) l();
  }
  private makeView(): View {
    const names = new Set([...this.state.nodes.values()].map((n) => n.node.uid));
    const mapping = this.mapping();
    const pk = mapping.uid;
    return {
      mapping,
      names: manifestNames(this.state.applied, this.schema),
      catalog: this.sqlite?.catalog(),
      tables: this.sqlite ? this.sqlite.tables() : [{ name: mapping.table, rows: this.state.rows.length }],
      nodes: [...this.state.nodes.values()].map((n) => n.node).sort((a, b) => a.name.localeCompare(b.name)),
      inactive: this.state.rows.filter((r) => !names.has(r[pk])).length,
      customized: this.state.customized,
      hubError: this.state.hubError,
      rows: this.state.rows.map((r) => ({ ...r })),
      draft: { ...this.state.draft },
      applied: { ...this.state.applied },
      reconciled: this.reconciled,
      resetId: this.resetId,
      configurationId: this.configurationId,
      environmentId: this.environmentId,
      renderedForm: this.renderedForm,
      databaseReplaced: this.databaseReplaced,
      caseRestored: this.caseRestored,
      renderActivities: this.renderActivities,
    };
  }
}
