'use client';

import { useEffect, useRef, useState } from 'react';

type Filter = 'all' | 'lynq' | 'tool' | 'same' | 'together';

/**
 * The matrix's toolbar (components/compare-matrix.tsx): Summary shows every row closed, Diff opens
 * them all; the filter dims rows of other verdicts without hiding any, so a row where the other
 * tool is better never disappears. Keys: o opens or closes every row (d is the site's theme key),
 * j/k move between rows. A link to a row (#rollback) opens it.
 */
export function CompareControls({ tool }: { tool: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [diff, setDiff] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');

  const rows = () => Array.from(ref.current?.closest('.cmp')?.querySelectorAll<HTMLDetailsElement>('.cmp-row') ?? []);

  function showDiff(open: boolean) {
    setDiff(open);
    for (const r of rows()) r.open = open;
  }

  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>('.cmp');
    if (root) root.dataset.filter = filter;
  }, [filter]);

  useEffect(() => {
    const openHash = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const row = id ? document.getElementById(id) : null;
      if (row instanceof HTMLDetailsElement && row.classList.contains('cmp-row')) row.open = true;
    };
    openHash();
    window.addEventListener('hashchange', openHash);

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'o') {
        const all = rows();
        showDiff(!all.every((r) => r.open));
      } else if (e.key === 'j' || e.key === 'k') {
        const sums = rows().map((r) => r.querySelector('summary')!);
        const i = sums.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'j' ? Math.min(i + 1, sums.length - 1) : Math.max(i - 1, 0);
        sums[i === -1 ? 0 : next]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', openHash);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const filters: [Filter, string][] = [
    ['all', 'All'],
    ['lynq', 'Lynq automates'],
    ['tool', `${tool} is better`],
    ['same', 'Same or different way'],
    ['together', 'Together'],
  ];

  return (
    <div ref={ref} className="cmp-bar">
      <div className="cmp-seg" role="group" aria-label="View">
        <button type="button" aria-pressed={!diff} onClick={() => showDiff(false)}>
          Summary
        </button>
        <button type="button" aria-pressed={diff} onClick={() => showDiff(true)}>
          Diff
        </button>
      </div>
      <div className="cmp-seg" role="group" aria-label="Highlight rows">
        {filters.map(([f, label]) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === 'all' ? null : <i className="cmp-dot" data-verdict={f} aria-hidden="true" />}
            {label}
          </button>
        ))}
      </div>
      <span className="cmp-keys">
        <kbd>o</kbd> all rows · <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>↵</kbd> open
      </span>
    </div>
  );
}
