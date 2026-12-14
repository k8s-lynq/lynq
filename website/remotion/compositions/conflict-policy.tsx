// conflictPolicy as a tug-of-war over one field, Stuck above and Force below, without narration. It
// opens on a Service's YAML: the port is boxed, the rest fades, helm takes the port, and it all
// splits into two lanes. A line holds a field for the manager that owns it. Both lanes start the same: helm holds `port: 80`
// and Lynq reaches for it with 8080. Stuck: Lynq is stopped and the LynqNode is Degraded. Force:
// helm's line snaps and Lynq holds the field.
// Verified against internal/apply/ssa.go (applyByStrategy: force = conflictPolicy Force; under Stuck
// an IsConflict error becomes a ConflictError) and internal/controller/lynqnode_controller.go (a
// conflict sets Degraded).
import { useCurrentFrame } from 'remotion';
import { Callout, Scene, Zone, between, pop, sec, springIn } from '../kit';
import { CENTER, CHIP_W, Chip, FIELD_H, Field, Lane, Lanes, Line, ManifestCard, OPEN, SIDE, Square, Wall, laneY, openingSteps } from '../policy';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 19.5;
/** Lynq reaches for the field and waits at it; each lane ends its own way; the policies stand out. */
const T = { reach: 9.8, meet: 10.9, stuck: 11.6, force: 13.6, policy: 15.7 };

const MANIFEST = {
  lines: ['apiVersion: v1', 'kind: Service', 'metadata:', '  name: acme-web', 'spec:', '  ports:', '    - ', '      targetPort: http', '  selector:', '    app: acme'],
  at: 6,
  word: 'port: 80',
};
const STEPS = openingSteps(MANIFEST, { x: 800, y: 360, scale: 1.3 }, { x: 640, y: 360, scale: 1 });

export const conflictPolicyMeta = {
  id: 'conflict-policy',
  title: 'ConflictPolicy: Stuck vs Force',
  caption: 'a field has one owner: Stuck leaves it to them, Force takes it',
  alt:
    'A Service is shown as YAML. The view closes in on its port: 80, which is boxed while the other lines fade. A line from helm reaches the box, and the port is marked owner: helm. This splits into two lanes to compare. ' +
    'The lanes, Stuck above and Force below, start the same: a line ties the field port: 80 to helm, which owns it, and a LynqNode on the other side reaches for the field with the value 8080. ' +
    'Stuck: Lynq is stopped in front of the field. It stays owner: helm with the value 80, and the LynqNode turns red and is Degraded. ' +
    'Force: the line to helm snaps, Lynq’s line attaches instead, the field becomes owner: Lynq with the value 8080, and the LynqNode is Ready. ' +
    'At the end the two settings stand out: conflictPolicy: Stuck and conflictPolicy: Force.',
  durationInSeconds: TOTAL,
  posterSeconds: 15.3,
};

const NODE_X = 210;
const HELM_X = 1070;
const FIELD_W = 250;
const LEFT = CENTER.x - FIELD_W / 2;
const RIGHT = CENTER.x + FIELD_W / 2;

export function ConflictPolicy({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={conflictPolicyMeta.caption} total={TOTAL} silent>
      <ManifestCard t={t} frame={frame} manifest={MANIFEST} />
      <Lanes t={t} frame={frame}>{(y, i) => <Outcome t={t} frame={frame} y={y} policy={i ? 'Force' : 'Stuck'} />}</Lanes>
    </Scene>
  );
}

function Outcome({ t, frame, y, policy }: { t: Theme; frame: number; y: number; policy: 'Stuck' | 'Force' }) {
  const force = policy === 'Force';
  const helm = t.status.info;
  const lynq = t.primary;
  const failed = t.status.failed;
  const appear = springIn(frame, OPEN.lanes);
  const helmIn = springIn(frame, OPEN.actor, 0.6);
  const cy = laneY(frame, y);
  const stuck = !force && frame >= sec(T.stuck);
  const taken = force && frame >= sec(T.force);

  // Lynq's line carries the chip to the field. Under Force the chip then goes in.
  const from = NODE_X + SIDE / 2;
  const reach = from + (LEFT - 8 - CHIP_W - from) * between(frame, T.reach, T.meet);
  const into = force ? between(frame, T.force - 0.4, T.force) : 0;
  // Stuck: pushed back a little, and it stays there.
  const tip = reach + (LEFT - reach) * into - (stuck ? 26 * springIn(frame, T.stuck, 0.3) : 0);
  // helm's hold on the field: under Force it snaps back to helm.
  const free = Math.max(1 - between(frame, OPEN.line, OPEN.owned), force ? springIn(frame, T.force, 0.6) : 0);

  return (
    <Lane t={t} frame={frame} y={y} policy="conflictPolicy" value={policy} at={T.policy}>
      <Zone t={t} x={NODE_X} y={y - 106} text="LynqNode" color={t.kind.node} appear={appear} />
      <Zone t={t} x={HELM_X} y={cy - 106} text="helm" color={helm} appear={helmIn} />
      <Line x1={RIGHT + (HELM_X - SIDE / 2 - RIGHT) * free} x2={HELM_X - SIDE / 2} y={cy} color={helm} />
      {frame >= sec(T.reach) ? <Line x1={from} x2={taken ? LEFT : tip} y={y} color={stuck ? failed : lynq} /> : null}

      <Square t={t} x={NODE_X} y={y} color={stuck ? failed : t.kind.node} appear={appear} scale={pop(frame, force ? T.force + 0.5 : T.stuck)} />
      <Square t={t} x={HELM_X} y={cy} color={helm} appear={helmIn} />
      {force ? null : <Wall frame={frame} x={LEFT - 18} y={y} at={T.stuck} color={failed} />}
      {frame >= sec(T.reach) && !taken ? <Chip t={t} x={tip + 4 + CHIP_W / 2} y={y} color={stuck ? failed : lynq} opacity={1 - into * 0.6}>8080</Chip> : null}

      <Field t={t} frame={frame} y={cy} w={FIELD_W} textLength={MANIFEST.word.length} color={taken ? lynq : helm} scale={force ? pop(frame, T.force) : 1}>port: {taken ? '8080' : '80'}</Field>
      <Callout t={t} x={CENTER.x} y={cy + FIELD_H / 2 + 40} text="owner: helm" color={helm} frame={frame} fromSec={OPEN.owned + 0.2} toSec={force ? T.force : TOTAL} />
      {force ? <Callout t={t} x={CENTER.x} y={y + FIELD_H / 2 + 40} text="owner: Lynq" color={lynq} frame={frame} fromSec={T.force} toSec={TOTAL} /> : null}
      <Callout t={t} x={NODE_X} y={y + SIDE / 2 + 40} text={force ? 'Ready' : 'Degraded'} color={force ? lynq : failed} frame={frame} fromSec={(force ? T.force : T.stuck) + 0.5} toSec={TOTAL} />
    </Lane>
  );
}
