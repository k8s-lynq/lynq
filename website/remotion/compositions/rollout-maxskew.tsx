// maxSkew, told as a flow: nine LynqNodes pass through a gate that holds at most three.
// Minimal by design (landing page): no names, no fields — one color per version, a gate, short
// narration. Verified against:
// - api/v1/lynqform_types.go RolloutConfig.MaxSkew: 0 = no limit; N = at most N LynqNodes updating.
// - internal/controller/node_health.go classifyNode: only Ready=True leaves the updating count,
//   so a node that is not Ready keeps its slot and the next node waits.
// - internal/controller/lynqhub_controller.go: the hub admits a node update only while the
//   updating count is below maxSkew.
import { useCurrentFrame } from 'remotion';
import { LANDING_ROLLOUT, LandingRollout } from '../landing/rollout';
import { Badge, Callout, Chevron, Gate, Scene, Tile, Zone, sec, springIn, type Step, type TileState } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 27;
const FULL = { x: 640, y: 296, scale: 1 };

const STEPS: Step[] = [
  { at: 0, say: 'Nine LynqNodes run v1.', focus: FULL },
  { at: 2.5, say: 'You change the template.', focus: FULL },
  { at: 5, say: 'No limit: all nine update at once.', focus: FULL },
  { at: 8.5, say: 'maxSkew: 3 — three at a time.', focus: FULL },
  { at: 12, say: 'One is Ready, the next goes in.', focus: FULL },
  { at: 15, say: 'Not Ready? It keeps its slot.', focus: FULL },
  { at: 22.6, say: 'Done. Never more than three.', focus: FULL },
];

export const rolloutMaxskewMeta = {
  id: 'rollout-maxskew',
  title: 'maxSkew limits how many LynqNodes update at once',
  caption: 'maxSkew caps the LynqNodes updating at once; a slot frees only when its node is Ready',
  inlineCaption: 'The same change, with maxSkew set to 3. A slot frees when its LynqNode is Ready.',
  alt:
    'Nine LynqNodes run version 1. The template changes to version 2. Without a limit, all nine would update at the same time. With maxSkew: 3, only three enter the "updating" gate. When one becomes Ready on version 2 it leaves and the next node enters. One node is slow: it stays not Ready and keeps its slot, so only two others can move through meanwhile. When it is Ready, the rest follow. All nine end on version 2, and the gate never held more than three.',
  inlineAlt:
    'Nine ready Kubernetes stacks are running v1. A LynqForm image edit from nginx:1.27 to nginx:1.28 queues updates for those stacks. Without a cap, the updates rush in together. In this example some stay Pending and others fail. That outcome holds and the entire scene fades away. Three maxSkew slots appear, introducing a separate example of the same change with maxSkew set to 3. The edited form, original queue and ready v1 stacks fade back in. At most three updates run at once. A slow update holds its slot while Ready stacks release the other slots for waiting requests. In this example all nine stacks reach Ready on v2 in their original positions.',
  inlineTiming: { durationInSeconds: LANDING_ROLLOUT.duration, posterSeconds: LANDING_ROLLOUT.poster },
  durationInSeconds: TOTAL,
  posterSeconds: 16.2,
};

// Each node: when it enters the gate (slot), when it is Ready and leaves (done position).
// Slot occupancy never exceeds three, and a slot frees only when its node is Ready.
const NODES: { enter: number; slot: number; exit: number; wait?: number }[] = [
  { enter: 9.5, slot: 0, exit: 12.0 },
  { enter: 9.5, slot: 1, exit: 13.5 },
  { enter: 9.5, slot: 2, exit: 18.5 }, // the slow one
  { enter: 12.0, slot: 0, exit: 15.5 },
  { enter: 13.5, slot: 1, exit: 17.0 },
  { enter: 15.5, slot: 0, exit: 19.5 },
  { enter: 17.0, slot: 1, exit: 20.5 },
  { enter: 18.5, slot: 2, exit: 21.5, wait: 15.4 }, // queues in front of the gate behind the slow one
  { enter: 19.5, slot: 0, exit: 22.5 },
];
const DONE_ORDER = [...NODES.keys()].sort((a, b) => NODES[a].exit - NODES[b].exit);

const TILE = 84;
const GAP = 22;
const GRID_W = 3 * TILE + 2 * GAP;
const POOL = { x: 96, y: 150 };
const DONE = { x: 912, y: 150 };
const GATE = { x: 640 - TILE / 2, y: 150 };

const grid = (origin: { x: number; y: number }, i: number) => ({
  x: origin.x + (i % 3) * (TILE + GAP),
  y: origin.y + Math.floor(i / 3) * (TILE + GAP),
});
const slotPos = (s: number) => ({ x: GATE.x, y: GATE.y + s * (TILE + GAP) });
/** Where a node waits for a free slot, just outside the gate. */
const WAIT = { x: GATE.x - 170, y: GATE.y + 2 * (TILE + GAP) };

export function RolloutMaxskew({ themeName = 'dark', transparent }: { themeName?: ThemeName; transparent?: boolean }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();

  // "No limit" preview: all nine light up, then return.
  const flood = springIn(frame, 5.4, 0.4) * (1 - springIn(frame, 7.8, 0.5));
  const gateIn = springIn(frame, 8.7);
  if (transparent) return <LandingRollout t={t} />;

  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={rolloutMaxskewMeta.caption} total={TOTAL}>
      <Zone t={t} x={POOL.x + GRID_W / 2} y={96} text="v1" appear={springIn(frame, 0.3)} />
      <Zone t={t} x={DONE.x + GRID_W / 2} y={96} text="v2" appear={springIn(frame, 0.3)} color={t.primary} />

      <Badge t={t} frame={frame} fromSec={2.8} y={46} parts={[['template', t.kind.form], ['v1 → v2', t.fg]]} />

      <Gate t={t} x={GATE.x} y={GATE.y} slots={3} tile={TILE} gap={GAP} label="maxSkew: 3" appear={gateIn} />

      {/* pool → gate → done */}
      <Chevron t={t} x={455} y={255} appear={gateIn} />
      <Chevron t={t} x={790} y={255} appear={gateIn} />

      {NODES.map((n, i) => (
        <NodeTile key={i} t={t} frame={frame} i={i} n={n} doneIndex={DONE_ORDER.indexOf(i)} flood={flood} />
      ))}

      <Callout t={t} x={640} y={505} text="9 updating at once" color={t.status.failed} frame={frame} fromSec={5.5} toSec={7.7} />
      <Callout t={t} x={GATE.x + TILE + 150} y={slotPos(2).y + TILE / 2} text="not Ready yet" max={205} color={t.status.failed} frame={frame} fromSec={15.3} toSec={18.3} />
      <Callout t={t} x={WAIT.x + TILE / 2} y={WAIT.y + TILE + 40} text="waits" max={130} color={t.muted} frame={frame} fromSec={15.8} toSec={18.3} />
    </Scene>
  );
}

/** A LynqNode as a plain tile: gray on v1, amber while updating (red while stuck), teal on v2. */
function NodeTile({ t, frame, i, n, doneIndex, flood }: {
  t: Theme; frame: number; i: number; n: (typeof NODES)[number]; doneIndex: number; flood: number;
}) {
  const appear = springIn(frame, 0.4 + i * 0.06);
  const toWait = n.wait !== undefined ? springIn(frame, n.wait, 0.7) : 0;
  const toGate = springIn(frame, n.enter, 0.7);
  const toDone = springIn(frame, n.exit, 0.7);
  const p0 = grid(POOL, i);
  const pw = n.wait !== undefined ? WAIT : p0;
  const p1 = slotPos(n.slot);
  const p2 = grid(DONE, doneIndex);
  const x = p0.x + (pw.x - p0.x) * toWait + (p1.x - pw.x) * toGate + (p2.x - p1.x) * toDone;
  const y = p0.y + (pw.y - p0.y) * toWait + (p1.y - pw.y) * toGate + (p2.y - p1.y) * toDone;
  const waiting = toWait > 0.5 && toGate < 0.5;

  const updating = toGate > 0.5 && toDone < 0.5;
  // A slow node pulses while it holds its slot.
  const slow = i === 2 && frame >= sec(15) && frame < sec(n.exit);
  const pulse = slow ? 0.5 + 0.5 * Math.sin((frame / 30) * Math.PI * 1.2) : 0;
  const state: TileState = toDone >= 0.5 ? 'ready' : slow ? 'stuck' : updating || flood > 0.5 ? 'updating' : waiting ? 'waiting' : 'idle';

  return <Tile t={t} x={x} y={y} size={TILE} state={state} appear={appear} scale={1 + 0.02 * pulse} ring={slow ? t.status.failed : undefined} />;
}
