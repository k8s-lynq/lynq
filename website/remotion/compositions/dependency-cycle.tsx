// A dependency cycle, told as a flow: "a" waits for "b" and "b" waits for "a". The two dashed
// arrows close into a loop that turns red; neither tile ever moves into the LynqNode (the frame,
// whose color is its state), and the LynqNode turns red: Degraded. Minimal by design, like
// rollout-maxskew.tsx. This is the path without the admission webhook; with the webhook installed
// the LynqForm is rejected before it is stored (said in the alt).
// Verified against internal/graph/dependency.go (BuildGraph → Validate → detectCycles ~88–115:
// "circular dependency detected"), internal/controller/lynqnode_controller.go (~1969–1980:
// BuildGraph error → Ready=False/DependencyError, Degraded=True/DependencyCycle, return before any
// apply), internal/controller/lynqform_controller.go (~161: DependencyValidationFailed event;
// ~391: Valid=False), internal/controller/lynqhub_controller.go (does not read the form's Valid
// condition, so nodes are still created) and api/v1/lynqform_webhook.go (~141, ~213–240: cycle
// check on admission).
import { useCurrentFrame } from 'remotion';
import { Callout, Scene, Tile, edge, ink, pop, sec, springIn, type Step, type TileState } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 16;
const FULL = { x: 640, y: 296, scale: 1 };

const STEPS: Step[] = [
  { at: 0, say: 'a waits for b.', focus: FULL },
  { at: 3, say: '…and b waits for a.', focus: FULL },
  { at: 6, say: 'A loop: neither can go first.', focus: FULL },
  { at: 9.5, say: 'Nothing is applied.', focus: FULL },
  { at: 12.5, say: 'The LynqNode is Degraded.', focus: FULL },
];

export const dependencyCycleMeta = {
  id: 'dependency-cycle',
  title: 'A dependency cycle is rejected',
  caption: 'a cycle in dependIds has no apply order, so nothing is applied and the LynqNode is Degraded',
  alt:
    'A LynqForm declares two resources: a with dependIds [b], and b with dependIds [a]. ' +
    'Step by step: a waits for b; then b waits for a, which closes a loop. Both arrows turn red: there is no order to apply the resources in, so neither can go first. ' +
    'Nothing is applied: neither resource enters the LynqNode. The LynqForm fails validation (Valid False, DependencyValidationFailed: circular dependency detected). ' +
    'The LynqNode turns Degraded: Ready False with reason DependencyError, and Degraded True with reason DependencyCycle. ' +
    'This shows a cluster without the admission webhook; with the webhook installed, the LynqForm is rejected when it is created or updated and is never stored.',
  durationInSeconds: TOTAL,
  posterSeconds: 14,
};

// World coordinates (1280 × 592 below the narration band).
const S = 116;
const A = { x: 230, y: 90 };
const B = { x: 230, y: 320 };
const ZONE = { x: 640, y: 60, w: 400, h: 400 };
const BULGE = 120; // how far the loop's arcs swing out to each side

export function DependencyCycle({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const at = (s: number) => frame >= sec(s);

  const appear = springIn(frame, 0.3);
  const abIn = springIn(frame, 0.7, 0.9);
  const baIn = springIn(frame, 3.3, 0.9);
  const loopAt = 6.3;
  const offAt = 9.8;
  const degradedAt = 12.8;

  const loopColor = at(loopAt) ? t.status.failed : t.muted;
  const tileState: TileState = at(offAt) ? 'off' : 'waiting';
  const ring = at(loopAt) && !at(offAt) ? t.status.failed : undefined;
  const nodeColor = at(degradedAt) ? t.status.failed : t.border;

  const yTop = A.y + S - 26; // arcs leave/enter the tiles near their facing corners
  const yBot = B.y + 26;

  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={dependencyCycleMeta.caption} total={TOTAL}>
      <NodeZone t={t} color={nodeColor} appear={appear} scale={pop(frame, degradedAt)} />

      {/* a → b on the right, b → a on the left: together a loop */}
      <Arc from={{ x: A.x + S, y: yTop }} to={{ x: B.x + S, y: yBot }} side={1} draw={abIn} color={loopColor} />
      <Arc from={{ x: B.x, y: yBot }} to={{ x: A.x, y: yTop }} side={-1} draw={baIn} color={loopColor} />

      <Named t={t} x={A.x} y={A.y} state={tileState} label="a" appear={appear} scale={pop(frame, loopAt)} ring={ring} />
      <Named t={t} x={B.x} y={B.y} state={tileState} label="b" appear={appear} scale={pop(frame, loopAt)} ring={ring} />

      <Callout t={t} x={ZONE.x + ZONE.w / 2} y={ZONE.y + ZONE.h / 2} text="nothing applied" color={t.muted} frame={frame} fromSec={10.0} toSec={TOTAL} />
      <Callout t={t} x={ZONE.x + ZONE.w / 2} y={ZONE.y + ZONE.h + 44} text="Degraded" color={t.status.failed} frame={frame} fromSec={13.0} toSec={TOTAL} />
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
          border: `1.5px solid ${edge(color, color === t.border ? 100 : 40)}`,
          background: edge(color, 5),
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
          fontWeight: 600,
          color: color === t.border ? t.muted : ink(t, color),
          whiteSpace: 'nowrap',
        }}
      >
        LynqNode
      </div>
    </>
  );
}

/** A kit Tile with a short name in it (the kit label grows with the tile; names here stay fixed). */
function Named({ t, x, y, state, label, appear, scale = 1, ring }: {
  t: Theme; x: number; y: number; state: TileState; label: string; appear: number; scale?: number; ring?: string;
}) {
  return (
    <>
      <Tile t={t} x={x} y={y} size={S} state={state} appear={appear} scale={scale} ring={ring} />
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
          opacity: appear * (state === 'off' ? 0.6 : 1),
          fontFamily: t.font.mono,
          fontSize: 34,
          fontWeight: 600,
          color: t.fg,
        }}
      >
        {label}
      </div>
    </>
  );
}

/** A dashed dependency arrow that bows out to one side (side 1 = right, -1 = left). */
function Arc({ from, to, side, draw, color }: {
  from: { x: number; y: number }; to: { x: number; y: number }; side: 1 | -1; draw: number; color: string;
}) {
  if (draw <= 0) return null;
  const cx = (from.x + to.x) / 2 + side * BULGE;
  const cy = (from.y + to.y) / 2;
  // The part of the curve drawn so far (de Casteljau split at `draw`).
  const l = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: p.x + (q.x - p.x) * draw, y: p.y + (q.y - p.y) * draw });
  const c1 = l(from, { x: cx, y: cy });
  const end = l(c1, l({ x: cx, y: cy }, to));
  const a = Math.atan2(to.y - cy, to.x - cx);
  const hd = 14;
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible' }} width={1} height={1} aria-hidden>
      <path
        d={`M ${from.x} ${from.y} Q ${c1.x} ${c1.y} ${end.x} ${end.y}`}
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        strokeDasharray="6 8"
        strokeLinecap="round"
      />
      {draw > 0.98 ? (
        <polygon
          points={`${to.x},${to.y} ${to.x - hd * Math.cos(a - 0.45)},${to.y - hd * Math.sin(a - 0.45)} ${to.x - hd * Math.cos(a + 0.45)},${to.y - hd * Math.sin(a + 0.45)}`}
          fill={color}
        />
      ) : null}
    </svg>
  );
}
