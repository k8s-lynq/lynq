'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { parse } from 'yaml';
import { fmt } from '@/lib/i18n/config';
import { en, type ReplMessages } from '@/lib/i18n/playground/en';
import { engineFingerprint, engineLoaded, loadEngine, loadSync, type RenderedNode, type RenderResult } from '@/lib/lynq-engine';
import type { ObservedWorkloads } from '@/lib/sim/customer-workloads';
import { decodeDatabase, encodeDatabase, writePlaygroundCase, type PlaygroundCase } from '@/lib/sim/playground-case';
import { openSqlite, type GridEntry, type GridMutation, type GridResult, type InspectedTable, type SqliteTable } from '@/lib/sim/sqlite';
import { initialState, isActive, RENDERED_NOTE, rowKey, SimStore, type DemoDatasource, type DemoPod, type FileName, type Files, type Row, type Schema, type State, type View } from '@/lib/sim/customers';
import { SESSION_KEY } from './arrival';

interface Line {
  id: number;
  kind: 'sql' | 'cmd' | 'out' | 'err' | 'ok' | 'note';
  text: string;
}

export interface ReplHandle {
  /** Types a command into the terminal and runs it (used by the scenario's ▶ buttons). */
  type: (command: string) => Promise<void>;
  /** Opens a file in the editor. */
  edit: (file: FileName) => void;
  /** Opens a file in the editor with `change` applied, unsaved: the visitor reviews and saves. */
  change: (file: FileName, change: (text: string) => string) => void;
  /** Switches lynqform.yaml to a preset and applies it (the Playground workspace only). */
  preset?: (id: string) => void;
}

/** A LynqForm for the same rows and hub (examples/customer-web/forms), from scripts/render-examples.mjs. */
export interface FormPreset {
  id: string;
  yaml: string;
  kinds: string[];
  /** The seed rows rendered through this form at build, keyed like `prerendered`. */
  nodes: Record<string, RenderedNode>;
}

/** A table to load: its rows.sql and the LynqHub that maps it (examples/datasets). */
export interface Dataset {
  id: string;
  sql: string;
  hub: string;
}

/**
 * The example's table as SQLite answered it at build, and the query Lynq's engine ran on it: what
 * the Playground shows and syncs from until both are here (scripts/render-examples.mjs).
 */
export interface TableSnapshot {
  catalog: GridEntry[];
  inspected: Record<string, InspectedTable>;
  query: string;
}

export interface ReplActivity {
  command?: string;
  view: View;
}

export type DemoEvent =
  | { type: 'reset' }
  | { type: 'database-write'; rows: Row[] }
  | { type: 'reconciled'; nodes: RenderedNode[] };

export interface SessionProps {
  schema: Schema;
  seed: Row[];
  /** Rendered by Lynq's engine at build, keyed like rowKey(): used until a manifest changes. */
  prerendered: Record<string, RenderedNode>;
  files: Files;
  /** Other LynqForms whose seed rows are prerendered too (the Playground workspace). */
  presets?: FormPreset[];
  /**
   * The example's rows.sql. Given, the full Playground keeps its table in SQLite (lib/sim/sqlite.ts)
   * and syncs through the engine's lynqSync: Lynq's own query, run on that table.
   */
  rowsSql?: string;
  snapshot?: TableSnapshot;
  syncInterval: string;
  variant: 'hero' | 'full';
  /** Lines the demo types by itself until a visitor takes over (hero only). */
  script?: string[];
  datasource?: DemoDatasource;
  /** Holds the script while true (the hero is out of view). */
  paused?: boolean;
  onScriptComplete?: () => void;
  /** The visitor took over: the script does not start again. */
  onTakeOver?: () => void;
  onActivity?: (a: ReplActivity) => void;
  onDemoEvent?: (event: DemoEvent) => void;
  getObservedWorkloads?: (view: View) => ObservedWorkloads | undefined;
  /** The pods in the hero's picture, which has no browser cluster to observe. */
  getPods?: () => DemoPod[];
  /** Where `edit <file>` opens the file. Default: the session's own editor state (`editing`). */
  onEdit?: (file: FileName, text: string) => void;
  /** Runs before each command line (the workspace saves a file before `kubectl apply -f` sends it). */
  beforeCommand?: (line: string) => void;
  /** UI strings; kubectl and mysql output stay as the tools print it. Default: English. */
  messages?: ReplMessages;
}

const FILES: FileName[] = ['lynqform.yaml', 'lynqhub.yaml'];
/** A Playground session kept in this browser: the SQLite file and both manifests. */
interface SavedSession {
  db: string;
  draft: Files;
  applied: Files;
  caseRestored?: boolean;
}
/**
 * The preset a link asks for: /playground?preset=gitops opens the Playground with that LynqForm
 * applied. The ids are the files in examples/customer-web/forms, plus `web` (the example's own form).
 */
export function linkedPreset(presets: { id: string }[]): string | null {
  if (typeof location === 'undefined') return null;
  const id = new URLSearchParams(location.search).get('preset');
  return id && presets.some((p) => p.id === id) ? id : null;
}
function readSession(): SavedSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as SavedSession | null;
    return s && typeof s.db === 'string' && s.draft && s.applied ? s : null;
  } catch {
    return null;
  }
}
function persistSession(database: Uint8Array, view: View) {
  const payload: SavedSession = { db: encodeDatabase(database), draft: view.draft, applied: view.applied, caseRestored: view.caseRestored };
  localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
}
// What counts as SQL: SQLite takes any statement; the hero's small JS table takes four.
const SQL_SQLITE = /^(select|insert|update|delete|replace|create|drop|alter|pragma|with)\b/i;
const SQL_SMALL = /^(select|insert|update|delete)\b/i;
const TYPE_MS = 28;
const SYNC_MS = 1400; // the demo's stand-in for syncInterval
const REDUCED = '(prefers-reduced-motion: reduce)';
const subscribeReduced = (cb: () => void) => {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });

const help = (m: ReplMessages, live?: ObservedWorkloads) => [
  m.help.sql,
  '  SELECT * FROM customers;',
  "  INSERT INTO customers (id, plan) VALUES ('zeta', 'pro');",
  "  UPDATE customers SET active = FALSE WHERE id = 'acme';",
  "  DELETE FROM customers WHERE id = 'zeta';",
  m.help.kubectl,
  '  kubectl get lynqnodes | lynqhub | lynqform | deployments,services | configmaps',
  ...(live ? ['  kubectl get pods,deployments,services'] : []),
  '  kubectl describe lynqnode acme-web',
  '  kubectl get deployment acme-web -o yaml',
  '  kubectl apply -f lynqform.yaml',
  m.help.files,
  m.help.also,
];

/**
 * The state and commands of a Lynq session, for any layout (the landing hero, the Playground
 * workspace). The table and cluster are simulated; every object comes from Lynq's engine —
 * prerendered at build for the example, rendered in the browser (WebAssembly, loaded on the
 * visitor's first action) once a row or a manifest is new.
 */
export function useLynqSession({ schema, seed, prerendered, files, presets, rowsSql, snapshot, variant, script, datasource = 'mysql', paused, onScriptComplete, onTakeOver, onActivity, onDemoEvent, onEdit, beforeCommand, messages, getObservedWorkloads, getPods }: SessionProps) {
  const m = messages ?? en.repl;
  const full = variant === 'full';
  const sqlite = full && !!rowsSql;
  const sqlRe = sqlite ? SQL_SQLITE : SQL_SMALL;
  const reduced = useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false);
  /** The example before anything runs: seed rows, their LynqNodes already synced. */
  const seeded = useCallback((): State => {
    const now = typeof performance === 'undefined' ? 0 : performance.now();
    const st = initialState(seed, files, now - 95_000);
    for (const r of st.rows) {
      const node = isActive(r[schema.activeColumn]) ? prerendered[rowKey(schema, r)] : undefined;
      if (node) st.nodes.set(node.name, { node, createdAt: now - 95_000 });
    }
    return st;
  }, [seed, files, schema, prerendered]);
  const [sim] = useState(() => new SimStore(schema, seeded, sqlite && !!snapshot));
  const arrivalPreset = useRef<string | null | undefined>(undefined);
  const view = useSyncExternalStore(sim.subscribe, sim.getSnapshot, sim.getSnapshot);

  const [lines, setLines] = useState<Line[]>(() =>
    full
      ? [
          { id: -2, kind: 'note', text: fmt(m.welcome, { table: schema.table, hub: schema.hubName, form: schema.formName }) },
          { id: -1, kind: 'note', text: m.followSteps },
        ]
      : [],
  );
  const [taken, setTaken] = useState(false);
  const autoplay = !full && !!script?.length;
  const mode: 'auto' | 'live' = !autoplay || taken || reduced ? 'live' : 'auto';
  const [typing, setTyping] = useState('');
  const [input, setInput] = useState('');
  const [syncing, setSyncing] = useState<'idle' | 'sync' | 'engine'>('idle');
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  // Nodes a sync just removed: shown fading out for a moment instead of vanishing.
  const [leaving, setLeaving] = useState<RenderedNode[]>([]);
  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState<{ file: FileName; text: string } | null>(null);
  const history = useRef<string[]>([]);
  const historyAt = useRef(-1);
  const lineId = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextCommand = useRef(0);
  const autoAbort = useRef<AbortController | null>(null);
  const pendingSync = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leavingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncRequest = useRef(0);
  const lastQuery = useRef('');
  // The SQLite table while it opens: SQL typed meanwhile waits for it. Cleared as soon as the
  // table settles, not when the engine arrives: a waiter that still saw it would queue itself again
  // on a settled promise, forever, as microtasks that starve the engine's download.
  const tableLoading = useRef<Promise<void> | null>(null);
  // An action that waits for the table, and a table or engine that did not load (retry() tries again).
  const [queued, setQueued] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const tableLifetime = useRef<AbortSignal | undefined>(undefined);
  // The latest `run`, for SQL that waited for the table.
  const runRef = useRef<(line: string) => void>(() => {});
  const activity = useRef(onActivity);
  const editHook = useRef(onEdit);
  const beforeHook = useRef(beforeCommand);
  useEffect(() => {
    activity.current = onActivity;
    editHook.current = onEdit;
    beforeHook.current = beforeCommand;
  }, [onActivity, onEdit, beforeCommand]);

  useEffect(() => {
    onDemoEvent?.({ type: 'reset' });
  }, [onDemoEvent]);

  useEffect(() => () => {
    syncRequest.current++;
    if (pendingSync.current) clearTimeout(pendingSync.current);
    if (leavingTimer.current) clearTimeout(leavingTimer.current);
  }, []);

  const reset = useCallback(() => {
    if (pendingSync.current) clearTimeout(pendingSync.current);
    if (leavingTimer.current) clearTimeout(leavingTimer.current);
    pendingSync.current = null;
    syncRequest.current++;
    sim.reset();
    lastQuery.current = '';
    setSyncing('idle');
    setTyping('');
    setFresh(new Set());
    setLeaving([]);
    onDemoEvent?.({ type: 'reset' });
  }, [onDemoEvent, sim]);

  const push = useCallback((kind: Line['kind'], text: string | string[]) => {
    const arr = Array.isArray(text) ? text : [text];
    setLines((ls) => [...ls, ...arr.map((t) => ({ id: lineId.current++, kind, text: t }))].slice(-400));
  }, []);

  /**
   * Seed rows are prerendered through the example's LynqForm and every preset's: the engine loads
   * only for a row or a manifest the build did not see.
   */
  const fromBuild = useCallback(
    (rows: Row[], applied: Files): RenderResult | undefined => {
      const form = applied['lynqform.yaml'];
      const pre =
        applied['lynqhub.yaml'] !== files['lynqhub.yaml'] ? undefined : form === files['lynqform.yaml'] ? prerendered : presets?.find((p) => p.yaml === form)?.nodes;
      if (!pre) return;
      const nodes: RenderedNode[] = [];
      const inactive: string[] = [];
      const names = new Set<string>();
      for (const r of rows) {
        if (!isActive(r[schema.activeColumn])) {
          inactive.push(r.id);
          continue;
        }
        const node = pre[rowKey(schema, r)];
        if (!node || names.has(node.name)) return;
        nodes.push(node);
        names.add(node.name);
      }
      return { nodes, inactive };
    },
    [schema, prerendered, files, presets],
  );

  /** Lynq's render of the table through the applied manifests. */
  const renderAll = useCallback(
    async (rows: Row[], applied: Files): Promise<RenderResult> => {
      // The Playground's table is SQLite: once the engine is here, the hub reads it with Lynq's own
      // query (lynqSync). The browser cluster only receives the result of this sync.
      const table = sim.table;
      if (table) {
        if (!engineLoaded()) {
          // The build's nodes are the engine's only while Lynq's query still answers with rows the
          // build saw. An activate value other than 0 or 1 is for the engine to judge.
          const built = snapshot && rows.every((r) => /^[01]$/.test(r[schema.activeColumn] ?? '')) && fromBuild(rows, applied);
          if (built && (JSON.parse(table.query(snapshot.query)) as { rows?: unknown[] }).rows?.length === rows.length) return { ...built, query: snapshot.query } as RenderResult;
          setSyncing('engine');
        }
        const sync = await loadSync();
        return sync({ hub: applied['lynqhub.yaml'], forms: [applied['lynqform.yaml']], namespace: schema.namespace }, table.query);
      }
      const built = fromBuild(rows, applied);
      if (built) return built;
      setSyncing('engine');
      const render = await loadEngine();
      return render({ hub: applied['lynqhub.yaml'], forms: [applied['lynqform.yaml']], records: rows, namespace: schema.namespace });
    },
    [sim, schema, snapshot, fromBuild],
  );

  const fail = useCallback((e: unknown) => {
    const text = fmt(m.engineFailed, { error: e instanceof Error ? e.message : String(e) });
    push('err', text);
    setLoadError(text);
  }, [push, m]);

  const runSync = useCallback(async () => {
    const request = ++syncRequest.current;
    setSyncing('sync');
    try {
      const before = sim.getSnapshot().nodes;
      const res = await sim.sync(renderAll);
      if (!res || request !== syncRequest.current) return;
      if (sim.table) setLoadError(undefined);
      if (!res.error) onDemoEvent?.({ type: 'reconciled', nodes: sim.getSnapshot().nodes });
      // Say once (and again when it changes) what the hub ran on the table.
      if (res.query && res.query !== lastQuery.current) {
        lastQuery.current = res.query;
        push('note', fmt(m.hubQuery, { hub: sim.getSnapshot().names.hubName, query: res.query }));
      }
      setFresh(new Set(res.created));
      const gone = before.filter((n) => res.deleted.includes(n.name));
      if (gone.length) {
        setLeaving(gone);
        if (leavingTimer.current) clearTimeout(leavingTimer.current);
        leavingTimer.current = setTimeout(() => setLeaving([]), 650);
      }
      if (res.error) push('err', [fmt(m.syncFailed, { hub: sim.getSnapshot().names.hubName, error: res.error })]);
      if (res.skipped?.length) {
        push('note', res.skipped.map(({ uid, form, reason }) => {
          const pair = form ? ` for LynqForm ${JSON.stringify(form)}` : '';
          return `Warning InvalidDatasourceRows: UID ${JSON.stringify(uid)}${pair}: ${reason}`;
        }));
      }
      // Say so when a sync leaves LynqNodes Degraded: the cluster view alone is easy to miss.
      const bad = sim.getSnapshot().nodes.filter((n) => n.error || n.objects.some((o) => o.error || o.skippedFor));
      const wasBad = new Set(before.filter((n) => n.error || n.objects.some((o) => o.error || o.skippedFor)).map((n) => n.name));
      if (bad.some((n) => !wasBad.has(n.name))) {
        push('err', fmt(m.degradedNotice, { n: bad.length, name: bad[0].name }));
      }
      activity.current?.({ view: sim.getSnapshot() });
    } catch (e) {
      fail(e);
    } finally {
      if (request === syncRequest.current && !pendingSync.current) setSyncing('idle');
    }
  }, [sim, renderAll, push, fail, m, onDemoEvent]);

  const scheduleSync = useCallback(
    (delay: number) => {
      if (pendingSync.current) clearTimeout(pendingSync.current);
      setSyncing('sync');
      pendingSync.current = setTimeout(() => {
        pendingSync.current = null;
        void runSync();
      }, delay);
    },
    [runSync],
  );

  function exportCase() {
    const table = sim.table;
    if (!table) throw new Error('Wait for SQLite to open, then save again.');
    const { draft, applied } = sim.getSnapshot();
    return writePlaygroundCase({
      database: table.save(), draft, applied,
      producer: { sqlite: table.version(), engineSha256: engineFingerprint() },
    });
  }

  function restoreCase(snapshot: PlaygroundCase) {
    // Validation failures return before mutating timers, terminal output, or saved storage.
    sim.replaceCase(snapshot);
    if (pendingSync.current) clearTimeout(pendingSync.current);
    if (leavingTimer.current) clearTimeout(leavingTimer.current);
    pendingSync.current = null;
    syncRequest.current++;
    lastQuery.current = '';
    history.current = [];
    historyAt.current = -1;
    setInput('');
    setTyping('');
    setFresh(new Set());
    setLeaving([]);
    setLines([]);
    let persisted = true;
    try {
      persistSession(snapshot.database, sim.getSnapshot());
    } catch {
      persisted = false;
      // A successful in-memory replacement must not masquerade as the previous
      // saved case on a subsequent reload when the new case exceeds storage.
      try { localStorage.removeItem(SESSION_KEY); } catch { /* Storage is inaccessible. */ }
    }
    scheduleSync(0);
    return { persisted };
  }

  const reportSql = useCallback((res: { lines: string[]; wrote: boolean }) => {
    push(res.lines[0]?.startsWith('ERROR') ? 'err' : 'ok', res.lines);
    if (res.wrote) {
      onDemoEvent?.({ type: 'database-write', rows: sim.getSnapshot().rows });
      scheduleSync(SYNC_MS);
    }
  }, [onDemoEvent, push, scheduleSync, sim]);

  /** Runs `action` now, or once the table that is still opening is open, unless a reset came first. */
  const whenOpen = useCallback((action: () => void) => {
    const opening = tableLoading.current;
    if (!opening) return action();
    const resetId = sim.getSnapshot().resetId;
    const lifetime = tableLifetime.current;
    setQueued(true);
    void opening.then(() => {
      setQueued(false);
      if (sim.table && resetId === sim.getSnapshot().resetId && !lifetime?.aborted) action();
    });
  }, [sim]);

  const editGrid = useCallback((mutation: GridMutation, done: (result: GridResult) => void) => {
    const waited = !!tableLoading.current;
    whenOpen(() => {
      // An edit made on the build's copy of the table has no version of this one yet.
      const version = waited ? sim.table?.inspect(mutation.table)?.version ?? mutation.version : mutation.version;
      const result = sim.sql({ ...mutation, version });
      if (result.statement) push('sql', result.statement);
      reportSql(result);
      activity.current?.({ command: result.statement, view: sim.getSnapshot() });
      done(result);
    });
  }, [push, reportSql, sim, whenOpen]);

  const fileArg = (t: string): FileName | null => {
    const f = t.split(/\s+/)[1] as FileName | undefined;
    return f && FILES.includes(f) ? f : null;
  };

  /** Runs one command line and prints its output. */
  const run = useCallback(
    (line: string) => {
      const t = line.trim();
      if (!t) return;
      const isSql = sqlRe.test(t);
      if (isSql && tableLoading.current) {
        whenOpen(() => runRef.current(line));
        return;
      }
      if (isSql && sqlite && !sim.table) {
        push('sql', t);
        push('err', 'ERROR: SQLite is not ready.');
        return;
      }
      // The hero's picture shows `watch kubectl get pods`.
      const command = getPods ? t.replace(/^watch\s+(?=kubectl\b)/, '') : t;
      beforeHook.current?.(t);
      push(isSql ? 'sql' : 'cmd', t);
      const done = () => activity.current?.({ command: t, view: sim.getSnapshot() });

      if (/^help$/i.test(t)) push('note', help(m, getObservedWorkloads?.(sim.getSnapshot())));
      else if (/^clear$/i.test(t)) setLines([]);
      else if (/^reset$/i.test(t)) {
        reset();
        try {
          localStorage.removeItem(SESSION_KEY);
        } catch {
          /* storage blocked */
        }
        push('note', m.resetDone);
        if (sqlite && sim.table) scheduleSync(0);
      } else if (/^ls\b/.test(t)) push('out', FILES.join('  '));
      else if (/^cat\b/.test(t)) {
        const f = fileArg(t);
        if (f) push('out', sim.file(f).trimEnd().split('\n'));
        else push('err', fmt(m.catMissing, { file: t.split(/\s+/)[1] ?? '', files: FILES.join(', ') }));
      } else if (/^(edit|vi|vim|nano)\b/.test(t)) {
        const f = fileArg(t);
        if (f && editHook.current) editHook.current(f, sim.file(f));
        else if (f) setEditing({ file: f, text: sim.file(f) });
        else push('err', fmt(m.editMissing, { files: FILES.join(', ') }));
      } else if (/^kubectl\s+apply\b/.test(t)) {
        const m = /-f\s+(\S+)/.exec(t);
        const f = m && FILES.includes(m[1] as FileName) ? (m[1] as FileName) : null;
        if (!f) push('err', `error: the path "${m?.[1] ?? ''}" does not exist. Files: ${FILES.join(', ')}`);
        else {
          // kubectl validates the file before sending it: a YAML error stops the apply.
          const doc = ((): { kind?: string; metadata?: { name?: string } } | null => {
            try {
              return parse(sim.file(f)) as { kind?: string; metadata?: { name?: string } };
            } catch (e) {
              push('err', `error: error parsing ${f}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
              return null;
            }
          })();
          if (doc) {
            const res = `${(doc.kind ?? '').toLowerCase()}.operator.lynq.sh/${doc.metadata?.name ?? '?'}`;
            if (sim.apply(f)) {
              push('ok', `${res} configured`);
              scheduleSync(400); // a LynqForm or LynqHub change reconciles right away
            } else push('ok', `${res} unchanged`);
          }
        }
      } else if (/^kubectl\b/.test(command)) {
        const observed = getObservedWorkloads?.(sim.getSnapshot());
        const out = sim.kubectl(command.split(/\s+/).slice(1), observed, getPods?.());
        if (command !== t) out.push('# watch prints once in this terminal.');
        // The simulator's "# <Kind> <name> as rendered by Lynq" line is ours: show it translated.
        const note = out[0]?.endsWith(RENDERED_NOTE) && /^# (\S+) (\S+)/.exec(out[0]);
        if (note) {
          out.shift();
          push('note', observed ? 'Desired manifest rendered by Lynq. Runtime status is shown by kubectl get.' : fmt(m.renderedNote, { kind: note[1], name: note[2] }));
        }
        push(out.some((l) => /^(error|Error from server)/.test(l)) ? 'err' : 'out', out);
      } else if (isSql) {
        const res = sim.sql(t, datasource);
        reportSql(res);
        done();
        return res;
      } else {
        push('err', fmt(m.notFound, { cmd: t.split(/\s+/)[0] }));
      }
      done();
    },
    [push, sim, reset, scheduleSync, m, sqlRe, reportSql, getObservedWorkloads, getPods, sqlite, datasource, whenOpen],
  );
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const typeInto = useCallback(
    async (cmd: string, signal?: AbortSignal) => {
      const resetId = sim.getSnapshot().resetId;
      for (let i = 1; i <= cmd.length; i++) {
        if (resetId !== sim.getSnapshot().resetId) return;
        setTyping(cmd.slice(0, i));
        await sleep(Math.max(8, TYPE_MS - Math.floor(cmd.length / 4)), signal);
      }
      await sleep(200, signal);
      if (resetId !== sim.getSnapshot().resetId) return;
      setTyping('');
      run(cmd);
    },
    [run, sim],
  );

  // Hero autoplay: type each line, run it, wait for the sync, then loop from a fresh table.
  useEffect(() => {
    if (mode !== 'auto' || hovered || paused || !script) return;
    const ac = new AbortController();
    autoAbort.current = ac;
    (async () => {
      try {
        for (;;) {
          while (nextCommand.current < script.length) {
            const cmd = script[nextCommand.current];
            await sleep(700, ac.signal);
            await typeInto(cmd, ac.signal);
            nextCommand.current++;
            if (!cmd.startsWith('kubectl')) await sleep(SYNC_MS + 900, ac.signal);
          }
          await sleep(4500, ac.signal);
          if (onScriptComplete) {
            onScriptComplete();
            return;
          }
          nextCommand.current = 0;
          setLines([]);
          reset();
        }
      } catch {
        /* aborted */
      }
    })();
    return () => {
      ac.abort();
      setTyping('');
    };
  }, [mode, hovered, paused, script, typeInto, reset, onScriptComplete]);

  const takeOver = () => {
    if (mode === 'live') return;
    autoAbort.current?.abort();
    setTyping('');
    setTaken(true);
    onTakeOver?.();
    push('note', [m.youreIn]);
    void loadEngine().catch(() => undefined); // warm up for rows the build did not render
    setTimeout(() => {
      // Only as far as needed: focus() alone puts the input in the middle and the hero's picture out of sight.
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.closest('form')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }, 0);
  };


  /**
   * The engine is 5 MB, and the example's first syncs are answered from the build: it downloads on
   * the visitor's first click or key, not when the page opens. A sync that needs it sooner loads it,
   * and reports a failure; this only gives it a head start.
   */
  const warmUp = useCallback(() => void loadEngine().catch(() => undefined), []);

  const retry = () => {
    setLoadError(undefined);
    if (sim.table) void runSync();
    else setAttempt((n) => n + 1);
  };

  // The Playground's table: SQLite, from the session kept in this browser or from rows.sql. Once it
  // is open, one sync reads it with Lynq's query, so the cluster comes from it.
  useEffect(() => {
    if (!sqlite || !rowsSql) return;
    // Read the committed destination once. The workspace can rewrite the query before
    // React runs this effect again in development.
    if (arrivalPreset.current === undefined) arrivalPreset.current = presets ? linkedPreset(presets) : null;
    const saved = arrivalPreset.current ? null : readSession();
    const resetId = sim.getSnapshot().resetId;
    const lifetime = new AbortController();
    tableLifetime.current = lifetime.signal;
    let attached: SqliteTable | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const savePendingSession = () => {
      if (saveTimer === undefined) return;
      clearTimeout(saveTimer);
      saveTimer = undefined;
      if (!attached || !sim.touched) return;
      try {
        persistSession(attached.save(), sim.getSnapshot());
      } catch {
        /* storage full or blocked: the session just isn't kept */
      }
    };
    const unsubscribe = sim.subscribe(() => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(savePendingSession, 400);
    });
    window.addEventListener('pagehide', savePendingSession);

    const opened = openSqlite(rowsSql, saved ? decodeDatabase(saved.db) : undefined, saved?.caseRestored === true).then((table) => {
      if (lifetime.signal.aborted) return table.close();
      attached = table;
      const resetWhileOpening = resetId !== sim.getSnapshot().resetId;
      if (resetWhileOpening) table.reset();
      sim.attach(table);
      if (saved && !resetWhileOpening) {
        sim.restoreFiles(saved.draft, saved.applied, saved.caseRestored === true);
        push('note', m.restored);
      }
    });
    const pending = opened
      .catch(() => undefined)
      .finally(() => {
        if (tableLoading.current === pending) tableLoading.current = null;
      });
    tableLoading.current = pending;
    opened
      .then(() => {
        if (!lifetime.signal.aborted) void runSync();
      })
      .catch((e: unknown) => {
        if (!lifetime.signal.aborted) fail(e);
      });
    return () => {
      window.removeEventListener('pagehide', savePendingSession);
      unsubscribe();
      savePendingSession();
      lifetime.abort();
      if (attached) {
        sim.detach(attached);
        attached.close();
      }
    };
    // once per attempt: the table outlives every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, typing]);

  /** Saves a file's draft (what `cat` shows and `kubectl apply -f` sends). */
  const saveFile = (file: FileName, text: string) => {
    sim.saveDraft(file, text);
    push('cmd', `edit ${file}`);
    push('note', fmt(m.saved, { file }));
    activity.current?.({ command: `edit ${file}`, view: sim.getSnapshot() });
  };
  const saveEdit = () => {
    if (!editing) return;
    saveFile(editing.file, editing.text);
    setEditing(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  };


  return {
    m, full, schema, sim, view, lines, setLines, mode, typing, input, setInput, syncing, fresh, leaving,
    hovered, setHovered, editing, setEditing, historyRef: history, historyAtRef: historyAt, logRef, inputRef, run, typeInto, takeOver,
    saveFile, saveEdit, push, scheduleSync, editGrid, exportCase, restoreCase, queued, loadError, retry, warmUp,
    /** The prompt SQL lines are shown with, and what counts as SQL. */
    sqlPrompt: sqlite || datasource === 'sqlite' ? 'sqlite>' : datasource === 'postgresql' ? 'lynq_demo=>' : 'mysql>', sqlRe,
  };
}
export type LynqSession = ReturnType<typeof useLynqSession>;
