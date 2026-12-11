// Lifecycle hooks as the docs' state diagram, without narration: the flow with no hooks, then the
// camera pulls back as the diagram grows and four hooks pop in, then one close-up per hook.
// Verified against internal/controller/lynqnode_hooks.go: nothing is applied before preApply
// succeeds, the node is not Synced before postApply succeeds, and a failed hook (failurePolicy
// Fail) blocks its step.
import { useCurrentFrame } from 'remotion';
import { Scene, type Step } from '../kit';
import { StateDiagram, type DiagramEdge, type DiagramNode } from '../state-diagram';
import { theme, type ThemeName } from '../theme';

/** When the diagram grows and the hooks pop in, then the start of each scene. */
const EXPAND = 4;
const PRE = 8;
const POST = 11.4;
const FAIL = 14.8;
const PRE_DELETE = 18.6;
const POST_DELETE = 21.8;
const END = 25;
const TOTAL = 27.5;

const FULL = { x: 640, y: 345, scale: 1 };
const STEPS: Step[] = [
  { at: 0, say: '', focus: { x: 640, y: 330, scale: 1.3 } },
  { at: EXPAND, say: '', focus: FULL },
  { at: PRE, say: '', focus: { x: 430, y: 207, scale: 1.75 } },
  { at: POST, say: '', focus: { x: 430, y: 490, scale: 1.75 } },
  { at: FAIL, say: '', focus: FULL },
  { at: PRE_DELETE, say: '', focus: { x: 1045, y: 207, scale: 1.75 } },
  { at: POST_DELETE, say: '', focus: { x: 1045, y: 490, scale: 1.75 } },
  { at: END, say: '', focus: FULL },
];

export const lifecycleHooksMeta = {
  id: 'lifecycle-hooks',
  title: 'Where lifecycle hooks run',
  caption: 'each hook is a Job, and the next step waits for it',
  alt: 'Without hooks, a new revision is applied and ends Synced or Failed. The view pulls back, the diagram grows, and four hooks appear: PreApply before Applying, PostApply before Synced, and, when a row is removed, PreDelete before Cleanup and PostDelete before the LynqNode is gone. Then each hook runs. PreApply runs a migration, and only then does Applying start. PostApply runs a smoke test, and only then is the node Synced. On another revision PreApply fails, the node is Failed, and Applying never starts. PreDelete backs up before Cleanup, and PostDelete removes a DNS record before the node is gone.',
  durationInSeconds: TOTAL,
  posterSeconds: 7.6,
};

const COL = { x: 405, del: 960 };
const ROW = { start: 44, pre: 186, mid: 326, post: 466, end: 620 };

const N = {
  start: { x: COL.x, y: ROW.start, before: { x: 640, y: 160 }, appear: 0.1, circle: 'start' },
  pre: { x: COL.x, y: ROW.pre, appear: EXPAND + 1.2, label: 'PreApply', added: true, sub: 'migrate', states: [[PRE, 'wait'], [PRE + 1, 'run'], [PRE + 2.3, 'done'], [FAIL, 'wait'], [FAIL + 1, 'run'], [FAIL + 2.1, 'fail'], [PRE_DELETE, 'rest']] },
  apply: { x: COL.x, y: ROW.mid, before: { x: 640, y: 320 }, appear: 0.2, label: 'Applying', states: [[0.5, 'wait'], [1.3, 'run'], [2.2, 'rest'], [PRE, 'wait'], [PRE + 2.8, 'run'], [POST + 0.4, 'rest'], [FAIL, 'wait'], [PRE_DELETE, 'rest']] },
  post: { x: COL.x, y: ROW.post, appear: EXPAND + 1.6, label: 'PostApply', added: true, sub: 'smoke test', states: [[PRE, 'wait'], [POST + 0.9, 'run'], [POST + 2.2, 'done'], [FAIL, 'wait'], [PRE_DELETE, 'rest']] },
  synced: { x: 285, y: ROW.end, before: { x: 500, y: 480 }, appear: 0.3, label: 'Synced', states: [[0.5, 'wait'], [2.8, 'rest'], [PRE, 'wait'], [POST + 2.7, 'rest'], [FAIL, 'wait'], [PRE_DELETE, 'rest']] },
  failed: { x: 560, y: ROW.end, before: { x: 780, y: 480 }, appear: 0.3, label: 'Failed', states: [[0.5, 'wait'], [EXPAND, 'rest'], [PRE, 'wait'], [FAIL + 2.6, 'fail'], [PRE_DELETE, 'rest']] },
  removed: { x: COL.del, y: ROW.start, appear: EXPAND + 0.5, circle: 'start' },
  preDelete: { x: COL.del, y: ROW.pre, appear: EXPAND + 2, label: 'PreDelete', added: true, sub: 'back up', states: [[FAIL, 'wait'], [PRE_DELETE + 1, 'run'], [PRE_DELETE + 2.2, 'done'], [END, 'rest']] },
  cleanup: { x: COL.del, y: ROW.mid, appear: EXPAND + 0.6, label: 'Cleanup', states: [[FAIL, 'wait'], [PRE_DELETE + 2.7, 'run'], [POST_DELETE + 0.4, 'rest']] },
  postDelete: { x: COL.del, y: ROW.post, appear: EXPAND + 2.4, label: 'PostDelete', added: true, sub: 'remove DNS', states: [[FAIL, 'wait'], [POST_DELETE + 0.9, 'run'], [POST_DELETE + 2.1, 'done'], [END, 'rest']] },
  gone: { x: COL.del, y: ROW.end, appear: EXPAND + 0.7, circle: 'end' },
} satisfies Record<string, DiagramNode>;

const EDGES: DiagramEdge<keyof typeof N>[] = [
  // Without hooks, and in the gaps where a hook has not popped in yet.
  { from: 'start', to: 'apply', until: N.pre.appear, packets: [0.8], label: 'new revision' },
  { from: 'apply', to: 'synced', until: N.post.appear, packets: [2.3], dx: { from: -28 } },
  { from: 'apply', to: 'failed', until: N.post.appear, dx: { from: 28 } },
  { from: 'removed', to: 'cleanup', until: N.preDelete.appear, label: 'row removed' },
  { from: 'cleanup', to: 'gone', until: N.postDelete.appear },
  // With hooks.
  { from: 'start', to: 'pre', packets: [PRE + 0.5, FAIL + 0.5], label: 'new revision' },
  { from: 'pre', to: 'apply', packets: [PRE + 2.3] },
  { from: 'apply', to: 'post', packets: [POST + 0.4] },
  { from: 'post', to: 'synced', packets: [POST + 2.2], dx: { from: -28 } },
  { from: 'post', to: 'failed', dx: { from: 28 } },
  { from: 'pre', to: 'failed', packets: [FAIL + 2.1], dx: { from: 75, to: 40 }, via: [{ x: 670, y: 320 }, { x: 625, y: 470 }], fail: [FAIL + 2.1, PRE_DELETE] },
  { from: 'removed', to: 'preDelete', packets: [PRE_DELETE + 0.5], label: 'row removed' },
  { from: 'preDelete', to: 'cleanup', packets: [PRE_DELETE + 2.2] },
  { from: 'cleanup', to: 'postDelete', packets: [POST_DELETE + 0.4] },
  { from: 'postDelete', to: 'gone', packets: [POST_DELETE + 2.1] },
];

export function LifecycleHooks({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={lifecycleHooksMeta.caption} total={TOTAL} silent>
      <StateDiagram t={t} frame={frame} nodes={N} edges={EDGES} growAt={EXPAND + 0.2} />
    </Scene>
  );
}
