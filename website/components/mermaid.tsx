import type { CSSProperties } from 'react';
import { render } from 'pele';

/**
 * A Mermaid diagram rendered to SVG at build time with pele (no client JavaScript).
 * ```mermaid code blocks in MDX become <Mermaid chart="…" /> (remarkMdxMermaid in lib/source.ts).
 * Colors come from CSS variables (.lynq-diagram in app/global.css), so the diagram follows the
 * site theme without re-rendering. A chart pele cannot parse fails the build: fix the source.
 */
export function Mermaid({ chart }: { chart: string }) {
  const { svg, width } = render(chart, { responsive: true });
  return <figure className="lynq-diagram not-prose my-6" style={{ '--diagram-width': `${width}px` } as CSSProperties} dangerouslySetInnerHTML={{ __html: svg }} />;
}
