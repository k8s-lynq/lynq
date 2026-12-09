// A CI loop restarts every tenant's Deployment at once: the problem rollout.restartedAt solves.
import { useCurrentFrame } from 'remotion';
import { Badge, Callout, Scene, type Step, type TileKey } from '../kit';
import { theme, type ThemeName } from '../theme';
import { FULL, GAP, TILE, Tiles, grid } from './restart-layout';

const LOOP_TOTAL = 13;
const LOOP_STEPS: Step[] = [
  { at: 0, say: 'Six tenants run the old latest.', focus: FULL },
  { at: 2.5, say: 'CI pushes a new build to latest.', focus: FULL },
  { at: 5, say: 'Its loop restarts every Deployment.', focus: FULL },
  { at: 8, say: 'A broken build reaches all six.', focus: FULL },
];
const CENTER = { x: 640 - (2 * TILE + GAP) / 2, y: 170 };

export const restartLoopMeta = {
  id: 'restart-loop',
  title: 'A CI loop restarts every tenant at once',
  caption: 'a CI loop that restarts each Deployment starts them all at once, with nothing to stop it',
  alt:
    'Six tiles, one per tenant Deployment, run the old build of the latest tag. CI pushes a new build to latest. A CI loop then restarts every Deployment: all six turn amber at the same moment. The new build is broken, and all six turn red together. Nothing paced or stopped the restarts.',
  durationInSeconds: LOOP_TOTAL,
  posterSeconds: 9.5,
};

export function RestartLoop({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const paths = Array.from({ length: 6 }, (_, i): TileKey[] => [
    { at: 0, pos: grid(CENTER, i), state: 'v1' },
    { at: 5.4, pos: grid(CENTER, i), state: 'updating' },
    { at: 8.4, pos: grid(CENTER, i), state: 'stuck' },
  ]);
  return (
    <Scene t={t} frame={frame} steps={LOOP_STEPS} caption={restartLoopMeta.caption} total={LOOP_TOTAL}>
      <Badge t={t} frame={frame} fromSec={2.7} toSec={5} parts={[['shop:latest', t.muted], ['new build', t.fg]]} />
      <Badge t={t} frame={frame} fromSec={5.2} parts={[['CI loop', t.muted], ['restart × 6', t.status.progressing]]} />
      <Tiles t={t} frame={frame} paths={paths} />
      <Callout t={t} x={640} y={505} text="all at once" color={t.status.progressing} frame={frame} fromSec={5.6} toSec={7.9} />
      <Callout t={t} x={640} y={505} text="6 of 6 broken" color={t.status.failed} frame={frame} fromSec={8.6} toSec={12.3} />
    </Scene>
  );
}
