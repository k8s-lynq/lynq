'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { stringify } from 'yaml';
import type { RenderedNode, RenderedObject } from '@/lib/lynq-engine';
import { fmt } from '@/lib/i18n/config';
import { isActive, type Row, type TableMapping } from '@/lib/sim/customers';

export interface TopologyMessages {
  alertTitle: string;
  details: string;
  rows: string;
  toggleOn: string;
  toggleOff: string;
  select: string;
  close: string;
  skipped: string;
  notApplied: string;
  ready: string;
  degraded: string;
  deleting: string;
  pending: string;
  unread: string;
  notLinked: string;
  missingColumns: string;
  missingTable: string;
}

type Selection = { node: string; object?: string } | null;
type RuntimeState = 'pending' | 'ready' | 'failed' | 'removing' | 'render-only' | 'unavailable';

/*
 * One row, one LynqNode: the table on the left (its rows under the database header) feeds the
 * LynqHub, the LynqForm fans out to one LynqNode per row, and each row sits level with the node it
 * became — or with a ghost, when it is inactive and Lynq creates nothing. The grammar follows the
 * dashboard (dashboard/ui/src/canvas/TopologyCanvas.tsx). Cards move with CSS transforms and edges
 * with CSS `d`, so a sync reshapes the graph instead of redrawing it. Rows come from the simulated
 * table; nodes and objects from Lynq's engine.
 */

const COL = {
  // the table: a header (database icon, name, row count) with its rows inside
  table: { x: 0, w: 188 },
  tag: { x: 8, w: 172 },
  hub: { x: 240, w: 144 },
  form: { x: 420, w: 132 },
  node: { x: 600, w: 160 },
  res: { x: 792, w: 172 },
};
const HEAD_H = 40; // the table's header
const ROWS_TOP = 10; // header to the first row
const WIDTH = COL.res.x + COL.res.w;
const CARD_H = 30;
const NODE_H = 44;
const PITCH = 38; // vertical step per resource
const GAP = 16; // between slots
const PAD = 12;

interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
}

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
};

const objOk = (o: RenderedObject) => !o.error && !o.skippedFor;
/** The part of an engine error a person reads first: the template's own complaint. */
const reason = (e: string) => /(map has no entry for key "[^"]+"|function "[^"]+" not defined|circular dependency[^\n]*|unexpected [^\n:]+)/.exec(e)?.[1] ?? e.split(': ').pop() ?? e;
const nodeOk = (n: RenderedNode) => !n.error && n.objects.every(objOk);

/** A row and what it became: its node, a node on its way out, or nothing. */
interface Slot {
  uid: string;
  row?: Row;
  node?: RenderedNode;
}

export function Topology({
  mapping,
  rows,
  nodes,
  leaving,
  fresh,
  syncing,
  hubName,
  formName,
  formHubId = '',
  tables = [],
  runtime,
  fitPane = false,
  messages: t,
  onToggleRow,
  onSelectTable,
}: {
  /** The applied LynqHub's table and columns. */
  mapping: TableMapping;
  rows: Row[];
  nodes: RenderedNode[];
  leaving: Set<string>;
  fresh: Set<string>;
  syncing: boolean;
  hubName: string;
  formName: string;
  /** The LynqForm's spec.hubId: a form that names another hub gets no rows from this one. */
  formHubId?: string;
  /** Every table in the database. The ones the hub does not read are shown below its table. */
  tables?: { name: string; rows: number | null }[];
  runtime?: Record<string, RuntimeState>;
  fitPane?: boolean;
  messages: TopologyMessages;
  onToggleRow?: (id: string, active: boolean) => void;
  onSelectTable?: (name: string) => void;
}) {
  const linked = !formHubId || formHubId === hubName;
  const others = useMemo(() => tables.filter((x) => x.name.toLowerCase() !== mapping.table.toLowerCase()), [tables, mapping.table]);
  // The hub's table is missing when the database was listed and it is not in it.
  const missing = tables.length > 0 && others.length === tables.length;
  // The row's own key for a mapped column: names are case-insensitive in SQLite and MySQL.
  const rowKeys = rows.length ? Object.keys(rows[0]) : [];
  const column = (name: string) => rowKeys.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
  const pk = column(mapping.uid);
  const active = column(mapping.activate);
  // Mapped columns the table does not have (valueMappings left from another table): the hub's
  // query fails on them, so rows are shown by position and cannot be switched.
  const absentColumns = rows.length ? [pk, active].filter((c) => !rowKeys.includes(c)) : [];
  const byPosition = absentColumns.length > 0;
  // What makes the hub's query fail, said on the hub (the table card is too narrow for it).
  const hubWarning = missing ? fmt(t.missingTable, { table: mapping.table }) : byPosition ? fmt(t.missingColumns, { columns: absentColumns.join(', ') }) : '';
  // One extra value on each row: the one mapped to `plan` when there is one.
  const extraName = mapping.extra.plan ?? Object.values(mapping.extra)[0];
  const extra = extraName ? column(extraName) : undefined;
  const [selected, setSelected] = useState<Selection>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  // Fit the graph to the pane's width; never upscale, and below 62% scroll sideways instead of
  // shrinking text past reading size (phones).
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.max(0.62, Math.min(1, (e.contentRect.width - PAD * 2) / WIDTH))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Slots in table order; a node whose row is gone (deleted) keeps a slot while it leaves.
  const slots: Slot[] = useMemo(() => {
    const byUid = new Map(nodes.map((n) => [n.uid, n]));
    const key = (r: Row, i: number) => (byPosition ? `#${i + 1}` : r[pk]);
    const out: Slot[] = rows.map((r, i) => ({ uid: key(r, i), row: r, node: byUid.get(key(r, i)) }));
    for (const n of nodes) if (!out.some((s) => s.uid === n.uid)) out.push({ uid: n.uid, node: n });
    return out;
  }, [rows, nodes, pk, byPosition]);

  const layout = useMemo(() => {
    const placed = new Map<string, Placed>();
    const top = PAD + HEAD_H + ROWS_TOP;
    let y = top;
    const centers: number[] = [];
    for (const s of slots) {
      const k = Math.max(1, s.node?.objects.length ?? 1);
      const blockH = Math.max(NODE_H, k * PITCH - (PITCH - CARD_H));
      const cy = y + blockH / 2;
      centers.push(cy);
      placed.set(`tag:${s.uid}`, { x: COL.tag.x, y: cy - CARD_H / 2, w: COL.tag.w, h: CARD_H });
      placed.set(`node:${s.uid}`, { x: COL.node.x, y: cy - NODE_H / 2, w: COL.node.w, h: NODE_H });
      s.node?.objects.forEach((o, j) => placed.set(`res:${s.uid}/${o.id}`, { x: COL.res.x, y: y + j * PITCH, w: COL.res.w, h: CARD_H }));
      y += blockH + GAP;
    }
    const bottom = Math.max(y - GAP, top + CARD_H);
    const mid = centers.length ? (Math.min(...centers) + Math.max(...centers)) / 2 : top + CARD_H / 2;
    placed.set('db', { x: COL.table.x, y: PAD, w: COL.table.w, h: bottom + 8 - PAD });
    const hubH = hubWarning ? NODE_H + 14 : NODE_H;
    placed.set('hub', { x: COL.hub.x, y: mid - hubH / 2, w: COL.hub.w, h: hubH });
    // An unlinked form carries one more line: the hub it names instead.
    const formH = linked ? NODE_H : NODE_H + 14;
    placed.set('form', { x: COL.form.x, y: mid - formH / 2, w: COL.form.w, h: formH });
    // Tables the hub does not read: below its table, with no edge, so the database is shown whole.
    let oy = bottom + 8 + GAP;
    for (const o of others) {
      placed.set(`other:${o.name}`, { x: COL.table.x, y: oy, w: COL.table.w, h: HEAD_H + 18 });
      oy += HEAD_H + 18 + 8;
    }
    return { placed, height: (others.length ? oy - 8 : bottom) + PAD };
  }, [slots, others, linked, hubWarning]);

  const P = (k: string) => layout.placed.get(k)!;
  const right = (p: Placed) => [p.x + p.w, p.y + p.h / 2] as const;
  const left = (p: Placed) => [p.x, p.y + p.h / 2] as const;
  const runtimeState = (n: RenderedNode) => runtime && (runtime[n.name] ?? 'pending');
  const nodeTone = (n: RenderedNode) => {
    const status = runtimeState(n);
    if (!nodeOk(n) || status === 'failed' || status === 'unavailable') return 'fail';
    if (!status || status === 'ready') return 'ok';
    return status === 'removing' ? 'gone' : 'idle';
  };

  type Edge = { key: string; d: string; tone: 'row' | 'base' | 'ok' | 'fail' | 'skip' | 'gone' | 'idle'; draw: boolean; flow: boolean };
  const edges: Edge[] = [{ key: 'hub-form', d: curve(...right(P('hub')), ...left(P('form'))), tone: linked ? 'base' : 'idle', draw: false, flow: syncing && linked }];
  for (const s of slots) {
    const tag = P(`tag:${s.uid}`);
    const np = P(`node:${s.uid}`);
    const n = s.node;
    const gone = !!n && leaving.has(n.name);
    const isNew = !!n && fresh.has(n.name);
    const on = s.row ? isActive(s.row[active]) : false;
    // the hub reads every row; only an active one gets a LynqNode from the form
    if (s.row) edges.push({ key: `r-${s.uid}`, d: curve(...right(tag), ...left(P('hub'))), tone: on ? 'row' : 'idle', draw: false, flow: syncing && on });
    // an inactive row has no card on the node side, so no edge to one either; neither does any row
    // when the form names another hub, since Lynq renders nothing for it
    if (n || (on && linked)) {
      edges.push({
        key: `f-${s.uid}`,
        d: curve(...right(P('form')), ...left(np)),
        tone: !n ? 'idle' : gone ? 'gone' : nodeTone(n),
        draw: isNew,
        flow: syncing && on && !gone,
      });
    }
    for (const o of n?.objects ?? []) {
      edges.push({
        key: `n-${s.uid}-${o.id}`,
        d: curve(...right(np), ...left(P(`res:${s.uid}/${o.id}`))),
        tone: gone ? 'gone' : o.error ? 'fail' : o.skippedFor ? 'skip' : nodeTone(n!),
        draw: isNew,
        flow: false,
      });
    }
  }

  const failing = nodes.filter((n) => !leaving.has(n.name) && !nodeOk(n));
  const firstBad = failing[0];
  const firstBadObj = firstBad?.objects.find((o) => o.error) ?? firstBad?.objects.find((o) => o.skippedFor);
  const sel = selected && nodes.find((n) => n.name === selected.node);
  const selObj = sel && selected?.object ? sel.objects.find((o) => o.id === selected.object) : undefined;
  const at = (p: Placed): CSSProperties => ({ transform: `translate(${p.x}px, ${p.y}px)`, width: p.w, height: p.h });

  return (
    <div ref={boxRef} className={`relative h-full overflow-auto bg-[radial-gradient(var(--lynq-border)_1px,transparent_1px)] [background-size:22px_22px] ${fitPane ? 'min-h-0' : 'min-h-[320px]'}`}>
      <div className="relative" style={{ width: WIDTH * scale + PAD * 2, height: layout.height * scale }}>
        <div className="absolute top-0 left-0" style={{ width: WIDTH, height: layout.height, transform: `translateX(${PAD}px) scale(${scale})`, transformOrigin: '0 0' }}>
          <svg aria-hidden className="absolute inset-0 overflow-visible" width={WIDTH} height={layout.height}>
            {edges.map((e) => (
              <path
                key={e.key}
                d={e.d}
                pathLength={e.draw ? 1 : undefined}
                style={{ d: `path('${e.d}')` } as CSSProperties}
                className={`topo-edge topo-${e.tone} ${e.draw ? 'topo-draw' : ''} ${e.flow ? 'topo-flow' : ''}`}
              />
            ))}
          </svg>

          {/* the table: its header, then its rows (placed with the slots below) */}
          <div style={at(P('db'))} className="topo-card topo-static rounded-xl border border-kind-row/40 bg-[color-mix(in_srgb,var(--lynq-kind-row)_4%,var(--lynq-surface))]" />
          <div
            style={{ transform: `translate(${COL.table.x}px, ${PAD}px)`, width: COL.table.w, height: HEAD_H }}
            className="topo-card topo-static flex items-center gap-2 border-b border-kind-row/30 px-3"
          >
            <svg aria-hidden viewBox="0 0 40 30" className="h-6 w-8 shrink-0 text-kind-row">
              <path d="M4 6v18c0 2.8 7.2 5 16 5s16-2.2 16-5V6" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.5" />
              <path d="M4 15c0 2.8 7.2 5 16 5s16-2.2 16-5" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
              {/* the lid last, so the body does not cover its outline; only its fill is faint */}
              <ellipse cx="20" cy="6" rx="16" ry="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <span className="truncate font-mono text-xs font-semibold">{mapping.table}</span>
            <span className={`ml-auto shrink-0 font-mono text-[10px] ${hubWarning ? 'text-status-failed' : 'text-lynq-muted'}`}>
              {rows.length} {t.rows}
            </span>
          </div>

          {/* hub and form */}
          <div style={at(P('hub'))} className="topo-card flex flex-col justify-center rounded-lg border border-kind-hub/60 bg-[color-mix(in_srgb,var(--lynq-kind-hub)_10%,var(--lynq-surface))] px-3">
            <span className="font-mono text-[10px] uppercase tracking-widest text-kind-hub">LynqHub</span>
            <span className="truncate font-mono text-sm font-semibold">{hubName}</span>
            {hubWarning && (
              <span title={hubWarning} className="truncate font-mono text-[10px] text-status-failed">
                {hubWarning}
              </span>
            )}
          </div>
          <div style={at(P('form'))} className="topo-card flex flex-col justify-center rounded-lg border border-kind-form/60 bg-[color-mix(in_srgb,var(--lynq-kind-form)_10%,var(--lynq-surface))] px-3">
            <span className="font-mono text-[10px] uppercase tracking-widest text-kind-form">LynqForm</span>
            <span className="truncate font-mono text-sm font-semibold">{formName}</span>
            {!linked && (
              <span title={fmt(t.notLinked, { hubId: formHubId })} className="truncate font-mono text-[10px] text-status-failed">
                {fmt(t.notLinked, { hubId: formHubId })}
              </span>
            )}
          </div>

          {others.map((o) => (
            <button
              key={`other:${o.name}`}
              type="button"
              style={at(P(`other:${o.name}`))}
              onClick={() => onSelectTable?.(o.name)}
              title={t.unread}
              className="topo-card flex flex-col justify-center gap-0.5 rounded-xl border border-dashed border-kind-row/50 bg-lynq-surface px-3 text-left hover:border-kind-row"
            >
              <span className="flex items-center gap-2">
                <span aria-hidden className="text-[10px] text-kind-row">⛁</span>
                <span className="truncate font-mono text-xs font-semibold">{o.name}</span>
                <span className="ml-auto shrink-0 font-mono text-[10px] text-lynq-muted">
                  {o.rows === null ? '—' : `${o.rows} ${t.rows}`}
                </span>
              </span>
              <span className="truncate text-[10px] text-lynq-muted">{t.unread}</span>
            </button>
          ))}

          {slots.map((s) => {
            const n = s.node;
            const on = s.row ? isActive(s.row[active]) : false;
            const fading = !!n && leaving.has(n.name);
            const tone = n ? nodeTone(n) : 'idle';
            const gone = fading || tone === 'gone';
            const ok = tone === 'ok';
            const blocked = tone === 'fail';
            const status = n && runtimeState(n);
            const anim = fading ? 'node-leave' : n && fresh.has(n.name) ? 'topo-enter' : '';
            return (
              <div key={`slot:${s.uid}`} className="contents">
                {/* the row: id · extra · active, as table cells */}
                <button
                  type="button"
                  style={at(P(`tag:${s.uid}`))}
                  disabled={!s.row || byPosition}
                  onClick={() => s.row && !byPosition && onToggleRow?.(s.uid, !on)}
                  title={on ? t.toggleOff : t.toggleOn}
                  className={`topo-card grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 overflow-hidden rounded-md border pr-1 pl-2 font-mono text-xs ${
                    on ? 'border-kind-row/60 bg-[color-mix(in_srgb,var(--lynq-kind-row)_9%,var(--lynq-surface))]' : 'border-dashed border-lynq-border bg-lynq-surface text-lynq-muted'
                  } ${!s.row ? 'opacity-50' : 'hover:border-kind-row'}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span aria-hidden className="text-[10px] text-kind-row">⛁</span>
                    <span className="truncate font-semibold">{byPosition && s.row ? (Object.values(s.row)[0] ?? s.uid) : s.uid}</span>
                  </span>
                  <span className="truncate text-[10.5px] text-lynq-muted">{extra && s.row ? s.row[extra] : ''}</span>
                  <span
                    className={`min-w-6 rounded px-1.5 text-center text-[11px] font-semibold tabular-nums ${
                      on ? 'bg-kind-row text-[#1a1203]' : 'border border-lynq-border text-lynq-muted'
                    }`}
                  >
                    {s.row?.[active] ?? '–'}
                  </span>
                </button>

                {/* what the row became */}
                {n ? (
                  <button
                    type="button"
                    style={at(P(`node:${s.uid}`))}
                    onClick={() => setSelected({ node: n.name })}
                    className={`topo-card ${anim} ${!gone && blocked ? 'topo-alarm' : ''} flex flex-col justify-center rounded-lg border px-3 text-left ${
                      gone || tone === 'idle'
                        ? 'border-dashed border-lynq-border bg-lynq-surface'
                        : ok
                          ? 'border-kind-node/70 bg-[color-mix(in_srgb,var(--lynq-kind-node)_12%,var(--lynq-surface))]'
                          : 'border-status-failed bg-[color-mix(in_srgb,var(--lynq-status-failed)_10%,var(--lynq-surface))]'
                    } ${selected?.node === n.name && !selected.object ? 'ring-2 ring-lynq-primary' : ''}`}
                  >
                    <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-lynq-muted">
                      <span aria-hidden className={`size-1.5 rounded-full ${gone || tone === 'idle' ? 'bg-lynq-muted' : ok ? 'bg-status-ready' : 'bg-status-failed'}`} />
                      {gone ? t.deleting : ok ? t.ready : status === 'render-only' ? 'Render only' : status === 'unavailable' ? 'Unavailable' : blocked ? t.degraded : t.pending}
                    </span>
                    <span className="truncate font-mono text-sm font-semibold">{n.name}</span>
                  </button>
                ) : on && linked ? (
                  // An active row the engine has not rendered yet. An inactive row has no card: its
                  // `activate` value already says why nothing is next to it.
                  <div
                    style={at(P(`node:${s.uid}`))}
                    className="topo-card topo-enter flex flex-col justify-center rounded-lg border border-dashed border-lynq-border px-3 text-lynq-muted"
                  >
                    <span className="font-mono text-[10px] uppercase tracking-widest">{t.pending}</span>
                    <span className="truncate text-xs">…</span>
                  </div>
                ) : null}

                {n?.objects.map((o) => (
                  <button
                    key={`res:${s.uid}/${o.id}`}
                    type="button"
                    style={at(P(`res:${s.uid}/${o.id}`))}
                    onClick={() => setSelected({ node: n.name, object: o.id })}
                    title={o.error ?? (o.skippedFor ? `${t.skipped}: ${o.skippedFor}` : `${o.kind}/${o.name}`)}
                    className={`topo-card ${anim} ${o.error ? 'topo-alarm' : ''} flex items-center gap-2 rounded-md border px-2.5 text-left font-mono text-xs ${
                      o.error
                        ? 'border-status-failed bg-[color-mix(in_srgb,var(--lynq-status-failed)_14%,var(--lynq-surface))] text-status-failed'
                        : o.skippedFor
                          ? 'border-dashed border-status-skipped text-lynq-muted'
                          : 'border-lynq-border bg-lynq-surface'
                    } ${selected?.node === n.name && selected.object === o.id ? 'ring-2 ring-lynq-primary' : ''}`}
                  >
                    <span className="text-[10px] text-lynq-muted">{o.kind}</span>
                    <span className="truncate">{o.name}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      {/* what broke, in words: the graph alone is easy to misread */}
      {firstBad && (
        <div role="alert" className="topo-enter sticky bottom-12 left-0 z-10 mx-3 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-status-failed bg-[color-mix(in_srgb,var(--lynq-status-failed)_14%,var(--lynq-surface))] px-3 py-2 text-xs shadow-lg">
          <span className="font-semibold text-status-failed">⚠ {fmt(t.alertTitle, { n: failing.length })}</span>
          {firstBadObj && (
            <span className="min-w-0 flex-1 truncate font-mono text-lynq-fg">
              {firstBadObj.kind}/{firstBadObj.name}: {firstBadObj.error ? reason(firstBadObj.error) : `${t.skipped} (${firstBadObj.skippedFor})`}
            </span>
          )}
          <button
            type="button"
            onClick={() => setSelected({ node: firstBad.name, object: firstBadObj?.id })}
            className="rounded-full border border-status-failed px-2.5 py-0.5 font-medium text-status-failed hover:bg-status-failed hover:text-white"
          >
            {t.details}
          </button>
        </div>
      )}

      {/* column labels */}
      <div aria-hidden className="pointer-events-none sticky bottom-2 left-0 mt-2 flex justify-end px-3">
        <span className="max-w-full truncate rounded-full border border-lynq-border bg-lynq-surface/90 px-2.5 py-1 font-mono text-[10px] text-lynq-muted">{t.select}</span>
      </div>

      {/* details */}
      {sel && (
        <aside className="absolute top-3 right-3 z-10 flex max-h-[calc(100%-1.5rem)] w-[min(420px,calc(100%-1.5rem))] flex-col overflow-hidden rounded-lg border border-lynq-border bg-lynq-surface shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-lynq-border px-3 py-2">
            <span className="truncate font-mono text-xs font-semibold">{selObj ? `${selObj.kind} ${selObj.name}` : `LynqNode ${sel.name}`}</span>
            <button type="button" onClick={() => setSelected(null)} className="rounded px-2 text-xs text-lynq-muted hover:text-lynq-fg">
              {t.close}
            </button>
          </div>
          <div className="min-h-0 overflow-auto p-3 font-mono text-xs leading-relaxed">
            {selObj ? (
              <>
                {selObj.skippedFor && <p className="mb-2 rounded border border-dashed border-status-skipped px-2 py-1 font-sans">{t.skipped}: {selObj.skippedFor}</p>}
                {selObj.error ? (
                  <p className="font-sans text-status-failed">
                    <span className="font-semibold">{t.notApplied}:</span> <span className="font-mono">{selObj.error}</span>
                  </p>
                ) : (
                  <pre className="whitespace-pre">{stringify(selObj.manifest ?? {})}</pre>
                )}
              </>
            ) : (
              <pre className="whitespace-pre-wrap">
                {[
                  `uid: ${sel.uid}`,
                  `form: ${sel.form}`,
                  `namespace: ${sel.namespace}`,
                  ...(sel.error ? [`error: ${sel.error}`] : []),
                  'resources:',
                  ...sel.objects.map((o) => `  - ${o.kind}/${o.name}${o.error ? '  (failed)' : o.skippedFor ? '  (skipped)' : ''}`),
                ].join('\n')}
              </pre>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
