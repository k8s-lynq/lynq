'use client';

import { useWorkbenchText } from './workbench-i18n';
import { Download, FolderOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { engineFingerprint } from '@/lib/lynq-engine';
import { MAX_CASE_FILE_BYTES, readPlaygroundCase, type PlaygroundCase } from '@/lib/sim/playground-case';

type Pending = { name: string; epoch: number; data: PlaygroundCase };
type Feedback = { epoch: number; message: string; error?: boolean; opened?: boolean };

const button = 'flex min-h-9 items-center gap-1.5 rounded-md border border-lynq-border px-2.5 text-xs font-medium hover:bg-lynq-surface-muted focus-visible:outline-2 focus-visible:outline-lynq-primary disabled:opacity-50';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function CaseControls({ ready, epoch, currentEpoch, save, restore, issueSummary, inspectIssues }: {
  ready: boolean;
  epoch: number;
  currentEpoch: () => number;
  save: () => string;
  restore: (snapshot: PlaygroundCase) => { persisted: boolean };
  issueSummary?: string;
  inspectIssues?: () => void;
}) {
  const ui = useWorkbenchText();
  const fileInput = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const revision = useRef(0);
  const [pending, setPending] = useState<Pending>();
  const [feedback, setFeedback] = useState<Feedback>();
  const selected = pending?.epoch === epoch ? pending : undefined;
  const status = feedback?.epoch === epoch ? feedback : undefined;

  useEffect(() => () => { revision.current++; }, []);
  useEffect(() => {
    if (selected) replaceButton.current?.focus({ preventScroll: true });
  }, [selected]);

  function download() {
    try {
      const url = URL.createObjectURL(new Blob([save()], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'playground.lynqcase.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFeedback({ epoch, message: 'Case saved.' });
    } catch (error) {
      setFeedback({ epoch, error: true, message: message(error) });
    }
  }

  async function choose(file: File) {
    const version = ++revision.current;
    const started = currentEpoch();
    setPending(undefined);
    setFeedback(undefined);
    try {
      if (file.size > MAX_CASE_FILE_BYTES) throw new Error('This case exceeds the file size limit.');
      const text = await file.text();
      if (version !== revision.current || started !== currentEpoch()) return;
      setPending({ name: file.name, epoch: started, data: readPlaygroundCase(text) });
    } catch (error) {
      if (version !== revision.current || started !== currentEpoch()) return;
      setFeedback({ epoch: started, error: true, message: message(error) });
      openButton.current?.focus({ preventScroll: true });
    }
  }

  function cancel() {
    revision.current++;
    setPending(undefined);
    openButton.current?.focus({ preventScroll: true });
  }

  function confirm() {
    if (!selected || selected.epoch !== currentEpoch()) return;
    try {
      const { persisted } = restore(selected.data);
      setFeedback({ epoch: currentEpoch(), opened: true, message: persisted ?
        'Case opened. Restored data and applied YAML are in use.' :
        'Case opened for this tab. Browser storage is unavailable or full. Keep the case file to reopen it.' });
    } catch (error) {
      setFeedback({ epoch: currentEpoch(), error: true, message: message(error) });
    }
    cancel();
  }

  const currentEngine = engineFingerprint();
  const oldEngine = selected?.data.producer?.engineSha256;
  return (
    <section aria-label={ui('Local case files')} className="border-t border-lynq-border px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={button} disabled={!ready} onClick={download}>
            <Download size={14} aria-hidden /> {ui('Save case…')}
          </button>
          <button ref={openButton} type="button" className={button} disabled={!ready} onClick={() => fileInput.current?.click()}>
            <FolderOpen size={14} aria-hidden /> {ui('Open case…')}
          </button>
        </div>
        <p className="text-xs text-lynq-muted">{ui('Includes the SQLite database, applied YAML and saved drafts. Save editor changes first.')}</p>
      </div>
      <input ref={fileInput} type="file" accept=".lynqcase,.json,application/json" aria-label={ui('Choose case file')} className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void choose(file);
        }} />
      {selected && (
        <div role="group" aria-label={ui('Confirm case replacement')} className="mt-2 space-y-2 rounded-md border border-lynq-border bg-lynq-surface-muted/60 p-2.5"
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>
          <p className="break-words text-xs">{ui('{name} will replace the current database and YAML. Unsaved work will be cleared.', { name: selected.name })}</p>
          {currentEngine && oldEngine && currentEngine !== oldEngine &&
            <p className="text-xs text-lynq-muted">{ui('This case was saved with a different Lynq engine build.')}</p>}
          <div className="flex flex-wrap gap-1.5">
            <button ref={replaceButton} type="button" onClick={confirm}
              className={`${button} border-transparent bg-lynq-primary text-[var(--lynq-primary-foreground)] hover:bg-lynq-primary/90`}>
              {ui('Replace workspace')}
            </button>
            <button type="button" className={button} onClick={cancel}>{ui('Cancel')}</button>
          </div>
        </div>
      )}
      {status && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <p role={status.error ? 'alert' : 'status'} className={`text-xs ${status.error ? 'text-status-failed' : 'text-lynq-muted'}`}>
            {ui(status.message)}{status.opened && issueSummary && ` ${issueSummary}`}
          </p>
          {status.opened && issueSummary && inspectIssues && <button type="button" className={button} onClick={inspectIssues}>{ui('View issue')}</button>}
        </div>
      )}
    </section>
  );
}
