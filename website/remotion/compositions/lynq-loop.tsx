// The Lynq loop in the minimal-flow style: rows on the left, the stack each active row gets on
// the right. One change per step, no fields or labels beyond the row ids.
// Facts (from the code): one LynqNode per active row × LynqForm creates that row's resources;
// inactive rows get none; a row that becomes active gets its stack on the next sync; a hand edit
// is reverted (watch-triggered re-apply, plus a periodic force re-apply); a row that becomes
// inactive has its LynqNode deleted and, with deletionPolicy Delete (the default), its resources
// removed.
import { useCurrentFrame } from 'remotion';
import { LandingLifecycle } from '../landing/lifecycle';
import { Chevron, Scene, Tile, Zone, edge, sec, springIn, tint, type Step, type TileState } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 23;
const FULL = { x: 640, y: 296, scale: 1 };

const STEPS: Step[] = [
  { at: 0, say: 'Your table has rows.', focus: FULL },
  { at: 3, say: 'Each active row gets a stack.', focus: FULL },
  { at: 7.5, say: 'New row? New stack.', focus: FULL },
  { at: 11, say: 'Changed by hand? Put back.', focus: FULL },
  { at: 15, say: 'Row turned off? Stack removed.', focus: FULL },
  { at: 19, say: 'The cluster follows the table.', focus: FULL },
];

export const lynqLoopMeta = {
  id: 'lynq-loop',
  title: 'The Lynq loop',
  caption: 'each active row gets its own set of resources; the cluster keeps matching the table',
  inlineCaption: 'The cluster keeps one set of resources per active row.',
  alt:
    'A table with rows acme, beta and gamma; beta is inactive. Lynq gives each active row its own stack of resources: acme and gamma each get one, beta gets none. The resources start updating and turn Ready. A new row, delta, is inserted and its stack appears. Someone changes one of acme\'s resources by hand; it turns red, and Lynq applies the template again and puts it back. Then gamma is deactivated and its stack is removed. At every step the resources in the cluster match the active rows in the table.',
  inlineAlt:
    'The camera starts close to one datasource badge above the table. A SQLite card slides in as the PostgreSQL card recedes. A MySQL card then takes the front, pushing the other two cards back into a muted stack as the camera returns to the full view. A table outline draws in, and rows acme, beta and gamma appear one at a time. An active row and its matching Kubernetes stack share an identity shape. Acme and gamma each get a stack, while inactive beta gets none. The resources start updating and turn Ready. A new row, delta, is inserted and its stack appears. Someone changes one of acme\'s resources by hand; it turns red, and Lynq applies the template again and puts it back. Then gamma is deactivated and its stack is removed. At every step the resources in the cluster match the active rows in the table.',
  durationInSeconds: TOTAL,
  posterSeconds: 9.6,
};

const ROW_X = 150;
const ROW_W = 270;
const ROW_H = 70;
const ROW_Y = (i: number) => 150 + i * 96;
const STACK_X = 760;
const TILE = 70;
const TGAP = 16;

type Row = { id: string; activeFrom: number | null; activeUntil?: number; insertAt?: number };
const ROWS: Row[] = [
  { id: 'acme', activeFrom: 3.4 },
  { id: 'beta', activeFrom: null },
  { id: 'gamma', activeFrom: 3.7, activeUntil: 15.4 },
  { id: 'delta', activeFrom: 8.6, insertAt: 7.8 },
];

export function LynqLoop({ themeName = 'dark', transparent }: { themeName?: ThemeName; transparent?: boolean }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const zones = springIn(frame, 0.2);
  if (transparent) return <LandingLifecycle t={t} duration={TOTAL} />;

  return (
    <Scene t={t} frame={frame} steps={STEPS} caption={lynqLoopMeta.caption} total={TOTAL}>
      <Zone t={t} x={ROW_X + ROW_W / 2} y={92} text="table" appear={zones} color={t.kind.row} />
      <Zone t={t} x={STACK_X + (3 * TILE + 2 * TGAP) / 2} y={92} text="cluster" appear={zones} color={t.primary} />
      <Chevron t={t} x={560} y={252} appear={springIn(frame, 3)} />

      {ROWS.map((r, i) => (
        <RowAndStack key={r.id} t={t} frame={frame} row={r} i={i} />
      ))}
    </Scene>
  );
}

function RowAndStack({ t, frame, row, i }: { t: Theme; frame: number; row: Row; i: number }) {
  const appear = springIn(frame, row.insertAt ?? 0.5 + i * 0.15);
  const active = row.activeFrom !== null && frame >= sec(row.insertAt ?? 0) && (row.activeUntil === undefined || frame < sec(row.activeUntil));
  const y = ROW_Y(i);

  // Stack lifecycle
  const born = row.activeFrom !== null ? springIn(frame, row.activeFrom, 0.7) : 0;
  const gone = row.activeUntil !== undefined ? springIn(frame, row.activeUntil + 0.5, 0.6) : 0;
  const readyAt = row.activeFrom !== null ? row.activeFrom + 1.6 : Infinity;

  return (
    <>
      {/* the row */}
      <div
        style={{
          position: 'absolute',
          left: ROW_X,
          top: y,
          width: ROW_W,
          height: ROW_H,
          borderRadius: 16,
          translate: `${(1 - appear) * -40}px 0`,
          opacity: appear,
          border: `2px ${active ? 'solid' : 'dashed'} ${active ? edge(t.kind.row) : t.border}`,
          background: active ? tint(t, t.kind.row) : 'transparent',
          display: 'flex',
          alignItems: 'center',
          paddingLeft: 24,
          fontFamily: t.font.mono,
          fontSize: 30,
          fontWeight: 600,
          color: active ? t.fg : t.muted,
        }}
      >
        {row.id}
      </div>
      {/* a faint link row → stack while the stack exists */}
      {born > 0.01 && gone < 0.99 ? (
        <div
          style={{
            position: 'absolute',
            left: ROW_X + ROW_W + 16,
            top: y + ROW_H / 2 - 1,
            width: (STACK_X - 16 - (ROW_X + ROW_W + 16)) * born,
            height: 2,
            borderRadius: 1,
            background: edge(t.kind.row, 45),
            opacity: 1 - gone,
          }}
        />
      ) : null}
      {/* its stack: three resources */}
      {born > 0.01 && gone < 0.99
        ? [0, 1, 2].map((k) => {
            const tileIn = springIn(frame, (row.activeFrom ?? 0) + k * 0.15, 0.6);
            let state: TileState = frame >= sec(readyAt + k * 0.25) ? 'ready' : 'updating';
            // A hand edit on acme's middle resource, then reverted by Lynq.
            const edited = row.id === 'acme' && k === 1 && frame >= sec(11.6) && frame < sec(13.6);
            if (edited) state = 'stuck';
            const shake = row.id === 'acme' && k === 1 && frame >= sec(11.6) && frame < sec(12.2) ? Math.sin(frame * 2.4) * 3 : 0;
            return (
              <Tile
                key={k}
                t={t}
                x={STACK_X + k * (TILE + TGAP) + shake}
                y={y}
                size={TILE}
                state={state}
                appear={tileIn * (1 - gone)}
                scale={1 - 0.4 * gone}
                ring={edited ? t.status.failed : undefined}
              />
            );
          })
        : null}
    </>
  );
}
