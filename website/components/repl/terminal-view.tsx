'use client';

import type { LynqSession } from './use-session';

/** A session's terminal: the output log and, once the visitor is in, the prompt with history. */
export function TerminalView({ session, autoScreen = false, className = '' }: { session: LynqSession; autoScreen?: boolean; className?: string }) {
  const { m, full, lines, setLines, mode, typing, input, setInput, historyRef, historyAtRef, logRef, inputRef, run } = session;
  return (
    <div className={`flex min-h-0 flex-1 flex-col ${className}`}>
    <div ref={logRef} role="log" aria-live={mode === 'live' ? 'polite' : 'off'} aria-label={m.outputLabel}
      className={`min-h-0 flex-1 px-4 pt-3 ${autoScreen ? 'overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_3rem)]' : 'overflow-auto'}`}
    >
      {lines.map((l) => (
        <div
          key={l.id}
          className={`${l.kind === 'out' ? 'w-max min-w-full whitespace-pre' : 'whitespace-pre-wrap break-words'} ${
            l.kind === 'err' ? 'text-status-failed' : l.kind === 'ok' ? 'text-status-ready' : l.kind === 'note' ? 'text-lynq-muted' : ''
          } ${l.kind === 'sql' || l.kind === 'cmd' ? 'mt-2 first:mt-0' : ''}`}
        >
          {l.kind === 'sql' && <span className="text-lynq-primary">mysql&gt; </span>}
          {l.kind === 'cmd' && <span className="text-lynq-primary">$ </span>}
          {l.text || ' '}
        </div>
      ))}
      {typing && (
        <div className="mt-2 whitespace-pre-wrap break-words">
          <span className="text-lynq-primary">{/^(select|insert|update|delete)\b/i.test(typing) ? 'mysql> ' : '$ '}</span>
          {typing}
          <span aria-hidden className="ml-px inline-block h-[1.05em] w-[0.55em] translate-y-[0.15em] animate-pulse bg-lynq-fg" />
        </div>
      )}
    </div>
    {mode === 'live' && (
      <form
        className="flex items-center gap-2 border-t border-lynq-border px-4 py-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) historyRef.current.push(input);
          historyAtRef.current = -1;
          run(input);
          setInput('');
        }}
      >
        <span aria-hidden className="text-lynq-primary">
          ›
        </span>
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            const h = historyRef.current;
            if (e.key === 'ArrowUp' && h.length) {
              e.preventDefault();
              historyAtRef.current = historyAtRef.current < 0 ? h.length - 1 : Math.max(0, historyAtRef.current - 1);
              setInput(h[historyAtRef.current]);
            } else if (e.key === 'ArrowDown' && historyAtRef.current >= 0) {
              e.preventDefault();
              historyAtRef.current = historyAtRef.current + 1 >= h.length ? -1 : historyAtRef.current + 1;
              setInput(historyAtRef.current < 0 ? '' : h[historyAtRef.current]);
            } else if (e.key === 'l' && e.ctrlKey) {
              e.preventDefault();
              setLines([]);
            }
          }}
          aria-label={m.inputLabel}
          placeholder={full ? m.placeholderFull : 'SELECT * FROM customers;'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-lynq-fg placeholder:text-lynq-muted focus:outline-none"
        />
      </form>
    )}
    </div>
  );
}
