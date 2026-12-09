// A broken latest stalls the restart after maxSkew tenants; a fix restarts again. See restart-layout.tsx.
import { useCurrentFrame } from 'remotion';
import { Badge, Callout, Chevron, Gate, Scene, Zone, springIn, type Step, type TileKey } from '../kit';
import { theme, type ThemeName } from '../theme';
import { DONE, FULL, GATE, POOL, Tiles, grid, groupMid, slot } from './restart-layout';

const STALL_TOTAL = 22;
const STALL_STEPS: Step[] = [
  { at: 0, say: 'This time the new latest is broken.', focus: FULL },
  { at: 3, say: 'CI sets restartedAt: build-43.', focus: FULL },
  { at: 5.5, say: 'Two restarts never become Ready.', focus: FULL },
  { at: 8.5, say: 'They keep their slots. No one else restarts.', focus: FULL },
  { at: 12, say: 'Past the deadline, the rollout is Failed.', focus: FULL },
  { at: 15, say: 'Push a fix and restart again.', focus: FULL },
];

/** The fix: [enter, slot, exit, done index]; the two stuck tenants restart first, in place. */
const FIX: [number, number, number, number][] = [
  [15.6, 0, 16.8, 0],
  [15.6, 1, 17.4, 1],
  [16.8, 0, 18.2, 2],
  [17.4, 1, 18.8, 3],
  [18.2, 0, 19.6, 4],
  [18.8, 1, 20.2, 5],
];

export const restartStallMeta = {
  id: 'restart-stall',
  title: 'A broken latest stops the restart after maxSkew tenants',
  caption: 'a restart that never becomes Ready holds its slot until the rollout is Failed',
  alt:
    'The new build pushed to latest is broken. CI sets restartedAt: build-43. Two tenants enter the maxSkew: 2 gate and restart, and both turn red: their new pods never become Ready. They keep both slots, so the other four tenants are not restarted and keep running the old build. After progressDeadlineSeconds the rollout phase is Failed and the CI script exits 1. CI pushes a fixed build and sets restartedAt again: the two red tenants restart first and turn teal, then the other four go through the gate two at a time, and all six end on the fixed build.',
  durationInSeconds: STALL_TOTAL,
  posterSeconds: 13.2,
};

export function RestartStall({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const gateIn = springIn(frame, 0.3);
  const paths = FIX.map(([enter, s, exit, done], i): TileKey[] => {
    const start: TileKey = { at: 0, pos: grid(POOL, i), state: 'v1' };
    if (i < 2) {
      // The two stuck tenants: in the gate from 5.8, red from 7, restarted again by the fix.
      return [
        start,
        { at: 5.8, pos: slot(i), state: 'updating' },
        { at: 7.2, pos: slot(i), state: 'stuck' },
        { at: enter, pos: slot(i), state: 'updating' },
        { at: exit, pos: grid(DONE, done), state: 'ready' },
      ];
    }
    return [start, { at: enter, pos: slot(s), state: 'updating' }, { at: exit, pos: grid(DONE, done), state: 'ready' }];
  });
  return (
    <Scene t={t} frame={frame} steps={STALL_STEPS} caption={restartStallMeta.caption} total={STALL_TOTAL}>
      <Badge t={t} frame={frame} fromSec={0.4} toSec={3} parts={[['shop:latest', t.status.failed], ['broken build', t.fg]]} />
      <Badge t={t} frame={frame} fromSec={3.2} toSec={15} parts={[['restartedAt:', t.kind.form], ['build-43', t.fg]]} />
      <Badge t={t} frame={frame} fromSec={15.2} parts={[['restartedAt:', t.kind.form], ['build-44', t.fg]]} />
      <Zone t={t} x={groupMid(POOL.x)} y={110} text="old" appear={gateIn} />
      <Zone t={t} x={groupMid(DONE.x)} y={110} text="new" appear={gateIn} color={t.primary} />
      <Gate t={t} x={GATE.x} y={GATE.y} slots={2} label="maxSkew: 2" appear={gateIn} />
      <Chevron t={t} x={445} y={266} appear={gateIn} />
      <Chevron t={t} x={800} y={266} appear={gateIn} />
      <Tiles t={t} frame={frame} paths={paths} />
      <Callout t={t} x={groupMid(POOL.x)} y={505} text="not restarted" color={t.muted} frame={frame} fromSec={8.8} toSec={14.8} />
      <Callout t={t} x={groupMid(DONE.x)} y={290} text="phase: Failed" color={t.status.failed} frame={frame} fromSec={12.3} toSec={14.8} />
      <Callout t={t} x={groupMid(DONE.x)} y={370} text="CI: exit 1" color={t.status.failed} frame={frame} fromSec={12.8} toSec={14.8} />
    </Scene>
  );
}
