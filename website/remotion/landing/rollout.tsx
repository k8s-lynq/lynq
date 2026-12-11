import { useCurrentFrame } from 'remotion';
import { between, ink, pop, sec, springIn } from '../kit';
import { HEIGHT, WIDTH, type Theme } from '../theme';
import { BrandBadge, Check, tint, useLineStyle } from './diagram';

export const LANDING_ROLLOUT = { duration: 39, poster: 26.3 };

const FORM = { x: 725, y: 113 };
const GATE_X = 640;
const SLOT_WIDTH = 168;
const TILE_WIDTH = 110;
const QUEUE_X = 369;
const QUEUE_GAP = 132;
const EDIT = 6.04;
const RUSH = 12.72;
const FADE_OUT = [17.3, 18.3] as const;
const GATE_APPEAR = 18.62;
const FADE_IN = [19.42, 20.38] as const;
const RUSH_TRAVEL = 0.9;
const RECEIPT_FADE = 0.24;

const SCHEDULE = [
  [[21.6, 24.7], [25.17, 27.9], [28.2, 31.6]],
  [[21.72, 25.6], [25.9, 28.95], [29.25, 32.35]],
  [[21.84, 29.2], [29.5, 32.7], [33, 36]],
] as const;

type State = 'ready' | 'pending' | 'failed';
type Version = 'v1' | 'v2';
type Job = {
  id: string;
  lane: number;
  rank: number;
  rush: number;
  start: number;
  ready: number;
  overload: State;
};

const rowY = (lane: number) => 295 + lane * 123;
const stackX = (rank: number) => 867 + rank * 140;
const arrival = (job: Job) => job.start + 1.14 + job.rank * 0.16;
const JOBS: Job[] = SCHEDULE.flatMap((schedule, lane) => schedule.map(([start, ready], rank) => {
  const order = rank * SCHEDULE.length + lane;
  return {
    id: `${lane + 1}-${rank + 1}`,
    lane, rank, start, ready,
    rush: RUSH + order * 0.068,
    overload: order === 2 || order === 6 ? 'failed' : order % 3 === 1 ? 'pending' : 'ready',
  };
}));

function camera(frame: number) {
  const close = between(frame, 2.62, 4.54) - between(frame, 7.64, 9.58);
  const wide = between(frame, 9.72, 11.9) - between(frame, 36.4, 37.8);
  return {
    close,
    x: 955 - 166 * close - 315 * wide,
    y: 341 - 182 * close + 19 * wide,
    scale: 1.16 + 0.97 * close - 0.16 * wide,
  };
}

function stackState(frame: number, job: Job): { version: Version; state: State; slotted?: boolean } {
  if (frame >= sec(job.ready)) return { version: 'v2', state: 'ready' };
  if (frame >= sec(arrival(job))) return { version: 'v2', state: 'pending', slotted: true };
  if (frame >= sec(job.rush + RUSH_TRAVEL) && frame < sec(FADE_OUT[1])) {
    return { version: 'v2', state: frame < sec(job.rush + 1.8) ? 'pending' : job.overload };
  }
  return { version: 'v1', state: 'ready' };
}

export function LandingRollout({ t }: { t: Theme }) {
  const frame = useCurrentFrame();
  const view = camera(frame);
  const line = useLineStyle();
  const latest = frame >= sec(EDIT);
  const gate = springIn(frame, GATE_APPEAR, 0.33);
  const scene = 1 - between(frame, ...FADE_OUT) + between(frame, ...FADE_IN);
  const queue = between(frame, 10.08, 10.85) * (1 - between(frame, 36.4, 37.45));
  const surge = between(frame, RUSH, RUSH + 0.25) * (1 - between(frame, RUSH + 1.2, RUSH + 1.65));
  const aftermath = frame < sec(FADE_OUT[1]) ? between(frame, 14.75, 15.11) : 0;
  const released = between(frame, 24.7, 25.16);
  const contextOpacity = 0.025 + 0.975 * (1 - view.close) ** 2.8;

  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} aria-hidden data-landing-scene="rollout" style={line}>
      <g
        data-camera-x={view.x} data-camera-scale={view.scale}
        transform={`translate(${WIDTH / 2} ${HEIGHT / 2}) scale(${view.scale}) translate(${-view.x} ${-view.y})`}
      >
        {gate > 0 && <Capacity t={t} frame={frame} opacity={gate * queue} context={scene} />}
        {scene > 0 && <g opacity={scene} data-rollout-scene-content>
          <g opacity={contextOpacity} data-cluster-focus>
            <rect x="793" y="199" width="422" height="427" rx="32"
              fill={tint(t.kind.hub, 5)} stroke={tint(t.kind.hub, 48)} strokeWidth="var(--line)" data-rollout-cluster />
            <BrandBadge t={t} mark="kubernetes" x={1004} y={158} size={88} />
            <path d="M726 168c0 31 38 61 67 61" fill="none" stroke={tint(t.kind.form, 52)} strokeWidth="var(--line)" />
          </g>

          {queue > 0 && (
            <g opacity={queue} data-rollout-queue>
              {SCHEDULE.map((_, lane) => {
                const y = rowY(lane);
                return (
                  <g key={lane} data-route-lane={lane + 1}>
                    <path d={`M66 ${y}${gate > 0 ? 'H556m168 0H1168' : 'H1168'}`} stroke={tint(t.kind.hub, 27)} strokeWidth="var(--line)" fill="none" />
                    <path d={`M751 ${y}h34m-11-10 11 10-11 10`} data-route-arrow
                      stroke={tint(t.primary, 63)} strokeWidth="calc(var(--line) * 1.2)" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                );
              })}
            </g>
          )}

          {surge > 0 && (
            <g opacity={surge} data-release-wave>
              <path d="M726 165v36H57v344" fill="none" stroke={tint(t.kind.form, 69)} strokeWidth="var(--line)" strokeDasharray="7 9" strokeLinecap="round" />
              {SCHEDULE.map((_, lane) => (
                <path key={lane} d={`M451 ${rowY(lane)}H790`} stroke={tint(t.status.progressing, 31)} strokeWidth="8" strokeLinecap="round" />
              ))}
            </g>
          )}

          {released > 0 && released < 1 && (
            <g opacity={queue} data-ready-handoff>
              <path d="M842 295H726" stroke={tint(t.primary, 58)} strokeWidth="var(--line)" />
              <circle cx={842 - 116 * released} cy="295" r="8" fill={t.primary} />
            </g>
          )}

          <g opacity={contextOpacity}>
            {JOBS.map((job) => <Stack key={job.id} t={t} job={job} {...stackState(frame, job)} />)}
          </g>
          {queue > 0 && JOBS.map((job) => <UpdateJob key={job.id} t={t} frame={frame} job={job} />)}

          {aftermath > 0 && (
            <g opacity={aftermath} data-rush-outcome>
              <text x="870" y="601" fill={ink(t, t.status.progressing)} fontFamily={t.font.mono} fontSize="30" fontWeight="600">Pending</text>
              <text x="1056" y="601" fill={ink(t, t.status.failed)} fontFamily={t.font.mono} fontSize="30" fontWeight="600">Failed</text>
            </g>
          )}
          <LynqForm t={t} frame={frame} version={latest ? 'v2' : 'v1'} />
        </g>}
      </g>
    </svg>
  );
}

function Template({ t, latest }: { t: Theme; latest: boolean }) {
  const color = t.kind.form;
  return (
    <g>
      <path d="M-39-54H16l24 24v81h-79Z" fill={latest ? tint(color, 23) : t.surface}
        stroke={tint(color, latest ? 100 : 69)} strokeWidth="calc(var(--line) * 1.2)" strokeLinejoin="round" strokeDasharray={latest ? undefined : '8 7'} />
      <path d="M16-54v24h24M-21-9h40m-40 19h40m-40 19H4" fill="none" stroke={color} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round" />
    </g>
  );
}

function LynqForm({ t, frame, version }: { t: Theme; frame: number; version: Version }) {
  const reveal = between(frame, 3.72, 4.86) * (1 - between(frame, 7.32, 8.34));
  const selected = between(frame, 5.11, 5.68) * (1 - between(frame, 6.75, 7.13));
  const tagChange = between(frame, EDIT, EDIT + 0.29);
  const priorRevision = between(frame, 8.94, 10.24);
  const color = t.kind.form;
  return (
    <g transform={`translate(${FORM.x} ${FORM.y})`} data-lynqform-version={version}>
      {priorRevision > 0 && (
        <g opacity={priorRevision}>
          <g transform="translate(-170 0)" opacity=".64">
            <Template t={t} latest={false} />
            <path d="M-51 38L51-44" stroke={t.muted} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round" />
          </g>
          <path d="M-110 0h50m-12-10 12 10-12 10" fill="none" stroke={color} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
      <Template t={t} latest={version === 'v2'} />
      <text x="59" y="6" fill={ink(t, color)} fontFamily={t.font.mono} fontSize="32" fontWeight="600">{version}</text>
      {reveal > 0 && (
        <svg x="-85" y="59" width="380" height={139 * reveal} overflow="hidden" data-form-configuration>
          <path d="M2 0v132" stroke={tint(color, 75)} strokeWidth="var(--line)" />
          <g transform={`translate(0 ${(1 - reveal) * -24})`} opacity={reveal} fontFamily={t.font.mono} fontSize="25">
            <text x="18" y="29" fill={t.muted} fontWeight="600">LynqForm</text>
            <text x="18" y="64" fill={t.muted}>containers:</text>
            <text x="35" y="96" fill={t.muted}>- name: web</text>
            <rect x="241" y="103" width={73 * selected} height="34" rx="6" fill={tint(color, 31)} />
            <text x="50" y="129" fill={t.fg}>image: nginx:</text>
            <svg x="247" y="103" width="82" height="34" overflow="hidden">
              <text x="0" y={26 - tagChange * 29} fill={t.fg} opacity={1 - tagChange}>1.27</text>
              <text x="0" y={55 - tagChange * 29} fill={t.fg} opacity={tagChange}>1.28</text>
            </svg>
          </g>
        </svg>
      )}
    </g>
  );
}

function Hourglass({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`} stroke={color} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round" strokeLinejoin="round">
      <circle r="17" fill="none" />
      <path d="M-7-8H7M-7 8H7m-13-15c0 5 10 9 12 14M6-7C4-3-6 2-6 7" fill="none" />
    </g>
  );
}

function Ports({ color, filled }: { color: string; filled: boolean }) {
  return [-31, 0, 31].map((left) => (
    <rect key={left} x={left - 9} y="-9" width="18" height="18" rx={filled ? 5 : 2}
      fill={filled ? color : 'none'} stroke={color} strokeWidth="var(--line)" />
  ));
}

function Stack({ t, job, version, state, slotted }: {
  t: Theme;
  job: Job;
  version: Version;
  state: State;
  slotted?: boolean;
}) {
  const ready = state === 'ready';
  const accent = state === 'failed' ? t.status.failed : state === 'pending' ? t.status.progressing : version === 'v2' ? t.primary : t.muted;
  return (
    <g transform={`translate(${stackX(job.rank)} ${rowY(job.lane)})`}
      data-rollout-group={job.id} data-version={version} data-state={state} data-ready={ready}
      data-in-slot={slotted ? job.lane + 1 : undefined}
    >
      <rect x={-TILE_WIDTH / 2} y="-33" width={TILE_WIDTH} height="66" rx={ready ? 20 : 13}
        fill={`color-mix(in srgb, ${accent} ${version === 'v2' ? 24 : 10}%, ${t.bg})`}
        stroke={tint(accent, ready && version === 'v1' ? 69 : 93)}
        strokeWidth="var(--line)" strokeDasharray={state === 'pending' ? '9 6' : undefined}
      />
      <Ports color={tint(accent, ready && version === 'v1' ? 76 : 95)} filled={ready} />
      {ready && <Check x={45} y={-25} color={accent} />}
      {state === 'failed' && <path d="M36-31l17 17m0-17L36-14" stroke={accent} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round" />}
      {state === 'pending' && <Hourglass x={50} y={-24} color={accent} />}
    </g>
  );
}

function Capacity({ t, frame, opacity, context }: { t: Theme; frame: number; opacity: number; context: number }) {
  const titled = between(frame, GATE_APPEAR, GATE_APPEAR + 0.31) * (1 - between(frame, 24.0, 25.0));
  const scale = (0.73 + 0.27 * opacity) * pop(frame, GATE_APPEAR);
  return (
    <g opacity={opacity} transform={`translate(${GATE_X} 418) scale(${scale}) translate(${-GATE_X} -418)`} data-rollout-gate>
      <path d="M726 166c0 56-86 23-86 82" stroke={tint(t.kind.form, 73)} strokeWidth="calc(var(--line) * 1.2)" fill="none" opacity={context} />
      <text x={GATE_X} y="622" textAnchor="middle" fill={t.fg} fontFamily={t.font.mono} fontSize="29" fontWeight="600" opacity={titled}>maxSkew: 3</text>
      {SCHEDULE.map((_, lane) => {
        const occupant = JOBS.find((job) => job.lane === lane && frame >= sec(job.start) && frame < sec(job.ready));
        const held = lane === 2 && occupant?.rank === 0 && frame >= sec(25.6);
        const reservation = occupant ? between(frame, arrival(occupant), arrival(occupant) + RECEIPT_FADE) : 0;
        const y = rowY(lane);
        const border = held ? t.status.progressing : t.kind.hub;
        return (
          <g key={lane} data-rollout-slot={lane + 1} data-occupied={!!occupant} data-held={held || undefined}>
            <rect x={GATE_X - SLOT_WIDTH / 2} y={y - 46} width={SLOT_WIDTH} height="92" rx="22"
              fill={tint(t.kind.hub, 8 + 8 * (1 - context))} stroke={tint(border, occupant ? 81 : 55 + 27 * (1 - context))}
              strokeWidth="var(--line)" strokeDasharray={occupant ? undefined : '10 8'} />
            {reservation > 0 && (
              <g transform={`translate(${GATE_X} ${y})`} opacity={reservation * 0.62}>
                <Ports color={t.status.progressing} filled />
              </g>
            )}
            {held && (
              <>
                <path d={`M445 ${y - 16}v32m11-32v32`} stroke={t.status.progressing} strokeWidth="calc(var(--line) * 2)" strokeLinecap="round" />
                <Hourglass x={GATE_X + 63} y={y - 29} color={t.status.progressing} />
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}

function Ticket({ t, active }: { t: Theme; active: boolean }) {
  const accent = active ? t.status.progressing : t.muted;
  return (
    <>
      <rect x={-TILE_WIDTH / 2} y="-33" width={TILE_WIDTH} height="66" rx="13"
        fill={t.surface} stroke={tint(accent, active ? 92 : 60)} strokeWidth="var(--line)" strokeDasharray="10 7" />
      <Ports color={tint(accent, active ? 95 : 70)} filled={active} />
    </>
  );
}

function UpdateJob({ t, frame, job }: { t: Theme; frame: number; job: Job }) {
  const { lane, rank, rush, start } = job;
  const appears = springIn(frame, 10.52 + (rank * 3 + lane) * 0.11, 0.48);
  if (appears === 0) return null;
  // The same queue is restaged only while the first scene is fully transparent.
  const firstRun = frame < sec(FADE_OUT[1]);
  const rushing = firstRun ? between(frame, rush, rush + RUSH_TRAVEL) : 0;
  const arrivalTime = arrival(job);
  const advance = between(frame, start, arrivalTime);
  const receipt = between(frame, arrivalTime, arrivalTime + RECEIPT_FADE);
  if (rushing === 1 || receipt === 1) return null;

  const shifts = SCHEDULE[lane].slice(0, rank).reduce(
    (sum, [admit]) => sum + between(frame, admit + 0.17, admit + 0.8),
    0,
  );
  const front = QUEUE_X - (rank - shifts) * QUEUE_GAP;
  const destination = stackX(rank);
  let x = front - (1 - appears) * 28;
  let y = rowY(lane);
  let stage = 'queued';
  if (advance > 0) {
    // The same ticket follows one easing curve through the slot and reaches its stack at full opacity.
    x = front + (destination - front) * advance;
    stage = 'constrained';
  } else if (rushing > 0) {
    x = front + (destination - front) * rushing;
    y -= 75 * rushing * (1 - rushing);
    stage = 'rushing';
  }
  const opacity = appears * (1 - receipt)
    * (firstRun ? 1 - 0.75 * between(frame, rush + RUSH_TRAVEL - 0.19, rush + RUSH_TRAVEL) : 1);
  return (
    <g opacity={opacity} transform={`translate(${x} ${y})`} data-update-job={job.id} data-job-stage={stage}>
      <Ticket t={t} active={stage === 'constrained' || stage === 'rushing'} />
    </g>
  );
}
