'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { parse } from 'yaml';
import { OFFER, useSuggestedLocale } from '@/components/i18n/locale-suggest';
import { defaultLocale, fmt, localeInfo, localePath, type Locale } from '@/lib/i18n/config';
import type { PlaygroundMessages } from '@/lib/i18n/playground/en';
import type { FileName } from '@/lib/sim/customers';
import { TerminalView } from './terminal-view';
import { Topology } from './topology';
import { Tour, type TourStep } from './tour';
import { useLynqSession, type FormPreset, type ReplHandle, type SessionProps } from './use-session';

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
type Tab = 'topology' | FileName;

/**
 * The preset a link asks for: /playground?preset=gitops opens the Playground with that LynqForm
 * applied. The ids are the files in examples/customer-web/forms, plus `web` (the example's own form).
 */
export function linkedPreset(presets: { id: string }[]): string | null {
  if (typeof location === 'undefined') return null;
  const id = new URLSearchParams(location.search).get('preset');
  return id && presets.some((p) => p.id === id) ? id : null;
}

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
  ref?: Ref<ReplHandle>;
}

/**
 * The Playground as an editor: a guide in the sidebar, the cluster's topology and the manifests as
 * tabs, and the terminal as the bottom panel. A first visit gets a tour; the Tour button replays it.
 */
export function Workspace({ messages, title, guide, actions, presets = [], locale = defaultLocale, onLinkedPreset, ref, ...props }: WorkspaceProps) {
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
  const { sim, view, syncing, fresh, leaving, typeInto, run, inputRef, saveFile, schema } = session;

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

  // The applied LynqForm's name and which preset it is, if any.
  const appliedForm = view.applied['lynqform.yaml'];
  const formName = useMemo(() => {
    try {
      return (parse(appliedForm) as { metadata?: { name?: string } })?.metadata?.name ?? schema.formName;
    } catch {
      return schema.formName;
    }
  }, [appliedForm, schema.formName]);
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
          {schema.table} → LynqHub/{schema.hubName} → LynqForm/{formName}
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
            <div className="relative min-h-0 flex-1">
            {tab === 'topology' ? (
              <Topology
                schema={schema}
                rows={view.rows}
                nodes={shownNodes}
                leaving={leavingNames}
                fresh={fresh}
                syncing={syncing !== 'idle'}
                hubName={schema.hubName}
                formName={formName}
                messages={messages.topology}
                onToggleRow={(id, on) => void typeInto(`UPDATE ${schema.table} SET ${schema.activeColumn} = ${on ? 'TRUE' : 'FALSE'} WHERE id = '${id}';`)}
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
