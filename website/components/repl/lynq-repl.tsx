'use client';

import dynamic from 'next/dynamic';
import { useImperativeHandle, type Ref } from 'react';
import { fmt } from '@/lib/i18n/config';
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
 * The landing hero's session: a terminal window (useLynqSession holds the logic; the Playground lays
 * the same session out as a workspace). The picture above it shows the cluster.
 */
export function LynqRepl({ tryHref, ref, ...props }: LynqReplProps) {
  const session = useLynqSession(props);
  const { m, full, schema, sim, view, mode, syncing, setHovered, editing, setEditing, inputRef, typeInto, takeOver, saveEdit } =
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

  const height = full ? 'h-[min(640px,70vh)]' : 'h-[240px] sm:h-[264px]';
  // While the hero plays, the screen shows only the latest output, fading at the top, like a
  // terminal that keeps scrolling; a visitor who takes over gets a scrollable history.
  const autoScreen = !full && mode === 'auto';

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

      <div className="lynq-term relative">
        <span aria-live={mode === 'live' ? 'polite' : 'off'} className="absolute top-2 right-4 z-10 rounded bg-lynq-surface px-1.5 font-mono text-[11px] text-kind-hub">
          {syncing !== 'idle' && <><span aria-hidden className="mr-1 inline-block animate-spin motion-reduce:animate-none">↻</span>{syncing === 'engine' ? m.loadingEngine : m.hubSync}</>}
        </span>
        <div
          className={`flex ${height} min-w-0 flex-col font-mono text-[12px] leading-relaxed`}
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
