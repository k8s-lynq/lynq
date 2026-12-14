// The 1.2 release in one loop: three datasources (MySQL, PostgreSQL and SQLite) feed the same
// LynqHub, and each active row becomes a LynqNode with its resources. No narration: it is the
// post's opening picture. Verified against:
// - api/v1 LynqHub source types mysql, postgresql, sqlite (CHANGELOG [1.2.0] "Added").
// - The same valueMappings and node lifecycle apply to every datasource (docs/guides/datasource).
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Tile, Wire, between, edge, ink, pop, sec, springIn, tint } from '../kit';
import { useTr } from '../strings';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 8;
const PHASE = 2.2; // one datasource's turn
const FIRST = 0.6;
/** When source k's turn starts. */
const turn = (k: number) => FIRST + k * PHASE;

export const releaseDatasourcesMeta = {
  id: 'release-datasources',
  title: 'MySQL, PostgreSQL and SQLite feed the same LynqHub',
  caption: 'three datasources, one LynqHub: each active row becomes a LynqNode',
  alt:
    'Three datasource cards are stacked on the left: MySQL, PostgreSQL and SQLite, the last two marked new. Each holds two rows. In turn, a row from MySQL, then PostgreSQL, then SQLite travels along a line to a LynqHub box in the middle, which pulses, and on to a Kubernetes cluster on the right, where a LynqNode and its two resources appear for it. After three turns the cluster holds three LynqNodes, one from each datasource.',
  durationInSeconds: TOTAL,
  posterSeconds: 7,
};

const SOURCES = [
  { name: 'MySQL', isNew: false },
  { name: 'PostgreSQL', isNew: true },
  { name: 'SQLite', isNew: true },
] as const;

const CARD = { x: 64, w: 360, h: 150, gap: 34 };
const CARDS_TOP = (720 - (3 * CARD.h + 2 * CARD.gap)) / 2;
const cardY = (k: number) => CARDS_TOP + k * (CARD.h + CARD.gap);
const HUB = { x: 540, y: 280, w: 230, h: 160 };
const MID = HUB.y + HUB.h / 2;
const CLUSTER = { x: 880, y: 150, w: 336, h: 420 };
const TILE = 58;
const TILE_GAP = 28;
const GROUP_X = CLUSTER.x + (CLUSTER.w - 3 * TILE - 2 * TILE_GAP) / 2;
const slotY = (i: number) => MID + 24 + (i - 1) * 96;
const packetAt = (p: number) => (p > 0 && p < 1 ? p * 0.85 : p >= 1 ? 1 : 0);

export function ReleaseDatasources({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [0, sec(0.3), sec(TOTAL) - sec(0.5), sec(TOTAL)], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: t.bg,
        backgroundImage: `radial-gradient(${t.grid} 1.5px, transparent 1.5px)`,
        backgroundSize: '28px 28px',
        fontFamily: t.font.sans,
        color: t.fg,
      }}
    >
      <div style={{ position: 'absolute', inset: 0, opacity: fade }}>
        {SOURCES.map((src, k) => {
          const y = cardY(k);
          const start = turn(k);
          const active = springIn(frame, start, 0.4) * (1 - springIn(frame, start + PHASE - 0.2, 0.4));
          return (
            <div key={src.name}>
              <SourceCard t={t} x={CARD.x} y={y} label={src.name} isNew={src.isNew} active={active} />
              <Wire
                t={t}
                from={{ x: CARD.x + CARD.w + 14, y: y + CARD.h / 2 }}
                to={{ x: HUB.x - 16, y: MID + (k - 1) * 44 }}
                color={t.muted}
                packet={packetAt(between(frame, start + 0.2, start + 0.9))}
              />
            </div>
          );
        })}

        <Wire t={t} from={{ x: HUB.x + HUB.w + 14, y: MID }} to={{ x: CLUSTER.x - 16, y: MID }} color={t.muted}
          packet={Math.max(...SOURCES.map((_, k) => packetAt(between(frame, turn(k) + 1.1, turn(k) + 1.7))).filter((p) => p < 1), 0)} />

        {/* the LynqHub reads every datasource the same way */}
        <div
          style={{
            position: 'absolute',
            left: HUB.x,
            top: HUB.y,
            width: HUB.w,
            height: HUB.h,
            borderRadius: 22,
            border: `2px solid ${edge(t.kind.hub)}`,
            background: tint(t, t.kind.hub),
            scale: String(SOURCES.reduce((s, _, k) => s * pop(frame, turn(k) + 0.9), 1)),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: t.font.mono,
            fontSize: 40,
            fontWeight: 600,
            color: ink(t, t.kind.hub),
          }}
        >
          LynqHub
        </div>

        {/* the cluster: one LynqNode (teal) and two resources per row */}
        <div
          style={{
            position: 'absolute',
            left: CLUSTER.x,
            top: CLUSTER.y,
            width: CLUSTER.w,
            height: CLUSTER.h,
            borderRadius: 28,
            border: `2px solid ${t.border}`,
          }}
        />
        <div style={{ position: 'absolute', left: CLUSTER.x + CLUSTER.w / 2, top: CLUSTER.y + 22, translate: '-50% 0', fontFamily: t.font.mono, fontSize: 34, fontWeight: 600, whiteSpace: 'nowrap' }}>
          Kubernetes
        </div>
        {SOURCES.map((_, i) => {
          const appear = springIn(frame, turn(i) + 1.7);
          return [0, 1, 2].map((c) => (
            <Tile key={`${i}-${c}`} t={t} x={GROUP_X + c * (TILE + TILE_GAP)} y={slotY(i) - TILE / 2} size={TILE}
              state={c === 0 ? 'ready' : 'idle'} appear={appear} />
          ));
        })}
      </div>
    </AbsoluteFill>
  );
}

/** A datasource: its name, two rows, and a "new" tag for the ones this release adds. */
function SourceCard({ t, x, y, label, isNew, active }: {
  t: Theme; x: number; y: number; label: string; isNew: boolean; active: number;
}) {
  const tr = useTr();
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: CARD.w,
        height: CARD.h,
        borderRadius: 22,
        border: `2px solid ${active > 0.05 ? edge(t.kind.row, 85) : t.border}`,
        background: t.surface,
        padding: '20px 26px',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontFamily: t.font.mono, fontSize: 34, fontWeight: 600 }}>{label}</span>
        {isNew ? (
          <span style={{ fontFamily: t.font.mono, fontSize: 22, fontWeight: 600, color: ink(t, t.primary), background: tint(t, t.primary), borderRadius: 999, padding: '2px 14px' }}>
            {tr('new')}
          </span>
        ) : null}
      </div>
      {[0, 1].map((r) => (
        <div key={r} style={{ height: 22, borderRadius: 8, background: edge(t.kind.row, r === 0 ? 40 : 16), border: `1.5px solid ${edge(t.kind.row)}` }} />
      ))}
    </div>
  );
}
