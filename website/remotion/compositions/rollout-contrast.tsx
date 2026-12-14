// What maxSkew is for: one LynqForm change across hundreds of LynqNodes, without and with a cap
// on how many roll out at once, as two charts on one time axis. Verified against:
// - api/v1/lynqform_types.go RolloutConfig.MaxSkew: 0 = no limit (every node is updated in the
//   same hub sync); N = at most N LynqNodes updating at once.
// - internal/controller/node_health.go classifyNode + lynqhub_controller.go: a node keeps its
//   slot until it is Ready, then the hub admits the next one.
// - Readiness timeout (CLAUDE.md "Ready Timeout"): a resource not Ready within timeoutSeconds of
//   Lynq applying it is failed, and the LynqNode is Degraded. Without maxSkew every node is
//   applied in the same sync, so the clock starts for all of them at once. A Degraded node is
//   reconciled again, and once its Pod runs and turns Ready the node is Ready again.
// Each node is simulated: Pending until the cluster has room for its Pod, Not ready while it
// starts, then Ready, with its own durations. Time runs at about 90 real seconds per second of
// video, so the default timeoutSeconds (300) passes ~3.3s after the apply. Assumptions, typical
// rather than measured: a Pod starts in 30-75s; Pending pods make the cluster autoscaler add the
// nodes it needs in one decision, usable ~2.7 min later, and the first Pod on a new node also
// pulls its image (~40s). Spare room is tight, so the unpaced queue runs past 300s. Removing
// unneeded nodes is compressed: the Cluster Autoscaler waits ~10 min (scale-down-unneeded-time).
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Scene, edge, fit, ink, sec, springIn, tint, type Step } from '../kit';
import { useTr } from '../strings';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 21;
const NODES = 500;
const SKEW = 30;
const CAPACITY = 40; // Pods the cluster's spare room can start at once (scenario value)
const Y_MAX = 200; // the unpaced spike runs off the top; it is marked with its height

/** Video seconds per real second: 1s of video ≈ 90s. */
const REAL = 1 / 90;
const DRAW = 0.4;
const APPLY = 1.6;
const START = APPLY + 0.5; // the hub's next sync: Lynq applies, and every node's timeout starts
const TIMEOUT_AT = START + 300 * REAL; // timeoutSeconds: 300 (the default)
const RUN_END = 15.6; // the time axis ends here
const SUMMARY = 16; // the closing comparison

// Pending pods make the autoscaler request nodes, but each node becomes usable on its own
// schedule (provisioning, joining, networking), so they arrive one by one at irregular times
// from ~2 min on. Each adds a little room: a handful of Pods.
const NODE_JOINS: { at: number; room: number }[] = [
  [125, 5], [150, 4], [190, 6], [205, 4], [250, 5], [262, 4], [310, 6], [345, 4], [362, 5], [420, 4], [455, 5],
].map(([sec, room]) => ({ at: START + sec * REAL, room }));
const IMAGE_PULL = 40 * REAL; // the first Pod on a new node pulls its image

const FULL = { x: 640, y: 296, scale: 1 };
const STEPS: Step[] = [
  { at: 0, say: `${NODES} LynqNodes. One template change.`, focus: FULL },
  { at: APPLY, say: `No limit: all ${NODES} roll out at once.`, focus: FULL },
  { at: 3.0, say: 'Pods wait. New nodes take minutes.', focus: FULL },
  { at: TIMEOUT_AT, say: 'At 300s, the slow ones go Degraded.', focus: FULL },
  { at: 8.0, say: `maxSkew: ${SKEW} never needs more room.`, focus: FULL },
  { at: 10.6, say: 'The extra nodes are removed later.', focus: FULL },
  { at: SUMMARY, say: 'Same change. Only one was a storm.', focus: FULL },
];

export const rolloutContrastMeta = {
  id: 'rollout-contrast',
  title: `One template change across ${NODES} LynqNodes, without and with maxSkew`,
  caption: `a LynqForm change across ${NODES} LynqNodes: all at once, then paced by maxSkew: ${SKEW}`,
  inlineCaption: `The same template change across ${NODES} LynqNodes. maxSkew caps how many roll out at once.`,
  alt:
    `Two charts share one time axis and plot how many of ${NODES} LynqNodes are rolling out at the same time, against a dashed line for the capacity of the cluster. Left, without maxSkew: after kubectl apply the line jumps to ${NODES}, far above the capacity line, and the part above it is red. Below, a grid of ${NODES} cells shows each node: most start as Pending pods waiting for room. From about two minutes in, nodes join one at a time at irregular intervals, each adding a little room, and the capacity line climbs in small uneven steps. At 300 seconds, when every node's timeout passes at once, a red dashed line marks it: nodes still not Ready turn red as Degraded, and a red bar along the baseline grows with a live count until the last of them recovers. When the rollout is over, the extra nodes leave one by one and the capacity line steps back down. Right, with maxSkew: ${SKEW}: the line rises to ${SKEW} and stays under the capacity line, which never moves. Each admitted node is briefly Pending, then Not ready, then Ready at its own time, and the moment one is Ready the next node starts. At the end the grids dim. On the left everything fades back except the stretch above capacity and the Degraded bar under it, which turn into a red hazard-hatched danger zone whose edge pulses once, marked "storm" and "Degraded". On the right the flat stretch under capacity is outlined in teal and marked "steady".`,
  durationInSeconds: TOTAL,
  posterSeconds: 18,
  get portrait() {
    return ROLLOUT_CONTRAST_PORTRAIT;
  },
};

// ------------------------------------------------------------------- the simulation

/** Deterministic 0..1 per index (no Math.random in Remotion). */
const hash = (i: number, salt: number) => {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

type NodeState = 'old' | 'pending' | 'notReady' | 'ready' | 'degraded';
interface Plan {
  /** When the node's update starts (the hub admits it). */
  admit: number;
  /** When its Pod is scheduled: Pending before, Not ready after. */
  run: number;
  /** When it is Ready. */
  ready: number;
  /** When its readiness timeout passed before it was Ready (Infinity if it never did). */
  degraded: number;
}

interface Lane {
  /** When the lane is free next. */
  free: number;
  /** A lane on a node that has not pulled the image yet. */
  fresh: boolean;
}

/** Fill parallel lanes in `order`: each item starts when a lane frees. */
function schedule(order: number[], lanes: Lane[], plan: (i: number, free: number, fresh: boolean) => Plan): Plan[] {
  const out: Plan[] = [];
  for (const i of order) {
    let k = 0;
    for (let j = 1; j < lanes.length; j++) if (lanes[j].free < lanes[k].free) k = j;
    const p = plan(i, lanes[k].free, lanes[k].fresh);
    out[i] = p;
    lanes[k] = { free: p.ready, fresh: false };
  }
  return out;
}

const startup = (i: number) => (30 + hash(i, 3) * 45) * REAL; // Not ready → Ready
const scheduling = (i: number) => (5 + hash(i, 4) * 10) * REAL; // Pending, when there is room
const lanes = (n: number, free: number, fresh: boolean): Lane[] => Array.from({ length: n }, () => ({ free, fresh }));

// Without maxSkew: every node is admitted at START. Pods start as room frees or new nodes join.
// A node not Ready by the timeout is Degraded until it is.
const UNPACED: Plan[] = (() => {
  const order = [...Array(NODES).keys()].sort((a, b) => hash(a, 5) - hash(b, 5));
  const room = [...lanes(CAPACITY, START, false), ...NODE_JOINS.flatMap((j) => lanes(j.room, j.at, true))];
  return schedule(order, room, (i, free, fresh) => {
    const run = free + scheduling(i);
    const ready = run + startup(i) + (fresh ? IMAGE_PULL : 0);
    return { admit: START, run, ready, degraded: ready > TIMEOUT_AT ? TIMEOUT_AT : Infinity };
  });
})();

// With maxSkew: at most SKEW nodes updating; a slot frees when its node is Ready.
const PACED: Plan[] = schedule([...Array(NODES).keys()], lanes(SKEW, START, false), (i, free) => {
  const run = free + scheduling(i);
  return { admit: free, run, ready: run + startup(i), degraded: Infinity };
});

// The extra nodes are removed once the unpaced rollout is over (compressed, see the top).
const UNPACED_DONE = Math.max(...UNPACED.map((p) => p.ready));
// Unneeded nodes go one by one too, at irregular times.
const NODE_LEAVES = NODE_JOINS.map((j, k) => ({ at: UNPACED_DONE + 1.6 + k * 0.42 + (k % 3) * 0.17, room: -j.room }));
const SCALE_EVENTS = [...NODE_JOINS, ...NODE_LEAVES].sort((a, b) => a.at - b.at);
const capacityAt = (scales: boolean, s: number) =>
  CAPACITY + (scales ? SCALE_EVENTS.filter((e) => s >= e.at).reduce((n, e) => n + e.room, 0) : 0);

function stateOf(p: Plan, s: number): NodeState {
  if (s < p.admit) return 'old';
  if (s >= p.ready) return 'ready';
  if (s >= p.degraded) return 'degraded';
  return s < p.run ? 'pending' : 'notReady';
}

/** Rolling out: admitted and not Ready yet (a Degraded node is still rolling out). */
const updatingAt = (plans: Plan[], s: number) => {
  let n = 0;
  for (const p of plans) if (s >= p.admit && s < p.ready) n++;
  return n;
};
const pendingAt = (plans: Plan[], s: number) => plans.filter((p) => s >= p.admit && s < p.run).length;
const degradedAt = (plans: Plan[], s: number) => plans.filter((p) => stateOf(p, s) === 'degraded').length;

/** When more LynqNodes were rolling out than the cluster had room for. */
const STORM = (() => {
  let from = Infinity;
  let to = -Infinity;
  for (let s = START; s < RUN_END; s += 1 / 30) {
    if (updatingAt(UNPACED, s) > capacityAt(true, s)) {
      from = Math.min(from, s);
      to = Math.max(to, s);
    }
  }
  return { from, to };
})();
const PACED_DONE = Math.max(...PACED.map((p) => p.ready));

// ------------------------------------------------------------------- layout

const PANEL_W = 560;
const PANELS = [
  { side: 'unpaced', plans: UNPACED, capped: false, label: 'Without maxSkew', setting: 'no spec.rollout' },
  { side: 'paced', plans: PACED, capped: true, label: 'With maxSkew', setting: `maxSkew: ${SKEW}` },
] as const;
const PLOT = { top: 60, h: 190 };
const COLS = 40;
const CELL = 10;
const CELL_GAP = (PANEL_W - COLS * CELL) / (COLS - 1);
const GRID_TOP = PLOT.top + PLOT.h + 50;
const ROWS = Math.ceil(NODES / COLS);
const GRID_H = ROWS * CELL + (ROWS - 1) * CELL_GAP;
/** Portrait (narrow screens): the two panels stacked, so text is not shrunk to nothing. */
const PANEL_STEP = GRID_TOP + GRID_H + 44;
const PORTRAIT_PAD = 20;
const LANDSCAPE_SCALE = 1.08;
export const ROLLOUT_CONTRAST_PORTRAIT = { width: PANEL_W + 2 * PORTRAIT_PAD, height: Math.round(2 * PANEL_STEP + 70) };

const yOf = (n: number) => PLOT.top + PLOT.h - (Math.min(n, Y_MAX) / Y_MAX) * PLOT.h;
const T0 = APPLY - 1.1;
const xOf = (px: number, s: number) => px + ((s - T0) / (RUN_END - T0)) * PANEL_W;
/** Fixed sample times, so a step in the series stays where it is from frame to frame. */
const DT = 1 / 30;

export function RolloutContrast({ themeName = 'dark', transparent, layout }: {
  themeName?: ThemeName; transparent?: boolean; layout?: 'portrait';
}) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  if (transparent) {
    const fade = interpolate(frame, [0, sec(0.4), sec(TOTAL) - sec(0.6), sec(TOTAL)], [0, 1, 1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
    return (
      <AbsoluteFill style={{ fontFamily: t.font.sans, color: t.fg, opacity: fade }}>
        {/* landscape: the world is ~560 tall, so it is scaled to fill more of the 720 canvas */}
        <div
          style={
            layout === 'portrait'
              ? { position: 'absolute', left: 0, top: PORTRAIT_PAD, width: 1280, height: 592 }
              : { position: 'absolute', left: 0, top: 52, width: 1280, height: 592, scale: String(LANDSCAPE_SCALE), transformOrigin: '640px 0' }
          }
        >
          <World t={t} frame={frame} portrait={layout === 'portrait'} />
        </div>
      </AbsoluteFill>
    );
  }
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={rolloutContrastMeta.caption} total={TOTAL}>
      <World t={t} frame={frame} />
    </Scene>
  );
}

function World({ t, frame, portrait = false }: { t: Theme; frame: number; portrait?: boolean }) {
  const appear = springIn(frame, DRAW);
  const legend = appear * (1 - 0.6 * springIn(frame, SUMMARY, 0.6));
  return (
    <>
      {PANELS.map((p, i) => (
        <div key={p.side} style={{ position: 'absolute', left: 0, top: portrait ? i * PANEL_STEP : 0 }}>
          <Panel t={t} frame={frame} x={portrait ? PORTRAIT_PAD : 60 + i * 600} {...p} />
        </div>
      ))}
      {portrait ? (
        <>
          <div style={{ position: 'absolute', left: PORTRAIT_PAD, top: PANEL_STEP - 22, width: PANEL_W, height: 2, background: t.border, opacity: appear }} />
          <Legend t={t} x={PORTRAIT_PAD + PANEL_W / 2} y={2 * PANEL_STEP - 18} appear={legend} wrap />
        </>
      ) : (
        <>
          <div style={{ position: 'absolute', left: 640, top: 10, width: 2, height: GRID_TOP + GRID_H - 10, background: t.border, opacity: appear }} />
          <Legend t={t} x={640} y={GRID_TOP + GRID_H + 22} appear={legend} />
        </>
      )}
    </>
  );
}

function cellStyle(t: Theme, st: NodeState): { fill: string; stroke?: string } {
  switch (st) {
    case 'pending':
      return { fill: 'none', stroke: t.status.progressing };
    case 'notReady':
      return { fill: tint(t, t.status.progressing, 75) };
    case 'ready':
      return { fill: tint(t, t.primary, 55) };
    case 'degraded':
      return { fill: t.status.failed };
    default:
      return { fill: `${t.kind.resource}55` };
  }
}

function Panel({ t, frame, x, side, plans, capped, label, setting }: {
  t: Theme; frame: number; x: number; side: string; plans: readonly Plan[]; capped: boolean; label: string; setting: string;
}) {
  const tr = useTr();
  const s = frame / 30;
  const now = Math.min(s, RUN_END);
  const appear = springIn(frame, DRAW);
  const amber = t.status.progressing;
  const red = t.status.failed;
  const id = `rc-${side}`;
  const all = plans as Plan[];

  const pts: [number, number][] = [];
  for (let ts = T0; ts < now; ts += DT) pts.push([xOf(x, ts), yOf(updatingAt(all, ts))]);
  pts.push([xOf(x, now), yOf(updatingAt(all, now))]);
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${yOf(0)} L${pts[0][0].toFixed(1)},${yOf(0)} Z`;
  const head = pts[pts.length - 1];
  const scales = !capped;
  const capNow = capacityAt(scales, now);
  const over = updatingAt(all, now) > capNow;
  // At the close the left chart steps back so its danger zone reads first; its edge pulses once.
  const dim = scales ? 1 - 0.75 * hi(frame, 0) : 1;
  const pulse = interpolate(frame, [sec(SUMMARY + 0.5), sec(SUMMARY + 1.3), sec(SUMMARY + 2.6)], [0, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // The capacity line as it has been so far, then flat at its current level.
  const events = scales ? SCALE_EVENTS.filter((e) => e.at <= now) : [];
  const cap: [number, number][] = [[x, yOf(CAPACITY)]];
  for (const e of events) {
    cap.push([xOf(x, e.at), yOf(capacityAt(true, e.at - 0.001))], [xOf(x, e.at), yOf(capacityAt(true, e.at))]);
  }
  cap.push([x + PANEL_W, yOf(capNow)]);
  const capLine = cap.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const pointsOf = (extra: [number, number][]) => [...cap, ...extra].map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const under = pointsOf([[x + PANEL_W + 10, yOf(0) + 10], [x - 10, yOf(0) + 10]]);
  const above = pointsOf([[x + PANEL_W + 10, 0], [x - 10, 0]]);

  return (
    <div style={{ position: 'absolute', left: 0, top: 0, opacity: appear }}>
      <div style={{ position: 'absolute', left: x, top: 0, fontSize: fit(tr(label), 28, 330, 0.55), fontWeight: 600, whiteSpace: 'nowrap' }}>{tr(label)}</div>
      <div style={{ position: 'absolute', left: x + PANEL_W, top: 4, translate: '-100% 0', fontFamily: t.font.mono, fontSize: fit(tr(setting), 22, 210), color: t.muted, whiteSpace: 'nowrap' }}>
        {tr(setting)}
      </div>

      <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }} width={1280} height={GRID_TOP} aria-hidden>
        <defs>
          <pattern id={`${id}-hatch`} width="8" height="8" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="8" stroke={t.border} strokeWidth="1.5" />
          </pattern>
          <pattern id={`${id}-dots-a`} width="7" height="7" patternUnits="userSpaceOnUse">
            <rect width="7" height="7" fill={`${amber}38`} />
            <circle cx="3.5" cy="3.5" r="1.2" fill={amber} />
          </pattern>
          <pattern id={`${id}-dots-r`} width="7" height="7" patternUnits="userSpaceOnUse">
            <rect width="7" height="7" fill={`${red}45`} />
            <circle cx="3.5" cy="3.5" r="1.3" fill={red} />
          </pattern>
          {/* the closing danger zone: diagonal hazard hatch */}
          <pattern id={`${id}-hazard`} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="12" height="12" fill={`${red}2e`} />
            <rect width="5" height="12" fill={red} opacity={0.45} />
          </pattern>
          <clipPath id={`${id}-under`}>
            <polygon points={under} />
          </clipPath>
          <clipPath id={`${id}-over`}>
            <polygon points={above} />
          </clipPath>
        </defs>

        <rect x={x} y={PLOT.top} width={PANEL_W} height={PLOT.h} fill={`url(#${id}-hatch)`} opacity={0.6} />
        <line x1={x} x2={x + PANEL_W} y1={yOf(0)} y2={yOf(0)} stroke={t.border} strokeWidth={2} />

        {/* LynqNodes rolling out: amber within the cluster's capacity, red beyond it */}
        <g clipPath={`url(#${id}-under)`} opacity={dim}>
          <path d={area} fill={`url(#${id}-dots-a)`} />
          <path d={line} fill="none" stroke={amber} strokeWidth={2.5} strokeLinejoin="round" />
        </g>
        <g clipPath={`url(#${id}-over)`}>
          <path d={area} fill={`url(#${id}-dots-r)`} />
          <path d={line} fill="none" stroke={red} strokeWidth={2.5} strokeLinejoin="round" />
        </g>
        {s <= RUN_END && <circle cx={head[0]} cy={head[1]} r={7} fill={over ? red : amber} />}
        {/* the spike is taller than the chart: say how tall */}
        {scales && s >= START + 0.3 && (
          <text x={xOf(x, START) - 10} y={PLOT.top + 22} textAnchor="end" fill={red} fontFamily={t.font.mono} fontSize={22} fontWeight={600}
            opacity={springIn(frame, START + 0.3, 0.3) * dim}>
            ↑ {NODES}
          </text>
        )}

        <g opacity={dim}>
        <path d={capLine} fill="none" stroke={t.fg} strokeWidth={2} strokeDasharray="10 8" opacity={0.75} />
        <text x={x + PANEL_W - 8} y={scales ? yOf(CAPACITY) + 26 : yOf(capNow) - 10} textAnchor="end" fill={t.fg} fontFamily={t.font.mono} fontSize={fit(tr('cluster capacity'), 22, 230)} opacity={0.85}>
          {tr('cluster capacity')}
        </text>
        </g>

        {scales && s >= TIMEOUT_AT && (
          <>
            <line x1={xOf(x, TIMEOUT_AT)} x2={xOf(x, TIMEOUT_AT)} y1={PLOT.top - 4} y2={yOf(0)} stroke={red} strokeWidth={2} strokeDasharray="5 5"
              opacity={springIn(frame, TIMEOUT_AT, 0.3) * (1 - hi(frame, 0))} />
            {/* the Degraded stretch, drawn as it happens: from the timeout until the last node recovers */}
            <rect x={xOf(x, TIMEOUT_AT)} y={yOf(0) + 6} width={Math.max(0, xOf(x, Math.min(now, UNPACED_DONE)) - xOf(x, TIMEOUT_AT))} height={12} rx={3}
              fill={red} opacity={0.85 * (1 - hi(frame, 0))} />
          </>
        )}

        {/* the closing highlights, on the chart itself */}
        {scales ? (
          <g opacity={hi(frame, 0)}>
            {/* the storm: the real shape of the stretch above capacity */}
            <g clipPath={`url(#${id}-over)`}>
              <path d={area} fill={`url(#${id}-hazard)`} />
              <path d={area} fill="none" stroke={red} strokeWidth={2 + 2 * pulse} strokeOpacity={0.6 + 0.4 * pulse} strokeLinejoin="round" />
            </g>
            {/* the Degraded stretch, in the same hatch, along the baseline */}
            <rect x={xOf(x, TIMEOUT_AT)} y={yOf(0) + 6} width={xOf(x, UNPACED_DONE) - xOf(x, TIMEOUT_AT)} height={12} rx={3}
              fill={`url(#${id}-hazard)`} stroke={red} strokeWidth={1.5 + 1.5 * pulse} strokeOpacity={0.6 + 0.4 * pulse} />
          </g>
        ) : (
          <rect x={xOf(x, START)} y={yOf(SKEW) - 8} width={xOf(x, PACED_DONE) - xOf(x, START)} height={yOf(0) - yOf(SKEW) + 8}
            rx={6} fill={`${t.primary}1f`} stroke={t.primary} strokeWidth={2} opacity={hi(frame, 0.3)} />
        )}

        {s >= APPLY && (
          <g opacity={springIn(frame, APPLY, 0.4) * (1 - hi(frame, 0))}>
            <line x1={xOf(x, APPLY)} x2={xOf(x, APPLY)} y1={PLOT.top - 4} y2={yOf(0) + 8} stroke={t.muted} strokeWidth={2} strokeDasharray="4 6" />
            <text x={xOf(x, APPLY) - 8} y={yOf(0) + 32} textAnchor="start" fill={t.muted} fontFamily={t.font.mono} fontSize={22}
              opacity={scales ? 1 - springIn(frame, TIMEOUT_AT, 0.3) : 1}>
              kubectl apply
            </text>
          </g>
        )}
      </svg>

      {/* one label while nodes are joining, one while they leave; it follows the newest step */}
      {scales &&
        ([[NODE_JOINS, '+ nodes', amber], [NODE_LEAVES, '− nodes', t.muted]] as const).map(([list, text, color]) => {
          const last = [...list].reverse().find((e) => e.at <= now) ?? list[0];
          return (
            <Tag key={text} t={t} frame={frame} at={list[0].at} until={list[list.length - 1].at + 0.6}
              x={xOf(x, last.at)} y={yOf(capacityAt(true, last.at)) - 54} text={text} color={color} />
          );
        })}

      {/* status boxes read the same simulation at this moment, so they move with the chart */}
      {capped ? (
        <StatusBox t={t} frame={frame} at={10.2} until={SUMMARY - 0.3} x={x + 70} y={PLOT.top - 14} tone={t.primary} title="Paced by maxSkew"
          rows={[['Updating', String(updatingAt(all, now)), t.fg], ['Pending pods', String(pendingAt(all, now)), t.fg]]} />
      ) : (
        <>
          <StatusBox t={t} frame={frame} at={3.2} until={TIMEOUT_AT - 0.2} x={x + 300} y={PLOT.top - 14} tone={red} title="Rollout storm"
            rows={[['Updating', String(updatingAt(all, now)), red], ['Pending pods', String(pendingAt(all, now)), red]]} />
          {/* every node was applied in the same sync, so their timeouts pass together */}
          <Tag t={t} frame={frame} at={TIMEOUT_AT} until={SUMMARY - 0.3} x={xOf(x, TIMEOUT_AT)} y={PLOT.top - 2} text="timeout" color={red} />
          {/* the live count rides at the end of the Degraded stretch */}
          <Tag t={t} frame={frame} at={TIMEOUT_AT + 0.2} until={UNPACED_DONE - 0.1}
            x={Math.min(xOf(x, Math.min(now, UNPACED_DONE)) + 92, x + PANEL_W - 80)} y={yOf(0) - 6}
            text={`${degradedAt(all, now)} Degraded`} color={red} solid />
        </>
      )}

      {/* closing labels: one or two words each */}
      {scales ? (
        <>
          <Tag t={t} frame={frame} at={SUMMARY + 0.3} until={TOTAL + 1} x={xOf(x, STORM.to) + 70} y={PLOT.top + 4} text="storm" color={red} solid />
          <Tag t={t} frame={frame} at={SUMMARY + 0.3} until={TOTAL + 1} x={xOf(x, UNPACED_DONE) + 74} y={yOf(0) - 6} text="Degraded" color={red} />
        </>
      ) : (
        <Tag t={t} frame={frame} at={SUMMARY + 0.3} until={TOTAL + 1} x={(xOf(x, START) + xOf(x, PACED_DONE)) / 2} y={yOf(CAPACITY) - 62} text="steady" color={t.primary} solid />
      )}

      {/* every LynqNode, one cell each */}
      <svg style={{ position: 'absolute', left: x, top: GRID_TOP, overflow: 'visible', opacity: 1 - 0.65 * hi(frame, 0) }} width={PANEL_W} height={GRID_H} aria-hidden>
        {all.map((p, i) => {
          const c = cellStyle(t, stateOf(p, s));
          return (
            <rect
              key={i}
              x={(i % COLS) * (CELL + CELL_GAP) + (c.stroke ? 1 : 0)}
              y={Math.floor(i / COLS) * (CELL + CELL_GAP) + (c.stroke ? 1 : 0)}
              width={c.stroke ? CELL - 2 : CELL}
              height={c.stroke ? CELL - 2 : CELL}
              rx={3}
              fill={c.fill}
              stroke={c.stroke}
              strokeWidth={c.stroke ? 2 : 0}
            />
          );
        })}
      </svg>
    </div>
  );
}

/** 0→1 for a closing highlight that starts `delay` seconds into the summary. */
const hi = (frame: number, delay: number) => springIn(frame, SUMMARY + delay, 0.5);

/** A short-lived label: pops in at `at` and leaves after `until` (default 1.1s later). */
function Tag({ t, frame, at, until, x, y, text, color, solid }: {
  t: Theme; frame: number; at: number; until?: number; x: number; y: number; text: string; color: string; solid?: boolean;
}) {
  const tr = useTr();
  const p = springIn(frame, at, 0.35) * (1 - springIn(frame, until ?? at + 1.1, 0.35));
  if (p <= 0.01) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        translate: `-50% ${(1 - p) * 8}px`,
        opacity: p,
        padding: '4px 12px',
        borderRadius: 999,
        background: tint(t, color, solid ? 20 : 8),
        border: `1.5px solid ${edge(color, 45)}`,
        color: ink(t, color),
        fontFamily: t.font.mono,
        fontSize: 22,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {tr(text)}
    </div>
  );
}

const LEGEND: [NodeState, string][] = [
  ['old', 'Not updated'],
  ['pending', 'Pod Pending'],
  ['notReady', 'Not ready'],
  ['ready', 'Ready'],
  ['degraded', 'Degraded'],
];

function Legend({ t, x, y, appear, wrap }: { t: Theme; x: number; y: number; appear: number; wrap?: boolean }) {
  const tr = useTr();
  return (
    <div
      style={{
        position: 'absolute', left: x, top: y, translate: '-50% 0', opacity: appear, display: 'flex',
        flexWrap: wrap ? 'wrap' : 'nowrap', justifyContent: 'center', width: wrap ? PANEL_W : undefined,
        gap: wrap ? '8px 26px' : 34, fontFamily: t.font.mono, fontSize: 22, color: t.muted, whiteSpace: 'nowrap',
      }}
    >
      {LEGEND.map(([st, text]) => {
        const c = cellStyle(t, st);
        return (
          <span key={st} style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 16,
                height: 16,
                borderRadius: 4,
                boxSizing: 'border-box',
                background: c.fill === 'none' ? 'transparent' : c.fill,
                border: c.stroke ? `2px solid ${c.stroke}` : 'none',
              }}
            />
            {tr(text)}
          </span>
        );
      })}
    </div>
  );
}

/** A small terminal-style box: a title and key/value rows. */
function Box({ t, tone, title, rows }: { t: Theme; tone: string; title: string; rows: [string, string, string][] }) {
  const tr = useTr();
  // The box stays inside its panel: the widest line sets the type size.
  const fontSize = Math.min(...[title, ...rows.map(([k]) => `${tr(k)}:000`)].map((s) => fit(tr(s), 22, 214)));
  return (
    <div
      style={{
        whiteSpace: 'nowrap',
        padding: '12px 16px',
        borderRadius: 10,
        border: `1.5px solid ${t.border}`,
        background: t.surface,
        fontFamily: t.font.mono,
        fontSize,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, color: t.fg, fontWeight: 600 }}>
        <span style={{ width: 14, height: 14, borderRadius: 999, background: tone, flex: 'none' }} />
        {tr(title)}
      </div>
      {rows.map(([k, v, c]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 24, lineHeight: 1.55 }}>
          <span style={{ color: t.muted }}>{tr(k)}:</span>
          <span style={{ color: c, fontWeight: 600 }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

/** A Box that pops in at `at` and leaves at `until`. */
function StatusBox({ t, frame, at, until, x, y, tone, title, rows }: {
  t: Theme; frame: number; at: number; until?: number; x: number; y: number; tone: string; title: string;
  rows: [string, string, string][];
}) {
  const p = springIn(frame, at, 0.5) * (until === undefined ? 1 : 1 - springIn(frame, until, 0.5));
  if (p <= 0.01) return null;
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: p, translate: `0 ${(1 - p) * 12}px` }}>
      <Box t={t} tone={tone} title={title} rows={rows} />
    </div>
  );
}
