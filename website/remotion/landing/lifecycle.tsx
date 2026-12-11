import { useCurrentFrame } from 'remotion';
import { between, springIn } from '../kit';
import type { Theme } from '../theme';
import { BrandBadge, Check, Diagram, Identity, tint } from './diagram';

type Point = [x: number, y: number];
type Curve = [Point, Point, Point, Point];

const ROWS = [
  { id: 'acme', shape: 'circle', tone: 'node', appears: 1.05, publishes: 3.15 },
  { id: 'beta', shape: 'diamond', tone: 'row', appears: 1.63, publishes: null },
  { id: 'gamma', shape: 'square', tone: 'hub', appears: 2.21, publishes: 4.15 },
  { id: 'delta', shape: 'triangle', tone: 'form', appears: 7.66, publishes: 8.45 },
] as const;

const RESOURCES = ['deployment', 'service', 'ingress'] as const;
const RELAY: Point = [632, 411];
const RETIRE = 15.45;
const DRIFT = 11.6;
const REPAIR = 13.6;

function valueAt(curve: Curve, progress: number): Point {
  const u = 1 - progress;
  const weights = [u ** 3, 3 * u * u * progress, 3 * u * progress ** 2, progress ** 3];
  return [
    curve.reduce((sum, point, i) => sum + point[0] * weights[i], 0),
    curve.reduce((sum, point, i) => sum + point[1] * weights[i], 0),
  ];
}

function stroke(curve: Curve) {
  const [start, ...rest] = curve;
  return `M${start.join(' ')} C${rest.map((point) => point.join(' ')).join(' ')}`;
}

export function LandingLifecycle({ t, duration }: { t: Theme; duration: number }) {
  const frame = useCurrentFrame();
  const outline = between(frame, 0.34, 1.25);
  const cluster = springIn(frame, 2.7);
  const enterSQLite = between(frame, 0.74, 1.38);
  const enterMySQL = between(frame, 1.71, 2.35);
  const focus = 1 - between(frame, 2.35, 3.08);
  const scale = 1 + 0.38 * focus;
  // Pan the badge toward the center while keeping the first few rows in view.
  const camera = focus > 0
    ? `translate(${262 + 142 * focus} ${112 + 54 * focus}) scale(${scale}) translate(-262 -112)`
    : undefined;
  const heading = springIn(frame, 0.83);

  return (
    <Diagram frame={frame} duration={duration} name="lifecycle">
      <g transform={camera}>
        <rect
          x="65" y="156" width="403" height="485" rx="34"
          fill={tint(t.primary, 3)} fillOpacity={outline}
          stroke={tint(t.primary, 48)} strokeWidth="var(--line)"
          pathLength="1" strokeDasharray="1" strokeDashoffset={1 - outline}
          data-table-outline
        />
        <g opacity={heading} stroke={tint(t.muted, 61)} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round">
          <path d="M106 214h325" stroke={tint(t.primary, 27)} />
          <path d="M161 191h74m38 0h52m40 0h27" />
        </g>
        <rect
          x="799" y="156" width="416" height="485" rx="34"
          fill={tint(t.kind.hub, 5)} stroke={tint(t.kind.hub, 51)} strokeWidth="var(--line)"
          opacity={cluster} data-cluster-boundary
        />

        {ROWS.map((row, index) => <RecordAndStack key={row.id} t={t} frame={frame} row={row} index={index} />)}

        <g data-datasource-stack>
          {([
            { mark: 'postgresql', entry: 1, depth: enterSQLite + enterMySQL },
            { mark: 'sqlite', entry: enterSQLite, depth: enterMySQL },
            { mark: 'mysql', entry: enterMySQL, depth: 0 },
          ] as const).map(({ mark, entry, depth }) => entry > 0 && (
            <BrandBadge
              key={mark} t={t} mark={mark} size={96 - 3 * depth}
              x={262 + 10 * depth - 104 * (1 - entry)} y={112 - 5 * depth + 12 * (1 - entry)}
              opacity={Math.min(1, entry * 5)} depth={depth}
            />
          ))}
        </g>
        <BrandBadge t={t} mark="kubernetes" x={1007} y={112} opacity={cluster} />
        <BrandBadge t={t} mark="lynq" x={RELAY[0]} y={RELAY[1]} size={112} opacity={cluster} />
      </g>
    </Diagram>
  );
}

function RecordAndStack({ t, frame, row, index }: {
  t: Theme;
  frame: number;
  row: (typeof ROWS)[number];
  index: number;
}) {
  const y = 260 + index * 108;
  const rowColor = t.kind[row.tone];
  const appears = springIn(frame, row.appears, 0.55);
  const retired = row.id === 'gamma' && between(frame, RETIRE, RETIRE + 0.35) > 0.5;
  const active = row.publishes !== null && !retired;
  const out = row.publishes === null ? 0 : between(frame, row.publishes, row.publishes + 0.48);
  const back = row.publishes === null ? 0 : between(frame, row.publishes + 0.42, row.publishes + 1.05);
  const retirement = row.id === 'gamma' ? between(frame, RETIRE, RETIRE + 1.14) : 0;
  const withdrawn = row.id === 'gamma' ? between(frame, RETIRE + 1.03, RETIRE + 1.82) : 0;
  const correction = row.id === 'acme' ? between(frame, 12.62, REPAIR) : 0;
  const inlet: Curve = [[433, y], [526, y], [510, RELAY[1]], RELAY];
  const outlet: Curve = [RELAY, [752, RELAY[1]], [741, y], [847, y]];
  const operation = retirement > 0 && retirement < 1
    ? { progress: retirement, color: t.status.progressing }
    : correction > 0 && correction < 1
      ? { progress: correction, color: rowColor }
      : null;
  const reading = out > 0 && back === 0;
  const applying = back > 0 && back < 1;
  const packet = operation
    ? valueAt(operation.progress < 0.5 ? inlet : outlet, operation.progress < 0.5 ? 2 * operation.progress : 2 * operation.progress - 1)
    : reading
      ? valueAt(inlet, out)
      : applying
        ? valueAt(outlet, back)
        : null;
  const stackShown = row.publishes === null ? 0 : springIn(frame, row.publishes + 0.95, 0.55) * (1 - withdrawn);
  const rowState = active ? 'active' : 'inactive';

  return (
    <g>
      {out > 0 && withdrawn < 1 && (
        <g opacity={1 - withdrawn} fill="none" strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round">
          <path d={stroke(inlet)} pathLength="1" strokeDasharray="1" strokeDashoffset={1 - out} stroke={tint(rowColor, 48)} />
          <path d={stroke(outlet)} pathLength="1" strokeDasharray="1" strokeDashoffset={1 - back} stroke={tint(rowColor, 48)} />
        </g>
      )}
      {packet && <Identity shape={row.shape} x={packet[0]} y={packet[1]} color={operation?.color ?? rowColor} size={32} />}

      <g
        data-record={row.id}
        data-state={rowState}
        opacity={appears}
        transform={`translate(${(1 - appears) * 24} ${y})`}
      >
        <rect
          x="101" y="-31" width="333" height="62" rx="15" fill={t.surface}
          stroke={tint(active ? rowColor : t.muted, active ? 73 : 49)} strokeWidth="var(--line)"
          strokeDasharray={active ? undefined : '10 9'}
        />
        <Identity shape={row.shape} x={132} y={0} color={active ? rowColor : tint(rowColor, 54)} />
        <path d="M171 0h69m23 0h44" stroke={tint(t.muted, active ? 60 : 36)} strokeWidth="calc(var(--line) * 1.6)" strokeLinecap="round" />
        <rect x="346" y="-14" width="58" height="28" rx="14" fill={tint(active ? rowColor : t.muted, 19)} stroke={tint(active ? rowColor : t.muted, 60)} strokeWidth="var(--line)" />
        <circle cx={active ? 389 : 362} r="7.5" fill={active ? rowColor : t.muted} />
      </g>

      {stackShown > 0 && (
        <g
          opacity={stackShown}
          transform={`translate(${(1 - stackShown) * -14} ${y})`}
          data-stack={row.id}
        >
          <Identity shape={row.shape} x={849} y={0} color={rowColor} />
          <path d="M872 0h298" stroke={tint(rowColor, 28)} strokeWidth="var(--line)" />
          {RESOURCES.map((kind, i) => {
            if (row.publishes === null) return null;
            const birth = springIn(frame, row.publishes + 0.9 + i * 0.15, 0.5);
            const ready = between(frame, row.publishes + 1.52 + i * 0.19, row.publishes + 1.78 + i * 0.19) >= 0.5;
            const edited = row.id === 'acme' && kind === 'service';
            const drift = edited ? between(frame, DRIFT, DRIFT + 0.3) * (1 - between(frame, REPAIR, REPAIR + 0.38)) : 0;
            const state = retired ? 'retiring' : drift > 0.2 ? 'drift' : ready ? 'ready' : 'pending';
            return (
              <Resource
                key={kind} t={t} kind={kind} state={state} color={rowColor}
                x={928 + i * 106} drift={drift} opacity={birth} withdrawal={withdrawn}
              />
            );
          })}
        </g>
      )}
    </g>
  );
}

function Resource({ t, kind, state, color, x, opacity, drift, withdrawal }: {
  t: Theme;
  kind: (typeof RESOURCES)[number];
  state: 'ready' | 'pending' | 'retiring' | 'drift';
  color: string;
  x: number;
  opacity: number;
  drift: number;
  withdrawal: number;
}) {
  const outline = state === 'drift' ? t.status.failed : state === 'retiring' ? t.status.progressing : color;
  const ready = state === 'ready';
  return (
    <g
      transform={`translate(${x - withdrawal * (x - 849) * 0.7} ${-19 * drift}) scale(${1 - withdrawal * 0.52})`}
      opacity={opacity} data-resource-glyph={kind} data-state={state}
    >
      <rect
        x="-37" y="-30" width="74" height="60" rx="14"
        fill={ready ? `color-mix(in srgb, ${outline} 18%, ${t.bg})` : t.bg}
        stroke={tint(outline, 82)} strokeWidth="var(--line)"
        strokeDasharray={ready ? undefined : '9 6'}
      />
      <g fill="none" stroke={ready ? t.fg : outline} strokeWidth="var(--line)" strokeLinecap="round" strokeLinejoin="round">
        {kind === 'deployment' && <><rect x="-16" y="-13" width="19" height="19" rx="3" /><path d="M0 12h14V-2" /></>}
        {kind === 'service' && <><path d="M-15 0h30" /><circle cx="-13" r="4" fill={t.surface} /><circle r="5" fill={t.surface} /><circle cx="13" r="4" fill={t.surface} /></>}
        {kind === 'ingress' && <path d="M-13-10v17h27m-6-7 7 7-7 7" />}
      </g>
      {ready && <Check x={25} y={-19} color={color} />}
      {state === 'drift' && (
        <path d="M17-28l17 17m0-17L17-11" stroke={outline} strokeWidth="calc(var(--line) * 1.2)" strokeLinecap="round" />
      )}
    </g>
  );
}
