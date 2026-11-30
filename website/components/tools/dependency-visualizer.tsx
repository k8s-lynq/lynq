'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { CircleAlert, CircleCheck, Maximize2, Search, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/lib/cn';
import { ui } from './resource-kinds';
import { NODE_RADIUS, analyzeYaml, type Analysis, type GraphNode } from './dependency-visualizer/analyze';
import { PRESETS, type PresetKey } from './dependency-visualizer/presets';

const MIN_SCALE = 0.3;
const MAX_SCALE = 3;
const PAN_STEP = 40;

type View = { scale: number; x: number; y: number };
const INITIAL_VIEW: View = { scale: 1, x: 0, y: 0 };

/** Scale by `factor` around the viewBox centre, so zooming keeps the middle of the graph in place. */
function zoomView(view: View, factor: number, cx: number, cy: number): View {
  const scale = Math.min(Math.max(view.scale * factor, MIN_SCALE), MAX_SCALE);
  const k = scale / view.scale;
  return { scale, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k };
}

function edgePoints(from: GraphNode, to: GraphNode) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const dx = NODE_RADIUS * Math.cos(angle);
  const dy = NODE_RADIUS * Math.sin(angle);
  return { x1: from.x + dx, y1: from.y + dy, x2: to.x - dx, y2: to.y - dy };
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function orderText(levels: string[][]) {
  return levels.map((l) => (l.length > 1 ? `[${l.join(', ')}]` : l[0])).join(' → ');
}

function graphSummary(a: Analysis) {
  const base = `Dependency graph of ${a.nodes.length} resources and ${a.edges.length} dependencies.`;
  if (a.cycle) return `${base} It contains a cycle: ${a.cycle.join(' → ')}.`;
  if (a.levels.length > 0) return `${base} Apply order: ${orderText(a.levels)}.`;
  return `${base} It is invalid; see the analysis below.`;
}

const STYLES = `
@media (prefers-reduced-motion: no-preference) {
  .lynq-dv-cycle-edge { animation: lynq-dv-dash 1s linear infinite; }
  .lynq-dv-cycle-node { animation: lynq-dv-pulse 2s ease-in-out infinite; }
  .lynq-dv-badge { animation: lynq-dv-pop 0.4s ease-out; transform-box: fill-box; transform-origin: center; }
}
@keyframes lynq-dv-dash { to { stroke-dashoffset: -8; } }
@keyframes lynq-dv-pulse { 50% { opacity: 0.6; } }
@keyframes lynq-dv-pop { from { transform: scale(0); } to { transform: scale(1); } }
`;

export function DependencyVisualizer() {
  const reactId = useId();
  const uid = reactId.replace(/[^a-zA-Z0-9_-]/g, '');
  const [yamlInput, setYamlInput] = useState<string>(PRESETS[0].yaml);
  const [selectedPreset, setSelectedPreset] = useState<PresetKey | ''>(PRESETS[0].key);
  const [result, setResult] = useState(() => analyzeYaml(PRESETS[0].yaml));
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [view, setView] = useState<View>(INITIAL_VIEW);
  const [panning, setPanning] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const panStart = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const analysis = result.ok ? result.analysis : null;
  const parseError = result.ok ? '' : result.error;
  const width = analysis?.width ?? 900;
  const height = analysis?.height ?? 500;

  const byId = useMemo(() => new Map((analysis?.nodes ?? []).map((n) => [n.id, n])), [analysis]);
  const sortedNodes = useMemo(() => {
    if (!analysis) return [];
    return [...analysis.nodes].sort((a, b) => {
      if (a.order === null && b.order === null) return 0;
      if (a.order === null) return 1;
      if (b.order === null) return -1;
      return a.order - b.order || a.id.localeCompare(b.id);
    });
  }, [analysis]);

  const valid = !!analysis && !analysis.cycle && analysis.missing.length === 0 && analysis.duplicates.length === 0;

  function analyze(text: string) {
    setResult(analyzeYaml(text));
    setHighlighted(null);
    setView(INITIAL_VIEW);
  }

  function loadPreset(key: PresetKey) {
    const preset = PRESETS.find((p) => p.key === key)!;
    setSelectedPreset(key);
    setYamlInput(preset.yaml);
    analyze(preset.yaml);
  }

  // Ctrl/⌘ + wheel (and trackpad pinch, which arrives as ctrl+wheel) zooms. A plain wheel keeps
  // scrolling the page. React's onWheel is passive, so preventDefault needs a native listener.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setView((v) => zoomView(v, event.deltaY > 0 ? 0.9 : 1.1, width / 2, height / 2));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [width, height, analysis]);

  /** Screen pixels to viewBox units, so a drag moves the graph exactly under the pointer. */
  function unitsPerPixel() {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return 1;
    // preserveAspectRatio="xMidYMid meet" uses the larger of the two ratios.
    return Math.max(width / rect.width, height / rect.height);
  }

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    panStart.current = { px: event.clientX, py: event.clientY, x: view.x, y: view.y };
    setPanning(true);
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const start = panStart.current;
    if (!start) return;
    const k = unitsPerPixel();
    setView((v) => ({ ...v, x: start.x + (event.clientX - start.px) * k, y: start.y + (event.clientY - start.py) * k }));
  }

  function endPan() {
    panStart.current = null;
    setPanning(false);
  }

  function onViewportKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const actions: Record<string, () => void> = {
      ArrowLeft: () => setView((v) => ({ ...v, x: v.x + PAN_STEP })),
      ArrowRight: () => setView((v) => ({ ...v, x: v.x - PAN_STEP })),
      ArrowUp: () => setView((v) => ({ ...v, y: v.y + PAN_STEP })),
      ArrowDown: () => setView((v) => ({ ...v, y: v.y - PAN_STEP })),
      '+': () => setView((v) => zoomView(v, 1.2, width / 2, height / 2)),
      '=': () => setView((v) => zoomView(v, 1.2, width / 2, height / 2)),
      '-': () => setView((v) => zoomView(v, 1 / 1.2, width / 2, height / 2)),
      '0': () => setView(INITIAL_VIEW),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }

  const edgeMarker = `${uid}-arrow`;
  const cycleMarker = `${uid}-arrow-cycle`;
  const editorId = `${uid}-yaml`;
  const errorId = `${uid}-error`;
  const keysHintId = `${uid}-keys`;

  return (
    <div className="not-prose my-8">
      <style>{STYLES}</style>

      <div role="group" aria-label="Load an example" className="mb-4 flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-lynq-muted" aria-hidden>
          Load example:
        </span>
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={selectedPreset === p.key}
            onClick={() => loadPreset(p.key)}
            className={cn(
              ui.button,
              'rounded-full',
              selectedPreset === p.key && 'border-lynq-primary bg-lynq-accent text-lynq-fg',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* YAML editor */}
        <section className={ui.panel} aria-labelledby={`${uid}-editor-title`}>
          <div className={ui.panelHeader}>
            <h4 id={`${uid}-editor-title`} className="text-sm font-semibold text-lynq-fg">
              <label htmlFor={editorId}>LynqForm YAML</label>
            </h4>
            <button type="button" onClick={() => analyze(yamlInput)} className={ui.primary}>
              <Search aria-hidden className="size-4" />
              Analyze dependencies
            </button>
          </div>
          <textarea wrap="off"
            id={editorId}
            value={yamlInput}
            onChange={(e) => {
              setYamlInput(e.target.value);
              setSelectedPreset('');
            }}
            placeholder="Paste your LynqForm YAML here..."
            spellCheck={false}
            aria-invalid={parseError ? true : undefined}
            aria-errormessage={parseError ? errorId : undefined}
            className={cn(ui.textarea, 'min-h-[28rem]')}
          />
          <div aria-live="polite">
            {parseError && (
              <p
                id={errorId}
                className="border-t border-l-4 border-lynq-border border-l-status-failed bg-lynq-surface-muted px-4 py-2.5 text-sm text-lynq-fg"
              >
                <span className="font-semibold">Could not analyze: </span>
                {parseError}
              </p>
            )}
          </div>
        </section>

        {/* Graph */}
        <section className={ui.panel} aria-labelledby={`${uid}-graph-title`}>
          <div className={ui.panelHeader}>
            <h4 id={`${uid}-graph-title`} className="text-sm font-semibold text-lynq-fg">
              Dependency graph
            </h4>
            {analysis && (
              <span className="rounded-full bg-lynq-accent px-2.5 py-0.5 text-xs font-medium text-lynq-fg">
                {analysis.nodes.length} resources found
              </span>
            )}
          </div>

          {!analysis ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 p-10 text-center text-sm text-lynq-muted">
              <p>Paste a LynqForm YAML and select “Analyze dependencies”,</p>
              <p className="text-xs">or load an example from the buttons above.</p>
            </div>
          ) : (
            <>
              <div className="relative bg-lynq-bg">
                <div className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-md border border-lynq-border bg-lynq-surface p-1 shadow-sm">
                  <button
                    type="button"
                    aria-label="Zoom in"
                    title="Zoom in"
                    onClick={() => setView((v) => zoomView(v, 1.2, width / 2, height / 2))}
                    className={ui.icon}
                  >
                    <ZoomIn aria-hidden className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom out"
                    title="Zoom out"
                    onClick={() => setView((v) => zoomView(v, 1 / 1.2, width / 2, height / 2))}
                    className={ui.icon}
                  >
                    <ZoomOut aria-hidden className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Reset view"
                    title="Reset view"
                    onClick={() => setView(INITIAL_VIEW)}
                    className={ui.icon}
                  >
                    <Maximize2 aria-hidden className="size-4" />
                  </button>
                  <span className="min-w-[3.25rem] px-1 text-center font-mono text-xs text-lynq-muted">
                    {Math.round(view.scale * 100)}%
                  </span>
                </div>

                <div
                  ref={viewportRef}
                  tabIndex={0}
                  role="group"
                  aria-label="Graph viewport"
                  aria-describedby={keysHintId}
                  onKeyDown={onViewportKeyDown}
                  className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lynq-primary"
                >
                  <p id={keysHintId} className="sr-only">
                    Arrow keys pan, plus and minus zoom, zero resets the view. The table below lists every resource and
                    dependency.
                  </p>
                  <svg
                    ref={svgRef}
                    role="img"
                    aria-label={graphSummary(analysis)}
                    viewBox={`0 0 ${width} ${height}`}
                    preserveAspectRatio="xMidYMid meet"
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={endPan}
                    onPointerCancel={endPan}
                    className={cn(
                      'block h-[min(31rem,70vw)] w-full touch-none select-none',
                      panning ? 'cursor-grabbing' : 'cursor-grab',
                    )}
                  >
                    <defs>
                      <marker id={edgeMarker} markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                        <polygon points="0 0, 10 3.5, 0 7" className="fill-lynq-muted" />
                      </marker>
                      <marker id={cycleMarker} markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                        <polygon points="0 0, 10 3.5, 0 7" className="fill-status-failed" />
                      </marker>
                    </defs>

                    <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
                      <g>
                        {analysis.edges.map((e) => {
                          const from = byId.get(e.from);
                          const to = byId.get(e.to);
                          if (!from || !to) return null;
                          const p = edgePoints(from, to);
                          const lit = highlighted !== null && (highlighted === e.from || highlighted === e.to);
                          return (
                            <line
                              key={`${e.from}->${e.to}`}
                              {...p}
                              strokeWidth={e.inCycle || lit ? 3 : 2}
                              strokeDasharray={e.inCycle ? '4 4' : undefined}
                              markerEnd={`url(#${e.inCycle ? cycleMarker : edgeMarker})`}
                              className={cn(
                                e.inCycle ? 'lynq-dv-cycle-edge stroke-status-failed' : lit ? 'stroke-lynq-primary' : 'stroke-lynq-muted',
                              )}
                            />
                          );
                        })}
                      </g>

                      <g>
                        {analysis.nodes.map((n) => {
                          const lit = highlighted === n.id;
                          return (
                            <g
                              key={n.id}
                              transform={`translate(${n.x} ${n.y})`}
                              onPointerEnter={() => setHighlighted(n.id)}
                              onPointerLeave={() => setHighlighted(null)}
                            >
                              <title>{`${n.id} (${n.type})`}</title>
                              <circle
                                r={NODE_RADIUS}
                                strokeWidth={lit ? 4 : 2}
                                className={cn(
                                  n.inCycle
                                    ? 'lynq-dv-cycle-node fill-lynq-surface stroke-status-failed'
                                    : 'fill-lynq-surface-muted stroke-lynq-primary',
                                  lit && !n.inCycle && 'fill-lynq-accent',
                                )}
                              />
                              {n.order !== null && (
                                <g className="lynq-dv-badge">
                                  <circle
                                    cx={NODE_RADIUS - 8}
                                    cy={-NODE_RADIUS + 8}
                                    r={12}
                                    strokeWidth={2}
                                    className="fill-lynq-primary stroke-lynq-bg"
                                  />
                                  <text
                                    x={NODE_RADIUS - 8}
                                    y={-NODE_RADIUS + 8}
                                    textAnchor="middle"
                                    dominantBaseline="central"
                                    className="fill-fd-primary-foreground text-[11px] font-bold"
                                  >
                                    {n.order}
                                  </text>
                                </g>
                              )}
                              <text
                                y={3}
                                textAnchor="middle"
                                className="fill-lynq-fg font-mono text-[11px] font-semibold"
                              >
                                {truncate(n.id, 12)}
                              </text>
                              <text y={19} textAnchor="middle" className="fill-lynq-muted text-[10px]">
                                {n.type}
                              </text>
                            </g>
                          );
                        })}
                      </g>
                    </g>
                  </svg>
                </div>
              </div>

              <div role="status" aria-live="polite" className="border-t border-lynq-border p-4">
                {valid ? (
                  <div className="rounded-md border-l-4 border-status-ready bg-lynq-surface-muted p-3 text-sm text-lynq-fg">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <CircleCheck aria-hidden className="size-4 text-status-ready" />
                      Valid dependency graph
                    </p>
                    <p className="mt-1.5">
                      <span className="font-medium">Apply order:</span>{' '}
                      <span className="font-mono text-[0.8125rem]">{orderText(analysis.levels)}</span>
                    </p>
                    <p className="mt-1.5 text-xs text-lynq-muted">
                      Lynq applies resources level by level. Resources in brackets share a level: none depends on another,
                      so none waits for another.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-md border-l-4 border-status-failed bg-lynq-surface-muted p-3 text-sm text-lynq-fg">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <CircleAlert aria-hidden className="size-4 text-status-failed" />
                      {analysis.cycle ? 'Dependency cycle detected' : 'Invalid dependency graph'}
                    </p>
                    <ul className="mt-1.5 list-none space-y-1">
                      {analysis.cycle && (
                        <li>
                          Dependency cycle: <span className="font-mono text-[0.8125rem]">{analysis.cycle.join(' → ')}</span>
                        </li>
                      )}
                      {analysis.missing.map((m) => (
                        <li key={`${m.from}->${m.to}`}>
                          <span className="font-mono text-[0.8125rem]">{m.from}</span> depends on{' '}
                          <span className="font-mono text-[0.8125rem]">{m.to}</span>, which is not in this form.
                        </li>
                      ))}
                      {analysis.duplicates.map((d) => (
                        <li key={d}>
                          Resource ID <span className="font-mono text-[0.8125rem]">{d}</span> is used more than once.
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-xs text-lynq-muted">
                      Lynq cannot order these resources: every LynqNode built from this form reports Degraded and applies none of them.
                      {analysis.cycle && ' Remove one or more dependencies to break the cycle.'}
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {analysis && (
        <div className="mt-6 overflow-x-auto rounded-lg border border-lynq-border bg-lynq-surface">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="border-b border-lynq-border px-4 py-3 text-left text-sm font-semibold text-lynq-fg">
              Resource dependencies
            </caption>
            <thead className="bg-lynq-surface-muted text-xs font-semibold text-lynq-muted">
              <tr>
                <th scope="col" className="px-4 py-2">
                  Order
                </th>
                <th scope="col" className="px-4 py-2">
                  Resource ID
                </th>
                <th scope="col" className="px-4 py-2">
                  Type
                </th>
                <th scope="col" className="px-4 py-2">
                  Depends on
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedNodes.map((n) => (
                <tr
                  key={n.id}
                  onPointerEnter={() => setHighlighted(n.id)}
                  onPointerLeave={() => setHighlighted(null)}
                  className={cn(
                    'border-t border-lynq-border transition-colors',
                    highlighted === n.id ? 'bg-lynq-accent' : 'hover:bg-lynq-surface-muted',
                  )}
                >
                  <td className="px-4 py-2">
                    {n.inCycle ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium">
                        <CircleAlert aria-hidden className="size-4 text-status-failed" />
                        In cycle
                      </span>
                    ) : n.order !== null ? (
                      <span className="inline-flex size-6 items-center justify-center rounded-full bg-fd-primary text-xs font-bold text-fd-primary-foreground">
                        {n.order}
                      </span>
                    ) : (
                      <span className="text-lynq-muted">–</span>
                    )}
                  </td>
                  <th scope="row" className="px-4 py-2 font-mono font-semibold text-lynq-fg">
                    {n.id}
                  </th>
                  <td className="px-4 py-2">
                    <span className="rounded bg-lynq-surface-muted px-2 py-0.5 text-xs font-medium text-lynq-fg">{n.type}</span>
                  </td>
                  <td className="px-4 py-2 font-mono text-[0.8125rem] text-lynq-fg">
                    {n.dependIds.length === 0 ? (
                      <span className="font-sans text-lynq-muted italic">None</span>
                    ) : (
                      n.dependIds.map((d, i) => (
                        <span key={d}>
                          {i > 0 && ', '}
                          {d}
                          {!byId.has(d) && <span className="font-sans text-xs font-medium"> (missing)</span>}
                        </span>
                      ))
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
