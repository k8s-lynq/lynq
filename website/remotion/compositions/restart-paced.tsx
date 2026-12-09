// CI sets rollout.restartedAt once; Lynq restarts the tenants maxSkew at a time. See restart-layout.tsx.
import { useCurrentFrame } from 'remotion';
import { Badge, Callout, Chevron, Gate, Scene, Zone, springIn, type Step, type TileKey } from '../kit';
import { theme, type ThemeName } from '../theme';
import { DONE, FULL, GATE, POOL, Tiles, grid, groupMid, slot } from './restart-layout';

const PACED_TOTAL = 20;
const PACED_STEPS: Step[] = [
  { at: 0, say: 'CI pushes a new build to latest.', focus: FULL },
  { at: 3, say: 'Then it sets restartedAt on the LynqForm.', focus: FULL },
  { at: 6.5, say: 'maxSkew: 2 restarts two at a time.', focus: FULL },
  { at: 10.5, say: 'One is Ready: the next one goes in.', focus: FULL },
  { at: 16.8, say: 'All six run the new build.', focus: FULL },
];

/** Enter the gate and leave it Ready: [enter, slot, exit, done index]. */
const PACED: [number, number, number, number][] = [
  [7.3, 0, 10.8, 0],
  [7.3, 1, 11.8, 1],
  [10.8, 0, 13.0, 2],
  [11.8, 1, 14.0, 3],
  [13.0, 0, 15.2, 4],
  [14.0, 1, 16.2, 5],
];

export const restartPacedMeta = {
  id: 'restart-paced',
  title: 'rollout.restartedAt restarts the tenants maxSkew at a time',
  caption: 'CI sets rollout.restartedAt once; Lynq restarts the Deployments maxSkew at a time',
  alt:
    'CI pushes a new build to the latest tag, then sets restartedAt on the LynqForm, one patch. A gate with two slots, labeled maxSkew: 2, appears between the six tenants on the left and the done area on the right. Two tenants enter the gate and restart (amber). When one is Ready it moves to the done area in teal and the next tenant enters. Never more than two restart at once. All six end in the done area running the new build.',
  durationInSeconds: PACED_TOTAL,
  posterSeconds: 12.2,
};

export function RestartPaced({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const gateIn = springIn(frame, 6.7);
  const paths = PACED.map(([enter, s, exit, done], i): TileKey[] => [
    { at: 0, pos: grid(POOL, i), state: 'v1' },
    { at: enter, pos: slot(s), state: 'updating' },
    { at: exit, pos: grid(DONE, done), state: 'ready' },
  ]);
  return (
    <Scene t={t} frame={frame} steps={PACED_STEPS} caption={restartPacedMeta.caption} total={PACED_TOTAL}>
      <Badge t={t} frame={frame} fromSec={0.4} toSec={3} parts={[['shop:latest', t.muted], ['new build', t.fg]]} />
      <Badge t={t} frame={frame} fromSec={3.2} parts={[['restartedAt:', t.kind.form], ['build-42', t.fg]]} />
      <Zone t={t} x={groupMid(POOL.x)} y={110} text="old" appear={springIn(frame, 0.3)} />
      <Zone t={t} x={groupMid(DONE.x)} y={110} text="new" appear={springIn(frame, 0.3)} color={t.primary} />
      <Gate t={t} x={GATE.x} y={GATE.y} slots={2} label="maxSkew: 2" appear={gateIn} />
      <Chevron t={t} x={445} y={266} appear={gateIn} />
      <Chevron t={t} x={800} y={266} appear={gateIn} />
      <Tiles t={t} frame={frame} paths={paths} />
      <Callout t={t} x={1000} y={66} text="one patch" color={t.kind.form} frame={frame} fromSec={3.6} toSec={6.3} />
    </Scene>
  );
}
