// An animated state diagram drawn like the site's Mermaid diagrams (.lynq-diagram in
// app/global.css), for videos without narration: <Scene silent><StateDiagram /></Scene>.
// How to tell a story with it: .claude/skills/lynq-visuals/SKILL.md, "Silent state diagram".
import { interpolate, spring } from 'remotion';
import { between, edge, fit, sec, springIn, tint } from './kit';
import { useTr } from './strings';
import { FPS, type Theme } from './theme';

export interface Point { x: number; y: number }

/**
 * `rest` is the Mermaid look; `wait` dims a state not reached yet; `run` is amber and, on an
 * `added` state, fills until the next change; `done` turns an added state teal; `fail` is red.
 */
export type DiagramState = 'rest' | 'wait' | 'run' | 'done' | 'fail';

export interface DiagramNode extends Point {
  /** When it appears, in seconds. */
  appear: number;
  label?: string;
  /** A short example under the label, in mono ("migrate"). */
  sub?: string;
  /** What the feature adds to the diagram: purple, and it pops in. */
  added?: boolean;
  /** Mermaid's [*]: where the flow starts or ends. */
  circle?: 'start' | 'end';
  /** Position before the diagram grows (`growAt`). */
  before?: Point;
  /** [seconds, state] changes, in order. Every `run` needs a change after it. */
  states?: [number, DiagramState][];
}

export interface DiagramEdge<Id extends string> {
  from: Id;
  to: Id;
  /** Removed at this time, when an added state takes its place. */
  until?: number;
  /** Times at which a dot travels along it: what caused the next state. */
  packets?: number[];
  /** A condition chip on the edge. Keep it to the event that starts the flow. */
  label?: string;
  /** Horizontal shift of either end, so two edges of one state do not overlap. */
  dx?: { from?: number; to?: number };
  /** Control points of a curve that goes around other states. */
  via?: [Point, Point];
  /** [from, until] seconds during which the edge is red. */
  fail?: [number, number];
}

const W = 230;
const halfH = (n: DiagramNode) => (n.circle ? 16 : n.sub ? 52 : 42);

export function StateDiagram<Id extends string>({ t, frame, nodes, edges, growAt = 0 }: {
  t: Theme; frame: number; nodes: Record<Id, DiagramNode>; edges: readonly DiagramEdge<Id>[]; growAt?: number;
}) {
  const grow = springIn(frame, growAt, 0.9);
  const pos = ({ x, y, before = { x, y } }: DiagramNode): Point => ({
    x: before.x + (x - before.x) * grow,
    y: before.y + (y - before.y) * grow,
  });
  return (
    <>
      {edges.map(({ from, to, until, packets = [], label, dx = {}, via, fail }) => {
        if (until !== undefined && frame >= sec(until)) return null;
        const [a, b] = [pos(nodes[from]), pos(nodes[to])];
        const start = { x: a.x + (dx.from ?? 0), y: a.y + halfH(nodes[from]) };
        const end = { x: b.x + (dx.to ?? 0), y: b.y - halfH(nodes[to]) - 4 };
        const mid = (start.y + end.y) / 2;
        const [c1, c2] = via ?? [{ x: start.x, y: mid }, { x: end.x, y: mid }];
        return (
          <Edge
            key={`${from}-${to}`}
            t={t}
            curve={[start, c1, c2, end]}
            draw={springIn(frame, Math.max(nodes[from].appear, nodes[to].appear) + 0.1, 0.5)}
            packet={packets.map((s) => between(frame, s, s + 0.55)).find((p) => p > 0 && p < 1)}
            color={fail && frame >= sec(fail[0]) && frame < sec(fail[1]) ? t.status.failed : undefined}
            label={label}
          />
        );
      })}
      {(Object.keys(nodes) as Id[]).map((id) => (
        <Node key={id} t={t} frame={frame} n={nodes[id]} at={pos(nodes[id])} />
      ))}
    </>
  );
}

type Curve = [Point, Point, Point, Point];
const along = ([a, b, c, d]: Curve, p: number): Point => {
  const q = 1 - p;
  const mix = (k: 'x' | 'y') => q ** 3 * a[k] + 3 * q * q * p * b[k] + 3 * q * p * p * c[k] + p ** 3 * d[k];
  return { x: mix('x'), y: mix('y') };
};

function Edge({ t, curve, draw, packet, color, label }: {
  t: Theme; curve: Curve; draw: number; packet?: number; color?: string; label?: string;
}) {
  const text = useTr()(label);
  if (draw <= 0) return null;
  const [a, b, c, d] = curve;
  const stroke = color ?? `color-mix(in srgb, ${t.fg} 55%, ${t.bg})`;
  const turn = (Math.atan2(d.y - c.y, d.x - c.x) * 180) / Math.PI;
  const dot = packet === undefined ? null : along(curve, packet);
  const chip = along(curve, 0.45);
  return (
    <>
      <svg style={{ position: 'absolute', inset: 0, overflow: 'visible' }} width={1} height={1} aria-hidden>
        <path
          d={`M${a.x},${a.y} C${b.x},${b.y} ${c.x},${c.y} ${d.x},${d.y}`}
          pathLength={1} fill="none" stroke={stroke} strokeWidth={2} strokeDasharray={1} strokeDashoffset={1 - draw}
        />
        {draw > 0.95 ? <polygon points="0,0 -13,-6 -13,6" transform={`translate(${d.x} ${d.y}) rotate(${turn})`} fill={stroke} /> : null}
      </svg>
      {text ? (
        <div
          style={{
            position: 'absolute', left: chip.x, top: chip.y, translate: '-50% -50%', opacity: draw,
            padding: '0 12px', borderRadius: 8, background: t.bg, border: `1px solid ${t.border}`,
            fontSize: fit(text, 26, 172, 0.55), lineHeight: 1.3, whiteSpace: 'nowrap',
          }}
        >
          {text}
        </div>
      ) : null}
      {dot ? (
        <svg style={{ position: 'absolute', inset: 0, overflow: 'visible' }} width={1} height={1} aria-hidden>
          <circle cx={dot.x} cy={dot.y} r={8} fill={color ?? t.primary} stroke={t.bg} strokeWidth={2} />
        </svg>
      ) : null}
    </>
  );
}

function Node({ t, frame, n, at }: { t: Theme; frame: number; n: DiagramNode; at: Point }) {
  const tr = useTr();
  const label = tr(n.label);
  const sub = tr(n.sub);
  const local = frame - sec(n.appear);
  if (local < 0) return null;
  const p = n.added ? spring({ frame: local, fps: FPS, config: { damping: 11, stiffness: 180 } }) : springIn(frame, n.appear);
  const states = n.states ?? [];
  const i = states.findLastIndex(([s]) => frame >= sec(s));
  const state: DiagramState = i < 0 ? 'rest' : states[i][1];
  const was: DiagramState = i > 0 ? states[i - 1][1] : 'rest';
  const dim = (s: DiagramState) => (s === 'wait' ? 0.35 : 1);
  const opacity = dim(was) + (dim(state) - dim(was)) * (i < 0 ? 1 : springIn(frame, states[i][0], 0.4));
  const color = state === 'run' ? t.status.progressing : state === 'fail' ? t.status.failed : n.added && state !== 'done' ? t.kind.form : t.primary;
  const h = halfH(n) * 2;
  const w = n.circle ? h : W;
  const fill = n.added && state === 'run' && states[i + 1]
    ? interpolate(frame, [sec(states[i][0]), sec(states[i + 1][0])], [0, 100], { extrapolateRight: 'clamp' })
    : 0;
  return (
    // The opaque back keeps edges from showing through a dimmed state.
    <div style={{ position: 'absolute', left: at.x - w / 2, top: at.y - h / 2, width: w, height: h, borderRadius: n.circle ? h : 10, background: t.bg, opacity: Math.min(1, p), scale: String(n.added ? p : 0.9 + 0.1 * p) }}>
      <div
        style={{
          position: 'absolute', inset: 0, overflow: 'hidden', borderRadius: 'inherit', opacity,
          border: `2px solid ${color}`, background: tint(t, color, 16),
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          fontSize: 34, fontWeight: 600, lineHeight: 1.2, color: t.fg, whiteSpace: 'nowrap',
        }}
      >
        {fill > 0 ? <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${fill}%`, background: edge(color, 30) }} /> : null}
        {n.circle === 'end' ? <div style={{ width: 14, height: 14, borderRadius: 14, background: color }} /> : null}
        {label ? <span style={{ position: 'relative', fontSize: fit(label, 34, W - 24, 0.55) }}>{label}</span> : null}
        {sub ? <span style={{ position: 'relative', fontFamily: t.font.mono, fontSize: fit(sub, 26, W - 24), fontWeight: 400, color: t.muted }}>{sub}</span> : null}
      </div>
    </div>
  );
}
