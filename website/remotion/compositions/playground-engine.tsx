// How the Playground works, for its first tour card: everything runs in one browser tab. Solid is
// real: the table is SQLite compiled to WebAssembly, and Lynq's engine (Go → WASM) reads it with
// Lynq's own query and renders. Dashed is a stand-in: the cluster is JavaScript. One inserted row
// flows through it.
// No narration: the card is translated, and its text says what dashed and solid mean. Only names
// that are never translated appear in the frame. Verified against:
// - internal/render: LynqForm + row → objects, shared by the controllers, `lynq render` and the
//   Playground; cmd/playground-wasm compiles it to WebAssembly (CLAUDE.md "Code Structure").
// - website/scripts/check-wasm.mjs: the WebAssembly build renders exactly what Go renders.
// - lib/sim/sqlite.ts: the table is sql.js (SQLite → WebAssembly) loaded from rows.sql; the
//   engine's lynqSync runs internal/datasource/query's statement on it.
// - lib/sim/customers.ts: the cluster (kubectl get, describe, apply -f) is JavaScript.
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { between, pop, sec, springIn, Tile, Wire } from '../kit';
import { theme, type Theme, type ThemeName } from '../theme';

const TOTAL = 6;
const INSERT = 0.8; // the new row appears
const TO_ENGINE: [number, number] = [1.5, 2.3];
const RENDER = 2.3; // the engine renders it
const TO_CLUSTER: [number, number] = [2.7, 3.5];
const CREATED = 3.5; // its LynqNode and resources appear

export const playgroundEngineMeta = {
  id: 'playground-engine',
  title: 'How the Playground runs Lynq in your browser',
  caption: 'SQLite and Lynq’s engine run as WebAssembly in the tab; only the cluster is simulated',
  alt:
    'A browser window holds three parts, left to right. A SQLite table, drawn solid and tagged WASM because it is real SQLite compiled to WebAssembly, holds two rows; a third row is inserted between them. It travels to a solid box, Lynq, running Go compiled to WebAssembly: the same query and rendering code the controller runs. The box renders the row, and the result travels to a dashed Kubernetes cluster, a JavaScript simulation, where a LynqNode and its two resources appear between the two that were already there.',
  durationInSeconds: TOTAL,
  posterSeconds: 4.6,
};

// World: 1280×720, no narration band (the card's title and text carry the words). Everything sits
// inside a browser window: the tab is where all of it runs.
const WINDOW = { x: 24, y: 24, w: 1232, h: 672, bar: 64 };
const TABLE = { x: 64, y: 130, w: 320, h: 500 };
const CLUSTER = { x: 896, y: 130, w: 320, h: 500 };
// Rows, the engine and the LynqNodes share one centre line, so the new row's path is straight.
// Content sits between a frame's title (top) and its tag (bottom).
const CONTENT_TOP = TABLE.y + 92;
const CONTENT_BOTTOM = TABLE.y + TABLE.h - 92;
const MID = (CONTENT_TOP + CONTENT_BOTTOM) / 2;
const ENGINE = { x: 510, y: MID - 120, w: 260, h: 240 };
const ROW_H = 58;
const PITCH = ROW_H + 26;
/** Slot centres, top to bottom; the new row and its LynqNode take the middle slot (sorted by id). */
const slotY = (i: number) => MID + (i - 1) * PITCH;
const NEW = 1;
const TILE = 58;
const TILE_GAP = 28;
const GROUP_X = CLUSTER.x + (CLUSTER.w - 3 * TILE - 2 * TILE_GAP) / 2;
/** A packet that stops short of the arrowhead and is gone when it arrives. */
const packetAt = (p: number) => (p > 0 && p < 1 ? p * 0.82 : p >= 1 ? 1 : 0);

export function PlaygroundEngine({ themeName = 'dark' }: { themeName?: ThemeName }) {
  const t = theme(themeName);
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [0, sec(0.3), sec(TOTAL) - sec(0.5), sec(TOTAL)], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const inserted = springIn(frame, INSERT);
  const created = springIn(frame, CREATED);
  const glow = interpolate(frame, [sec(RENDER), sec(RENDER + 0.25), sec(RENDER + 0.9)], [0, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const midY = MID;
  // The new row is highlighted while it travels, then looks like the others.
  const settled = springIn(frame, CREATED + 0.4, 0.6);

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
        {/* the browser tab everything runs in */}
        <div
          style={{
            position: 'absolute',
            left: WINDOW.x,
            top: WINDOW.y,
            width: WINDOW.w,
            height: WINDOW.h,
            borderRadius: 26,
            border: `4px solid ${t.border}`,
            background: t.surface,
          }}
        />
        <div style={{ position: 'absolute', left: WINDOW.x, top: WINDOW.y + WINDOW.bar, width: WINDOW.w, height: 4, background: t.border }} />
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ position: 'absolute', left: WINDOW.x + 30 + i * 34, top: WINDOW.y + 22, width: 20, height: 20, borderRadius: 10, background: t.border }} />
        ))}

        {/* simulated: the table */}
        <Frame t={t} {...TABLE} label="SQLite" tag="WASM" real />
        {[0, 1, 2].map((i) => {
          const isNew = i === NEW;
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                left: TABLE.x + 40,
                top: slotY(i) - ROW_H / 2,
                width: TABLE.w - 80,
                height: ROW_H,
                borderRadius: 12,
                background: isNew
                  ? `color-mix(in srgb, ${t.kind.row} ${Math.round(100 - 67 * settled)}%, transparent)`
                  : `${t.kind.row}55`,
                border: `3px solid ${t.kind.row}`,
                opacity: isNew ? inserted : 1,
                scale: String(isNew ? 0.8 + 0.2 * inserted : 1),
              }}
            />
          );
        })}

        <Wire t={t} from={{ x: TABLE.x + TABLE.w + 14, y: midY }} to={{ x: ENGINE.x - 16, y: midY }} color={t.muted} packet={packetAt(between(frame, ...TO_ENGINE))} />
        <Wire t={t} from={{ x: ENGINE.x + ENGINE.w + 14, y: midY }} to={{ x: CLUSTER.x - 16, y: midY }} color={t.muted} packet={packetAt(between(frame, ...TO_CLUSTER))} />

        {/* real: Lynq's engine */}
        <div
          style={{
            position: 'absolute',
            left: ENGINE.x,
            top: ENGINE.y,
            width: ENGINE.w,
            height: ENGINE.h,
            borderRadius: 24,
            border: `6px solid ${t.primary}`,
            background: `${t.primary}1a`,
            boxShadow: `0 0 ${24 + 40 * glow}px ${t.primary}${glow > 0.05 ? '88' : '33'}`,
            scale: String(pop(frame, RENDER)),
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
          }}
        >
          <span style={{ fontSize: 76, fontWeight: 750, letterSpacing: -1.5, color: t.primary }}>Lynq</span>
          <span style={{ fontFamily: t.font.mono, fontSize: 34, fontWeight: 650, color: t.fg }}>Go → WASM</span>
        </div>

        {/* simulated: the cluster */}
        <Frame t={t} {...CLUSTER} label="Kubernetes" tag="JS" />
        {[0, 1, 2].map((i) => {
          const appear = i === NEW ? created : 1;
          return (
            <div key={i}>
              {/* a LynqNode (teal) and its two resources */}
              {[0, 1, 2].map((k) => (
                <Tile key={k} t={t} x={GROUP_X + k * (TILE + TILE_GAP)} y={slotY(i) - TILE / 2} size={TILE} state={k === 0 ? 'ready' : 'idle'} appear={appear} />
              ))}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

/** A zone with its name on top and what it runs as (`tag`) at the bottom: solid when it is the real
 * thing, dashed when it is a stand-in. */
function Frame({ t, x, y, w, h, label, tag, real }: { t: Theme; x: number; y: number; w: number; h: number; label: string; tag: string; real?: boolean }) {
  const line = real ? 'solid' : 'dashed';
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: x,
          top: y,
          width: w,
          height: h,
          borderRadius: 28,
          border: `5px ${line} ${real ? t.fg : t.muted}`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: x + w / 2,
          top: y + h - 74,
          translate: '-50% 0',
          padding: '4px 18px',
          borderRadius: 999,
          border: `3px ${line} ${real ? t.fg : t.muted}`,
          fontFamily: t.font.mono,
          fontSize: 34,
          fontWeight: 700,
          color: real ? t.fg : t.muted,
        }}
      >
        {tag}
      </div>
      <div
        style={{
          position: 'absolute',
          left: x + w / 2,
          top: y + 26,
          translate: '-50% 0',
          fontFamily: t.font.mono,
          fontSize: 44,
          fontWeight: 700,
          color: t.fg,
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </div>
    </>
  );
}
