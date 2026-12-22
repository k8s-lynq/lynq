'use client';

import { localizedRenderCause, useWorkbenchText } from './workbench-i18n';
import { ArrowRight, Database } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RenderedNode } from '@/lib/lynq-engine';
import { CUSTOMER_NAMESPACE, type ClusterActivity } from '@/lib/sim/customer-workloads';

export function Layer({ title, detail, className = '', children }: { title: string; detail?: string; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={`min-w-0 overflow-hidden rounded-lg border border-lynq-border bg-lynq-surface-muted/35 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-1 px-2.5 py-2">
        <h3 className="text-[11px] font-semibold tracking-wide text-lynq-fg">{title}</h3>
        {detail && <span className="text-[10px] text-lynq-muted">{detail}</span>}
      </div>
      {children}
    </section>
  );
}

export function DesiredLayer({ hub, form, table, dataSource = 'SQLite', syncing, reconciled, error, degraded, selected, onSelect }: {
  hub?: string; form?: string; table?: string; dataSource?: string; syncing?: string; reconciled?: boolean; error?: string; degraded?: number; selected?: boolean; onSelect: () => void;
}) {
  const ui = useWorkbenchText();
  const state = error ? 'Sync failed' : syncing === 'engine' ? 'Loading engine…' : syncing === 'sync' || !reconciled ? 'Syncing…' : degraded ? 'Rendered with issues' : 'Rendered';
  return (
    <Layer title={ui('Desired state & control')}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 px-2.5 pb-2.5">
        <div className="space-y-0.5 rounded border border-kind-form/35 bg-kind-form/5 px-2 py-1.5">
          <p className="break-all font-mono text-[11px] font-semibold">{hub ? `LynqHub/${hub}` : 'LynqHub'}</p>
          <p className="break-all font-mono text-[11px] font-semibold">{form ? `LynqForm/${form}` : 'LynqForm'}</p>
          {table && <p className="truncate text-[10px] text-lynq-muted" title={table}>{dataSource} · {table}</p>}
        </div>
        <ArrowRight size={13} aria-label={ui('Inputs to the browser renderer')} className="text-kind-form" />
        <button type="button" data-topology-anchor="render:lynq" aria-pressed={!!selected} onClick={onSelect}
          onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) onSelect(); }}
          className={`relative z-[3] rounded border border-kind-form/40 bg-lynq-surface px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-kind-form ${selected ? 'ring-1 ring-kind-form' : ''}`}>
          <p className="text-[11px] font-semibold">Lynq WASM</p>
          <p className="text-[10px] text-lynq-muted">{ui('Browser render & sync')}</p>
          <p role="status" className={`text-[10px] ${error || degraded ? 'text-status-failed' : 'text-kind-form'}`}>{ui(state)}</p>
        </button>
      </div>
    </Layer>
  );
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function StorageLayer({ nodes, highlighted, onSelect, scene }: { nodes: RenderedNode[]; highlighted?: string; onSelect: (name: string) => void; scene?: boolean }) {
  const ui = useWorkbenchText();
  const entries = nodes.flatMap((node) => node.objects.flatMap(({ kind, name, namespace, manifest, error, skippedFor }) => {
    if (error || skippedFor || !manifest) return [];
    const spec = object(manifest.spec);
    const templates: unknown[] = Array.isArray(spec.volumeClaimTemplates) ? spec.volumeClaimTemplates : [];
    const references = templates.flatMap((template) => {
      const claim = object(template);
      const claimName = object(claim.metadata).name;
      const requested = object(object(object(claim.spec).resources).requests).storage;
      return typeof claimName === 'string' ? [{
        key: `${namespace}/${name}/${claimName}`, type: 'Claim template', name: claimName, source: `${kind}/${name}`, owner: node.name,
        size: typeof requested === 'string' ? ui('Requests {size}', { size: requested }) : undefined,
      }] : [];
    });
    if (kind === 'PersistentVolumeClaim' || kind === 'PersistentVolume') {
      const requested = kind === 'PersistentVolume' ? object(spec.capacity).storage : object(object(spec.resources).requests).storage;
      references.push({
        key: `${kind}/${namespace}/${name}`, type: kind === 'PersistentVolume' ? 'PV manifest' : 'PVC manifest', name, source: namespace, owner: node.name,
        size: typeof requested === 'string' ? ui(kind === 'PersistentVolumeClaim' ? 'Requests {size}' : 'Spec capacity {size}', { size: requested }) : undefined,
      });
    }
    return references;
  }));
  if (!entries.length) return null;
  return (
    <div className="mt-3" data-topology-obstacle={scene ? 'storage' : undefined} data-scene-key={scene ? 'storage' : undefined} data-scene-reflow={scene ? 'fade' : undefined}>
    <Layer title={ui('Storage')} detail={ui('Rendered only')}>
      <ul className="grid max-h-44 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-1.5 overflow-y-auto px-2.5 pb-2.5">
        {entries.map((entry) => (
          <li key={entry.key}>
            <button type="button" aria-pressed={entry.owner === highlighted} onClick={() => onSelect(entry.owner)}
              onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) onSelect(entry.owner); }}
              className={`h-full w-full rounded border border-dashed border-kind-row/35 bg-kind-row/5 px-2 py-1.5 text-left text-[10px] focus-visible:outline-2 focus-visible:outline-lynq-primary ${entry.owner === highlighted ? 'ring-1 ring-kind-row' : ''}`}>
              <span className="flex items-center gap-1 text-lynq-muted"><Database size={11} aria-hidden className="text-kind-row" />{ui(entry.type)}</span>
              <span className="block break-all font-mono text-[11px] font-semibold">{entry.name}</span>
              <span className="block break-words text-lynq-muted">{entry.source}</span>
              {entry.size && <span className="block text-lynq-muted">{entry.size}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Layer>
    </div>
  );
}

const localClock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function EventLayer({ events, action, reserve }: { events: ClusterActivity[]; /** Keep the space of three events before they arrive. */ reserve?: boolean; action?: (event: ClusterActivity) => (() => void) | undefined }) {
  const ui = useWorkbenchText();
  const ordered = [...events].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const relevant = ordered.filter((event) => !event.namespace || event.namespace === CUSTOMER_NAMESPACE);
  const other = ordered.filter((event) => event.namespace && event.namespace !== CUSTOMER_NAMESPACE);

  function rows(items: ClusterActivity[]) {
    return (
      <ol className="divide-y divide-lynq-border">
        {items.map((event) => {
          const { key, at, source, reason, object, namespace, message, warning, count } = event;
          const select = action?.(event);
          const label = <>
            <span><span className={warning ? 'font-semibold text-status-failed' : 'font-medium'}>{ui(reason)}</span>
              <span className="ml-1.5 text-[10px] text-lynq-muted">{source}{namespace && ` · ${namespace}`}{count && count > 1 ? ` · ×${count}` : ''}</span>
            </span>
            {(object || message) && <span className="block break-words text-[10px] text-lynq-muted">{[object, message && (event.renderTargets ? localizedRenderCause(ui, message) : message)].filter(Boolean).join(' · ')}</span>}
          </>;
          return (
            <li key={key} data-event-key={key} data-event-source={source} data-event-reason={reason} data-event-object={object} className="flex min-w-0 items-start gap-2 px-2.5 py-1.5 text-[11px]">
              {at !== undefined && Number.isFinite(at) ? <time className="shrink-0 font-mono text-[10px] text-lynq-muted" dateTime={new Date(at).toISOString()}>{localClock.format(at)}</time> :
                <span className="shrink-0 font-mono text-[10px] text-lynq-muted">—</span>}
              <div className="min-w-0">
                {select ? <button type="button" onClick={select} title={ui('Inspect in topology')}
                  className="min-w-0 break-words rounded text-left hover:text-lynq-primary focus-visible:outline-2 focus-visible:outline-lynq-primary">{label}</button> :
                  <span className="min-w-0 break-words">{label}</span>}
                {event.renderTargets && event.renderTargets.length > 1 && (
                  <details className="mt-1 text-lynq-muted">
                    <summary className="cursor-pointer">{ui('Affected resources')}</summary>
                    <ul className="mt-1 space-y-0.5">
                      {event.renderTargets.map((target) => {
                        const inspect = action?.({ ...event, renderTargets: [target] });
                        const label = `${target.namespace}/${target.node}${target.resourceId ? ` · ${target.resourceId}` : ''}`;
                        return <li key={JSON.stringify(target)}>
                          {inspect ? <button type="button" onClick={inspect}
                            className="rounded font-mono text-lynq-primary hover:underline focus-visible:outline-2 focus-visible:outline-lynq-primary">
                            {label}
                          </button> : <span className="font-mono">{label}</span>}
                        </li>;
                      })}
                    </ul>
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <Layer title={ui('Events')} detail={ui('Newest first')} className={reserve ? 'min-h-[198px]' : ''}>
      {relevant.length ? rows(relevant.slice(0, 3)) : <p className="px-2.5 pb-2 text-xs text-lynq-muted">{ui('No recent workload events.')}</p>}
      {(relevant.length > 3 || other.length > 0) && (
        <details className="border-t border-lynq-border">
          <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] text-lynq-muted">{ui('More events')} · {Math.max(0, relevant.length - 3) + other.length}</summary>
          <div className="max-h-52 overflow-y-auto">{rows([...relevant.slice(3), ...other].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)))}</div>
        </details>
      )}
    </Layer>
  );
}
