import type { CompareMatrix as Matrix } from '@/lib/source';
import { t } from '@/lib/i18n/server';
import { InlineMarkdown } from '@/components/inline-markdown';
import { CompareControls } from '@/components/compare-controls';

type Row = Matrix['groups'][number]['rows'][number];
type Side = Row['tool'];

const GLYPH: Record<Side['glyph'], string> = { auto: '', script: '✎', none: '—', together: '⇄' };
const RESULT: Record<Side['result'], string> = { yes: '✓', manual: '!', no: '–' };
// A line's marker (lib/source.ts) → its prompt, and whether it is highlighted as typed on this side.
const LINE: Record<string, { prompt: string; kind: 'changed' | 'comment' | 'context' | 'void' }> = {
  $: { prompt: '$', kind: 'changed' },
  '>': { prompt: '>', kind: 'changed' },
  '+': { prompt: '+', kind: 'changed' },
  '|': { prompt: '', kind: 'changed' },
  '#': { prompt: '#', kind: 'comment' },
  '.': { prompt: '', kind: 'context' },
  '~': { prompt: '', kind: 'void' },
};

/**
 * A comparison as a matrix you scan, each row opening into the same job done on both sides, like
 * a split diff. Every row is a <details>, so the diff is in the HTML and opens without
 * JavaScript; components/compare-controls.tsx adds "open all", the highlight filter and keys.
 */
export function CompareMatrix({ matrix, tool }: { matrix: Matrix; tool: string }) {
  return (
    <div className="cmp" data-filter="all">
      <CompareControls tool={tool} />
      <ul className="cmp-legend" aria-label={t('What the marks mean')}>
        <li><Glyph glyph="auto" side="lynq" />{t('Built in')}</li>
        <li><Glyph glyph="script" side="lynq" />{t('You run or script it')}</li>
        <li><Glyph glyph="none" side="lynq" />{t('Not available')}</li>
        <li><Glyph glyph="together" side="lynq" />{t('Works with the other')}</li>
      </ul>
      <div className="cmp-head" aria-hidden="true">
        <span />
        <span data-side="tool">{tool}<small>{matrix.versions.tool}</small></span>
        <span data-side="lynq">Lynq<small>{matrix.versions.lynq}</small></span>
      </div>
      {matrix.groups.map((g) => (
        <section key={g.title} className="cmp-group" aria-label={g.title}>
          <h2 className="cmp-group-title">{g.title}</h2>
          {g.rows.map((r) => (
            <details key={r.id} id={r.id} className="cmp-row" data-verdict={r.verdict}>
              <summary className="cmp-sum">
                <span className="cmp-topic">
                  <span className="cmp-topic-text">
                    <svg className="cmp-caret" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" />
                    </svg>
                    {r.topic}
                  </span>
                  <span className="cmp-chip">{r.chip}</span>
                </span>
                <Cell side="tool" s={r.tool} name={tool} win={r.verdict === 'tool'} />
                <Cell side="lynq" s={r.lynq} name="Lynq" win={r.verdict === 'lynq'} />
              </summary>
              <div className="cmp-diff">
                <p className="cmp-src">{r.source ? <>↳ <code>{r.source}</code></> : null}</p>
                <Pane side="tool" s={r.tool} name={tool} />
                <Pane side="lynq" s={r.lynq} name="Lynq" />
              </div>
            </details>
          ))}
        </section>
      ))}
    </div>
  );
}

function Glyph({ glyph, side }: { glyph: Side['glyph']; side: 'tool' | 'lynq' }) {
  return (
    <i className="cmp-glyph" data-glyph={glyph} data-side={side} aria-hidden="true">
      {GLYPH[glyph]}
    </i>
  );
}

function Cell({ side, s, name, win }: { side: 'tool' | 'lynq'; s: Side; name: string; win: boolean }) {
  return (
    <span className="cmp-cell" data-side={side} data-win={win || undefined}>
      <Glyph glyph={s.glyph} side={side} />
      <span>
        <span className="sr-only">{name}: </span>
        <b><InlineMarkdown text={s.title} /></b>
        <span className="cmp-sub">{s.sub}</span>
      </span>
    </span>
  );
}

function Pane({ side, s, name }: { side: 'tool' | 'lynq'; s: Side; name: string }) {
  return (
    <div className="cmp-pane" data-side={side} role="group" aria-label={name}>
      <span className="cmp-pane-name">{name}</span>
      <pre className="cmp-code">
        {s.code.map((line, i) => {
          const m = LINE[line[0]];
          const text = line.slice(2);
          return (
            <span key={i} className="cmp-ln" data-kind={m.kind}>
              <i aria-hidden="true">{m.prompt}</i>
              {m.kind === 'void' ? text || t('nothing to type') : text}
              {'\n'}
            </span>
          );
        })}
      </pre>
      <p className="cmp-result" data-result={s.result}>
        <i aria-hidden="true">{RESULT[s.result]}</i>
        <span><InlineMarkdown text={s.note} /></span>
      </p>
    </div>
  );
}
