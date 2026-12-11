// deletionPolicy, told with two tiles and the tie between them: the LynqNode (left) and the PVC it
// created (right). The LynqNode is deleted; its finalizer decides what happens to the PVC.
// - Delete (default): the PVC carries an ownerReference to the node (a solid tie); the finalizer
//   deletes it, then the node is gone. Nothing is left.
// - Retain: the PVC was created with tracking labels and no ownerReference (a dashed tie); the
//   finalizer removes the tracking labels (the tie breaks) and marks it lynq.sh/orphaned: "true".
//   The node goes, the PVC stays.
// Verified against internal/apply/ssa.go: ApplyResource tracks a Retain resource with labels instead
// of an ownerReference (:193-217); DeleteResource deletes for Delete and calls
// removeOwnerReferencesAndLabels for Retain (:550-572), which clears ownerReferences, deletes the
// tracking labels and sets lynq.sh/orphaned plus the orphaned-at/-reason annotations (:593-640).
// internal/controller/lynqnode_controller.go: cleanupLynqNodeResources uses reason LynqNodeDeleted and
// emits ResourceRetained (:1366-1388); the finalizer is removed afterwards (:1919-1928).
import { interpolate, useCurrentFrame } from 'remotion';
import { Scene, Zone, edge, ink, sec, springIn, tint, type Step } from '../kit';
import { theme, type ThemeName } from '../theme';

const TOTAL = 18;
const FULL = { x: 640, y: 296, scale: 1 };

type Scenario = 'Delete' | 'Retain';

const STEPS: Record<Scenario, Step[]> = {
  Delete: [
    { at: 0, say: 'A LynqNode makes a PVC.', focus: FULL },
    { at: 3.5, say: 'You delete the LynqNode.', focus: FULL },
    { at: 7, say: 'Delete: the PVC goes too.', focus: FULL },
    { at: 10.5, say: 'Then the LynqNode is gone.', focus: FULL },
    { at: 14, say: 'Nothing is left.', focus: FULL },
  ],
  Retain: [
    { at: 0, say: 'A LynqNode makes a PVC.', focus: FULL },
    { at: 3.5, say: 'You delete the LynqNode.', focus: FULL },
    { at: 7, say: 'Retain: the tie breaks.', focus: FULL },
    { at: 10.5, say: 'The PVC is marked orphaned.', focus: FULL },
    { at: 14, say: 'The LynqNode goes. The PVC stays.', focus: FULL },
  ],
};

const T = { make: 0.8, del: 3.8, cleanup: 7.3, mark: 10.8, gone: { Delete: 10.8, Retain: 14.3 }, clear: 14.3 };

export const deletionPolicyMeta = {
  id: 'deletion-policy',
  title: 'DeletionPolicy: Delete vs Retain',
  caption: 'deletionPolicy decides whether a resource outlives its LynqNode',
  alt:
    'Two scenarios. A LynqNode creates a PersistentVolumeClaim. Then someone deletes the LynqNode; its finalizer runs before it goes. ' +
    'Delete (the default): the PVC carries an ownerReference to the LynqNode, drawn as a solid tie. The finalizer deletes the PVC, then the LynqNode is gone. Nothing is left. ' +
    'Retain: the PVC was created with the tracking labels lynq.sh/node and lynq.sh/node-namespace and no ownerReference, drawn as a dashed tie. The finalizer removes the tracking labels, so the tie breaks, adds the label lynq.sh/orphaned: "true" and the annotations lynq.sh/orphaned-at and lynq.sh/orphaned-reason: LynqNodeDeleted, and emits a ResourceRetained event. The LynqNode is gone and the PVC stays in the cluster.',
  durationInSeconds: TOTAL,
  posterSeconds: 12.5,
  scenarios: [
    { id: 'Delete', label: 'Delete' },
    { id: 'Retain', label: 'Retain' },
  ],
};

// ---------------------------------------------------------------- world (1280 × 592)

const TILE = 140;
const CY = 296;
const NODE = { x: 400 - TILE / 2, y: CY - TILE / 2 };
const PVC = { x: 880 - TILE / 2, y: CY - TILE / 2 };
const TIE = { from: NODE.x + TILE + 10, to: PVC.x - 10 };

export function DeletionPolicy({ themeName = 'dark', scenario = 'Delete' }: { themeName?: ThemeName; scenario?: string }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const sc: Scenario = scenario === 'Retain' ? 'Retain' : 'Delete';
  const retain = sc === 'Retain';
  const pop = (s: number) =>
    interpolate(frame, [sec(s), sec(s + 0.18), sec(s + 0.5)], [1, 1.06, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const nodeIn = springIn(frame, 0.2);
  const terminating = springIn(frame, T.del, 0.5);
  const nodeGone = springIn(frame, T.gone[sc], 0.6);
  const pvcIn = springIn(frame, T.make, 0.7);
  const pvcGone = retain ? 0 : springIn(frame, T.cleanup, 0.6);
  // Delete: the tie goes with the PVC. Retain: it splits in the middle and both halves retract.
  const tieDraw = springIn(frame, T.make + 0.3, 0.6);
  const tieBreak = retain ? springIn(frame, T.cleanup, 0.7) : 0;
  const tieFade = retain ? 1 : 1 - pvcGone;
  const orphan = retain ? springIn(frame, T.mark, 0.5) : 0;
  // Retain: once broken, the two stubs fade away.
  const stubsFade = retain ? springIn(frame, T.cleanup + 1.4, 0.6) : 0;
  // "Nothing is left": the outlines where the objects were fade too.
  const clear = retain ? 0 : springIn(frame, T.clear, 0.8);

  const nodeColor = t.kind.node;
  const mid = (TIE.from + TIE.to) / 2;
  const half = (TIE.to - TIE.from) / 2;
  const seg = half * (1 - tieBreak * 0.75);

  return (
    <Scene t={t} frame={frame} steps={STEPS[sc]} caption={deletionPolicyMeta.caption} total={TOTAL}>
      <Zone t={t} x={NODE.x + TILE / 2} y={NODE.y - 64} text="LynqNode" color={nodeColor} appear={nodeIn * (1 - clear) * (retain ? 1 - nodeGone : 1)} />
      <Zone t={t} x={PVC.x + TILE / 2} y={PVC.y - 64} text="PVC" appear={pvcIn * (1 - clear)} />

      {/* outlines where the objects were */}
      <Outline t={t} x={NODE.x} y={NODE.y} appear={nodeGone * (1 - clear) * (retain ? 1 - springIn(frame, T.gone.Retain + 1.2, 0.6) : 1)} />
      <Outline t={t} x={PVC.x} y={PVC.y} appear={pvcGone * (1 - clear)} />

      {/* the tie: ownerReference (solid) or tracking labels (dashed) */}
      {tieDraw > 0.01 && tieFade > 0.01
        ? (retain
            ? [
                { x: TIE.from, w: seg * tieDraw },
                { x: TIE.to - seg * tieDraw, w: seg * tieDraw },
              ]
            : [{ x: TIE.from, w: 2 * half * tieDraw }]
          ).map((s, k) => (
            <div
              key={k}
              style={{
                position: 'absolute',
                left: s.x,
                top: CY - 3,
                width: s.w,
                height: 0,
                borderTop: `2.5px ${retain ? 'dashed' : 'solid'} ${t.muted}`,
                opacity: tieFade * (1 - stubsFade),
              }}
            />
          ))
        : null}
      {retain ? <Spark t={t} x={mid} y={CY} p={tieBreak} /> : null}

      {/* the LynqNode: solid while it lives, a faded dashed tile while its finalizer runs */}
      {nodeGone < 0.99 ? (
        <div
          style={{
            position: 'absolute',
            left: NODE.x,
            top: NODE.y,
            width: TILE,
            height: TILE,
            borderRadius: 26,
            opacity: nodeIn * (1 - 0.55 * terminating) * (1 - nodeGone),
            scale: String((0.6 + 0.4 * nodeIn) * (1 - 0.4 * nodeGone)),
            background: tint(t, nodeColor, terminating > 0.5 ? 10 : 30),
            border: `2px ${terminating > 0.5 ? 'dashed' : 'solid'} ${edge(nodeColor, 85)}`,
          }}
        />
      ) : null}

      {/* the PVC */}
      {pvcIn > 0.01 && pvcGone < 0.99 ? (
        <div
          style={{
            position: 'absolute',
            left: PVC.x,
            top: PVC.y,
            width: TILE,
            height: TILE,
            borderRadius: 26,
            opacity: pvcIn * (1 - pvcGone),
            scale: String((0.6 + 0.4 * pvcIn) * (1 - 0.4 * pvcGone) * (retain ? pop(T.mark) : 1)),
            translate: `${(NODE.x - PVC.x) * (1 - pvcIn)}px 0`,
            background: tint(t, t.kind.resource, 14),
            border: `2px solid ${edge(retain && orphan > 0.5 ? t.status.info : t.kind.resource, retain && orphan > 0.5 ? 85 : 50)}`,
          }}
        />
      ) : null}
      {orphan > 0.01 ? (
        <div
          style={{
            position: 'absolute',
            left: PVC.x + TILE / 2,
            top: PVC.y + TILE + 28,
            translate: '-50% 0',
            opacity: orphan,
            fontFamily: t.font.mono,
            fontSize: 26,
            fontWeight: 600,
            color: ink(t, t.status.info),
            whiteSpace: 'nowrap',
          }}
        >
          orphaned
        </div>
      ) : null}
    </Scene>
  );
}

/** Dashed outline where an object used to be. */
function Outline({ t, x, y, appear }: { t: ReturnType<typeof theme>; x: number; y: number; appear: number }) {
  if (appear <= 0.01) return null;
  return (
    <div
      style={{ position: 'absolute', left: x, top: y, width: TILE, height: TILE, borderRadius: 26, border: `2px dashed ${t.border}`, opacity: appear }}
    />
  );
}

/** A short flash where the tie breaks. */
function Spark({ t, x, y, p }: { t: ReturnType<typeof theme>; x: number; y: number; p: number }) {
  const a = p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0;
  if (a <= 0.01) return null;
  const r = 14 + 26 * p;
  return (
    <div
      style={{
        position: 'absolute',
        left: x - r,
        top: y - r,
        width: 2 * r,
        height: 2 * r,
        borderRadius: r,
        border: `2px solid ${t.status.failed}`,
        opacity: a,
      }}
    />
  );
}
