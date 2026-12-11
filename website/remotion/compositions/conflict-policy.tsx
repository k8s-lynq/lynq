// conflictPolicy, told with field ownership as color: a Service drawn as three field bars, each
// colored by the field manager that owns it (blue = helm, teal = Lynq). The LynqNode (left) wants one
// field, the port, which helm (right) owns.
// - Stuck (default): Lynq applies with force=false; the API server rejects the conflict, the change
//   bounces off and the LynqNode turns red (Conflicted, and Degraded). Helm keeps the port.
// - Force: Lynq applies with force=true and takes over only the conflicting field; helm keeps the
//   fields Lynq does not set. No conflict, everything Ready.
// Verified against internal/apply/ssa.go: applyByStrategy sends Force = (conflictPolicy == Force) and
// turns an IsConflict error under Stuck into a ConflictError (:414-429).
// internal/controller/lynqnode_controller.go: applyResources emits ResourceConflict, counts the
// resource failed and goes on with the next resource (:456-475); the Conflicted condition (reason
// ResourceConflict) and Degraded are set from the counts (:1261-1297). Under SSA force=true only the
// conflicting fields change manager.
import { interpolate, useCurrentFrame } from 'remotion';
import { Callout, Scene, Zone, between, edge, sec, springIn, tint, type Step } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 18;
const FULL = { x: 640, y: 296, scale: 1 };

type Scenario = 'Stuck' | 'Force';

const STEPS: Record<Scenario, Step[]> = {
  Stuck: [
    { at: 0, say: 'Helm owns this Service.', focus: FULL },
    { at: 3.5, say: 'Lynq wants port 8080.', focus: FULL },
    { at: 7, say: 'Stuck: it bounces off.', focus: FULL },
    { at: 10.5, say: 'The LynqNode turns red.', focus: FULL },
    { at: 14, say: 'Helm keeps port 80.', focus: FULL },
  ],
  Force: [
    { at: 0, say: 'Helm owns this Service.', focus: FULL },
    { at: 3.5, say: 'Lynq wants port 8080.', focus: FULL },
    { at: 7, say: 'Force: Lynq takes the port.', focus: FULL },
    { at: 10.5, say: 'Helm keeps the rest.', focus: FULL },
    { at: 14, say: 'No conflict. All Ready.', focus: FULL },
  ],
};

const T = { want: 3.8, send: 7.3, hit: 8.1, next: 10.8, last: 14.3 };

export const conflictPolicyMeta = {
  id: 'conflict-policy',
  title: 'ConflictPolicy: Stuck vs Force',
  caption: 'conflictPolicy decides what Lynq does with fields another manager owns',
  alt:
    'Two scenarios. A Service already exists and the field manager helm owns its fields, including spec.ports[0].port with value 80; each field is drawn in its owner\'s color. A LynqNode wants port 8080 and applies the Service with Server-Side Apply. ' +
    'Stuck (the default): Lynq applies without force and the API server rejects the change as a conflict, so it bounces off. Lynq emits a ResourceConflict warning event, counts the resource failed and keeps reconciling its other resources; the LynqNode reports Conflicted True and Degraded True. Helm keeps port 80. ' +
    'Force: Lynq applies with force=true and takes over only the conflicting field: the port becomes 8080 and its manager changes from helm to lynq, while helm keeps every other field it owns. There is no conflict and the LynqNode is Ready.',
  durationInSeconds: TOTAL,
  posterSeconds: 12.5,
  scenarios: [
    { id: 'Stuck', label: 'Stuck' },
    { id: 'Force', label: 'Force' },
  ],
};

// ---------------------------------------------------------------- world (1280 × 592)

const CY = 296;
const SIDE = 120;
const NODE = { x: 250 - SIDE / 2, y: CY - SIDE / 2 };
const HELM = { x: 1030 - SIDE / 2, y: CY - SIDE / 2 };
const BAR = { w: 240, h: 60, gap: 18 };
const CARD = { x: 640 - (BAR.w + 40) / 2, y: CY - (3 * BAR.h + 2 * BAR.gap + 40) / 2, w: BAR.w + 40, h: 3 * BAR.h + 2 * BAR.gap + 40 };
const barY = (i: number) => CARD.y + 20 + i * (BAR.h + BAR.gap);
const CHIP = { w: 128, h: 52 };

export function ConflictPolicy({ themeName = 'dark', scenario = 'Stuck' }: { themeName?: ThemeName; scenario?: string }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const sc: Scenario = scenario === 'Force' ? 'Force' : 'Stuck';
  const force = sc === 'Force';
  const after = (s: number) => frame >= sec(s);
  const pop = (s: number) =>
    interpolate(frame, [sec(s), sec(s + 0.18), sec(s + 0.5)], [1, 1.06, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const helm = t.status.info;
  const lynq = t.primary;
  const appear = (i: number) => springIn(frame, 0.2 + i * 0.12);

  // The node: teal; red once the conflict is reported (Stuck).
  const nodeRed = !force && after(T.next);
  const nodeScale = nodeRed ? pop(T.next) : force ? pop(T.last) : 1;
  const nodeRing = force && after(T.last) ? lynq : nodeRed ? t.status.failed : null;

  // The port bar: helm's until Force takes it; flashes red when Stuck rejects the change.
  const taken = force && after(T.hit);
  const reject = !force ? springIn(frame, T.hit, 0.2) * (1 - springIn(frame, T.hit + 0.9, 0.5)) : 0;

  // The chip: pops out of the node, waits, travels to the port bar; bounces back (Stuck) or lands (Force).
  const chipIn = springIn(frame, T.want, 0.5);
  const go = between(frame, T.send, T.hit);
  const back = force ? 0 : between(frame, T.hit, T.hit + 0.8);
  const chipStart = { x: NODE.x + SIDE + 24, y: CY - CHIP.h / 2 };
  // Stuck stops just outside the Service; Force runs on into the port bar while it fades.
  const chipEnd = { x: force ? CARD.x + 20 : CARD.x - CHIP.w - 10, y: barY(0) + (BAR.h - CHIP.h) / 2 };
  // A bounce retraces half the path while it fades.
  const along = go - 0.5 * back;
  const chipX = chipStart.x + (chipEnd.x - chipStart.x) * along;
  const chipY = chipStart.y + (chipEnd.y - chipStart.y) * along;
  const chipOpacity = chipIn * (force ? 1 - interpolate(go, [0.8, 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 1 - back);

  return (
    <Scene t={t} frame={frame} steps={STEPS[sc]} caption={conflictPolicyMeta.caption} total={TOTAL}>
      <Zone t={t} x={NODE.x + SIDE / 2} y={NODE.y - 62} text="LynqNode" color={t.kind.node} appear={appear(0)} />
      <Zone t={t} x={640} y={CARD.y - 62} text="Service" appear={appear(1)} />
      <Zone t={t} x={HELM.x + SIDE / 2} y={HELM.y - 62} text="helm" color={helm} appear={appear(2)} />

      {/* the LynqNode */}
      <Square t={t} x={NODE.x} y={NODE.y} color={nodeRed ? t.status.failed : t.kind.node} appear={appear(0)} scale={nodeScale} ring={nodeRing} />

      {/* the Service: one bar per field, colored by its owner */}
      <div
        style={{
          position: 'absolute',
          left: CARD.x,
          top: CARD.y,
          width: CARD.w,
          height: CARD.h,
          borderRadius: 22,
          border: `1.5px solid ${t.border}`,
          background: t.surface,
          opacity: appear(1),
        }}
      />
      {[0, 1, 2].map((i) => {
        const owner = i === 0 && taken ? lynq : helm;
        const keep = force && i > 0 ? pop(T.next + (i - 1) * 0.12) : i === 0 && !force ? pop(T.last) : 1;
        const ringed = (force && i > 0 && after(T.next)) || (!force && i === 0 && after(T.last));
        const flash = i === 0 ? reject : 0;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: CARD.x + 20,
              top: barY(i),
              width: BAR.w,
              height: BAR.h,
              borderRadius: 12,
              opacity: appear(1),
              scale: String(keep * (i === 0 && taken ? pop(T.hit) : 1)),
              background: tint(t, owner, i === 0 ? 26 : 12),
              border: `1.5px solid ${edge(flash > 0.05 ? t.status.failed : owner, 70)}`,
              boxShadow: flash > 0.05 ? `0 0 0 ${6 * flash}px ${edge(t.status.failed, 14)}` : ringed ? `0 0 0 6px ${edge(owner, 14)}` : 'none',
              display: 'flex',
              alignItems: 'center',
              paddingLeft: 18,
              fontFamily: t.font.mono,
              fontSize: 26,
              fontWeight: 600,
              color: t.fg,
              whiteSpace: 'nowrap',
            }}
          >
            {i === 0 ? (taken ? 'port 8080' : 'port 80') : null}
          </div>
        );
      })}

      {/* helm */}
      <Square t={t} x={HELM.x} y={HELM.y} color={helm} appear={appear(2)} />

      {/* Lynq's desired change */}
      {chipOpacity > 0.01 ? (
        <div
          style={{
            position: 'absolute',
            left: chipX,
            top: chipY,
            width: CHIP.w,
            height: CHIP.h,
            borderRadius: 12,
            opacity: chipOpacity,
            scale: String(0.6 + 0.4 * chipIn),
            boxSizing: 'border-box',
            background: tint(t, lynq, 30),
            border: `2px solid ${edge(lynq, 85)}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: t.font.mono,
            fontSize: 26,
            fontWeight: 600,
            color: t.fg,
          }}
        >
          8080
        </div>
      ) : null}

      {!force ? (
        <Callout t={t} x={NODE.x + SIDE / 2} y={NODE.y + SIDE + 56} text="Conflicted" color={t.status.failed} frame={frame} fromSec={T.next + 0.3} toSec={TOTAL} />
      ) : (
        <Callout t={t} x={NODE.x + SIDE / 2} y={NODE.y + SIDE + 56} text="Ready" color={lynq} frame={frame} fromSec={T.last + 0.3} toSec={TOTAL} />
      )}
    </Scene>
  );
}

/** A tinted square in one color (an actor: the LynqNode or another field manager). */
function Square({ t, x, y, color, appear, scale = 1, ring }: {
  t: Theme; x: number; y: number; color: string; appear: number; scale?: number; ring?: string | null;
}) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: SIDE,
        height: SIDE,
        borderRadius: 24,
        opacity: appear,
        scale: String((0.6 + 0.4 * appear) * scale),
        boxSizing: 'border-box',
        background: tint(t, color, 30),
        boxShadow: ring ? `0 0 0 6px ${edge(ring, 14)}` : 'none',
        border: `2px solid ${edge(color, 85)}`,
      }}
    />
  );
}
