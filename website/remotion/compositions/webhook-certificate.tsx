// Moving the webhook certificate from cert-manager (blue) to Lynq (teal), without words. Kubernetes
// and Lynq hold the same certificate, so the lock between them stays shut and calls keep flowing.
// Verified against internal/webhookcert/webhookcert.go: sync hands the API server the new CA before
// it serves the new certificate, and mergeBundle keeps the old one trusted.
import { useCurrentFrame } from 'remotion';
import { Scene, between, edge, pop, springIn, tint, type Step } from '../kit';
import { BrandBadge, useLineStyle } from '../landing/diagram';
import { FPS, HEIGHT, WIDTH, theme, type Theme, type ThemeName } from '../theme';

/** cert-manager hands out its certificate; Lynq makes its own; Kubernetes gets it; Lynq switches. */
const ISSUE = 0.9;
const OWN = 4;
const SHARE = 5;
const SWITCH = 7;
const GONE = 8.4;
const TOTAL = 12;

const STEPS: Step[] = [{ at: 0, say: '', focus: { x: 640, y: 360, scale: 1 } }];

export const webhookCertificateMeta = {
  id: 'webhook-certificate',
  title: 'Moving the webhook certificate from cert-manager to Lynq',
  caption: 'Kubernetes has Lynq’s certificate before Lynq starts to use it, so the connection never breaks',
  alt:
    'Kubernetes on the left calls Lynq on the right, and cert-manager is above them. cert-manager gives both the same blue certificate, the lock between them closes, and calls flow. Then Lynq makes its own teal certificate and hands Kubernetes a copy, so Kubernetes holds both. Only then does Lynq drop the blue one, and the lock turns teal. Last, cert-manager and its certificate go away. The calls never stop.',
  durationInSeconds: TOTAL,
  posterSeconds: 6.6,
};

const K8S = { x: 230, y: 330 };
const LYNQ = { x: 1050, y: 330 };
const CM = { x: 640, y: 110 };
const BADGE = 200;
const CERT_Y = 530;
const slot = (at: { x: number }, i: 0 | 1) => ({ x: at.x + (i ? 62 : -62), y: CERT_Y });
type Point = { x: number; y: number };
const mix = (a: Point, b: Point, p: number): Point => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p });

export function WebhookCertificate({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const now = frame / FPS;
  const appear = springIn(frame, 0.2);
  const gone = springIn(frame, GONE);
  const blue = t.kind.hub;
  const issue = springIn(frame, ISSUE, 1);
  const connected = springIn(frame, ISSUE + 1.1);
  const switched = now >= SWITCH;
  const color = switched ? t.primary : blue;
  const own = springIn(frame, OWN);
  const share = springIn(frame, SHARE, 1.2);
  const dropped = springIn(frame, SWITCH);
  const from = K8S.x + BADGE / 2 + 16;
  const to = LYNQ.x - BADGE / 2 - 24;
  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={webhookCertificateMeta.caption} total={TOTAL} silent>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} aria-hidden style={{ position: 'absolute', ...useLineStyle() }}>
        {/* cert-manager supplies both sides. */}
        <g opacity={issue * (1 - gone)} stroke={edge(blue)} strokeWidth={2} strokeDasharray="6 9" fill="none">
          <path d={`M${CM.x - 85},${CM.y + 20} C${K8S.x + 160},${CM.y + 30} ${K8S.x},${CM.y + 40} ${K8S.x},${K8S.y - BADGE / 2 - 16}`} />
          <path d={`M${CM.x + 85},${CM.y + 20} C${LYNQ.x - 160},${CM.y + 30} ${LYNQ.x},${CM.y + 40} ${LYNQ.x},${LYNQ.y - BADGE / 2 - 16}`} />
        </g>

        {/* Calls from Kubernetes to Lynq. */}
        <line x1={from} x2={from + (to - from) * connected} y1={K8S.y} y2={K8S.y} stroke={color} strokeWidth={5} />
        {connected > 0.95 ? Array.from({ length: 5 }, (_, i) => {
          const p = (now * 0.4 + i / 5) % 1;
          return <circle key={i} cx={from + (to - from) * p} cy={K8S.y} r={11} fill={color} opacity={Math.min(1, p * 10, (1 - p) * 10)} />;
        }) : null}

        <BrandBadge t={t} mark="kubernetes" {...K8S} size={BADGE} opacity={appear} />
        <BrandBadge t={t} mark="lynq" {...LYNQ} size={BADGE} opacity={appear} />
        <g transform={`translate(0 ${-60 * gone})`}>
          <BrandBadge t={t} mark="certManager" {...CM} size={150} opacity={appear * (1 - gone)} />
        </g>

        <Lock t={t} x={640} y={K8S.y} color={color} shut={connected} scale={pop(frame, SWITCH)} />

        {/* Blue, from cert-manager. Lynq drops it first; Kubernetes may keep trusting it. */}
        <Certificate t={t} color={blue} {...mix(CM, slot(K8S, 0), issue)} opacity={Math.min(1, issue * 4) * (1 - 0.75 * gone)} />
        <Certificate t={t} color={blue} {...mix(CM, slot(LYNQ, 1), issue)} opacity={Math.min(1, issue * 4) * (1 - dropped)} />
        {/* Teal, from Lynq, which hands Kubernetes a copy. */}
        {own > 0 ? <Certificate t={t} color={t.primary} {...slot(LYNQ, 0)} opacity={Math.min(1, own * 2)} scale={own} /> : null}
        {share > 0 ? <Certificate t={t} color={t.primary} {...mix(slot(LYNQ, 0), slot(K8S, 1), between(frame, SHARE, SHARE + 1.3))} /> : null}
      </svg>
    </Scene>
  );
}

/** A document with a seal. */
function Certificate({ t, x, y, color, opacity = 1, scale = 1 }: { t: Theme; x: number; y: number; color: string; opacity?: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} opacity={opacity}>
      <rect x={-44} y={-54} width={88} height={108} rx={12} fill={tint(t, color, 22)} stroke={color} strokeWidth={4} />
      <path d="M-24,-28 H24 M-24,-8 H24" stroke={color} strokeWidth={6} strokeLinecap="round" />
      <path d="M8,28 V50 L18,43 L28,50 V28" fill={color} />
      <circle cx={18} cy={24} r={14} fill={color} />
    </g>
  );
}

/** Shut: both sides hold the same certificate. */
function Lock({ t, x, y, color, shut, scale }: { t: Theme; x: number; y: number; color: string; shut: number; scale: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${shut * scale})`}>
      <circle r={58} fill={t.bg} stroke={color} strokeWidth={5} />
      <path d="M-15,-6 V-16 A15,15 0 0 1 15,-16 V-6" fill="none" stroke={color} strokeWidth={7} />
      <rect x={-24} y={-7} width={48} height={36} rx={7} fill={color} />
    </g>
  );
}
