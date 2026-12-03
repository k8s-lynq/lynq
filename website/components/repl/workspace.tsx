'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useImperativeHandle, useRef, useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { parse } from 'yaml';
import { OFFER, useSuggestedLocale } from '@/components/i18n/locale-suggest';
import { defaultLocale, fmt, localeInfo, localePath, type Locale } from '@/lib/i18n/config';
import type { PlaygroundMessages } from '@/lib/i18n/playground/en';
import type { FileName } from '@/lib/sim/customers';
import { TerminalView } from './terminal-view';
import { Topology } from './topology';
import { Tour, type TourStep } from './tour';
import { linkedPreset, useLynqSession, type Dataset, type FormPreset, type ReplHandle, type SessionProps } from './use-session';

const YamlEditor = dynamic(() => import('./yaml-editor'), {
  ssr: false,
  loading: () => <div className="p-4 font-mono text-xs text-lynq-muted">…</div>,
});

// The tour's first picture: loaded with the tour, not with the page.
const TourVisual = dynamic(() => import('./tour-visual'), {
  ssr: false,
  loading: () => <div className="aspect-video w-full" />,
});

const FILES: FileName[] = ['lynqform.yaml', 'lynqhub.yaml'];
const TOUR_KEY = 'lynq-playground-tour-v1';
/** The tables a dataset's rows.sql creates. */
const datasetTables = (sql: string) => [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?[`"]?(\w+)/gi)].map((m) => m[1]);
type Tab = 'topology' | FileName;


export interface WorkspaceProps extends Omit<SessionProps, 'variant' | 'messages' | 'onEdit'> {
  messages: Pick<PlaygroundMessages, 'repl' | 'workspace' | 'topology' | 'tour'>;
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
  /** Tables to load into the Playground's SQLite (examples/datasets), with the LynqHub for each. */
  datasets?: Dataset[];
  ref?: Ref<ReplHandle>;
}

/**
 * The Playground as an editor: a guide in the sidebar, the cluster's topology and the manifests as
 * tabs, and the terminal as the bottom panel. A first visit gets a tour; the Tour button replays it.
 */
export function Workspace({ messages, title, guide, actions, presets = [], datasets = [], locale = defaultLocale, onLinkedPreset, ref, ...props }: WorkspaceProps) {
  const [tab, setTab] = useState<Tab>('topology');
  // Unsaved editor buffers, per file. A file without one shows its saved draft.
  const [buffers, setBuffers] = useState<Partial<Record<FileName, string>>>({});
  const [guideOpen, setGuideOpen] = useState(true);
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
    setTab('topology');
  };
  const session = useLynqSession({ ...props, presets, variant: 'full', messages: messages.repl, onEdit: (file) => openFile(file), beforeCommand });
  const { sim, view, syncing, fresh, leaving, typeInto, run, inputRef, saveFile, push, scheduleSync } = session;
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
    setTab('topology');
    void typeInto('kubectl apply -f lynqhub.yaml');
  }
  async function openTableFile(file: File) {
    const sql = /\.(sql|txt)$/i.test(file.name);
    const ok = loadTable(sql ? await file.text() : new Uint8Array(await file.arrayBuffer()), file.name);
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
      const text = await file.text();
      let target: FileName | null = tab === 'topology' ? null : tab;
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
    if (linkedPreset(presets)) return;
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
  }, [presets]);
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
   * Puts a preset in lynqform.yaml and applies it, visibly, through the terminal: typed out when the
   * visitor picks one, run at once when a link asked for it.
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
    setTab('topology');
    if (now) run('kubectl apply -f lynqform.yaml');
    else void typeInto('kubectl apply -f lynqform.yaml');
  }

  // The address follows the applied preset, so the page can be shared as it is. The example's own
  // form, or a form the visitor changed, has no preset in the address.
  useEffect(() => {
    if (!presets.length) return;
    const url = new URL(location.href);
    const want = activePreset && activePreset !== 'web' ? activePreset : null;
    if (url.searchParams.get('preset') === want) return;
    if (want) url.searchParams.set('preset', want);
    else url.searchParams.delete('preset');
    history.replaceState(history.state, '', url);
  }, [activePreset, presets]);

  const leavingNames = new Set(leaving.map((n) => n.name));
  const shownNodes = [...view.nodes, ...leaving.filter((l) => !view.nodes.some((n) => n.name === l.name))].sort((a, b) => a.name.localeCompare(b.name));

  const t = messages.tour;
  const steps: TourStep[] = [
    { title: t.welcome.title, body: t.welcome.body, media: <TourVisual /> },
    { target: 'guide', title: t.guide.title, body: t.guide.body },
    { target: 'topology', title: t.topology.title, body: t.topology.body },
    { target: 'tabs', title: t.tabs.title, body: t.tabs.body },
    { target: 'terminal', title: t.terminal.title, body: t.terminal.body },
    { target: 'replay', title: t.replay.title, body: t.replay.body },
  ];

  return (
    <div className="flex flex-col border-y border-lynq-border bg-lynq-background lg:h-[calc(100dvh-3.5rem)]">
      {/* top bar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-lynq-border px-3 py-2">
        <button
          type="button"
          onClick={() => setGuideOpen((o) => !o)}
          className="hidden rounded-md px-2 py-1 text-xs text-lynq-muted hover:bg-lynq-surface-muted hover:text-lynq-fg lg:inline"
          aria-pressed={guideOpen}
        >
          {guideOpen ? `⟨ ${w.hideGuide}` : `${w.showGuide} ⟩`}
        </button>
        <h1 className="text-sm font-semibold">{title}</h1>
        <span className="font-mono text-[11px] text-lynq-muted">
          {view.mapping.table} → LynqHub/{hubName} → LynqForm/{formName}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <button
            type="button"
            data-tour="replay"
            onClick={() => setTourOpen(true)}
            className="rounded-full border border-lynq-border px-3 py-1 text-xs font-medium hover:border-lynq-primary"
          >
            ? {w.tour}
          </button>
          <button
            type="button"
            onClick={() => {
              setBuffers({});
              void session.run('reset');
            }}
            className="rounded-full px-3 py-1 text-xs text-lynq-muted hover:text-lynq-fg"
          >
            {w.reset}
          </button>
          {actions}
        </span>
      </div>

      <div className={`grid min-h-0 flex-1 ${guideOpen ? 'lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]' : ''}`}>
        {guideOpen && (
          <aside data-tour="guide" aria-label={w.guide} className="min-h-0 overflow-y-auto border-b border-lynq-border bg-lynq-surface lg:border-r lg:border-b-0">
            {guide}
          </aside>
        )}

        <main className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(420px,1fr)_auto_minmax(260px,38%)] lg:grid-rows-[auto_minmax(0,1fr)_auto_minmax(200px,38%)]">
          {/* editor tabs */}
          <div data-tour="tabs" role="tablist" aria-label={w.topology} className="flex items-end gap-px overflow-x-auto border-b border-lynq-border bg-lynq-surface-muted px-2 pt-2">
            {(['topology', ...FILES] as Tab[]).map((id) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-t-md border border-b-0 px-3 py-1.5 font-mono text-xs ${
                    active ? 'border-lynq-border bg-lynq-background text-lynq-fg' : 'border-transparent text-lynq-muted hover:text-lynq-fg'
                  }`}
                >
                  <span aria-hidden className={id === 'topology' ? 'text-lynq-primary' : 'text-kind-form'}>
                    {id === 'topology' ? '◇' : '{}'}
                  </span>
                  {id === 'topology' ? w.topology : id}
                  {id !== 'topology' && dirty(id) && (
                    <span className="size-1.5 rounded-full bg-lynq-fg" aria-label={w.unsaved} title={w.unsaved} />
                  )}
                </button>
              );
            })}
          </div>

          {/* tab content */}
          <div data-tour="topology" className="relative flex min-h-0 flex-col bg-lynq-background">
            {tab === 'topology' && presets.length > 1 && (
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
            {tab === 'topology' && tableTools && (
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
                <span className="ml-auto flex items-center gap-2 text-xs text-lynq-muted">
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
            <div className="relative min-h-0 flex-1" {...dropHandlers}>
            {tab === 'topology' ? (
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
            {dragging && (
              <div
                aria-live="polite"
                className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-lynq-primary bg-[color-mix(in_srgb,var(--lynq-primary)_10%,var(--lynq-surface))]/95 p-6"
              >
                <div className="max-w-md space-y-3 text-sm">
                  <p className="text-center text-base font-semibold text-lynq-primary">⇣ {w.dropTitle}</p>
                  <p className="flex gap-2">
                    <span className="shrink-0 self-start rounded bg-kind-form/15 px-1.5 font-mono text-xs text-kind-form">.yaml</span>
                    <span>{tab === 'topology' ? w.dropYamlAuto : fmt(w.dropYaml, { file: tab })}</span>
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
          </div>

          {/* terminal panel */}
          <div className="flex items-center justify-between border-t border-lynq-border bg-lynq-surface-muted px-3 py-1">
            <span className="font-mono text-[11px] uppercase tracking-widest text-lynq-muted">{w.terminal}</span>
            <span className={`font-mono text-[11px] transition-opacity ${syncing === 'idle' ? 'opacity-0' : 'text-kind-hub'}`} aria-live="polite">
              <span className="mr-1 inline-block animate-spin">↻</span>
              {syncing === 'engine' ? messages.repl.loadingEngine : messages.repl.hubSync}
            </span>
          </div>
          <div data-tour="terminal" className="lynq-term flex min-h-0 flex-col font-mono text-[12px] leading-relaxed" onClick={() => inputRef.current?.focus()}>
            <TerminalView session={session} />
          </div>
        </main>
      </div>

      <p className="border-t border-lynq-border px-3 py-1.5 text-[11px] text-lynq-muted">{fmt(props.rowsSql ? messages.repl.playgroundFooter : messages.repl.simulated, { interval: props.syncInterval })}</p>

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
