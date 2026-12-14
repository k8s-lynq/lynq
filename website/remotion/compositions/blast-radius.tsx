// Blast radius, told as a sibling of rollout-maxskew: nine LynqNodes, a bad template change, and
// (bounded) the same gate of three slots. Tiles carry no text; color is the state:
// gray = running v1, amber = updating, red = failed.
//
// The bad change only fails the node under `strategy: Recreate`. Lynq reads a Deployment as Ready when
// availableReplicas >= spec.replicas (internal/apply/ssa.go:833 isDeploymentReady); under the default
// RollingUpdate the old pods stay available, so a crashing image can still read as Ready. Recreate
// stops the old pods first. Never present this outcome as RollingUpdate's.
// Verified against:
// - api/v1/lynqform_types.go:45-53 — MaxSkew 0 (default) = no limit, every node updates at once.
// - internal/controller/lynqnode_controller.go:600-619 — ReadinessTimeout after timeoutSeconds
//   (default 300 s = 5 minutes); the resource and so the node are failed.
// - internal/controller/node_health.go:51 classifyNode — a failed node is not Ready, so it keeps its
//   maxSkew slot; internal/controller/lynqhub_controller.go:302 — RolloutThrottled for the rest.
// - internal/controller/rollout_progress.go:78-80 stallReason — a failed updated node stalls the
//   rollout at once; internal/controller/lynqform_controller.go:438-439,475-519 — phase Failed and
//   the RolloutFailed event. With maxSkew 0 there is no status.rollout (:450), so no phase is shown.
import { interpolate, useCurrentFrame } from 'remotion';
import { Badge, Callout, Chevron, Gate, Scene, Tile, Zone, between, ink, sec, springIn, type Step, type TileState } from '../kit';
import { useTr } from '../strings';
import { theme, type ThemeName } from '../theme';

const TOTAL = 25;
const FULL = { x: 640, y: 296, scale: 1 };

type Scenario = 'unbounded' | 'bounded';

const STEPS: Record<Scenario, Step[]> = {
  unbounded: [
    { at: 0, say: 'Nine LynqNodes run v1.', focus: FULL },
    { at: 3, say: 'A bad image lands.', focus: FULL },
    { at: 6.5, say: 'No limit: all nine update.', focus: FULL },
    { at: 10.5, say: 'v2 never becomes Ready.', focus: FULL },
    { at: 15, say: 'Timed out: all nine fail.', focus: FULL },
    { at: 19.5, say: 'Every LynqNode is down.', focus: FULL },
  ],
  bounded: [
    { at: 0, say: 'Nine LynqNodes run v1.', focus: FULL },
    { at: 3, say: 'A bad image lands.', focus: FULL },
    { at: 6, say: 'maxSkew: 3 — three go in.', focus: FULL },
    { at: 9.5, say: 'v2 never becomes Ready.', focus: FULL },
    { at: 13, say: 'Timed out: three fail.', focus: FULL },
    { at: 16, say: 'They keep their slots.', focus: FULL },
    { at: 19, say: 'The rollout stops: Failed.', focus: FULL },
    { at: 22, say: 'Six stay on v1.', focus: FULL },
  ],
};

/** When each change happens, per scenario (seconds). */
const TIMES: Record<Scenario, { change: number; update: number; timer: [number, number]; fail: number; wait?: number; stop?: number; keep?: number; end: number }> = {
  unbounded: { change: 3.3, update: 6.9, timer: [10.8, 14.6], fail: 15.3, end: 19.8 },
  bounded: { change: 3.3, update: 6.4, timer: [9.8, 12.7], fail: 13.3, wait: 16.3, stop: 19.3, keep: 22.3, end: 22.3 },
};

export const blastRadiusMeta = {
  id: 'blast-radius',
  title: 'Blast radius of a bad template change',
  caption: 'without maxSkew a bad change reaches every LynqNode at once; with it, at most maxSkew of them',
  alt:
    'Two scenarios. Nine LynqNodes run version 1 of a LynqForm whose Deployment uses strategy: Recreate. The image changes to version 2, a build that never becomes Ready. Recreate stops the old pods before starting new ones, so an updated LynqNode is not Ready until it times out; with the default RollingUpdate strategy the old pods stay available and Lynq can still read the Deployment as Ready, so this outcome does not apply there. ' +
    'maxSkew: 0 (the default, no limit): all nine LynqNodes update at once. None becomes Ready; after timeoutSeconds (300 seconds, five minutes) each reports ReadinessTimeout and all nine are failed: nine of nine LynqNodes are down. ' +
    'maxSkew: 3: only three LynqNodes enter the updating gate; the LynqHub reports RolloutThrottled for the rest, which stay on version 1. The three never become Ready, time out and are failed. A failed node is not Ready, so it keeps its slot and the next node waits outside the gate. The rollout stops: status.rollout.phase turns Failed with a RolloutFailed event. Three of nine LynqNodes failed; the other six keep running version 1.',
  durationInSeconds: TOTAL,
  posterSeconds: 23.5,
  scenarios: [
    { id: 'unbounded', label: 'maxSkew: 0' },
    { id: 'bounded', label: 'maxSkew: 3' },
  ],
};

// ---------------------------------------------------------------- world (1280 × 592)

const TILE = 84;
const GAP = 22;
const SPAN = 3 * TILE + 2 * GAP; // 296
const TOP = 150;
/** Bounded: pool on the left, gate in the middle. Unbounded: the pool alone, centered. */
const POOL: Record<Scenario, { x: number; y: number }> = {
  unbounded: { x: 640 - SPAN / 2, y: TOP },
  bounded: { x: 290, y: TOP },
};
const GATE = { x: 820 - TILE / 2, y: TOP };
const slotPos = (s: number) => ({ x: GATE.x, y: GATE.y + s * (TILE + GAP) });
/** Where the fourth node waits for a slot that never frees, just outside the gate. */
const WAIT = { x: GATE.x - 150, y: GATE.y + 2 * (TILE + GAP) };
const grid = (o: { x: number; y: number }, i: number) => ({
  x: o.x + (i % 3) * (TILE + GAP),
  y: o.y + Math.floor(i / 3) * (TILE + GAP),
});

export function BlastRadius({ themeName = 'dark', scenario = 'unbounded' }: { themeName?: ThemeName; scenario?: string }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const tr = useTr();
  const sc: Scenario = scenario === 'bounded' ? 'bounded' : 'unbounded';
  const bounded = sc === 'bounded';
  const T = TIMES[sc];
  const pool = POOL[sc];
  const gateIn = bounded ? springIn(frame, T.update - 0.3) : 0;
  const timerP = between(frame, T.timer[0], T.timer[1]);
  const timerIn = springIn(frame, T.timer[0] - 0.2, 0.4) * (1 - springIn(frame, T.fail + 0.2, 0.4));
  // Unbounded: under the pool. Bounded: beside the gate (the space the "rollout Failed" badge takes later).
  const timer = bounded ? { x: GATE.x + TILE + 80, y: slotPos(1).y + TILE / 2 - 5, w: 220 } : { x: pool.x, y: TOP + SPAN + 44, w: SPAN };
  const hits = bounded ? 3 : 9;

  return (
    <Scene t={t} frame={frame} steps={STEPS[sc]} caption={blastRadiusMeta.caption} total={TOTAL}>
      <Zone t={t} x={pool.x + SPAN / 2} y={96} text="v1" appear={springIn(frame, 0.3)} />
      <Badge t={t} frame={frame} fromSec={T.change} y={18} parts={[['image', t.kind.form], ['v1 → v2', t.status.failed], ['strategy: Recreate', t.muted]]} />

      {bounded ? (
        <>
          <Gate t={t} x={GATE.x} y={GATE.y} slots={3} tile={TILE} gap={GAP} label="maxSkew: 3" appear={gateIn} color={T.stop !== undefined && springIn(frame, T.stop, 0.5) > 0.5 ? t.status.failed : undefined} />
          <Chevron t={t} x={pool.x + SPAN + 40} y={255} appear={gateIn} />
        </>
      ) : null}

      {/* the readiness timeout running out: one bar under whatever is updating */}
      {timerIn > 0.01 ? (
        <div style={{ position: 'absolute', left: timer.x, top: timer.y, width: timer.w, opacity: timerIn }}>
          <div style={{ height: 6, borderRadius: 3, background: `${t.status.progressing}33` }}>
            <div style={{ width: `${timerP * 100}%`, height: 6, borderRadius: 3, background: t.status.progressing }} />
          </div>
          <div style={{ marginTop: 10, textAlign: 'center', fontFamily: t.font.mono, fontSize: 24, fontWeight: 600, color: ink(t, t.status.progressing) }}>
            {tr('5 min')}
          </div>
        </div>
      ) : null}

      {Array.from({ length: 9 }, (_, i) => (
        nodeTile(i)
      ))}

      {bounded ? (
        <>
          <Callout t={t} x={WAIT.x + TILE / 2} y={WAIT.y + TILE + 36} text="waits" max={100} color={t.muted} frame={frame} fromSec={T.wait! + 0.4} toSec={T.stop!} />
          <Callout t={t} x={GATE.x + TILE + 180} y={slotPos(1).y + TILE / 2} text="rollout Failed" max={245} color={t.status.failed} frame={frame} fromSec={T.stop! + 0.2} toSec={TOTAL} />
        </>
      ) : null}
      <Callout
        t={t}
        x={pool.x + SPAN / 2}
        y={TOP + SPAN + 70}
        text={tr('{n} of 9 failed').replace('{n}', String(hits))}
        color={t.status.failed}
        frame={frame}
        fromSec={bounded ? T.keep! + 0.3 : T.end}
        toSec={TOTAL}
      />
    </Scene>
  );

  function nodeTile(i: number) {
    const appear = springIn(frame, 0.4 + i * 0.06);
    const hit = !bounded || i < 3;
    const start = T.update + (bounded ? 0 : i * 0.05);
    const p0 = grid(pool, i);
    let x = p0.x;
    let y = p0.y;
    if (bounded && i < 3) {
      const g = springIn(frame, start, 0.7);
      const s = slotPos(i);
      x += (s.x - p0.x) * g;
      y += (s.y - p0.y) * g;
    }
    // The fourth node walks to the gate and waits for a slot that never frees.
    const waitP = bounded && i === 3 ? springIn(frame, T.wait!, 0.7) : 0;
    x += (WAIT.x - p0.x) * waitP;
    y += (WAIT.y - p0.y) * waitP;

    const updating = hit && frame >= sec(start + 0.3);
    const failed = hit && frame >= sec(T.fail + i * 0.04);
    const waiting = waitP > 0.5;
    // While v2 is starting, the updating tiles breathe; after the timeout they hold, red.
    const breathe = updating && !failed && frame >= sec(T.timer[0]) ? 0.5 + 0.5 * Math.sin((frame / 30) * Math.PI * 2) : 0;
    const keepPop = bounded && !hit && T.keep !== undefined
      ? interpolate(frame, [sec(T.keep), sec(T.keep + 0.18), sec(T.keep + 0.5)], [1, 1.06, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
      : 1;
    const state: TileState = failed ? 'stuck' : updating ? 'updating' : waiting ? 'waiting' : 'idle';
    return <Tile key={i} t={t} x={x} y={y} size={TILE} state={state} appear={appear} scale={(1 + 0.02 * breathe) * keepPop} />;
  }
}
