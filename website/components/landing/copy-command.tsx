'use client';

import { Check, Copy } from 'lucide-react';
import { useT } from '@/components/i18n/locale';
import { useState } from 'react';

/** Shell commands (one per line) with a copy button. The status is announced to screen readers. */
export function CopyCommand({ command, label, className = '' }: { command: string; label: string; className?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className={`flex items-start gap-2 rounded-lg border border-lynq-border bg-lynq-surface-muted px-3 py-2 ${className}`}>
      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-sm leading-6">
        {command.split('\n').map((line) => (
          <span key={line} className="block whitespace-pre-wrap break-words pl-4 -indent-4">
            <span aria-hidden className="mr-2 select-none text-lynq-muted">
              $
            </span>
            {line}
          </span>
        ))}
      </code>
      <button
        type="button"
        aria-label={label}
        onClick={async () => {
          await navigator.clipboard.writeText(command);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
        className="shrink-0 rounded p-1.5 text-lynq-muted hover:bg-lynq-accent hover:text-lynq-fg"
      >
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
      <span role="status" className="sr-only">
        {copied ? t('Copied to clipboard') : ''}
      </span>
    </div>
  );
}
