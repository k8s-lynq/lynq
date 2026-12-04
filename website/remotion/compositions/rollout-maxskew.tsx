// maxSkew, told as a flow: nine LynqNodes pass through a gate that holds at most three.
// Minimal by design (landing page): no names, no fields — one color per version, a gate, short
// narration. Verified against:
// - api/v1/lynqform_types.go RolloutConfig.MaxSkew: 0 = no limit; N = at most N LynqNodes updating.
// - internal/controller/node_health.go classifyNode: only Ready=True leaves the updating count,
//   so a node that is not Ready keeps its slot and the next node waits.
// - internal/controller/lynqhub_controller.go: the hub admits a node update only while the
//   updating count is below maxSkew.
import { interpolate, useCurrentFrame } from 'remotion';
import { LANDING_ROLLOUT, LandingRollout } from '../landing/rollout';
import { Callout, Scene, sec, springIn, type Step } from '../kit';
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

  const changeIn = springIn(frame, 2.8);
  // "No limit" preview: all nine light up, then return.
  const flood = springIn(frame, 5.4, 0.4) * (1 - springIn(frame, 7.8, 0.5));
  const gateIn = springIn(frame, 8.7);
  if (transparent) return <LandingRollout t={t} />;

  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={rolloutMaxskewMeta.caption} total={TOTAL}>
      <ZoneLabel t={t} x={POOL.x} text="v1" appear={springIn(frame, 0.3)} />
      <ZoneLabel t={t} x={DONE.x} text="v2" appear={springIn(frame, 0.3)} color={t.primary} />

      {/* the template change */}
      <div
        style={{
          position: 'absolute',
          left: 640,
          top: 46,
          translate: '-50% 0',
          opacity: changeIn,
          scale: String(0.9 + 0.1 * changeIn),
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          padding: '10px 22px',
          borderRadius: 999,
          border: `2px solid ${t.kind.form}`,
          fontFamily: t.font.mono,
          fontSize: 26,
          fontWeight: 700,
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ color: t.kind.form }}>template</span>
        <span style={{ color: t.muted, textDecoration: 'line-through', textDecorationThickness: 3 }}>v1</span>
        <span style={{ color: t.primary }}>v2</span>
      </div>

      {/* the gate */}
      <div
        style={{
          position: 'absolute',
          left: GATE.x - 26,
          top: GATE.y - 26,
          width: TILE + 52,
          height: 3 * TILE + 2 * GAP + 52,
          borderRadius: 22,
          border: `3px solid ${t.status.progressing}`,
          background: `${t.status.progressing}12`,
          opacity: gateIn,
          scale: String(0.94 + 0.06 * gateIn),
        }}
      />
      {[0, 1, 2].map((s) => (
        <div
          key={s}
          style={{
            position: 'absolute',
            left: slotPos(s).x,
            top: slotPos(s).y,
            width: TILE,
            height: TILE,
            borderRadius: 16,
            border: `2px dashed ${t.status.progressing}`,
            opacity: gateIn * 0.7,
          }}
        />
      ))}
      <div
        style={{
          position: 'absolute',
          left: 640,
          top: GATE.y + 3 * TILE + 2 * GAP + 44,
          translate: '-50% 0',
          opacity: gateIn,
          fontFamily: t.font.mono,
          fontSize: 26,
          fontWeight: 700,
          color: t.status.progressing,
          whiteSpace: 'nowrap',
        }}
      >
        maxSkew: 3
      </div>

      {/* arrows: pool → gate → done */}
      <Chevron t={t} x={455} appear={gateIn} />
      <Chevron t={t} x={790} appear={gateIn} />

      {NODES.map((n, i) => (
        <NodeTile key={i} t={t} frame={frame} i={i} n={n} doneIndex={DONE_ORDER.indexOf(i)} flood={flood} />
      ))}

      <Callout t={t} x={640} y={505} text="9 updating at once" color={t.status.failed} frame={frame} fromSec={5.5} toSec={7.7} />
      <Callout t={t} x={GATE.x + TILE + 150} y={slotPos(2).y + TILE / 2} text="not Ready yet" color={t.status.failed} frame={frame} fromSec={15.3} toSec={18.3} />
      <Callout t={t} x={WAIT.x + TILE / 2} y={WAIT.y + TILE + 40} text="waits" color={t.muted} frame={frame} fromSec={15.8} toSec={18.3} />
    </Scene>
  );
}

function ZoneLabel({ t, x, text, appear, color }: { t: Theme; x: number; text: string; appear: number; color?: string }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x + (3 * TILE + 2 * GAP) / 2,
        top: 96,
        translate: '-50% 0',
        opacity: appear,
        fontFamily: t.font.mono,
        fontSize: 28,
        fontWeight: 700,
        color: color ?? t.muted,
      }}
    >
      {text}
    </div>
  );
}

function Chevron({ t, x, appear }: { t: Theme; x: number; appear: number }) {
  return (
    <svg style={{ position: 'absolute', left: x, top: 255, overflow: 'visible', opacity: appear * 0.6 }} width={36} height={60} aria-hidden>
      <polyline points="4,4 32,30 4,56" fill="none" stroke={t.muted} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A LynqNode as a plain tile: gray on v1, solid amber while updating (red while stuck), teal on v2. */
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
  const done = toDone >= 0.5;
  // A slow node pulses while it holds its slot.
  const slow = i === 2 && frame >= sec(15) && frame < sec(n.exit);
  const pulse = slow ? 0.5 + 0.5 * Math.sin((frame / 30) * Math.PI * 2.2) : 0;
  const amber = t.status.progressing;
  const ring = slow ? t.status.failed : updating ? amber : flood > 0.01 ? amber : 'transparent';

  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: TILE,
        height: TILE,
        borderRadius: 16,
        opacity: appear,
        scale: String((0.6 + 0.4 * appear) * (1 + 0.06 * pulse)),
        background: done ? t.primary : updating ? (slow ? t.status.failed : amber) : `${t.kind.resource}40`,
        border: `4px ${waiting ? 'dashed' : 'solid'} ${done ? t.primary : waiting ? t.muted : updating ? 'transparent' : ring === 'transparent' ? `${t.kind.resource}99` : ring}`,
        boxShadow: updating || flood > 0.01
          ? `0 0 0 ${interpolate(updating ? 1 : flood, [0, 1], [0, 8]) + pulse * 6}px ${amber}33`
          : 'none',
      }}
    />
  );
}
