'use client';

import { useRef } from 'react';
import { ArrowDown, ArrowRight, X } from 'lucide-react';
import type { PlaygroundMessages } from '@/lib/i18n/playground';
import { CustomerAppResponse, type useCustomerApp } from './customer-app';

export const SAMPLE_CUSTOMER = 'beta';

type Messages = PlaygroundMessages['sample'];
type State = keyof Messages['states'];
type SampleApp = ReturnType<typeof useCustomerApp>;
export type SampleProgress = { row: State; node: State; service: State };

export function SampleRun({ started, progress, messages, onActivate, onDismiss, onView, onDeactivate, app }: {
  started: boolean;
  progress: SampleProgress;
  messages: Messages;
  onActivate?: () => void;
  onDismiss: () => void;
  onView?: () => void;
  onDeactivate?: () => boolean;
  app?: Pick<SampleApp, 'ready' | 'opening' | 'run'> & Partial<Pick<SampleApp, 'result' | 'error'>>;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const active = progress.row === 'Active';
  const canOpen = !!app?.ready;
  const action = active ? canOpen ? app?.run : undefined : onActivate;
  const blocked = !action || !!app?.opening;
  const label = active ? canOpen ? app?.opening ? messages.opening : messages.open :
    progress.service === 'Unavailable' ? messages.unavailable : messages.waiting :
    progress.service === 'Cleaning up' ? messages.cleaning : messages.activate;

  return (
    <section id="beta-sample" tabIndex={-1} aria-label={messages.label} className="relative border-t border-lynq-primary/20 bg-lynq-accent/30 px-3.5 py-2.5">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-center gap-x-2 gap-y-1 pr-8">
        <h3 className="text-sm font-semibold">{messages.title}</h3>
        <button ref={primary} type="button" data-sample-action=""
          aria-label={active && canOpen && !app?.opening ? messages.openLabel : undefined}
          aria-disabled={blocked} onClick={() => { if (!blocked) void action?.(); }}
          className="col-start-2 row-start-1 flex min-h-9 items-center justify-center gap-1.5 rounded-md bg-lynq-primary px-2.5 py-1 text-xs font-semibold text-[var(--lynq-primary-foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary aria-disabled:cursor-default aria-disabled:bg-lynq-surface-muted aria-disabled:text-lynq-muted sm:row-span-2 sm:px-3">
          {label} {!blocked && <ArrowRight size={14} aria-hidden className="shrink-0" />}
        </button>
        {!started && <p id="beta-sample-explainer" className="col-span-2 text-xs text-lynq-muted sm:col-span-1">{messages.description}</p>}
      </div>
      <div aria-live="polite">
        {started && (
          <ol aria-label={messages.progress} className="mt-1.5 grid max-w-[34rem] grid-cols-3 gap-1.5">
            {([[messages.database, progress.row], ['LynqNode', progress.node], [messages.service, progress.service]] as const).map(([heading, value]) => (
              <li key={heading} className="min-w-0 rounded-md border border-lynq-border/85 bg-lynq-surface/70 px-2 py-1.5 text-[11px] leading-tight">
                <span className="block font-semibold">{heading}</span>
                <span className={`block break-words ${['Active', 'Applied', 'Reachable'].includes(value) ? 'text-lynq-primary' :
                  ['Failed', 'Unavailable'].includes(value) ? 'text-status-failed' : 'text-lynq-muted'}`}>{messages.states[value]}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {started && (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-x-3">
            {onDeactivate && <button type="button" onClick={(event) => {
              const focused = document.activeElement === event.currentTarget;
              if (onDeactivate() && focused) primary.current?.focus({ preventScroll: true });
            }} className="min-h-9 rounded px-1 text-xs font-medium text-lynq-muted hover:text-lynq-fg focus-visible:outline-2 focus-visible:outline-lynq-primary">
              {messages.deactivate}
            </button>}
            {onView && <a href="#beta-sample-service" onClick={onView}
              className="flex min-h-9 items-center gap-1 rounded px-1 text-xs font-semibold text-lynq-primary hover:underline focus-visible:outline-2 focus-visible:outline-lynq-primary">
              {messages.view} <ArrowDown size={12} aria-hidden />
            </a>}
          </div>
          <CustomerAppResponse result={app?.result} error={app?.error} label={messages.response} />
        </>
      )}
      <button type="button" onClick={onDismiss} aria-label={messages.hide}
        className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-md text-lynq-muted hover:bg-lynq-surface-muted focus-visible:outline-2 focus-visible:outline-lynq-primary">
        <X size={15} aria-hidden />
      </button>
    </section>
  );
}
