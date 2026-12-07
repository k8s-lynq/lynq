'use client';

import dynamic from 'next/dynamic';
import { useImperativeHandle, type Ref } from 'react';
import { fmt } from '@/lib/i18n/config';
import type { RenderedNode } from '@/lib/lynq-engine';
import type { FileName } from '@/lib/sim/customers';
import { TerminalView } from './terminal-view';
import { useLynqSession, type SessionProps } from './use-session';

export type { ReplActivity, ReplHandle } from './use-session';

const YamlEditor = dynamic(() => import('./yaml-editor'), {
  ssr: false,
  loading: () => <div className="p-4 font-mono text-xs text-lynq-muted">Loading editor…</div>,
});

export interface LynqReplProps extends SessionProps {
  tryHref?: string;
  ref?: Ref<import('./use-session').ReplHandle>;
}

/**
 * The landing hero's session: a terminal and a cluster pane in one window (useLynqSession holds
 * the logic; the Playground lays the same session out as a workspace).
 */
export function LynqRepl({ tryHref, ref, ...props }: LynqReplProps) {
  const session = useLynqSession(props);
  const { m, full, schema, sim, view, mode, syncing, fresh, leaving, setHovered, editing, setEditing, inputRef, typeInto, takeOver, saveEdit } =
    session;
  const { syncInterval } = props;

  useImperativeHandle(
    ref,
    () => ({
      type: async (cmd: string) => {
        if (editing) return;
        await typeInto(cmd);
        inputRef.current?.focus();
      },
      edit: (file: FileName) => setEditing({ file, text: sim.file(file) }),
      change: (file: FileName, change: (text: string) => string) => setEditing({ file, text: change(sim.file(file)) }),
    }),
    [typeInto, editing, sim, setEditing, inputRef],
  );

  const height = full ? 'h-[min(640px,70vh)]' : 'h-[300px] sm:h-[336px]';
  // While the hero plays, the screen shows only the latest output, fading at the top, like a
  // terminal that keeps scrolling; a visitor who takes over gets a scrollable history.
  const autoScreen = !full && mode === 'auto';
  const shown = [...view.nodes, ...leaving.filter((l) => !view.nodes.some((n) => n.name === l.name))].sort((a, b) => a.name.localeCompare(b.name));
  const isLeaving = (name: string) => leaving.some((l) => l.name === name) && !view.nodes.some((n) => n.name === name);

  return (
    <div
      className="overflow-hidden rounded-xl border border-lynq-border bg-lynq-surface shadow-[0_30px_80px_-20px_rgb(0_0_0/0.45)]"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* window chrome: follows the site theme; the screen below is always dark */}
      <div className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-lynq-border px-4 py-2.5 ${full ? '' : 'max-[375px]:grid-cols-[minmax(0,1fr)_auto]'}`}>
        <span aria-hidden className={`flex gap-1.5 ${full ? '' : 'max-[375px]:hidden'}`}>
          <span className="size-3 rounded-full bg-[#ff5f57]" />
          <span className="size-3 rounded-full bg-[#febc2e]" />
          <span className="size-3 rounded-full bg-[#28c840]" />
        </span>
        <span className={`text-center font-mono text-xs text-lynq-muted ${full ? 'truncate' : 'min-w-0 text-balance'}`}>
          {{ mysql: 'MySQL', postgresql: 'PostgreSQL', sqlite: 'SQLite' }[props.datasource ?? 'mysql']} <span className="text-kind-row">{schema.table}</span> ⇄ <span className="text-lynq-primary">kubectl</span>
          {view.customized && <span className="ml-2 text-kind-form">· {m.yourForm}</span>}
        </span>
        {mode === 'auto' ? (
          <button type="button" onClick={takeOver} className="rounded-full border border-lynq-border px-2.5 py-0.5 text-xs font-medium hover:border-lynq-primary">
            {m.tryIt}
          </button>
        ) : (
          <span className="text-xs text-lynq-muted">{full ? m.typeHelp : m.yourSession}</span>
        )}
      </div>

      <div className={`lynq-term grid ${full ? 'md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]' : 'md:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]'}`}>
        {/* terminal */}
        <div
          className={`flex ${height} min-w-0 flex-col border-lynq-border font-mono text-[12px] leading-relaxed ${full ? 'md:border-r' : 'sm:border-r'}`}
          onClick={mode === 'auto' ? takeOver : () => inputRef.current?.focus()}
          onKeyDown={(e) => {
            if (mode === 'auto' && e.key.length === 1) takeOver();
          }}
        >
          {editing ? (
            <div
              className="flex min-h-0 flex-1 flex-col"
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                  e.preventDefault();
                  saveEdit();
                } else if (e.key === 'Escape') setEditing(null);
              }}
            >
              <div className="flex items-center justify-between border-b border-lynq-border px-4 py-1.5 font-sans text-xs">
                <span className="font-mono">{fmt(m.editing, { file: editing.file })}</span>
                <span className="flex gap-2">
                  <button type="button" onClick={() => setEditing(null)} className="rounded-full px-2.5 py-1 text-lynq-muted hover:text-lynq-fg">
                    {m.cancel} <kbd className="font-mono">Esc</kbd>
                  </button>
                  <button type="button" onClick={saveEdit} className="rounded-full bg-lynq-primary px-3 py-1 font-medium text-[var(--lynq-primary-foreground)]">
                    {m.save} <kbd className="font-mono">⌘S</kbd>
                  </button>
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <YamlEditor label={`Edit ${editing.file}`} value={editing.text} onChange={(text) => setEditing((e) => (e ? { ...e, text } : e))} />
              </div>
            </div>
          ) : (
            <TerminalView session={session} autoScreen={autoScreen} />
          )}
        </div>

        {/* cluster */}
        <div
          className={`${full ? height : 'max-h-[260px] md:h-[336px] md:max-h-none'} min-w-0 overflow-y-auto border-t border-lynq-border bg-[color-mix(in_srgb,var(--lynq-surface-muted)_45%,transparent)] p-4 md:border-t-0`}
          aria-label={m.clusterLabel}
        >
          <div className={`relative mb-3 flex items-center justify-between ${full ? '' : 'flex-wrap gap-x-2'}`}>
            <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-lynq-muted">
              cluster <span className="text-lynq-fg">· {view.nodes.length} LynqNode{view.nodes.length === 1 ? '' : 's'}</span>
            </span>
            <span className={`font-mono text-[11px] transition-opacity duration-300 ${syncing === 'idle' ? (full ? 'opacity-0' : 'absolute opacity-0') : 'text-kind-hub opacity-100'}`} aria-live="polite">
              <span className="mr-1 inline-block animate-spin">↻</span>
              {syncing === 'engine' ? m.loadingEngine : m.hubSync}
            </span>
          </div>
          {view.hubError && <p className="mb-2 rounded-md border border-status-failed px-2 py-1 font-mono text-[11px] text-status-failed">{fmt(m.syncFailedShort, { error: view.hubError })}</p>}
          <ul className="flex flex-col gap-2">
            {shown.map((node) => {
              const ok = !node.error && node.objects.every((o) => !o.error && !o.skippedFor);
              const ready = node.objects.filter((o) => !o.error && !o.skippedFor).length;
              const out = isLeaving(node.name);
              return (
                <li key={node.name} className={out ? 'node-leave' : fresh.has(node.name) ? 'hero-pop' : ''}>
                  <div
                    className={`rounded-lg border px-3 ${full ? 'py-2' : 'py-1.5'} transition-colors ${
                      out ? 'border-dashed border-lynq-border' : ok ? 'border-[color-mix(in_srgb,var(--lynq-primary)_45%,transparent)] bg-[color-mix(in_srgb,var(--lynq-primary)_8%,transparent)]' : 'border-status-failed bg-[color-mix(in_srgb,var(--lynq-status-failed)_8%,transparent)]'
                    }`}
                  >
                    <span className={`flex items-center justify-between gap-2 ${full ? '' : 'flex-wrap'}`}>
                      <span className="flex items-center gap-2 font-mono text-[13px] font-semibold">
                        <span
                          aria-hidden
                          className={`size-2 rounded-full ${out ? 'bg-lynq-muted' : ok ? 'bg-status-ready shadow-[0_0_8px_var(--lynq-status-ready)]' : 'bg-status-failed'}`}
                        />
                        {node.name}
                      </span>
                      {full ? (
                        <span className={`font-mono text-[11px] ${ok ? 'text-lynq-muted' : 'text-status-failed'}`}>
                          {out ? 'deleting' : ok ? `${ready}/${node.objects.length} Ready` : m.degraded}
                        </span>
                      ) : (
                        !node.error && <Chips objects={node.objects} />
                      )}
                    </span>
                    {!full ? null : node.error ? (
                      <span className="mt-1 block font-mono text-[11px] text-status-failed">{node.error}</span>
                    ) : (
                      <span className="mt-2 flex">
                        <Chips objects={node.objects} />
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
            {shown.length === 0 && <li className="text-xs text-lynq-muted">{m.noActive}</li>}
          </ul>
          <p className="mt-3 text-[11px] text-lynq-muted">{fmt(m.rowsWithout, { n: view.inactive })}</p>
        </div>
      </div>

      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-lynq-border px-4 py-2.5 text-xs text-lynq-muted">
        <span>{fmt(m.simulated, { interval: syncInterval })}</span>
        {tryHref && (
          <a href={tryHref} className="font-medium text-lynq-primary hover:underline">
            {m.runForReal}
          </a>
        )}
      </p>
    </div>
  );
}

/** A node's resources as small kind chips: failed in red, skipped dashed. */
function Chips({ objects }: { objects: RenderedNode['objects'] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {objects.map((o) => (
        <span
          key={o.id}
          title={o.error ?? (o.skippedFor ? `skipped: ${o.skippedFor} failed` : o.name)}
          className={`rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] ${
            o.error
              ? 'border-status-failed text-status-failed'
              : o.skippedFor
                ? 'border-dashed border-status-skipped text-lynq-muted'
                : 'border-[color-mix(in_srgb,var(--lynq-primary)_35%,transparent)] text-lynq-primary'
          }`}
        >
          {o.kind}
        </span>
      ))}
    </span>
  );
}
