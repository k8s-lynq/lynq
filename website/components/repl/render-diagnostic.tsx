'use client';

import { AlertCircle, ArrowRight } from 'lucide-react';
import type { RenderedNode } from '@/lib/lynq-engine';
import type { FileName } from '@/lib/sim/customers';
import type { RenderIssue } from '@/lib/sim/render-diagnostics';
import { localizedRenderCause, useWorkbenchText } from './workbench-i18n';

export const RENDER_DIAGNOSTIC_ID = 'playground-render-diagnostic';

export function focusRenderDiagnostic() {
  requestAnimationFrame(() => {
    const panel = document.getElementById(RENDER_DIAGNOSTIC_ID);
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: 'nearest' });
  });
}

export function RenderDiagnostic({ count, node, issue, dependencyIssue, syncError, openConfig, inspectDependency }: {
  count: number;
  node?: RenderedNode;
  issue?: RenderIssue;
  dependencyIssue?: RenderIssue;
  syncError?: string;
  openConfig?: (file: FileName) => void;
  inspectDependency?: () => void;
}) {
  const ui = useWorkbenchText();
  if (!syncError && !issue) return null;
  const item = node?.objects.find(({ id }) => id === issue?.target.resourceId);
  const missing = syncError?.match(/no such (table|column):\s*([^\n]+)/);
  const syncTitle = missing ? ui(missing[1] === 'table' ? 'Missing source table {name}' : 'Missing source column {name}', { name: missing[2] }) : ui('Lynq could not finish the sync');
  const title = syncError ? syncTitle : issue && localizedRenderCause(ui, issue.cause);
  const config = !syncError || /^LynqForm\b/i.test(syncError) ? 'lynqform.yaml' :
    /^(LynqHub\b|failed to query nodes:)/i.test(syncError) ? 'lynqhub.yaml' : undefined;
  const raw = syncError ?? issue?.raw;
  const dependency = node?.objects.find(({ id }) => id === issue?.dependency);
  return (
    <section id={RENDER_DIAGNOSTIC_ID} tabIndex={-1} aria-label={ui('Render diagnostics')}
      className="scroll-mt-20 space-y-1.5 rounded-lg border border-status-failed/35 bg-status-failed/[.045] px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-status-failed">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[color-mix(in_srgb,var(--lynq-status-failed)_72%,var(--lynq-foreground))]">
          <AlertCircle size={14} aria-hidden />
          {syncError ? ui('Sync failed') : ui(count === 1 ? '1 workload needs attention' : '{count} workloads need attention', { count })}
        </h3>
        {openConfig && config && <button type="button" onClick={() => openConfig(config)}
          className="min-h-8 rounded-md border border-lynq-border bg-lynq-surface px-2 text-xs font-medium hover:bg-lynq-accent focus-visible:outline-2 focus-visible:outline-lynq-primary">
          {ui(config === 'lynqhub.yaml' ? 'Edit LynqHub' : 'Edit LynqForm')}
        </button>}
      </div>
      <p role={syncError ? 'alert' : undefined} className="break-words text-sm font-semibold">{title}</p>
      {node && !syncError && (
        <div className="flex flex-wrap gap-x-2 font-mono text-[11px] text-lynq-muted">
          <span className="break-words">LynqNode/{node.name}</span>
          {item && <span className="break-words">{item.kind}/{item.id}</span>}
          {issue?.field && <span className="break-words">{issue.field}</span>}
        </div>
      )}
      {issue?.dependency && !syncError && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-lynq-muted">
          {dependencyIssue && <span className="break-words">{localizedRenderCause(ui, dependencyIssue.cause)}</span>}
          {inspectDependency && <button type="button" onClick={inspectDependency}
            className="inline-flex min-h-8 items-center gap-1 rounded px-1 font-medium text-lynq-primary hover:underline focus-visible:outline-2 focus-visible:outline-lynq-primary">
            {ui('Inspect {name}', { name: `${dependency?.kind ?? 'dependency'}/${issue.dependency}` })}<ArrowRight size={12} aria-hidden />
          </button>}
        </div>
      )}
      <details key={raw} className="text-xs text-lynq-muted">
        <summary className="w-fit cursor-pointer py-1 hover:text-lynq-fg focus-visible:outline-2 focus-visible:outline-lynq-primary">{ui('Renderer output')}</summary>
        <p className="mt-1 font-mono text-[10px]">{syncError ? 'Lynq WASM' : issue?.reason}</p>
        <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-lynq-surface px-2 py-1.5 font-mono text-[11px]">{raw}</pre>
      </details>
    </section>
  );
}
