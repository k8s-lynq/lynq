// What happens to a resource removed from its LynqForm, as a silent state diagram: with the default
// Delete it is deleted; Retain adds a state, Orphaned, from which adding it back leads to Managed.
// Verified against internal/apply/ssa.go: removeOwnerReferencesAndLabels (orphan) and
// removeOrphanMarkersFromCluster (re-adopt).
import { useCurrentFrame } from 'remotion';
import { Scene, type Step } from '../kit';
import { StateDiagram, type DiagramEdge, type DiagramNode } from '../state-diagram';
import { theme, type ThemeName } from '../theme';

/** When the diagram grows, then the start of each scene. */
const GROW = 4.5;
const KEEP = 8;
const BACK = 11;
const END = 14;
const TOTAL = 16.5;

const FULL = { x: 640, y: 345, scale: 1 };
const STEPS: Step[] = [
  { at: 0, say: '', focus: { x: 640, y: 300, scale: 1.2 } },
  { at: GROW, say: '', focus: FULL },
  { at: KEEP, say: '', focus: { x: 740, y: 390, scale: 1.25 } },
  { at: BACK, say: '', focus: FULL },
];

export const orphanLifecycleMeta = {
  id: 'orphan-lifecycle',
  title: 'What happens to a resource removed from its LynqForm',
  caption: 'Delete removes the resource; Retain keeps it as an orphan that can be adopted again',
  alt: 'With deletionPolicy Delete, a managed resource that is removed from its LynqForm is deleted. The view pulls back and the diagram grows a second path for deletionPolicy Retain: the removed resource becomes Orphaned and stays in the cluster. When it is added back to the LynqForm, it becomes Managed again.',
  durationInSeconds: TOTAL,
  posterSeconds: 7.5,
};

const N = {
  start: { x: 640, y: 70, appear: 0.1, circle: 'start' },
  managed: { x: 640, y: 230, appear: 0.2, label: 'Managed', states: [[0.5, 'wait'], [1.3, 'run'], [2.1, 'rest'], [2.9, 'wait'], [GROW, 'rest'], [KEEP + 1.4, 'wait'], [BACK + 1, 'run'], [BACK + 1.8, 'rest']] },
  deleted: { x: 420, y: 560, before: { x: 640, y: 480 }, appear: 0.3, label: 'Deleted', sub: 'Delete', states: [[0.5, 'wait'], [2.9, 'rest'], [KEEP, 'wait'], [END, 'rest']] },
  orphaned: { x: 860, y: 560, appear: GROW + 1.2, label: 'Orphaned', sub: 'Retain', added: true, states: [[KEEP, 'wait'], [KEEP + 1.4, 'rest'], [BACK + 1, 'wait'], [END, 'rest']] },
} satisfies Record<string, DiagramNode>;

const EDGES: DiagramEdge<keyof typeof N>[] = [
  { from: 'start', to: 'managed', packets: [0.8] },
  { from: 'managed', to: 'deleted', packets: [2.4], dx: { from: -28 }, label: 'removed' },
  { from: 'managed', to: 'orphaned', packets: [KEEP + 0.8], dx: { from: 28 }, label: 'removed' },
  { from: 'orphaned', to: 'managed', packets: [BACK + 0.4], dx: { from: 60, to: 70 }, via: [{ x: 1240, y: 820 }, { x: 1080, y: 0 }], label: 'added back' },
];

export function OrphanLifecycle({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={orphanLifecycleMeta.caption} total={TOTAL} silent>
      <StateDiagram t={t} frame={frame} nodes={N} edges={EDGES} growAt={GROW + 0.2} />
    </Scene>
  );
}
