'use client';

import { useState } from 'react';
import type { LynqSession } from './use-session';

/** A session's terminal: the output log and, once the visitor is in, the prompt with history. */
export function TerminalView({ session, autoScreen = false, className = '' }: { session: LynqSession; autoScreen?: boolean; className?: string }) {
  const { m, full, lines, setLines, mode, typing, input, setInput, historyRef, historyAtRef, logRef, inputRef, run } = session;
  // A terminal's block cursor instead of a focus outline: drawn after the text while the caret is at
  // the end (where typing happens); inside the text, editing, the browser's caret shows instead.
  const [caret, setCaret] = useState<'end' | 'inside' | null>(null);
  const trackCaret = (el: HTMLInputElement) =>
    setCaret(el.selectionStart === el.selectionEnd && el.selectionEnd === el.value.length && el.scrollLeft === 0 ? 'end' : 'inside');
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
          <span aria-hidden className="term-cursor ml-px" />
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
        <span className="relative flex min-w-0 flex-1 overflow-hidden">
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            trackCaret(e.target);
          }}
          onSelect={(e) => trackCaret(e.currentTarget)}
          onFocus={(e) => trackCaret(e.currentTarget)}
          onBlur={() => setCaret(null)}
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
          className={`term-input min-w-0 flex-1 bg-transparent text-lynq-fg placeholder:text-lynq-muted focus:outline-none ${
            caret === 'inside' ? 'caret-lynq-primary' : 'caret-transparent'
          }`}
        />
        {caret === 'end' && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex items-center whitespace-pre">
            <span className="invisible">{input}</span>
            <span className="term-cursor" />
          </span>
        )}
        </span>
      </form>
    )}
    </div>
  );
}
