// deletionPolicy, Delete above and Retain below (the look and the opening are policy.tsx's). A
// LynqNode manages a PVC and is deleted. Delete: the PVC goes with it. Retain: the line snaps and
// the PVC stays with its data, orphaned and gray again: nobody manages it. Then the LynqNode
// comes back: Delete starts with a new, empty PVC, Retain adopts the old one.
// Verified against internal/apply/ssa.go (DeleteResource; removeOwnerReferencesAndLabels sets
// lynq.sh/orphaned) and internal/controller/lynqnode_controller.go (cleanupLynqNodeResources runs
// before the finalizer is removed, so the PVC is handled before the LynqNode goes). Coming back:
// ApplyResource finds the resource by name and removes its orphan markers.
import { useCurrentFrame } from 'remotion';
import { Callout, Scene, Zone, between, pop, sec, springIn } from '../kit';
import { CENTER, FIELD_H, Field, Lane, Lanes, Line, ManifestCard, OPEN, SIDE, Square, laneY, openingSteps } from '../policy';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 24.5;
/** The LynqNodes are deleted; each lane's PVC is handled, then its LynqNode goes. Both come back and link to a PVC again. */
const T = { del: 9.6, cleanup: { Delete: 10.9, Retain: 12.9 }, gone: { Delete: 11.8, Retain: 14.2 }, back: 16.8, link: 17.4, linked: 18.2, policy: 20.8 };

const MANIFEST = {
  lines: ['apiVersion: v1', 'kind: PersistentVolumeClaim', 'metadata:', '  name: ', 'spec:', '  accessModes:', '    - ReadWriteOnce', '  resources:', '    requests:', '      storage: 10Gi'],
  at: 3,
  word: 'acme-data',
};
const STEPS = openingSteps(MANIFEST, { x: 490, y: 360, scale: 1.3 }, { x: 480, y: 360, scale: 1.1 });

export const deletionPolicyMeta = {
  id: 'deletion-policy',
  title: 'DeletionPolicy: Delete vs Retain',
  caption: 'Delete removes the resource with its LynqNode; Retain keeps it, data included',
  alt:
    'A PersistentVolumeClaim is shown as YAML. The view closes in on its name, acme-data, which is boxed while the other lines fade. A line from a LynqNode reaches the box, and the PVC is marked managed. This splits into two lanes to compare. ' +
    'In both lanes, Delete above and Retain below, the LynqNode is deleted. ' +
    'Delete: the PVC and the data in it are deleted, then the LynqNode is gone, and nothing is left. ' +
    'Retain: the line to the PVC snaps, and the PVC turns gray and is marked orphaned: no LynqNode. The LynqNode is gone; the PVC stays with its data. ' +
    'Then the LynqNode comes back in both lanes. Delete: it creates a PVC that is new and empty. Retain: it links to the PVC that stayed, with the same data. ' +
    'At the end the two settings stand out: deletionPolicy: Delete and deletionPolicy: Retain.',
  durationInSeconds: TOTAL,
  posterSeconds: 16.3,
};

const NODE_X = 180;
const FIELD_W = 290;
const LEFT = CENTER.x - FIELD_W / 2;

export function DeletionPolicy({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={deletionPolicyMeta.caption} total={TOTAL} silent>
      <ManifestCard t={t} frame={frame} manifest={MANIFEST} />
      <Lanes t={t} frame={frame}>{(y, i) => <Outcome t={t} frame={frame} y={y} policy={i ? 'Retain' : 'Delete'} />}</Lanes>
    </Scene>
  );
}

function Outcome({ t, frame, y, policy }: { t: Theme; frame: number; y: number; policy: 'Delete' | 'Retain' }) {
  const retain = policy === 'Retain';
  const lynq = t.primary;
  const failed = t.status.failed;
  const nodeIn = springIn(frame, OPEN.actor, 0.6);
  const cy = laneY(frame, y);
  const cleanup = T.cleanup[policy];
  const gone = T.gone[policy];
  const back = springIn(frame, T.back, 0.6);
  const linked = springIn(frame, T.linked, 0.4);
  const nodeLeft = 1 - springIn(frame, gone, 0.6) + back;
  const pvcLeft = retain ? 1 : 1 - springIn(frame, cleanup, 0.6) + linked;
  const deleting = frame >= sec(T.del) && frame < sec(T.back);
  const orphaned = retain && frame >= sec(cleanup) && frame < sec(T.linked);

  const from = NODE_X + SIDE / 2;
  const gap = LEFT - from;
  // The LynqNode's hold reaches the PVC, lets go when the PVC is handled, and reaches it again at the end.
  // Retain: it snaps in the middle, and the PVC keeps a loose end.
  const snap = springIn(frame, cleanup, 0.6);
  const snapped = frame >= sec(cleanup);
  const hold = between(frame, OPEN.line, OPEN.owned) * (snapped ? (retain ? 0.5 : 1) * (1 - snap) : 1) + between(frame, T.link, T.linked);

  return (
    <Lane t={t} frame={frame} y={y} policy="deletionPolicy" value={policy} at={T.policy}>
      <Outline t={t} x={NODE_X} y={y} w={SIDE} h={SIDE} opacity={1 - nodeLeft} />
      {retain ? null : <Outline t={t} x={CENTER.x} y={y} w={FIELD_W} h={FIELD_H} opacity={1 - pvcLeft} />}

      <Zone t={t} x={NODE_X} y={cy - 106} text="LynqNode" color={t.kind.node} appear={nodeIn * (0.4 + 0.6 * nodeLeft)} />
      <Line x1={from} x2={from + (LEFT - from) * hold} y={cy} color={deleting ? failed : lynq} />
      {orphaned ? <Line x1={LEFT - gap * (0.5 - 0.22 * snap)} x2={LEFT} y={y} color={t.muted} /> : null}
      <Square t={t} x={NODE_X} y={cy} color={deleting ? failed : t.kind.node} appear={nodeIn * nodeLeft} scale={pop(frame, T.del)} />
      <Callout t={t} x={NODE_X} y={y + SIDE / 2 + 40} text="deleting" color={failed} frame={frame} fromSec={T.del + 0.2} toSec={gone} />

      <Field t={t} frame={frame} y={cy} w={FIELD_W} textLength={MANIFEST.word.length} color={orphaned ? t.muted : lynq} opacity={pvcLeft} scale={(0.6 + 0.4 * pvcLeft) * (retain ? pop(frame, cleanup) * pop(frame, T.linked) : 1)}>
        acme-data
        <Data opacity={springIn(frame, OPEN.actor)} full={retain || frame < sec(T.linked)} color={orphaned ? t.muted : lynq} />
      </Field>
      <Zone t={t} x={CENTER.x + FIELD_W / 2 + 60} y={cy - 18} text="PVC" appear={springIn(frame, OPEN.fade) * pvcLeft} />
      <Callout t={t} x={CENTER.x} y={cy + FIELD_H / 2 + 40} text="managed" color={lynq} frame={frame} fromSec={OPEN.owned + 0.2} toSec={cleanup} />
      {retain ? <Callout t={t} x={CENTER.x} y={y + FIELD_H / 2 + 40} text="orphaned: no LynqNode" color={t.muted} frame={frame} fromSec={cleanup + 0.3} toSec={T.linked} /> : null}
      <Callout t={t} x={CENTER.x} y={y + FIELD_H / 2 + 40} text={retain ? 'same data' : 'new, empty'} color={retain ? lynq : t.muted} frame={frame} fromSec={T.linked + 0.2} toSec={TOTAL} />
    </Lane>
  );
}

/** Where something was. */
function Outline({ t, x, y, w, h, opacity }: { t: Theme; x: number; y: number; w: number; h: number; opacity: number }) {
  return <div style={{ position: 'absolute', boxSizing: 'border-box', left: x - w / 2, top: y - h / 2, width: w, height: h, borderRadius: 20, border: `2px dashed ${t.muted}`, opacity: 0.4 * opacity }} />;
}

/** The data in the PVC: a row of blocks along its bottom edge, hollow when it is empty. */
function Data({ opacity, full, color }: { opacity: number; full: boolean; color: string }) {
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 9, display: 'flex', justifyContent: 'center', gap: 6, opacity }}>
      {Array.from({ length: 6 }, (_, i) => <div key={i} style={{ boxSizing: 'border-box', width: 30, height: 10, borderRadius: 3, border: `1.5px solid ${color}`, background: full ? color : undefined, opacity: full ? 1 : 0.5 }} />)}
    </div>
  );
}
