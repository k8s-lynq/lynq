// Moving the webhook certificate from cert-manager to the operator: one color per certificate. The
// API server reaches a pod only while the pod's color is in the "trusted" gate, and Lynq adds its
// color there before any pod turns. Verified against internal/webhookcert/webhookcert.go: sync
// injects the CA before it serves the certificate, and mergeBundle keeps the old one.
import { useCurrentFrame } from 'remotion';
import { Callout, Gate, Scene, Tile, Wire, Zone, sec, springIn, tileAlong, type Step, type TileKey } from '../kit';
import { theme, type ThemeName } from '../theme';

const FULL = { x: 640, y: 296, scale: 1 };
const LATE = 3.5;
const TRUST = 8;
const FIRST = 11.5;
const SECOND = 15;
const GONE = 18.5;
const TOTAL = 22.5;

const STEPS: Step[] = [
  { at: 0, say: 'Lynq serves a trusted certificate.', focus: FULL },
  { at: LATE, say: 'Swap it first, and writes fail.', focus: FULL },
  { at: TRUST, say: 'So Lynq adds trust first.', focus: FULL },
  { at: FIRST, say: 'Then the pods change over.', focus: FULL },
  { at: SECOND, say: 'Old and new both work.', focus: FULL },
  { at: GONE, say: 'Now cert-manager can go.', focus: FULL },
];

export const webhookCertificateMeta = {
  id: 'webhook-certificate',
  title: 'Moving the webhook certificate from cert-manager to Lynq',
  caption: 'one color per certificate; Lynq’s is trusted before any pod serves it',
  alt:
    'The API server sends writes to two Lynq pods. Both serve the gray certificate from cert-manager, and gray is in the list of certificates the API server trusts, so the writes arrive. First, the wrong order: one pod switches to a teal certificate that is not trusted yet, and its writes fail with an x509 error. Then what Lynq does: it adds teal to the trusted list, next to gray. Only then does one pod turn teal, then the other, and writes reach gray and teal pods alike. Last, cert-manager is removed and the writes keep arriving.',
  durationInSeconds: TOTAL,
  posterSeconds: 14.2,
};

const TILE = 84;
const TRUSTED = { x: 250, y: 170 };
const NEW_SLOT = { x: TRUSTED.x, y: TRUSTED.y + TILE + 22 };
const PODS = [{ x: 960, y: 140 }, { x: 960, y: 306 }];
const FROM = { x: TRUSTED.x + TILE + 40, y: TRUSTED.y + TILE + 11 };

const POD_KEYS: TileKey[][] = [
  [
    { at: 0, pos: PODS[0], state: 'idle' },
    { at: LATE + 0.8, pos: PODS[0], state: 'ready' },
    { at: TRUST - 0.6, pos: PODS[0], state: 'idle' },
    { at: FIRST + 0.8, pos: PODS[0], state: 'ready' },
  ],
  [
    { at: 0, pos: PODS[1], state: 'idle' },
    { at: SECOND + 1.6, pos: PODS[1], state: 'ready' },
  ],
];

export function WebhookCertificate({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const appear = springIn(frame, 0.3);
  const refused = frame >= sec(LATE + 1.2) && frame < sec(TRUST - 0.4);
  const added = springIn(frame, TRUST + 0.6, 1.1);
  const manager = appear * (1 - springIn(frame, GONE + 0.8));
  const write = (frame % sec(1.4)) / sec(1.1);
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={webhookCertificateMeta.caption} total={TOTAL}>
      <Zone t={t} x={TRUSTED.x + TILE / 2} y={80} text="API server trusts" appear={appear} />
      <Zone t={t} x={PODS[0].x + TILE / 2} y={80} text="Lynq pods" appear={appear} />
      <Gate t={t} x={TRUSTED.x} y={TRUSTED.y} slots={2} appear={appear} color={t.kind.resource} />

      {PODS.map((pod, i) => {
        const bad = refused && i === 0;
        return (
          <Wire
            key={i} t={t} from={FROM} to={{ x: pod.x - 22, y: pod.y + TILE / 2 }} draw={appear}
            color={bad ? t.status.failed : undefined}
            packet={bad ? Math.min(write, 0.8) * (write < 0.8 ? 1 : 0) : write}
          />
        );
      })}

      <Tile t={t} {...TRUSTED} state="idle" appear={appear} />
      {/* Lynq's certificate comes from the pod that issued it. */}
      {added > 0 ? (
        <Tile
          t={t} state="ready" appear={Math.min(1, added * 3)}
          x={PODS[0].x + (NEW_SLOT.x - PODS[0].x) * added} y={PODS[0].y + (NEW_SLOT.y - PODS[0].y) * added}
        />
      ) : null}
      {POD_KEYS.map((keys, i) => (
        <Tile key={i} t={t} {...PODS[i]} state={tileAlong(frame, keys).state} appear={appear} />
      ))}

      <Zone t={t} x={TRUSTED.x + TILE / 2} y={500} text="cert-manager" appear={manager} />
      {manager > 0.02 ? (
        <div style={{ position: 'absolute', inset: 0, opacity: manager }}>
          <Wire t={t} from={{ x: TRUSTED.x + TILE / 2, y: 490 }} to={{ x: TRUSTED.x + TILE / 2, y: 400 }} draw={appear} dashed />
        </div>
      ) : null}
      <Callout t={t} x={680} y={120} text="x509" color={t.status.failed} frame={frame} fromSec={LATE + 1.4} toSec={TRUST - 0.6} />
    </Scene>
  );
}
