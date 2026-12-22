'use client';

import dynamic from 'next/dynamic';
import Link from '@/components/i18n/locale';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { parse } from 'yaml';
import { OFFER, useSuggestedLocale } from '@/components/i18n/locale-suggest';
import { useWorkbenchText } from './workbench-i18n';
import { defaultLocale, fmt, localeInfo, localePath, type Locale } from '@/lib/i18n/config';
import type { PlaygroundMessages } from '@/lib/i18n/playground/en';
import { emptyWorkloads, type ObservedWorkloads } from '@/lib/sim/customer-workloads';
import { isActive, type FileName, type View } from '@/lib/sim/customers';
import { isRenderDegraded } from '@/lib/sim/render-diagnostics';
import { focusRenderDiagnostic } from './render-diagnostic';
import { replayEarly, SESSION_KEY } from './arrival';
import { CaseControls } from './case-controls';
import { CustomerWorkbench } from './customer-workbench';
import { SAMPLE_CUSTOMER } from './sample-run';
import { TerminalView } from './terminal-view';
import { Topology } from './topology';
import { Tour, type TourStep } from './tour';
import { linkedPreset, useLynqSession, type Dataset, type FormPreset, type ReplHandle, type SessionProps } from './use-session';
import { useCustomerCluster } from './use-customer-cluster';
import { useHydrated } from './use-hydrated';

const YamlEditor = dynamic(() => import('./yaml-editor'), {
  ssr: false,
  loading: () => <div className="p-4 font-mono text-xs text-lynq-muted">…</div>,
});

// The tour's first picture: loaded with the tour, not with the page.
const TourVisual = dynamic(() => import('./tour-visual'), {
  ssr: false,
  loading: () => <div className="aspect-video w-full" />,
});

const savedSession = () => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
};
const FILES: FileName[] = ['lynqform.yaml', 'lynqhub.yaml'];
const TOUR_KEY = 'lynq-playground-tour-v1';
/** The tables a dataset's rows.sql creates. */
const datasetTables = (sql: string) => [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?[`"]?(\w+)/gi)].map((m) => m[1]);
type Tab = 'data' | 'topology' | FileName;


export interface WorkspaceProps extends Omit<SessionProps, 'variant' | 'messages' | 'onEdit' | 'getObservedWorkloads'> {
  messages: Pick<PlaygroundMessages, 'repl' | 'workspace' | 'topology' | 'tour' | 'sample'>;
  title: string;
  guide: ReactNode;
  /** Right side of the top bar (language switcher). */
  actions?: ReactNode;
  /** LynqForms for the same rows and hub (examples/customer-web/forms). */
  presets?: FormPreset[];
  /** The page's language; the first tour offers the visitor's own first when it differs. */
  locale?: Locale;
  /** Called once when a link opened the Playground on a preset (`?preset=<id>`). */
  onLinkedPreset?: (id: string) => void;
  onAppOpened?: (customer: string) => void;
  onView?: (view: View) => void;
  /** Tables to load into the Playground's SQLite (examples/datasets), with the LynqHub for each. */
  datasets?: Dataset[];
  ref?: Ref<ReplHandle>;
}

/**
 * The Playground as an editor: a guide in the sidebar, the cluster's topology and the manifests as
 * tabs, and the terminal as the bottom panel. A first visit gets a tour; the Tour button replays it.
 */
export function Workspace({ messages, title, guide, actions, presets = [], datasets = [], locale = defaultLocale, onLinkedPreset, onAppOpened, onView, ref, ...props }: WorkspaceProps) {
  const browserExercise = !!props.rowsSql;
  const ui = useWorkbenchText();
  const homeTab = browserExercise ? 'data' : 'topology';
  // What the static page did not know: a preset link or a saved session. Read once, on arrival.
  const [arrival] = useState(() => ({ preset: linkedPreset(presets), saved: savedSession() }));
  const hydrated = useHydrated();
  const openedPreset = hydrated && arrival.preset !== null;
  const [tab, setTab] = useState<Tab>(homeTab);
  const [configurationOpen, setConfigurationOpen] = useState(false);
  // Unsaved editor buffers, per file. A file without one shows its saved draft.
  const [buffers, setBuffers] = useState<Partial<Record<FileName, string>>>({});
  const [guideOpen, setGuideOpen] = useState(!browserExercise);
  const [tourOpen, setTourOpen] = useState(false);
  // The tour that opened by itself on a first visit, not one replayed with the Tour button.
  const [firstTour, setFirstTour] = useState(false);
  const suggested = useSuggestedLocale(locale);
  const w = messages.workspace;

  const openFile = (file: FileName, text?: string) => {
    if (text !== undefined) setBuffers((b) => ({ ...b, [file]: text }));
    setTab(file);
  };
  // `kubectl apply -f` sends what is in the editor, as an IDE saves before it runs; then the view
  // switches to the topology, where the apply's effect shows.
  const beforeCommand = (line: string) => {
    const a = /^kubectl\s+apply\b.*-f\s+(\S+)/.exec(line);
    if (!a) return;
    const f = a[1] as FileName;
    if (FILES.includes(f) && dirty(f)) save(f);
    setTab(homeTab);
  };
  useEffect(() => {
    if (!browserExercise || tab === 'data') return;
    const inspector = document.getElementById('playground-inspector');
    inspector?.focus({ preventScroll: true });
    inspector?.scrollIntoView({ block: 'nearest' });
  }, [browserExercise, tab]);
  const observed = useRef<{ environmentId: number; snapshot: ObservedWorkloads }>(null);
  const getObservedWorkloads = useCallback((current: View) => {
    if (!browserExercise) return;
    if (observed.current?.environmentId === current.environmentId) return observed.current.snapshot;
    return current.reconciled ? { ...emptyWorkloads, renderOnly: true } : emptyWorkloads;
  }, [browserExercise]);
  const session = useLynqSession({ ...props, presets, variant: 'full', messages: messages.repl, onEdit: (file) => openFile(file), beforeCommand, getObservedWorkloads });
  const { sim, view, syncing, fresh, leaving, typeInto, run, inputRef, saveFile, push, scheduleSync, editGrid, queued, loadError } = session;
  useEffect(() => { onView?.(view); }, [onView, view]);
  useEffect(() => { void replayEarly(); }, []);
  const live = useCustomerCluster(browserExercise, view);
  useEffect(() => {
    observed.current = live.supported ? { environmentId: view.environmentId, snapshot: live.observed } : null;
  }, [live.supported, live.observed, view.environmentId]);
  // Until the session or the preset is in place, the example's rows and nodes keep their space but
  // are not shown. arrivalScript does the same before React is here.
  const [settled, setSettled] = useState(false);
  if (!settled && (loadError || (arrival.saved && !openedPreset ? sim.table : view.renderedForm !== props.files['lynqform.yaml']))) setSettled(true);
  const hold = !browserExercise || !hydrated || settled ? undefined : openedPreset ? arrival.preset === 'web' ? undefined : 'preset' : arrival.saved ? 'session' : undefined;
  useLayoutEffect(() => {
    if (hydrated) delete document.documentElement.dataset.hold;
  }, [hydrated]);
  const targets = new Map(live.targets.map((target) => [target.name, target]));
  const nodes = new Map((live.nodes ?? []).map((node) => [node.uid, node]));
  const customerRows = live.supported ? view.rows.flatMap((row) => {
    const customer = row[view.mapping.uid];
    if (!customer) return [];
    const node = nodes.get(customer);
    const name = node?.name ?? `${customer}-${view.names.formName}`;
    const target = targets.get(name);
    const actual = live.observed.apps[name];
    return [{ customer, name, active: isActive(row[view.mapping.activate]),
      renderOnly: !!node && !target, canOpen: target?.resources.some(({ manifest }) => manifest.kind === 'Service'),
      status: target && actual?.signature === target.signature ? actual : undefined,
    }];
  }) : [];
  const catalog = view.catalog ?? props.snapshot?.catalog ?? [];
  const sampleFiles = browserExercise && (!openedPreset || view.resetId > 0) && !view.databaseReplaced && view.mapping.table === 'customers' &&
    view.mapping.uid === 'id' && view.mapping.activate === 'active' && catalog.length === 1 &&
    FILES.every((file) => view.applied[file] === props.files[file] && view.draft[file] === props.files[file] &&
      (buffers[file] === undefined || buffers[file] === props.files[file]));
  const sampleRowsMatch = (changes: readonly string[]) => view.rows.length === props.seed.length && props.seed.every((seedRow) => {
    const current = view.rows.find((row) => row.id === seedRow.id);
    return current && Object.keys(current).length === Object.keys(seedRow).length &&
      Object.entries(seedRow).every(([column, value]) =>
        (seedRow.id === SAMPLE_CUSTOMER && changes.includes(column)) || current[column] === value);
  });
  const sampleContext = !!sampleFiles && sampleRowsMatch(['active', 'image']);
  const canStartSample = sampleContext && !sim.touched && sampleRowsMatch([]);
  const affected = view.reconciled ? view.nodes.filter(isRenderDegraded).length : 0;
  const caseIssue = view.hubError ? ui('The restored configuration has a sync error.') :
    affected ? `${ui(affected === 1 ? '1 workload needs attention' : '{count} workloads need attention', { count: affected })}.` : undefined;
  const inspectTable = (name: string) => sim.table ? sim.table.inspect(name) : props.snapshot?.inspected[name];
  const r = messages.repl;

  // The table: a demo dataset (its rows.sql and the LynqHub that maps it), a file of the visitor's,
  // and both files back out to run on a real cluster. Only with SQLite (the full Playground).
  // Shown once SQLite has attached: before that, a load would go nowhere and the hub it applies
  // would query a table that does not exist.
  const tableTools = !!props.rowsSql && datasets.length > 0 && !!sim.table;
  // A dataset is the active one while its LynqHub is applied and the database holds its tables.
  // Loading a file keeps the other tables, so the database may hold more than the dataset's.
  const tableNames = new Set(view.tables.map((x) => x.name.toLowerCase()));
  const activeDataset = datasets.find(
    (d) => {
      const own = datasetTables(d.sql);
      return d.hub === view.applied['lynqhub.yaml'] && own.length > 0 && own.every((name) => tableNames.has(name.toLowerCase()));
    },
  )?.id;
  const fileInput = useRef<HTMLInputElement>(null);
  const datasetName = (id: string) => (w.datasets as Record<string, string>)[id] ?? id;
  function loadTable(source: string | Uint8Array, name: string): boolean {
    try {
      sim.load(source);
      return true;
    } catch (e) {
      push('err', fmt(r.loadFailed, { file: name, error: e instanceof Error ? e.message : String(e) }));
      return false;
    }
  }
  function loadDataset(d: Dataset) {
    if (!loadTable(d.sql, `${d.id}/rows.sql`)) return;
    push('note', fmt(r.datasetLoaded, { name: datasetName(d.id) }));
    if (view.applied['lynqhub.yaml'] === d.hub) return scheduleSync(400);
    // Its LynqHub maps other columns: put it in lynqhub.yaml and apply it, visibly.
    setBuffers((b) => {
      const next = { ...b };
      delete next['lynqhub.yaml'];
      return next;
    });
    saveFile('lynqhub.yaml', d.hub);
    setTab(homeTab);
    if (browserExercise) run('kubectl apply -f lynqhub.yaml');
    else void typeInto('kubectl apply -f lynqhub.yaml');
  }
  async function openTableFile(file: File) {
    const epoch = sim.getSnapshot().resetId;
    const sql = /\.(sql|txt)$/i.test(file.name);
    const source = sql ? await file.text() : new Uint8Array(await file.arrayBuffer());
    if (epoch !== sim.getSnapshot().resetId) return;
    const ok = loadTable(source, file.name);
    if (!ok) return;
    push('note', fmt(r.fileLoaded, { file: file.name }));
    if (!sql) push('note', r.sqliteOnly);
    openFile('lynqhub.yaml');
    scheduleSync(400);
  }
  // Drop a file anywhere on the panel: YAML into the editor (unsaved), a .sql or .sqlite file into
  // the table. Caught in the capture phase, so the editor does not insert the file at the drop point.
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  async function dropFile(file: File) {
    if (/\.ya?ml$/i.test(file.name)) {
      const epoch = sim.getSnapshot().resetId;
      const text = await file.text();
      if (epoch !== sim.getSnapshot().resetId) return;
      let target: FileName | null = tab === 'topology' || tab === 'data' ? null : tab;
      if (!target) {
        let kind: string | undefined;
        try {
          kind = (parse(text) as { kind?: string } | null)?.kind;
        } catch {
          kind = undefined;
        }
        target = kind === 'LynqHub' ? 'lynqhub.yaml' : kind === 'LynqForm' ? 'lynqform.yaml' : null;
      }
      if (!target) return push('err', fmt(w.dropUnknownKind, { file: file.name }));
      openFile(target, text);
      push('note', fmt(w.dropLoaded, { name: file.name, file: target }));
      return;
    }
    if (tableTools && /\.(sql|txt|sqlite|sqlite3|db)$/i.test(file.name)) return openTableFile(file);
    push('err', fmt(w.dropRejected, { file: file.name }));
  }
  const dropHandlers = {
    onDragEnterCapture: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragOverCapture: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeaveCapture: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    },
    onDropCapture: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current = 0;
      setDragging(false);
      const file = e.dataTransfer.files[0];
      if (file) void dropFile(file);
    },
  };

  function download(name: string, text: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function downloadRows() {
    try {
      download('rows.sql', sim.table!.dump(view.mapping.table));
    } catch (e) {
      push('err', fmt(r.loadFailed, { file: 'rows.sql', error: e instanceof Error ? e.message : String(e) }));
    }
  }

  useImperativeHandle(
    ref,
    () => ({
      type: async (cmd: string) => {
        await typeInto(cmd);
        inputRef.current?.focus();
      },
      edit: (file: FileName) => openFile(file),
      change: (file: FileName, change: (text: string) => string) => openFile(file, change(buffers[file] ?? sim.file(file))),
      preset: (id: string) => applyPreset(id),
    }),
    // no deps: the handle closes over this render's buffers and applied form
  );

  // A link to a preset applies it at once, without typing (its seed rows are prerendered). Once,
  // on arrival: afterwards the address follows the visitor's choice.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const id = linkedPreset(presets);
    if (!id) return;
    applyPreset(id, true);
    onLinkedPreset?.(id);
  });

  // First visit: the tour, once. A link to a preset skips it: that visitor came to see the preset.
  useEffect(() => {
    if (browserExercise || linkedPreset(presets)) return;
    let seen = true;
    try {
      seen = localStorage.getItem(TOUR_KEY) === '1';
    } catch {
      /* storage blocked: skip the automatic tour */
    }
    if (seen) return;
    const t = setTimeout(() => {
      setFirstTour(true);
      setTourOpen(true);
    }, 900);
    return () => clearTimeout(t);
  }, [browserExercise, presets]);
  const closeTour = () => {
    setTourOpen(false);
    setFirstTour(false);
    try {
      localStorage.setItem(TOUR_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  const text = (f: FileName) => buffers[f] ?? view.draft[f];
  const dirty = (f: FileName) => buffers[f] !== undefined && buffers[f] !== view.draft[f];
  const save = (f: FileName) => {
    const b = buffers[f];
    if (b === undefined) return;
    saveFile(f, b);
    setBuffers((b) => {
      const next = { ...b };
      delete next[f];
      return next;
    });
  };

  // The applied manifests' names, and which preset the LynqForm is, if any.
  const appliedForm = view.applied['lynqform.yaml'];
  const { hubName, formName, formHubId } = view.names;
  const activePreset = presets.find((p) => p.yaml === appliedForm)?.id;
  /**
   * Apply through the terminal immediately in the workbench so fast picks cannot race a queued typing animation.
   */
  function applyPreset(id: string, now = false) {
    const p = presets.find((x) => x.id === id);
    if (!p || p.yaml === appliedForm) return;
    setBuffers((b) => {
      const next = { ...b };
      delete next['lynqform.yaml'];
      return next;
    });
    saveFile('lynqform.yaml', p.yaml);
    setTab(homeTab);
    if (now || browserExercise) run('kubectl apply -f lynqform.yaml');
    else void typeInto('kubectl apply -f lynqform.yaml');
  }

  // The address follows the applied preset, so the page can be shared as it is. The example's own
  // form, or a form the visitor changed, has no preset in the address.
  useEffect(() => {
    if (!presets.length) return;
    const url = new URL(location.href);
    const want = !view.caseRestored && activePreset && activePreset !== 'web' ? activePreset : null;
    if (url.searchParams.get('preset') === want) return;
    if (want) url.searchParams.set('preset', want);
    else url.searchParams.delete('preset');
    history.replaceState(history.state, '', url);
  }, [activePreset, presets, view.caseRestored]);

  const leavingNames = new Set(leaving.map((n) => n.name));
  const shownNodes = [...view.nodes, ...leaving.filter((l) => !view.nodes.some((n) => n.name === l.name))].sort((a, b) => a.name.localeCompare(b.name));

  const t = messages.tour;
  const steps: TourStep[] = [
    { title: t.welcome.title, body: t.welcome.body, media: <TourVisual /> },
    { target: 'guide', title: t.guide.title, body: t.guide.body },
    browserExercise
      ? { target: 'topology', title: ui('Follow one customer'), body: ui('Select a row to inspect its resources. Activate beta to watch its Deployment, Pod and Service become ready.') }
      : { target: 'topology', title: t.topology.title, body: t.topology.body },
    { target: 'tabs', title: t.tabs.title, body: t.tabs.body },
    { target: 'terminal', title: t.terminal.title, body: t.terminal.body },
    { target: 'replay', title: t.replay.title, body: t.replay.body },
  ];

  return (
    <div data-playground="" data-hold={hold} onClickCapture={session.warmUp} onKeyDownCapture={session.warmUp}
      className={browserExercise ? "mx-auto flex w-full max-w-[1440px] flex-col px-3 py-4 sm:px-6 sm:py-6" : "flex flex-col border-y border-lynq-border bg-lynq-background lg:h-[calc(100dvh-3.5rem)]"}>
      {/* top bar */}
      <div className={browserExercise ? "mb-3 flex flex-wrap items-center gap-2" : "flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-lynq-border px-3 py-2"}>
        {browserExercise && <h1 className="mr-2 text-2xl font-semibold tracking-tight">{ui('Playground')}</h1>}
        <button
          type="button"
          onClick={() => setGuideOpen((o) => !o)}
          className={browserExercise ? "min-h-9 rounded-md px-2 text-xs text-lynq-muted hover:bg-lynq-surface-muted hover:text-lynq-fg" : "hidden rounded-md px-2 py-1 text-xs text-lynq-muted hover:bg-lynq-surface-muted hover:text-lynq-fg lg:inline"}
          aria-pressed={guideOpen}
        >
          {browserExercise ? (guideOpen ? w.hideGuide : w.guide) : (guideOpen ? `⟨ ${w.hideGuide}` : `${w.showGuide} ⟩`)}
        </button>
        {!browserExercise && <h1 className="text-sm font-semibold">{title}</h1>}
        {!browserExercise && <span className="font-mono text-[11px] text-lynq-muted">
          {view.mapping.table} → LynqHub/{hubName} → LynqForm/{formName}
        </span>}
        <span className="ml-auto flex flex-wrap items-center gap-1 sm:gap-2">
          {browserExercise && <a href="#playground-terminal" onClick={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            document.getElementById('playground-terminal')?.scrollIntoView({ block: 'start' });
            inputRef.current?.focus({ preventScroll: true });
          }} className="flex min-h-9 items-center rounded-md px-2 text-xs font-semibold text-lynq-primary hover:underline">{w.terminal} ↓</a>}
          <button
            type="button"
            data-tour="replay"
            onClick={() => {
              if (browserExercise) {
                setGuideOpen(true);
                setTab(homeTab);
              }
              setTourOpen(true);
            }}
            className={browserExercise ? "min-h-8 rounded-md border border-lynq-border px-2 text-xs font-medium hover:border-lynq-primary" : "rounded-full border border-lynq-border px-3 py-1 text-xs font-medium hover:border-lynq-primary"}
          >
            ? {w.tour}
          </button>
          <button
            type="button"
            onClick={() => {
              setBuffers({});
              void session.run('reset');
            }}
            className={browserExercise ? "min-h-8 rounded-md px-2 text-xs text-lynq-muted hover:text-lynq-fg" : "rounded-full px-3 py-1 text-xs text-lynq-muted hover:text-lynq-fg"}
          >
            {w.reset}
          </button>
          {actions}
        </span>
      </div>

      <div className={`grid min-h-0 flex-1 ${guideOpen ? 'lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]' : ''}`}>
        {guideOpen && (
          <aside data-tour="guide" aria-label={w.guide} className={browserExercise ? "mb-3 min-h-0 rounded-lg border border-lynq-border bg-lynq-surface lg:mr-3" : "min-h-0 overflow-y-auto border-b border-lynq-border bg-lynq-surface lg:border-r lg:border-b-0"}>
            {guide}
          </aside>
        )}

        <main className={browserExercise ? "flex min-w-0 flex-col" : "grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(420px,1fr)_auto_minmax(260px,38%)] lg:grid-rows-[auto_minmax(0,1fr)_auto_minmax(200px,38%)]"}>
          {/* editor tabs */}
          <div data-tour="tabs" role={browserExercise ? 'group' : 'tablist'} aria-label={browserExercise ? ui('Workspace views') : w.topology}
            className={browserExercise ? "mb-3 flex flex-wrap items-center gap-1" : "flex items-end gap-px overflow-x-auto border-b border-lynq-border bg-lynq-surface-muted px-2 pt-2"}>
            {(browserExercise ? ['data', 'topology', ...FILES] as const : ['topology', ...FILES] as const).map((id) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  role={browserExercise ? undefined : "tab"}
                  type="button"
                  aria-selected={browserExercise ? undefined : active}
                  aria-pressed={browserExercise ? active : undefined}
                  aria-controls={browserExercise && id !== 'data' ? 'playground-inspector' : undefined}
                  title={id !== 'data' && id !== 'topology' ? id : undefined}
                  onClick={() => setTab(id)}
                  className={`flex shrink-0 items-center gap-1.5 px-2.5 font-mono text-xs ${browserExercise ? 'min-h-9 rounded-md border' : 'rounded-t-md border border-b-0 py-1.5'} ${
                    active ? `border-lynq-border text-lynq-fg ${browserExercise ? 'bg-lynq-surface-muted' : 'bg-lynq-background'}` : 'border-transparent text-lynq-muted hover:text-lynq-fg'
                  }`}
                >
                  {!browserExercise && <span aria-hidden className={id === 'topology' ? 'text-lynq-primary' : 'text-kind-form'}>{id === 'topology' ? '◇' : '{}'}</span>}
                  {id === 'data' ? ui('Data') : id === 'topology' ? w.topology : browserExercise ? (
                    <><span className="sm:hidden">{ui(id === 'lynqform.yaml' ? 'Form' : 'Hub')}</span><span className="hidden sm:inline">{id}</span></>
                  ) : id}
                  {id !== 'topology' && id !== 'data' && dirty(id) && (
                    <span className="size-1.5 rounded-full bg-lynq-fg" aria-label={w.unsaved} title={w.unsaved} />
                  )}
                </button>
              );
            })}
            {browserExercise && (presets.length > 1 || tableTools) && (
              <button type="button" aria-expanded={configurationOpen} onClick={() => setConfigurationOpen((open) => !open)}
                className="min-h-9 rounded-md border border-lynq-border px-2.5 text-xs font-medium hover:border-lynq-primary sm:ml-auto">
                {ui('Presets & data')} <span aria-hidden>{configurationOpen ? '▴' : '▾'}</span>
              </button>
            )}
          </div>

          {/* tab content */}
          <div data-tour="topology" className="relative flex min-h-0 flex-col bg-lynq-background" {...dropHandlers}>
            <div className={browserExercise ? (configurationOpen ? 'mb-3 rounded-lg border border-lynq-border bg-lynq-surface' : 'hidden') : 'contents'}>
            {(browserExercise || tab === 'topology') && presets.length > 1 && (
              <div data-tour="presets" className="flex flex-wrap items-center gap-1.5 border-b border-lynq-border px-3 py-2">
                <span className="mr-1 text-xs text-lynq-muted">{w.presetsLabel}</span>
                {presets.map((p) => {
                  const on = activePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => applyPreset(p.id)}
                      title={p.kinds.join(' · ')}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                        on ? 'border-kind-form bg-[color-mix(in_srgb,var(--lynq-kind-form)_16%,var(--lynq-surface))] text-lynq-fg' : 'border-lynq-border text-lynq-muted hover:border-kind-form hover:text-lynq-fg'
                      }`}
                    >
                      {(w.presets as Record<string, string>)[p.id] ?? p.id}
                    </button>
                  );
                })}
                {!activePreset && <span className="rounded-full border border-dashed border-lynq-border px-2.5 py-1 text-xs text-lynq-muted">{w.presetCustom}</span>}
              </div>
            )}
            {(browserExercise || tab === 'topology') && tableTools && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-lynq-border px-3 py-2">
                <span className="mr-1 text-xs text-lynq-muted">{w.tableLabel}</span>
                {datasets.map((d) => {
                  const on = activeDataset === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => loadDataset(d)}
                      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                        on ? 'border-kind-row bg-[color-mix(in_srgb,var(--lynq-kind-row)_16%,var(--lynq-surface))] text-lynq-fg' : 'border-lynq-border text-lynq-muted hover:border-kind-row hover:text-lynq-fg'
                      }`}
                    >
                      {datasetName(d.id)}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="rounded-full border border-dashed border-lynq-border px-2.5 py-1 text-xs text-lynq-muted hover:border-kind-row hover:text-lynq-fg"
                >
                  {w.openFile}
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".sql,.txt,.sqlite,.sqlite3,.db"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void openTableFile(f);
                  }}
                />
                <span className="ml-auto flex min-w-0 flex-wrap items-center gap-2 text-xs text-lynq-muted">
                  <span>{w.downloadLabel}</span>
                  <button type="button" onClick={downloadRows} className="font-mono text-lynq-fg hover:text-lynq-primary">
                    rows.sql ↓
                  </button>
                  <button type="button" onClick={() => download('lynqhub.yaml', view.applied['lynqhub.yaml'])} className="font-mono text-lynq-fg hover:text-lynq-primary">
                    lynqhub.yaml ↓
                  </button>
                  <Link href="/docs/quickstart#start-a-database-with-three-customers" className="text-lynq-primary hover:underline">
                    {w.onYourCluster}
                  </Link>
                </span>
              </div>
            )}
            {browserExercise && <CaseControls ready={!!sim.table} epoch={view.resetId} issueSummary={caseIssue} inspectIssues={focusRenderDiagnostic}
              currentEpoch={() => sim.getSnapshot().resetId} save={session.exportCase}
              restore={(snapshot) => {
                const result = session.restoreCase(snapshot);
                setBuffers({});
                setTab(homeTab);
                return result;
              }} />}
            </div>
            {browserExercise && (
              <div>
                <CustomerWorkbench key={view.resetId} openConfig={openFile} catalog={catalog} inspect={inspectTable} loaded={!!sim.table}
                  mappedTable={view.mapping.table} identityColumn={view.mapping.uid} imageColumn={view.mapping.extra.image}
                  sampleContext={tab === 'data' && sampleContext} sampleMessages={messages.sample} canStartSample={canStartSample}
                  formName={formName} hubName={hubName} syncing={syncing} renderActivities={view.renderActivities} configurationId={view.configurationId} environmentId={view.environmentId} reconciled={view.reconciled} hubError={view.hubError}
                  supported={live.supported} starting={live.starting} observed={live.observed}
                  workloads={customerRows} nodes={live.nodes ?? []} configurationLimit={live.configurationLimit} mutate={editGrid} onOpened={onAppOpened}
                  open={(name, receipt) => live.cluster?.open(name, receipt) ?? Promise.reject(new Error('The browser cluster is unavailable.'))}
                />
              </div>
            )}
            <div id={browserExercise ? 'playground-inspector' : undefined} tabIndex={browserExercise && tab !== 'data' ? -1 : undefined}
              role={browserExercise && tab !== 'data' ? 'region' : undefined} aria-label={browserExercise && tab !== 'data' ? ui('Workspace details') : undefined}
              className={`relative min-h-0 flex-1 ${browserExercise && tab !== 'data' ? 'mt-3 h-[360px] overflow-hidden rounded-xl border border-lynq-border' : ''}`}>
            {tab === 'data' ? null : tab === 'topology' ? (
              <Topology
                mapping={view.mapping}
                rows={view.rows}
                nodes={shownNodes}
                leaving={leavingNames}
                fresh={fresh}
                syncing={syncing !== 'idle'}
                hubName={hubName}
                formName={formName}
                formHubId={formHubId}
                tables={view.tables}
                fitPane={browserExercise}
                runtime={live.supported ? Object.fromEntries(customerRows.map((row) => [row.name, !row.active ? 'removing' :
                  row.renderOnly ? 'render-only' : live.observed.unavailable ? 'unavailable' : row.status?.phase ?? 'pending',
                ])) : undefined}
                onSelectTable={(name) => void typeInto(`SELECT * FROM ${name};`)}
                messages={messages.topology}
                onToggleRow={(id, on) =>
                  void typeInto(`UPDATE ${view.mapping.table} SET ${view.mapping.activate} = ${on ? 'TRUE' : 'FALSE'} WHERE ${view.mapping.uid} = '${id}';`)
                }
              />
            ) : (
              <div
                className="flex h-full min-h-0 flex-col"
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                    e.preventDefault();
                    save(tab);
                  }
                }}
              >
                <div className="flex items-center justify-between gap-2 border-b border-lynq-border px-3 py-1.5 text-xs text-lynq-muted">
                  <span>{w.applyHint}</span>
                  <button
                    type="button"
                    disabled={!dirty(tab)}
                    onClick={() => save(tab)}
                    className="rounded-full bg-lynq-primary px-3 py-1 font-medium text-[var(--lynq-primary-foreground)] disabled:opacity-40"
                  >
                    {w.save} <kbd className="font-mono">⌘S</kbd>
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  <YamlEditor label={tab} value={text(tab)} onChange={(v) => setBuffers((b) => ({ ...b, [tab]: v }))} />
                </div>
              </div>
            )}
            </div>
            {dragging && (
              <div
                aria-live="polite"
                className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-lynq-primary bg-[color-mix(in_srgb,var(--lynq-primary)_10%,var(--lynq-surface))]/95 p-6"
              >
                <div className="max-w-md space-y-3 text-sm">
                  <p className="text-center text-base font-semibold text-lynq-primary">⇣ {w.dropTitle}</p>
                  <p className="flex gap-2">
                    <span className="shrink-0 self-start rounded bg-kind-form/15 px-1.5 font-mono text-xs text-kind-form">.yaml</span>
                    <span>{(tab === 'topology' || tab === 'data') ? w.dropYamlAuto : fmt(w.dropYaml, { file: tab })}</span>
                  </p>
                  {tableTools && (
                    <p className="flex gap-2">
                      <span className="shrink-0 self-start rounded bg-kind-row/15 px-1.5 font-mono text-xs text-kind-row">.sql</span>
                      <span>{w.dropTable}</span>
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* terminal panel */}
          <div id="playground-terminal" className={`flex items-center justify-between border-t border-lynq-border bg-lynq-surface-muted px-3 py-1 ${browserExercise ? "mt-4 scroll-mt-20 rounded-t-xl border-x py-2" : ""}`}>
            <span className="font-mono text-[11px] uppercase tracking-widest text-lynq-muted">{w.terminal}</span>
            <span className={`font-mono text-[11px] transition-opacity ${syncing === 'idle' ? 'opacity-0' : 'text-kind-hub'}`} aria-live="polite">
              <span className="mr-1 inline-block animate-spin">↻</span>
              {syncing === 'engine' ? messages.repl.loadingEngine : messages.repl.hubSync}
            </span>
          </div>
          <div data-tour="terminal" className={`lynq-term flex min-h-0 flex-col font-mono text-[12px] leading-relaxed ${browserExercise ? "h-[230px] overflow-hidden rounded-b-xl border border-lynq-border md:h-[255px]" : ""}`} onClick={() => inputRef.current?.focus()}>
            <TerminalView session={session} />
          </div>
        </main>
      </div>

      <p className={`px-3 py-1.5 text-[11px] text-lynq-muted ${browserExercise ? "mt-2" : "border-t border-lynq-border"}`}>{fmt(props.rowsSql ? messages.repl.playgroundFooter : messages.repl.simulated, { interval: props.syncInterval })}</p>

      {browserExercise && (loadError || queued || syncing === 'engine') && (
        <div role={loadError ? 'alert' : undefined} data-load-status=""
          className="sticky bottom-3 z-30 mx-auto mt-2 flex max-w-full items-center gap-3 rounded-lg border border-lynq-border bg-lynq-surface px-3 py-2 text-xs shadow-lg">
          {loadError ? <>
            <span className="min-w-0 break-words text-status-failed">{loadError}</span>
            <button type="button" onClick={session.retry} className="min-h-9 shrink-0 rounded-md border border-lynq-border px-3 font-medium hover:border-lynq-primary focus-visible:outline-2 focus-visible:outline-lynq-primary">{ui('Retry')}</button>
          </> : <span aria-hidden={!queued} role={queued ? 'status' : undefined} className="text-kind-hub">
            <span aria-hidden className="mr-1 inline-block animate-spin">↻</span>{queued ? ui('Opening SQLite…') : r.loadingEngine}
          </span>}
        </div>
      )}

      <Tour
        steps={steps}
        open={tourOpen}
        onClose={closeTour}
        labels={{ next: t.next, back: t.back, done: t.done, skip: t.skip, of: t.of }}
        lead={
          firstTour && suggested
            ? (go) => (
                // The visitor's language first: that page's tour starts on its own, since this one
                // is not marked as seen.
                <div lang={localeInfo[suggested].tag}>
                  <p className="font-mono text-[11px] text-lynq-muted">{localeInfo[suggested].name}</p>
                  <h2 id="tour-title" className="mt-1 text-base font-semibold">
                    {OFFER[suggested]}
                  </h2>
                  <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                    <button type="button" onClick={go} lang={localeInfo[locale].tag} className="rounded-full border border-lynq-border px-3 py-1 text-sm hover:border-lynq-primary">
                      {t.continueIn}
                    </button>
                    <Link
                      href={`${localePath(suggested, '/playground')}${typeof location === 'undefined' ? '' : location.search}`}
                      autoFocus
                      className="rounded-full bg-lynq-primary px-3.5 py-1 text-sm font-medium text-[var(--lynq-primary-foreground)]"
                    >
                      {localeInfo[suggested].name} →
                    </Link>
                  </div>
                </div>
              )
            : undefined
        }
      />
    </div>
  );
}
