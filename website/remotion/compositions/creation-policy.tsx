// creationPolicy, told as a flow between two tiles: the LynqForm (left) and the Deployment it renders
// (right). The version is the color, as in rollout-maxskew: gray = v1, teal = v2. A small chip carries
// each apply from the form to the resource.
// - WhenNeeded (default): every template change is applied; the chip lands and the tile turns v2.
// - Once: the first apply stamps lynq.sh/created-once: "true" (the pin); later changes are skipped
//   while the resource exists with it, so the v2 chip bounces off. Delete the resource and the next
//   reconcile creates it again from the current template — v2, pinned again.
// Verified against internal/controller/lynqnode_controller.go: AnnotationCreatedOnce =
// "lynq.sh/created-once" (:127); applyResources skips a Once resource only when it exists AND carries
// the annotation, otherwise stamps it and applies (:380-404); checkOnceCreated reports exists=false on
// NotFound (:875-895). CreationPolicyOnce / CreationPolicyWhenNeeded in api/v1/common_types.go.
import { interpolate, useCurrentFrame } from 'remotion';
import { Scene, Zone, between, sec, springIn, type Step } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 22.5;
const FULL = { x: 640, y: 296, scale: 1 };

type Scenario = 'WhenNeeded' | 'Once';

const STEPS: Record<Scenario, Step[]> = {
  WhenNeeded: [
    { at: 0, say: 'The template says v1.', focus: FULL },
    { at: 2.5, say: 'Lynq creates the Deployment.', focus: FULL },
    { at: 6, say: 'The template changes to v2.', focus: FULL },
    { at: 9.5, say: 'WhenNeeded: v2 is applied.', focus: FULL },
    { at: 13.5, say: 'Someone deletes it.', focus: FULL },
    { at: 17, say: 'It comes back as v2.', focus: FULL },
  ],
  Once: [
    { at: 0, say: 'The template says v1.', focus: FULL },
    { at: 2.5, say: 'Lynq creates the Deployment.', focus: FULL },
    { at: 5.5, say: 'Once: it is pinned.', focus: FULL },
    { at: 8.5, say: 'The template changes to v2.', focus: FULL },
    { at: 11.5, say: 'Once: v2 bounces off.', focus: FULL },
    { at: 15, say: 'Someone deletes it.', focus: FULL },
    { at: 18, say: 'It comes back as v2.', focus: FULL },
  ],
};

/** When each change happens (seconds). An apply chip travels for 0.8 s from `x + 0.3`. */
const TIMES: Record<Scenario, { create: number; pin: number | null; change: number; send: number; del: number; back: number }> = {
  WhenNeeded: { create: 2.5, pin: null, change: 6.3, send: 9.5, del: 13.8, back: 17 },
  Once: { create: 2.5, pin: 5.8, change: 8.8, send: 11.5, del: 15.3, back: 18 },
};

export const creationPolicyMeta = {
  id: 'creation-policy',
  title: 'CreationPolicy: WhenNeeded vs Once',
  caption: 'creationPolicy decides whether a template change reaches an existing resource',
  alt:
    'Two scenarios. A LynqForm renders a Deployment; the template sets version 1 and Lynq creates the Deployment with version 1. ' +
    'WhenNeeded (the default): the template changes to version 2 and the change is applied, so the Deployment turns version 2. Someone deletes the Deployment; Lynq creates it again from the template, with version 2. ' +
    'Once: when Lynq creates the Deployment it marks it with the annotation lynq.sh/created-once: "true" (shown as a pin). The template changes to version 2, but Lynq skips every resource that exists with that annotation, so the change bounces off and the Deployment keeps version 1. Someone deletes the Deployment; Once only skips a resource that exists, so the next reconcile creates it from the current template, now with version 2, and marks it created-once again.',
  durationInSeconds: TOTAL,
  posterSeconds: 12.6,
  scenarios: [
    { id: 'WhenNeeded', label: 'WhenNeeded' },
    { id: 'Once', label: 'Once' },
  ],
};

// ---------------------------------------------------------------- world (1280 × 592)

const TILE = 140;
const CHIP = 56;
const CY = 296;
const FORM = { x: 330 - TILE / 2, y: CY - TILE / 2 };
const RES = { x: 950 - TILE / 2, y: CY - TILE / 2 };
const TRACK = { from: FORM.x + TILE + 24, to: RES.x - 24 };

type Version = 'v1' | 'v2';

export function CreationPolicy({ themeName = 'dark', scenario = 'WhenNeeded' }: { themeName?: ThemeName; scenario?: string }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const sc: Scenario = scenario === 'Once' ? 'Once' : 'WhenNeeded';
  const once = sc === 'Once';
  const T = TIMES[sc];
  const after = (s: number) => frame >= sec(s);
  const land = (s: number) => s + 1.1; // when a chip sent at `s` reaches the resource

  const formV: Version = after(T.change) ? 'v2' : 'v1';
  const formPop = popAt(frame, T.change);

  // The resource: created when the first chip lands, gone after `del`, back when the last chip lands.
  const back = after(land(T.back) - 0.1);
  const resAppear = back ? springIn(frame, land(T.back) - 0.1, 0.5) : springIn(frame, land(T.create) - 0.1, 0.5) * (1 - springIn(frame, T.del, 0.5));
  const updated = !once && after(land(T.send));
  const resV: Version = back || updated ? 'v2' : 'v1';
  const resPop = Math.max(popAt(frame, land(T.create) - 0.1), updated ? popAt(frame, land(T.send)) : 1, back ? popAt(frame, land(T.back) - 0.1) : 1);

  // Once: the pin appears after the create, bounces the v2 chip, leaves with the resource, comes back.
  const pinIn = !once ? 0 : back ? springIn(frame, land(T.back) + 0.3, 0.5) : springIn(frame, T.pin!, 0.5) * (1 - springIn(frame, T.del, 0.4));
  const pinHit = once ? popAt(frame, land(T.send) - 0.35) : 1;

  return (
    <Scene t={t} frame={frame} steps={STEPS[sc]} caption={creationPolicyMeta.caption} total={TOTAL}>
      <Zone t={t} x={FORM.x + TILE / 2} y={FORM.y - 64} text="LynqForm" color={t.kind.form} appear={springIn(frame, 0.2)} />
      <Zone t={t} x={RES.x + TILE / 2} y={RES.y - 64} text="Deployment" appear={springIn(frame, 0.2)} />

      {/* the path applies travel along */}
      <div
        style={{
          position: 'absolute',
          left: TRACK.from,
          top: CY - 2,
          width: TRACK.to - TRACK.from,
          height: 0,
          borderTop: `4px dashed ${t.border}`,
          opacity: springIn(frame, 0.6),
        }}
      />

      <VersionTile t={t} x={FORM.x} y={FORM.y} v={formV} scale={formPop} ring={t.kind.form} appear={springIn(frame, 0.2)} />

      {/* where the resource was: a dashed outline while it does not exist */}
      <div
        style={{
          position: 'absolute',
          left: RES.x,
          top: RES.y,
          width: TILE,
          height: TILE,
          borderRadius: 26,
          border: `4px dashed ${t.border}`,
          opacity: springIn(frame, 0.6) * (1 - resAppear),
        }}
      />
      {resAppear > 0.01 ? <VersionTile t={t} x={RES.x} y={RES.y} v={resV} scale={resPop} appear={resAppear} /> : null}

      {/* the pin: lynq.sh/created-once */}
      {pinIn > 0.01 ? (
        <>
          <div
            style={{
              position: 'absolute',
              left: RES.x + TILE / 2 - 18,
              top: RES.y - 18,
              width: 36,
              height: 36,
              borderRadius: 18,
              background: t.status.info,
              border: `5px solid ${t.bg}`,
              opacity: pinIn,
              scale: String((0.4 + 0.6 * pinIn) * pinHit),
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: RES.x + TILE / 2,
              top: RES.y + TILE + 28,
              translate: '-50% 0',
              opacity: pinIn,
              fontFamily: t.font.mono,
              fontSize: 26,
              fontWeight: 700,
              color: t.status.info,
              whiteSpace: 'nowrap',
            }}
          >
            created-once
          </div>
        </>
      ) : null}

      <Chip t={t} frame={frame} send={T.create} v="v1" />
      <Chip t={t} frame={frame} send={T.send} v="v2" bounce={once} />
      <Chip t={t} frame={frame} send={T.back} v="v2" />
    </Scene>
  );
}

/** 1 → 1.1 → 1 around `s`: draws the eye to a tile that just changed. */
function popAt(frame: number, s: number) {
  return interpolate(frame, [sec(s), sec(s + 0.18), sec(s + 0.5)], [1, 1.1, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
}

/** A big tile whose color is its version: gray v1, teal v2. */
function VersionTile({ t, x, y, v, scale = 1, appear = 1, ring }: {
  t: Theme; x: number; y: number; v: Version; scale?: number; appear?: number; ring?: string;
}) {
  const v2 = v === 'v2';
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: TILE,
        height: TILE,
        borderRadius: 26,
        opacity: appear,
        scale: String((0.6 + 0.4 * appear) * scale),
        background: v2 ? t.primary : `${t.kind.resource}40`,
        border: `4px solid ${v2 ? t.primary : `${t.kind.resource}99`}`,
        boxShadow: ring ? `0 0 0 10px ${ring}33` : 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: t.font.mono,
        fontSize: 44,
        fontWeight: 700,
        color: v2 ? t.bg : t.fg,
      }}
    >
      {v}
    </div>
  );
}

/**
 * One apply travelling from the form to the resource (0.3 s after `send`, for 0.8 s). With `bounce`
 * it stops at the pin, flies back and fades: the change is skipped.
 */
function Chip({ t, frame, send, v, bounce = false }: { t: Theme; frame: number; send: number; v: Version; bounce?: boolean }) {
  const go = between(frame, send + 0.3, send + 1.1);
  const ret = bounce ? between(frame, send + 1.1, send + 1.8) : 0;
  if (go <= 0 || (bounce ? ret >= 1 : go >= 1)) return null;
  const start = TRACK.from;
  const end = bounce ? TRACK.to - 40 : TRACK.to + 20;
  const x = start + (end - start) * go - (bounce ? 260 * ret : 0);
  const fadeIn = interpolate(go, [0, 0.15], [0, 1], { extrapolateRight: 'clamp' });
  const fadeOut = bounce ? 1 - ret : interpolate(go, [0.85, 1], [1, 0], { extrapolateLeft: 'clamp' });
  const v2 = v === 'v2';
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: CY - CHIP / 2,
        width: CHIP,
        height: CHIP,
        borderRadius: 14,
        opacity: fadeIn * fadeOut,
        background: v2 ? t.primary : t.surface,
        border: `4px solid ${v2 ? t.primary : `${t.kind.resource}99`}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: t.font.mono,
        fontSize: 22,
        fontWeight: 700,
        color: v2 ? t.bg : t.fg,
      }}
    >
      {v}
    </div>
  );
}
