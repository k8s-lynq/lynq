// Shared dependency, told as a flow: "app-a" and "app-b" both wait for "secret" but not for each
// other. Tiles wait outside the LynqNode (dashed = not applied) and move in when Lynq applies them;
// the LynqNode is the frame and its color is its state. Minimal by design, like rollout-maxskew.tsx.
// Lynq applies secret first; a Secret is Ready as soon as it exists. In the same reconcile pass it
// then applies app-a and app-b, one after the other (sorted by id) — not concurrently. Neither
// waits for the other: app-b turns Ready before app-a.
// Verified against internal/graph/dependency.go (TopologicalSort: level by level, ids sorted with
// sort.Strings within a level, ~121–144), internal/controller/lynqnode_controller.go (the apply loop
// is sequential in one reconcile; a resource is blocked only by its own dependIds, ~300–350;
// readiness is checked right after each apply, ~479, so a Ready dependency unblocks its dependents
// in the same pass) and internal/readiness/checker.go (~97: ConfigMap/Secret/ServiceAccount are
// Ready once they exist).
import { useCurrentFrame } from 'remotion';
import { Callout, Scene, Tile, pop, sec, springIn, type Step, type TileState } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 21.5;
const FULL = { x: 640, y: 296, scale: 1 };

const STEPS: Step[] = [
  { at: 0, say: 'app-a and app-b both need secret.', focus: FULL },
  { at: 3, say: 'But not each other.', focus: FULL },
  { at: 6, say: 'secret goes in. Ready at once.', focus: FULL },
  { at: 9, say: 'Same pass: app-a, then app-b.', focus: FULL },
  { at: 12.5, say: 'app-b is Ready first.', focus: FULL },
  { at: 15.5, say: 'app-a is Ready too.', focus: FULL },
  { at: 18.5, say: 'The LynqNode is Ready.', focus: FULL },
];

export const dependencyParallelMeta = {
  id: 'dependency-parallel',
  title: 'Independent resources do not wait for each other',
  caption: 'resources that share a dependency, but not each other, are applied in the same pass',
  alt:
    'A LynqNode owns a Secret named secret and two Deployments, app-a and app-b, both with dependIds: [secret] and no dependency between them. ' +
    'Step by step: app-a and app-b both need secret, but not each other, so they sit at the same level of the dependency graph. ' +
    'Lynq applies secret first; it moves into the LynqNode and is Ready at once, because a Secret is Ready as soon as it exists. ' +
    'In the same reconcile pass Lynq then applies app-a and then app-b, one after the other in id order; both roll out (not ready yet). ' +
    'app-b turns Ready while app-a is still rolling out: it never waited for app-a. app-a then turns Ready on its own. ' +
    'All three are Ready, so the LynqNode turns Ready.',
  durationInSeconds: TOTAL,
  posterSeconds: 14,
};

// World coordinates (1280 × 592 below the narration band).
const S = 116;
const ZONE = { x: 500, y: 60, w: 540, h: 400 };
const POS = {
  secret: { out: { x: 90, y: 202 }, in: { x: 550, y: 202 } },
  a: { out: { x: 270, y: 102 }, in: { x: 850, y: 102 } },
  b: { out: { x: 270, y: 302 }, in: { x: 850, y: 302 } },
};

const lerp = (p: { out: { x: number; y: number }; in: { x: number; y: number } }, k: number) => ({
  x: p.out.x + (p.in.x - p.out.x) * k,
  y: p.out.y + (p.in.y - p.out.y) * k,
});

export function DependencyParallel({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const at = (s: number) => frame >= sec(s);

  const appear = springIn(frame, 0.3);
  const linkIn = springIn(frame, 1.0, 0.8);
  const noLink = springIn(frame, 3.3, 0.5) * (1 - springIn(frame, 6.2, 0.5));

  const secretIn = springIn(frame, 6.3, 0.7);
  const aIn = springIn(frame, 9.3, 0.7);
  const bIn = springIn(frame, 9.9, 0.7);
  const bReadyAt = 12.7;
  const aReadyAt = 15.7;
  const nodeReadyAt = 18.7;

  const secret = lerp(POS.secret, secretIn);
  const a = lerp(POS.a, aIn);
  const b = lerp(POS.b, bIn);

  const secretState: TileState = secretIn < 0.5 ? 'waiting' : 'ready';
  const appState = (k: number, readyAt: number): TileState => (k < 0.5 ? 'waiting' : at(readyAt) ? 'ready' : 'updating');
  const nodeColor = at(nodeReadyAt) ? t.primary : secretIn > 0.5 ? t.status.progressing : t.border;

  const mid = (p: { x: number; y: number }) => ({ x: p.x + S / 2, y: p.y + S / 2 });
  /** Center to center, trimmed where the line leaves each tile, so it never crosses a tile. */
  const edge = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const c1 = mid(from);
    const c2 = mid(to);
    const a = Math.atan2(c2.y - c1.y, c2.x - c1.x);
    const r = S / 2 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    return {
      from: { x: c1.x + r * Math.cos(a), y: c1.y + r * Math.sin(a) },
      to: { x: c2.x - r * Math.cos(a), y: c2.y - r * Math.sin(a) },
    };
  };
  const ea = edge(a, secret);
  const eb = edge(b, secret);

  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={dependencyParallelMeta.caption} total={TOTAL}>
      <NodeZone t={t} color={nodeColor} appear={appear} scale={pop(frame, nodeReadyAt)} />

      <Link t={t} from={ea.from} to={ea.to} draw={linkIn} />
      <Link t={t} from={eb.from} to={eb.to} draw={linkIn} />
      <NoLink t={t} top={mid(POS.a.out).y + S / 2} bottom={mid(POS.b.out).y - S / 2} x={mid(POS.a.out).x} p={noLink} />

      <Named t={t} x={secret.x} y={secret.y} state={secretState} label="secret" appear={appear} scale={pop(frame, 6.65)} />
      <Named t={t} x={a.x} y={a.y} state={appState(aIn, aReadyAt)} label="app-a" appear={appear} scale={pop(frame, aReadyAt)} />
      <Named t={t} x={b.x} y={b.y} state={appState(bIn, bReadyAt)} label="app-b" appear={appear} scale={pop(frame, bReadyAt)} />

      <Callout t={t} x={POS.a.in.x + S / 2} y={POS.a.in.y + S + 34} text="rolling out" color={t.status.progressing} frame={frame} fromSec={12.9} toSec={15.5} />
      <Callout t={t} x={ZONE.x + ZONE.w / 2} y={ZONE.y + ZONE.h + 44} text="Ready" color={t.primary} frame={frame} fromSec={18.9} toSec={TOTAL} />
    </Scene>
  );
}

/** The LynqNode as a frame around the resources it has applied. Its border color is its state. */
function NodeZone({ t, color, appear, scale }: { t: Theme; color: string; appear: number; scale: number }) {
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: ZONE.x,
          top: ZONE.y,
          width: ZONE.w,
          height: ZONE.h,
          borderRadius: 26,
          border: `3px solid ${color}`,
          background: `${color}12`,
          opacity: appear,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: ZONE.x + ZONE.w / 2,
          top: ZONE.y - 46,
          translate: '-50% 0',
          scale: String(scale),
          opacity: appear,
          fontFamily: t.font.mono,
          fontSize: 28,
          fontWeight: 700,
          color: color === t.border ? t.muted : color,
          whiteSpace: 'nowrap',
        }}
      >
        LynqNode
      </div>
    </>
  );
}

/** A kit Tile with a short name in it (the kit label grows with the tile; names here stay at 28 px). */
function Named({ t, x, y, state, label, appear, scale = 1 }: {
  t: Theme; x: number; y: number; state: TileState; label: string; appear: number; scale?: number;
}) {
  const solid = state === 'ready' || state === 'updating' || state === 'stuck';
  return (
    <>
      <Tile t={t} x={x} y={y} size={S} state={state} appear={appear} scale={scale} />
      <div
        style={{
          position: 'absolute',
          left: x,
          top: y,
          width: S,
          height: S,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          scale: String((0.6 + 0.4 * appear) * scale),
          opacity: appear,
          fontFamily: t.font.mono,
          fontSize: 28,
          fontWeight: 700,
          color: solid ? t.bg : t.fg,
        }}
      >
        {label}
      </div>
    </>
  );
}

/** A dependency: a dashed arrow from the dependent to what it needs. */
function Link({ t, from, to, draw }: { t: Theme; from: { x: number; y: number }; to: { x: number; y: number }; draw: number }) {
  if (draw <= 0) return null;
  const pad = 12;
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  const x1 = from.x + pad * Math.cos(a);
  const y1 = from.y + pad * Math.sin(a);
  const x2 = to.x - pad * Math.cos(a);
  const y2 = to.y - pad * Math.sin(a);
  const hd = 18;
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible' }} width={1} height={1} aria-hidden>
      <line x1={x1} y1={y1} x2={x1 + (x2 - x1) * draw} y2={y1 + (y2 - y1) * draw} stroke={t.muted} strokeWidth={4} strokeDasharray="10 10" strokeLinecap="round" />
      {draw > 0.98 ? (
        <polygon
          points={`${x2},${y2} ${x2 - hd * Math.cos(a - 0.45)},${y2 - hd * Math.sin(a - 0.45)} ${x2 - hd * Math.cos(a + 0.45)},${y2 - hd * Math.sin(a + 0.45)}`}
          fill={t.muted}
        />
      ) : null}
    </svg>
  );
}

/** "No link" between two tiles: a short dashed line, crossed out. */
function NoLink({ t, x, top, bottom, p }: { t: Theme; x: number; top: number; bottom: number; p: number }) {
  if (p <= 0.01) return null;
  const my = (top + bottom) / 2;
  const r = 20;
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible', opacity: p }} width={1} height={1} aria-hidden>
      <line x1={x} y1={top + 12} x2={x} y2={bottom - 12} stroke={t.muted} strokeWidth={4} strokeDasharray="8 8" strokeLinecap="round" />
      <line x1={x - r} y1={my - r} x2={x + r} y2={my + r} stroke={t.status.failed} strokeWidth={6} strokeLinecap="round" />
      <line x1={x + r} y1={my - r} x2={x - r} y2={my + r} stroke={t.status.failed} strokeWidth={6} strokeLinecap="round" />
    </svg>
  );
}
