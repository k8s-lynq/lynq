// waitForReady, told as a flow: two resource tiles, "db" and "app", wait outside the LynqNode
// (dashed = not applied) and move in when Lynq applies them. The LynqNode is the frame; its color is
// its state (amber = not Ready yet, teal = Ready, red = Degraded). Minimal by design, like
// rollout-maxskew.tsx. Two scenarios:
// - ready:   db turns Ready, app is applied and turns Ready, the node is Ready.
// - timeout: db is not Ready within timeoutSeconds → ReadinessTimeout, db is failed, app is skipped
//            (skipOnDependencyFailure defaults to true → DependencySkipped), the node is Degraded.
// Verified against internal/controller/lynqnode_controller.go: failed dependency → DependencySkipped
// event (~326); not-ready dependency → blocked silently, no event (~343, ~491); ReadinessTimeout
// event after timeoutSeconds (~600–618); buildStatus (~1216–1242): not ready alone is
// Ready=False/NotAllResourcesReady with Degraded=False, failures make the node Degraded.
// api/v1/common_types.go: waitForReady default true, timeoutSeconds default 300,
// skipOnDependencyFailure default true.
import { useCurrentFrame } from 'remotion';
import { Callout, Scene, Tile, pop, sec, springIn, type Step, type TileState } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 20.5;
const FULL = { x: 640, y: 296, scale: 1 };

const SHARED: Step[] = [
  { at: 0, say: 'app depends on db.', focus: FULL },
  { at: 2.8, say: 'db is applied first.', focus: FULL },
  { at: 5.8, say: 'app waits. No event, no error.', focus: FULL },
];

const READY_STEPS: Step[] = [
  ...SHARED,
  { at: 9, say: 'db is Ready.', focus: FULL },
  { at: 11.8, say: 'Now app is applied.', focus: FULL },
  { at: 14.6, say: 'app is Ready.', focus: FULL },
  { at: 17.4, say: 'The LynqNode is Ready.', focus: FULL },
];

const TIMEOUT_STEPS: Step[] = [
  ...SHARED,
  { at: 9, say: 'Time is up: db failed.', focus: FULL },
  { at: 12.5, say: 'app is skipped, never applied.', focus: FULL },
  { at: 16, say: 'The LynqNode is Degraded.', focus: FULL },
];

export const dependencyWaitForReadyMeta = {
  id: 'dependency-wait-for-ready',
  title: 'waitForReady holds dependents back',
  caption: 'a dependent waits silently while its dependency is not ready, and is skipped if it times out',
  alt:
    'Two scenarios. A LynqNode owns two resources: db (waitForReady: true, timeoutSeconds: 300 by default) and app (dependIds: [db], skipOnDependencyFailure: true by default). ' +
    'Shared steps: app depends on db. Lynq applies db first; db moves into the LynqNode and is not ready yet while its readiness clock runs. app stays outside, not applied: it waits silently, with no event and no error, and the LynqNode is Ready False (NotAllResourcesReady) but not Degraded. ' +
    'Scenario db becomes Ready: db turns Ready, the clock stops; Lynq then applies app, which rolls out and turns Ready; the LynqNode turns Ready. ' +
    'Scenario db times out: timeoutSeconds pass and db is still not Ready, so Lynq emits ReadinessTimeout and db is failed. app is skipped instead of applied and Lynq emits DependencySkipped, because skipOnDependencyFailure defaults to true. Because a resource failed, the LynqNode turns Degraded (Ready False, ResourcesFailed; Degraded True, ResourceFailures).',
  durationInSeconds: TOTAL,
  posterSeconds: 7.5,
  scenarios: [
    { id: 'ready', label: 'db becomes Ready' },
    { id: 'timeout', label: 'db times out' },
  ],
};

// World coordinates (1280 × 592 below the narration band).
const S = 116;
const OUT_X = 150;
const ZONE = { x: 500, y: 60, w: 400, h: 400 };
const IN_X = ZONE.x + ZONE.w / 2 - S / 2;
const DB_Y = 110;
const APP_Y = 300;
const SIDE_X = 1090; // callouts right of the LynqNode

export function DependencyWaitForReady({ themeName = 'dark', scenario = 'ready' }: { themeName?: ThemeName; scenario?: string }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const timeout = scenario === 'timeout';
  const steps = timeout ? TIMEOUT_STEPS : READY_STEPS;
  const at = (s: number) => frame >= sec(s);

  const appear = springIn(frame, 0.3);
  const linkIn = springIn(frame, 1.0, 0.8);

  // db
  const dbIn = springIn(frame, 3.0, 0.7);
  const dbDoneAt = 9.2;
  const dbState: TileState = dbIn < 0.5 ? 'waiting' : at(dbDoneAt) ? (timeout ? 'stuck' : 'ready') : 'updating';
  const dbX = OUT_X + (IN_X - OUT_X) * dbIn;

  // app
  const appInAt = 12.0;
  const appReadyAt = 14.8;
  const skipAt = 12.7;
  const appIn = timeout ? 0 : springIn(frame, appInAt, 0.7);
  const appX = OUT_X + (IN_X - OUT_X) * appIn;
  const appState: TileState = timeout
    ? at(skipAt) ? 'off' : 'waiting'
    : appIn < 0.5 ? 'waiting' : at(appReadyAt) ? 'ready' : 'updating';
  // app pulses gently while it waits outside.
  const waiting = at(5.8) && !at(timeout ? skipAt : appInAt);
  const pulse = waiting ? 0.5 + 0.5 * Math.sin((frame / 30) * Math.PI * 1.6) : 0;
  const skipX = timeout ? springIn(frame, skipAt, 0.5) : 0; // app is skipped: ghosted and struck through

  // the LynqNode: gray until something is applied, amber while not Ready, then teal or red.
  const nodeDoneAt = timeout ? 16.2 : 17.6;
  const nodeColor = at(nodeDoneAt) ? (timeout ? t.status.failed : t.primary) : dbIn > 0.5 ? t.status.progressing : t.border;

  // db's readiness clock (timeoutSeconds). In the ready scenario it stops part-way and fades.
  const clockP = Math.max(0, Math.min(1, (frame - sec(3.4)) / (sec(dbDoneAt) - sec(3.4)))) * (timeout ? 1 : 0.55);
  const clockOut = timeout ? 0 : springIn(frame, dbDoneAt + 0.4, 0.6);
  const clockColor = timeout && at(dbDoneAt) ? t.status.failed : t.status.progressing;

  return (
    <Scene t={t} frame={frame} steps={steps} caption={dependencyWaitForReadyMeta.caption} total={TOTAL}>
      <NodeZone t={t} color={nodeColor} appear={appear} scale={pop(frame, nodeDoneAt)} />

      {/* app → db: "app depends on db" */}
      <Link
        from={{ x: appX + S / 2, y: APP_Y }}
        to={{ x: dbX + S / 2, y: DB_Y + S }}
        draw={linkIn}
        color={timeout && at(dbDoneAt) ? t.status.failed : t.muted}
      />

      {/* the readiness clock, above db */}
      <div style={{ position: 'absolute', left: IN_X, top: DB_Y - 30, width: S, height: 10, borderRadius: 5, background: t.skeleton, opacity: (dbIn > 0.9 ? 1 : 0) * (1 - clockOut) }}>
        <div style={{ width: `${clockP * 100}%`, height: '100%', borderRadius: 5, background: clockColor }} />
      </div>

      <Named t={t} x={dbX} y={DB_Y} state={dbState} label="db" appear={appear} scale={pop(frame, dbDoneAt)} />
      <Named t={t} x={appX} y={APP_Y} state={appState} label="app" appear={appear} scale={(1 + 0.04 * pulse) * pop(frame, timeout ? skipAt : appReadyAt)} ring={waiting ? t.muted : undefined} struck={skipX > 0.5} />

      <Callout t={t} x={OUT_X + S / 2} y={APP_Y + S + 44} text="waits" color={t.muted} frame={frame} fromSec={6.0} toSec={timeout ? 12.3 : 11.8} />
      {timeout ? (
        <>
          <Callout t={t} x={SIDE_X} y={DB_Y + S / 2} text="ReadinessTimeout" color={t.status.failed} frame={frame} fromSec={9.3} toSec={TOTAL} />
          <Callout t={t} x={SIDE_X} y={APP_Y + S / 2} text="DependencySkipped" color={t.muted} frame={frame} fromSec={12.9} toSec={TOTAL} />
          <Callout t={t} x={ZONE.x + ZONE.w / 2} y={ZONE.y + ZONE.h + 44} text="Degraded" color={t.status.failed} frame={frame} fromSec={16.4} toSec={TOTAL} />
        </>
      ) : (
        <Callout t={t} x={ZONE.x + ZONE.w / 2} y={ZONE.y + ZONE.h + 44} text="Ready" color={t.primary} frame={frame} fromSec={17.8} toSec={TOTAL} />
      )}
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
function Named({ t, x, y, state, label, appear, scale = 1, ring, struck }: {
  t: Theme; x: number; y: number; state: TileState; label: string; appear: number; scale?: number; ring?: string; struck?: boolean;
}) {
  const solid = state === 'ready' || state === 'updating' || state === 'stuck';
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
          textDecoration: struck ? 'line-through' : 'none',
          textDecorationThickness: 4,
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

/** A dependency: a dashed arrow from the dependent to what it waits for. */
function Link({ from, to, draw, color }: {
  from: { x: number; y: number }; to: { x: number; y: number }; draw: number; color: string;
}) {
  if (draw <= 0) return null;
  const pad = 12;
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  const x1 = from.x + pad * Math.cos(a);
  const y1 = from.y + pad * Math.sin(a);
  const x2 = to.x - pad * Math.cos(a);
  const y2 = to.y - pad * Math.sin(a);
  const ex = x1 + (x2 - x1) * draw;
  const ey = y1 + (y2 - y1) * draw;
  const hd = 18;
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible' }} width={1} height={1} aria-hidden>
      <line x1={x1} y1={y1} x2={ex} y2={ey} stroke={color} strokeWidth={4} strokeDasharray="10 10" strokeLinecap="round" />
      {draw > 0.98 ? (
        <polygon
          points={`${x2},${y2} ${x2 - hd * Math.cos(a - 0.45)},${y2 - hd * Math.sin(a - 0.45)} ${x2 - hd * Math.cos(a + 0.45)},${y2 - hd * Math.sin(a + 0.45)}`}
          fill={color}
        />
      ) : null}
    </svg>
  );
}
