// creationPolicy, WhenNeeded above and Once below (the look and the opening are policy.tsx's). A
// LynqForm creates a Deployment with image shop:v1, then changes to v2 and v3. WhenNeeded: each is applied.
// Once: a frame closes around the Deployment as soon as it is created, both bounce off, and v1 stays.
// Verified against internal/controller/lynqnode_controller.go: applyResources skips a Once resource
// that exists with the lynq.sh/created-once annotation.
import { useCurrentFrame } from 'remotion';
import { Callout, Scene, Zone, between, pop, sec, springIn } from '../kit';
import { CENTER, CHIP_W, Chip, FIELD_H, Field, Lane, Lanes, Line, ManifestCard, OPEN, SIDE, Square, laneY, openingSteps } from '../policy';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 23.5;
/** Once closes its frame (`pin`). Then the LynqForm changes twice; last, the policies stand out. */
const T = { pin: 9.5, still: 18, policy: 19.8 };
/** A change: the LynqForm shows it, it travels, waits at the field, and each lane ends its own way. */
const CHANGES = [
  { version: 'v2', at: 10.9, send: 11.4, meet: 12.4, WhenNeeded: 12.9, Once: 13.9 },
  { version: 'v3', at: 15.5, send: 16, meet: 17, WhenNeeded: 17.3, Once: 17.3 },
];

const MANIFEST = {
  lines: ['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: acme-web', 'spec:', '  template:', '    spec:', '      containers:', '        - ', '          name: web'],
  at: 8,
  word: 'image: shop:v1',
};
const STEPS = openingSteps(MANIFEST, { x: 525, y: 360, scale: 1.15 }, { x: 525, y: 360, scale: 1.1 });

export const creationPolicyMeta = {
  id: 'creation-policy',
  title: 'CreationPolicy: WhenNeeded vs Once',
  caption: 'WhenNeeded follows the LynqForm; Once keeps what was created first',
  alt:
    'A Deployment is shown as YAML. The view closes in on its image: shop:v1, which is boxed while the other lines fade. A line from the LynqForm, which says v1, reaches the box, and it is marked created. This splits into two lanes to compare. ' +
    'In the lower lane, Once, a frame closes around the Deployment, marked created once. The upper lane is WhenNeeded. In both, the LynqForm changes to v2, then to v3. ' +
    'WhenNeeded: each change goes in, and the image becomes shop:v2, then shop:v3. It is marked now v3. ' +
    'Once: each change bounces off the frame, and the image stays shop:v1. It is marked still v1. ' +
    'At the end the two settings stand out: creationPolicy: WhenNeeded and creationPolicy: Once.',
  durationInSeconds: TOTAL,
  posterSeconds: 19.3,
};

const FORM_X = 150;
const FIELD_W = 340;
const LEFT = CENTER.x - FIELD_W / 2;
/** How far Once's frame stands off the field. */
const FRAME = 10;

export function CreationPolicy({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={creationPolicyMeta.caption} total={TOTAL} silent>
      <ManifestCard t={t} frame={frame} manifest={MANIFEST} />
      <Lanes t={t} frame={frame}>{(y, i) => <Outcome t={t} frame={frame} y={y} policy={i ? 'Once' : 'WhenNeeded'} />}</Lanes>
    </Scene>
  );
}

function Outcome({ t, frame, y, policy }: { t: Theme; frame: number; y: number; policy: 'WhenNeeded' | 'Once' }) {
  const once = policy === 'Once';
  const form = t.kind.form;
  const lynq = t.primary;
  const formIn = springIn(frame, OPEN.actor, 0.6);
  const cy = laneY(frame, y);
  const latest = CHANGES.findLast((c) => frame >= sec(c.at));
  const applied = once ? undefined : CHANGES.findLast((c) => frame >= sec(c.WhenNeeded));
  const pinned = once ? springIn(frame, T.pin, 0.4) : 0;

  const from = FORM_X + SIDE / 2;
  const edgeX = LEFT - FRAME * pinned;
  const start = from + CHIP_W / 2 - 40;
  const wait = edgeX - CHIP_W / 2 - 4;
  const hit = CHANGES.reduce((scale, c) => scale * pop(frame, c[policy]), 1);

  return (
    <Lane t={t} frame={frame} y={y} policy="creationPolicy" value={policy} at={T.policy}>
      <Zone t={t} x={FORM_X} y={cy - 106} text="LynqForm" color={form} appear={formIn} />
      <Line x1={from} x2={from + (edgeX - from) * between(frame, OPEN.line, OPEN.owned)} y={cy} color={form} />
      {CHANGES.map((c) => {
        // It leaves the LynqForm along the line. WhenNeeded: it goes in. Once: it bounces all the way back.
        if (frame < sec(c.send)) return null;
        const end = once ? between(frame, c.Once, c.Once + 0.9) : between(frame, c.WhenNeeded - 0.4, c.WhenNeeded);
        if (end >= 1) return null;
        const x = start + (wait - start) * (between(frame, c.send, c.meet) - (once ? end : 0)) + (once ? 0 : CHIP_W * end);
        return <Chip key={c.version} t={t} x={x} y={y} color={once && end > 0 ? t.muted : form} opacity={springIn(frame, c.send, 0.3) * (1 - end ** 3)}>{c.version}</Chip>;
      })}
      <Square t={t} x={FORM_X} y={cy} color={form} appear={formIn} scale={CHANGES.reduce((scale, c) => scale * pop(frame, c.at), 1)}>{latest?.version ?? 'v1'}</Square>

      <Field t={t} frame={frame} y={cy} w={FIELD_W} textLength={MANIFEST.word.length} color={lynq} scale={hit}>image: shop:{applied?.version ?? 'v1'}</Field>
      <Zone t={t} x={CENTER.x + FIELD_W / 2 + 110} y={cy - 18} text="Deployment" appear={springIn(frame, OPEN.fade)} />
      {pinned > 0 ? <div style={{ position: 'absolute', boxSizing: 'border-box', left: edgeX, top: y - FIELD_H / 2 - FRAME, width: FIELD_W + 2 * FRAME, height: FIELD_H + 2 * FRAME, borderRadius: 26, border: `5px solid ${lynq}`, opacity: pinned, scale: String((1.25 - 0.25 * pinned) * hit) }} /> : null}
      <Callout t={t} x={CENTER.x} y={cy + FIELD_H / 2 + 42} text="created" color={lynq} frame={frame} fromSec={OPEN.owned + 0.2} toSec={once ? T.pin : CHANGES[0].WhenNeeded} />
      {once ? <Callout t={t} x={CENTER.x} y={y + FIELD_H / 2 + 42} text="created once" color={lynq} frame={frame} fromSec={T.pin} toSec={T.still} /> : null}
      <Callout t={t} x={CENTER.x} y={y + FIELD_H / 2 + 42} text={once ? 'still v1' : 'now v3'} color={lynq} frame={frame} fromSec={T.still} toSec={TOTAL} />
    </Lane>
  );
}
