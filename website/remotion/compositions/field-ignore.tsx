// ignoreFields, told with two "dials": the template (left) and the live Deployment (right) each have
// an image dial and a replicas dial. The first apply copies both. An HPA turns the live replicas
// dial from 3 to 5. The template's image changes; Lynq re-applies: the live image follows, the live
// replicas dial stays at 5, because $.spec.replicas is in ignoreFields and ignored fields are copied
// from the live object before the apply. Minimal by design, like rollout-maxskew.tsx.
// Verified against internal/apply/ssa.go (~272–290: `existsBeforeApply && len(ignoreFields) > 0` →
// fieldfilter.PreserveIgnoredFields copies ignored paths from the existing object into the desired
// one; on creation the filter does not run), internal/fieldfilter/filter.go,
// internal/controller/lynqnode_controller.go (~417: ignoreFields is dropped for creationPolicy
// Once) and api/v1/common_types.go (~140: IgnoreFields, "only effective when CreationPolicy is
// WhenNeeded", HPA-controlled replicas as the example).
import { useCurrentFrame } from 'remotion';
import { Scene, Tile, Zone, between, edge, ink, pop, sec, springIn, tint, type Step } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 21;
const FULL = { x: 640, y: 296, scale: 1 };

const STEPS: Step[] = [
  { at: 0, say: 'The template sets image and replicas.', focus: FULL },
  { at: 3, say: 'Lynq creates the Deployment.', focus: FULL },
  { at: 6.5, say: 'An HPA scales it to 5.', focus: FULL },
  { at: 10, say: 'You change the image.', focus: FULL },
  { at: 13.5, say: 'Lynq applies. The image follows.', focus: FULL },
  { at: 17, say: 'replicas stays 5: ignoreFields.', focus: FULL },
];

export const fieldIgnoreMeta = {
  id: 'field-ignore',
  title: 'ignoreFields keeps an externally managed field',
  caption: 'ignored fields are set on creation, then left to whoever else manages them',
  alt:
    'A LynqForm template declares a Deployment with image nginx:1.20, replicas 3, and ignoreFields [$.spec.replicas]. ' +
    'Step by step: the template sets image and replicas. Lynq creates the Deployment; on creation every field is applied, so it starts with image 1.20 and 3 replicas. ' +
    'A HorizontalPodAutoscaler scales the Deployment from 3 to 5 replicas. ' +
    'You change the template image from 1.20 to 1.21. Lynq re-applies the Deployment: the image follows the template to 1.21 and the Deployment rolls out. ' +
    'replicas stays at 5, not the template value 3, because $.spec.replicas is in ignoreFields: before each apply to an existing object, Lynq copies ignored fields from the live object into what it applies. ' +
    'ignoreFields only takes effect with creationPolicy WhenNeeded.',
  durationInSeconds: TOTAL,
  posterSeconds: 19,
};

// World coordinates (1280 × 592 below the narration band).
const DW = 170; // one dial
const DH = 130;
const GAP = 18;
const BAR_W = 2 * DW + GAP;
const FORM = { x: 100, y: 140 };
const LIVE = { x: 1180 - BAR_W, y: 140 };
const HPA = { size: 100, x: LIVE.x + DW + GAP + (DW - 100) / 2, y: 370 };

export function FieldIgnore({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const at = (s: number) => frame >= sec(s);

  const appear = springIn(frame, 0.3);

  // create
  const create = { from: 3.3, to: 4.0 };
  const created = springIn(frame, create.to, 0.5);
  const firstReadyAt = 5.0;
  // HPA
  const hpaIn = springIn(frame, 6.7);
  const hpaArrow = springIn(frame, 7.1, 0.5);
  const scaledAt = 7.6;
  // template change
  const imageChangedAt = 10.3;
  // re-apply
  const reapply = { from: 13.8, to: 14.5 };
  const rolledAt = 15.8;
  // the reason
  const ignoredAt = 17.3;
  const ignored = springIn(frame, ignoredAt, 0.5);

  const liveColor = !at(create.to)
    ? t.border
    : (at(create.to) && !at(firstReadyAt)) || (at(reapply.to) && !at(rolledAt))
      ? t.status.progressing
      : t.primary;
  const packet = at(create.from) && !at(create.to) ? between(frame, create.from, create.to) : at(reapply.from) && !at(reapply.to) ? between(frame, reapply.from, reapply.to) : undefined;

  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={fieldIgnoreMeta.caption} total={TOTAL}>
      <Zone t={t} x={FORM.x + BAR_W / 2} y={FORM.y - 64} text="template" color={t.kind.form} appear={appear} />
      <Zone t={t} x={LIVE.x + BAR_W / 2} y={LIVE.y - 64} text="Deployment" color={liveColor === t.border ? t.muted : liveColor} appear={appear} />

      {/* template */}
      <Dial t={t} x={FORM.x} y={FORM.y} label="image" value={at(imageChangedAt) ? '1.21' : '1.20'} color={t.kind.form} appear={appear} scale={pop(frame, imageChangedAt)} mark={at(imageChangedAt) && !at(reapply.to) ? t.status.progressing : undefined} />
      <Dial t={t} x={FORM.x + DW + GAP} y={FORM.y} label="replicas" value="3" color={t.kind.form} appear={appear} struck={ignored > 0.5} />
      <div
        style={{
          position: 'absolute',
          left: FORM.x + DW + GAP + DW / 2,
          top: FORM.y + DH + 22,
          translate: '-50% 0',
          opacity: ignored,
          scale: String(0.8 + 0.2 * ignored),
          padding: '6px 16px',
          borderRadius: 999,
          border: `1.5px solid ${edge(t.kind.form, 45)}`,
          background: tint(t, t.kind.form),
          fontFamily: t.font.mono,
          fontSize: 24,
          fontWeight: 600,
          color: ink(t, t.kind.form),
          whiteSpace: 'nowrap',
        }}
      >
        ignoreFields
      </div>

      {/* apply: template → live */}
      <Flow t={t} x1={FORM.x + BAR_W + 30} x2={LIVE.x - 30} y={FORM.y + DH / 2} packet={packet} appear={appear} />

      {/* live Deployment */}
      <Dial
        t={t}
        x={LIVE.x}
        y={LIVE.y}
        label="image"
        value={at(reapply.to) ? '1.21' : '1.20'}
        color={liveColor}
        appear={appear}
        empty={created < 0.5}
        scale={pop(frame, reapply.to)}
      />
      <Dial
        t={t}
        x={LIVE.x + DW + GAP}
        y={LIVE.y}
        label="replicas"
        value={at(scaledAt) ? '5' : '3'}
        color={liveColor}
        appear={appear}
        empty={created < 0.5}
        scale={pop(frame, scaledAt) * pop(frame, ignoredAt)}
        mark={ignored > 0.5 ? t.kind.form : at(scaledAt) && !at(imageChangedAt) ? t.status.progressing : undefined}
      />

      {/* the HPA turns the live replicas dial */}
      <Tile t={t} x={HPA.x} y={HPA.y} size={HPA.size} state="idle" appear={hpaIn} label="HPA" />
      <UpArrow t={t} x={HPA.x + HPA.size / 2} y1={HPA.y - 14} y2={LIVE.y + DH + 14} draw={hpaArrow} />
    </Scene>
  );
}

/** One dial: a field name and its value. `mark` rings it; `struck` crosses the value out. */
function Dial({ t, x, y, label, value, color, appear, empty, scale = 1, mark, struck }: {
  t: Theme; x: number; y: number; label: string; value: string; color: string; appear: number;
  empty?: boolean; scale?: number; mark?: string; struck?: boolean;
}) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: DW,
        height: DH,
        borderRadius: 20,
        border: `2px ${empty ? 'dashed' : 'solid'} ${empty ? t.border : edge(color)}`,
        background: empty ? 'transparent' : tint(t, color),
        boxShadow: mark ? `0 0 0 6px ${edge(mark, 22)}` : 'none',
        opacity: appear,
        scale: String((0.6 + 0.4 * appear) * scale),
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
        fontFamily: t.font.mono,
      }}
    >
      <div style={{ fontSize: 22, fontWeight: 600, color: t.muted }}>{label}</div>
      <div
        style={{
          fontSize: 46,
          fontWeight: 600,
          color: struck ? t.muted : t.fg,
          opacity: empty ? 0 : 1,
          textDecoration: struck ? 'line-through' : 'none',
          textDecorationThickness: 4,
        }}
      >
        {value}
      </div>
    </div>
  );
}

/** The apply direction, template → live, with a packet while an apply travels. */
function Flow({ t, x1, x2, y, packet, appear }: { t: Theme; x1: number; x2: number; y: number; packet?: number; appear: number }) {
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible', opacity: appear }} width={1} height={1} aria-hidden>
      <line x1={x1} y1={y} x2={x2 - 6} y2={y} stroke={t.border} strokeWidth={2.5} strokeLinecap="round" />
      <polyline points={`${x2 - 22},${y - 16} ${x2},${y} ${x2 - 22},${y + 16}`} fill="none" stroke={t.border} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      {packet !== undefined ? <circle cx={x1 + (x2 - x1) * packet} cy={y} r={7} fill={t.primary} stroke={t.bg} strokeWidth={2} /> : null}
    </svg>
  );
}

/** The HPA pushing on the replicas dial. */
function UpArrow({ t, x, y1, y2, draw }: { t: Theme; x: number; y1: number; y2: number; draw: number }) {
  if (draw <= 0.01) return null;
  const ey = y1 + (y2 - y1) * draw;
  const c = t.muted;
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible' }} width={1} height={1} aria-hidden>
      <line x1={x} y1={y1} x2={x} y2={ey} stroke={c} strokeWidth={2.5} strokeLinecap="round" />
      {draw > 0.98 ? (
        <polyline points={`${x - 16},${y2 + 20} ${x},${y2} ${x + 16},${y2 + 20}`} fill="none" stroke={c} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      ) : null}
    </svg>
  );
}
