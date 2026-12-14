// Lynq video kit (v2). Built on the official remotion-best-practices skill: one focal change per
// step, video-scale type, spring motion, a camera that moves to the action, and a narration line
// that says in words what is happening. See .claude/skills/lynq-visuals/SKILL.md.
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, getRemotionEnvironment, interpolate, spring } from 'remotion';
import { useTr } from './strings';
import { FPS, type Kind, type Status, type Theme } from './theme';

// ---------------------------------------------------------------- timing

/** Seconds → frames. Write every time in seconds; the kit converts. */
export const sec = (s: number) => Math.round(s * FPS);

/** Spring from 0 to 1 starting at `startSec` (no bounce, ~0.5s). Use for every entrance and change. */
export function springIn(frame: number, startSec: number, durationSec = 0.6) {
  return spring({
    frame: frame - sec(startSec),
    fps: FPS,
    config: { damping: 200 },
    durationInFrames: sec(durationSec),
  });
}

/** Linear 0→1 between two times (for packets travelling along a wire). */
export function between(frame: number, fromSec: number, toSec: number) {
  return interpolate(frame, [sec(fromSec), sec(toSec)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.45, 0, 0.55, 1),
  });
}

/** A short pop (1 → 1.06 → 1) at `atSec` — draws the eye to a change. */
export function pop(frame: number, atSec: number) {
  return interpolate(frame, [sec(atSec), sec(atSec + 0.18), sec(atSec + 0.5)], [1, 1.06, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
}

/**
 * The font size, `size` or less, at which `s` (often a translation) takes at most `max` px on one
 * line. `char`: the average width of a Latin character in em (mono is 0.6); a CJK one is 1.
 */
export function fit(s: string, size: number, max: number, char = 0.6) {
  const em = [...s].reduce((n, c) => n + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(c) ? 1 : char), 0);
  return Math.min(size, max / em);
}

export interface Step {
  /** When the step starts, in seconds. */
  at: number;
  /** One plain sentence: what the viewer is about to see. */
  say: string;
  /** Camera target in world coordinates: the area that holds the change. */
  focus: { x: number; y: number; scale: number };
}

/** Index of the current step, and 0→1 progress of the transition into it. */
export function stepAt(frame: number, steps: readonly Step[]) {
  let i = 0;
  for (let k = 0; k < steps.length; k++) if (frame >= sec(steps[k].at)) i = k;
  return { index: i, enter: springIn(frame, steps[i].at, 0.7) };
}

// ---------------------------------------------------------------- surfaces
// The landing hero's look: a pale tint of the hue, a thin border of it, no solid fills or glows.

/** A pale, opaque fill of `color`. */
export const tint = (t: Theme, color: string, percent = 12) => `color-mix(in srgb, ${color} ${percent}%, ${t.bg})`;

/** A thin border color for a tinted surface. */
export const edge = (color: string, percent = 60) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** `color` as text: mixed toward the foreground so amber and teal stay readable in both themes. */
export const ink = (t: Theme, color: string) => `color-mix(in srgb, ${color} 50%, ${t.fg})`;

// ---------------------------------------------------------------- stage

const W = 1280;
const H = 720;
/** The narration band at the top; the world is drawn below it. */
export const NARRATION_H = 128;

/**
 * Background, narration and camera. Children are the "world" (absolute positions in a
 * 1280×(720-128) space); the camera eases between the steps' focus targets. `silent` drops the
 * narration and gives the world the whole frame.
 */
export function Scene({ t, frame, steps, caption, total, children, transparent = false, silent = false }: {
  t: Theme; frame: number; steps: readonly Step[]; caption: string; total: number; children: ReactNode; transparent?: boolean; silent?: boolean;
}) {
  const { index, enter } = stepAt(frame, steps);
  const prev = steps[Math.max(0, index - 1)].focus;
  const cur = steps[index].focus;
  const cam = {
    x: prev.x + (cur.x - prev.x) * enter,
    y: prev.y + (cur.y - prev.y) * enter,
    s: prev.scale + (cur.scale - prev.scale) * enter,
  };
  const top = silent ? 0 : NARRATION_H;
  const worldH = H - top;
  // Fade in at the start and out at the end so the loop restarts cleanly.
  const fade = interpolate(frame, [0, sec(0.4), sec(total) - sec(0.6), sec(total)], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: transparent ? 'transparent' : t.bg,
        backgroundImage: transparent ? undefined : `radial-gradient(${t.grid} 1.5px, transparent 1.5px)`,
        backgroundSize: '28px 28px',
        fontFamily: t.font.sans,
        color: t.fg,
      }}
    >
      <div style={{ position: 'absolute', inset: 0, opacity: fade }}>
        {silent ? null : <Narration t={t} steps={steps} index={index} enter={enter} />}
        <div style={{ position: 'absolute', left: 0, top, width: W, height: worldH, overflow: 'hidden' }}>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              transformOrigin: '0 0',
              translate: `${W / 2 - cam.x * cam.s}px ${worldH / 2 - cam.y * cam.s}px`,
              scale: String(cam.s),
            }}
          >
            {children}
          </div>
        </div>
      </div>
      {getRemotionEnvironment().isPlayer ? null : (
        <div style={{ position: 'absolute', right: 24, bottom: 16, padding: '6px 12px', borderRadius: 8, background: t.surface, border: `1px solid ${t.border}`, fontFamily: t.font.mono, fontSize: 18, color: t.muted }}>
          <span style={{ color: t.primary }}>Illustration</span> · {caption}
        </div>
      )}
    </AbsoluteFill>
  );
}

/** Big narration line with a step counter. The new line slides up as the old one leaves. */
function Narration({ t, steps, index, enter }: { t: Theme; steps: readonly Step[]; index: number; enter: number }) {
  const tr = useTr();
  const prev = index > 0 ? tr(steps[index - 1].say) : null;
  const cur = tr(steps[index].say);
  const line = (text: string, p: number, dir: 1 | -1): CSSProperties => ({
    position: 'absolute',
    left: 56,
    right: 56,
    top: 34,
    fontSize: Math.max(30, fit(text, 50, W - 112, 0.52)),
    fontWeight: 600,
    letterSpacing: -1,
    lineHeight: '55px',
    whiteSpace: 'nowrap',
    opacity: dir === 1 ? p : 1 - p,
    translate: `0 ${dir === 1 ? (1 - p) * 28 : -p * 28}px`,
  });
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: NARRATION_H }}>
      {prev && enter < 1 ? <div style={line(prev, enter, -1)}>{prev}</div> : null}
      <div style={line(cur, index === 0 ? 1 : enter, 1)}>{cur}</div>
      <div style={{ position: 'absolute', left: 56, bottom: 14, display: 'flex', gap: 8 }}>
        {steps.map((_, i) => (
          <div
            key={i}
            style={{
              width: i === index ? 36 : 12,
              height: 6,
              borderRadius: 3,
              background: i <= index ? t.primary : t.border,
            }}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- objects

const STATUS_LABEL: Record<Status, string> = {
  ready: 'Ready',
  progressing: 'Not ready',
  failed: 'Failed',
  skipped: 'Skipped',
  info: 'Info',
  none: '',
};

/** A status pill that pops when it changes. Pass the time of the last change as `changedAt`. */
export function StatusPill({ t, status, frame, changedAt, label }: {
  t: Theme; status: Status; frame: number; changedAt?: number; label?: string;
}) {
  const tr = useTr();
  if (status === 'none') return null;
  const c = t.status[status];
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '4px 12px',
        borderRadius: 999,
        background: `${c}22`,
        color: c,
        fontFamily: t.font.mono,
        fontSize: 22,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        scale: changedAt === undefined ? '1' : String(pop(frame, changedAt)),
      }}
    >
      <span style={{ width: 10, height: 10, borderRadius: 10, background: c }} />
      {tr(label ?? STATUS_LABEL[status])}
    </div>
  );
}

/** A key/value line. When `was` is set, the old value is struck through and the new one highlighted. */
export function Field({ t, k, v, was, tone = 'change', changeP = 1 }: {
  t: Theme; k: string; v: string; was?: string; tone?: 'change' | 'bad' | 'good'; changeP?: number;
}) {
  const hl = tone === 'bad' ? t.status.failed : tone === 'good' ? t.status.ready : t.status.progressing;
  return (
    <div style={{ fontFamily: t.font.mono, fontSize: 26, lineHeight: 1.35, whiteSpace: 'nowrap' }}>
      <span style={{ color: t.muted }}>{k}: </span>
      {was !== undefined && changeP > 0 ? (
        <span style={{ color: t.muted, textDecoration: 'line-through', textDecorationThickness: 3, marginRight: 10 }}>
          {was}
        </span>
      ) : null}
      <span
        style={{
          color: was !== undefined && changeP > 0.5 ? hl : t.fg,
          fontWeight: 600,
          padding: '0 8px',
          borderRadius: 6,
          outline: was !== undefined && changeP > 0 ? `1.5px solid ${edge(hl)}` : 'none',
          background: was !== undefined ? `${hl}${Math.round(changeP * 0x33).toString(16).padStart(2, '0')}` : 'transparent',
        }}
      >
        {was !== undefined && changeP === 0 ? was : v}
      </span>
    </div>
  );
}

/** Skeleton bar for text that is not the point of the scene. */
export function Skel({ t, w, h = 12 }: { t: Theme; w: number; h?: number }) {
  return <div style={{ width: w, height: h, borderRadius: h / 2, background: t.skeleton }} />;
}

/**
 * An object card. `appear` (0→1) springs it in from `from` (the object that created it);
 * `leave` (0→1) shrinks it away. `focus` lifts it; `dim` pushes it back.
 */
export function Box({
  t, x, y, w, kind, tag, name, children, appear = 1, leave = 0, focus = false, dim = false, from, right,
}: {
  t: Theme; x: number; y: number; w: number; kind: Kind; tag: string; name?: string; children?: ReactNode;
  appear?: number; leave?: number; focus?: boolean; dim?: boolean; from?: { x: number; y: number }; right?: ReactNode;
}) {
  if (appear <= 0) return null;
  const hue = t.kind[kind];
  const ox = from ? (from.x - x) * (1 - appear) : 0;
  const oy = from ? (from.y - y) * (1 - appear) : 24 * (1 - appear);
  const s = (from ? 0.4 + 0.6 * appear : 0.92 + 0.08 * appear) * (1 - 0.6 * leave);
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: w,
        translate: `${ox}px ${oy}px`,
        scale: String(s),
        transformOrigin: 'center',
        opacity: Math.min(1, appear * 1.4) * (1 - leave) * (dim ? 0.35 : 1),
        background: t.surface,
        border: `1.5px solid ${focus ? edge(hue) : t.border}`,
        borderRadius: 14,
        boxShadow: focus ? `0 0 0 6px ${edge(hue, 12)}` : 'none',
        padding: '16px 20px 18px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ fontFamily: t.font.mono, fontSize: 22, fontWeight: 600, color: hue }}>{tag}</span>
        <div style={{ flex: 1 }} />
        {right}
      </div>
      {name ? (
        <div style={{ fontFamily: t.font.mono, fontSize: 32, fontWeight: 600, marginTop: 6 }}>{name}</div>
      ) : null}
      {children ? <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>{children}</div> : null}
    </div>
  );
}

/** Database table: header plus rows. A row can be highlighted, flipped inactive, or fade in. */
export function Table({ t, x, y, w, title, rows }: {
  t: Theme; x: number; y: number; w: number; title: string;
  rows: { id: string; active: boolean; appear?: number; highlight?: boolean; changedAt?: number; frame: number }[];
}) {
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, background: t.surface, border: `1.5px solid ${t.border}`, borderRadius: 14, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px', borderBottom: `1px solid ${t.border}` }}>
        <span style={{ fontFamily: t.font.mono, fontSize: 24, fontWeight: 600, color: t.kind.row }}>{title}</span>
      </div>
      {rows.map((r) => {
        const a = r.appear ?? 1;
        if (a <= 0) return null;
        return (
          <div
            key={r.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 16,
              padding: '14px 20px',
              borderBottom: `1px solid ${t.border}`,
              opacity: a,
              translate: `${(1 - a) * -30}px 0`,
              background: r.highlight ? `${t.kind.row}2e` : 'transparent',
            }}
          >
            <span style={{ fontFamily: t.font.mono, fontSize: 28, fontWeight: 600, width: 110 }}>{r.id}</span>
            <div style={{ flex: 1 }}>
              <Skel t={t} w={70} />
            </div>
            <span
              style={{
                fontFamily: t.font.mono,
                fontSize: 24,
                fontWeight: 600,
                color: r.active ? t.status.ready : t.muted,
                scale: r.changedAt === undefined ? '1' : String(pop(r.frame, r.changedAt)),
                display: 'inline-block',
              }}
            >
              {r.active ? 'active' : 'inactive'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A wire between two points. `draw` (0→1) extends it; while `packet` is between 0 and 1 a dot
 * travels along it — data or an apply moving from one object to the other.
 */
export function Wire({ t, from, to, draw = 1, packet, color, dashed, label }: {
  t: Theme; from: { x: number; y: number }; to: { x: number; y: number }; draw?: number; packet?: number;
  color?: string; dashed?: boolean; label?: string;
}) {
  if (draw <= 0) return null;
  const c = color ?? t.muted;
  const ex = from.x + (to.x - from.x) * draw;
  const ey = from.y + (to.y - from.y) * draw;
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  const hd = 14;
  return (
    <svg style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }} width={1} height={1} aria-hidden>
      <line x1={from.x} y1={from.y} x2={ex} y2={ey} stroke={c} strokeWidth={2} strokeDasharray={dashed ? '6 8' : undefined} />
      {draw > 0.98 ? (
        <polygon
          points={`${to.x},${to.y} ${to.x - hd * Math.cos(a - 0.45)},${to.y - hd * Math.sin(a - 0.45)} ${to.x - hd * Math.cos(a + 0.45)},${to.y - hd * Math.sin(a + 0.45)}`}
          fill={c}
        />
      ) : null}
      {packet !== undefined && packet > 0 && packet < 1 ? (
        <circle cx={from.x + (to.x - from.x) * packet} cy={from.y + (to.y - from.y) * packet} r={7} fill={t.primary} stroke={t.bg} strokeWidth={2} />
      ) : null}
      {label && draw > 0.6 ? (
        <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 - 14} textAnchor="middle" fontFamily={t.font.mono} fontSize={22} fontWeight={600} fill={c}>
          {label}
        </text>
      ) : null}
    </svg>
  );
}

/** A big transient badge near an object ("kubectl edit", "reverted") that pops in and out. */
export function Callout({ t, x, y, text, color, frame, fromSec, toSec, max = 2 * Math.min(x, W - x) - 60 }: {
  t: Theme; x: number; y: number; text: string; color: string; frame: number; fromSec: number; toSec: number;
  /** The width its text may take. */
  max?: number;
}) {
  const label = useTr()(text);
  const inP = springIn(frame, fromSec, 0.4);
  const outP = springIn(frame, toSec, 0.4);
  const p = inP * (1 - outP);
  if (p <= 0.01) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        translate: '-50% -50%',
        scale: String(0.94 + 0.06 * p),
        opacity: p,
        padding: '8px 18px',
        borderRadius: 999,
        background: tint(t, color),
        border: `1.5px solid ${edge(color, 45)}`,
        color: ink(t, color),
        fontFamily: t.font.mono,
        fontSize: fit(label, 26, max),
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </div>
  );
}

// ---------------------------------------------------------------- minimal flow (v3)
// The style the landing maxSkew video established: tinted tiles whose color is their state, a few
// zones, a gate. Prefer these over Box/Field whenever a state can be shown without words.

export type TileState = 'idle' | 'v1' | 'updating' | 'stuck' | 'ready' | 'waiting' | 'off';

/** Fill and border for each state. `idle`/`v1` = gray, `updating` = amber, `stuck` = red, `ready` = teal. */
export function tileColors(t: Theme, state: TileState) {
  switch (state) {
    case 'ready':
      return { fill: tint(t, t.primary, 30), border: edge(t.primary, 85) };
    case 'updating':
      return { fill: tint(t, t.status.progressing, 30), border: edge(t.status.progressing, 85) };
    case 'stuck':
      return { fill: tint(t, t.status.failed, 34), border: edge(t.status.failed, 90) };
    case 'waiting':
      return { fill: tint(t, t.kind.resource, 14), border: t.muted, dashed: true };
    case 'off':
      return { fill: 'transparent', border: t.border, dashed: true };
    default:
      return { fill: tint(t, t.kind.resource, 14), border: edge(t.kind.resource, 50) };
  }
}

/**
 * A plain square tile. Position it anywhere; animate x/y yourself with springIn. Use `label` only
 * for a short name the viewer must read (e.g. "db"), rendered inside the tile.
 */
export function Tile({ t, x, y, size = 84, state, appear = 1, scale = 1, label, ring }: {
  t: Theme; x: number; y: number; size?: number; state: TileState; appear?: number; scale?: number;
  label?: string; ring?: string;
}) {
  const c = tileColors(t, state);
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: size,
        height: size,
        borderRadius: size * 0.22,
        opacity: appear,
        scale: String((0.6 + 0.4 * appear) * scale),
        background: c.fill,
        border: `2px ${'dashed' in c && c.dashed ? 'dashed' : 'solid'} ${c.border}`,
        boxShadow: ring ? `0 0 0 6px ${edge(ring, 14)}` : 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: t.font.mono,
        fontSize: Math.max(22, size * 0.3),
        fontWeight: 600,
        color: t.fg,
      }}
    >
      {label}
    </div>
  );
}

/** A zone title above a group of tiles ("v1", "v2", "cluster"). */
export function Zone({ t, x, y, text, appear = 1, color }: {
  t: Theme; x: number; y: number; text: string; appear?: number; color?: string;
}) {
  const label = useTr()(text);
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        translate: '-50% 0',
        opacity: appear,
        fontFamily: t.font.mono,
        fontSize: fit(label, 28, 2 * Math.min(x, W - x) - 40),
        fontWeight: 600,
        color: color ? ink(t, color) : t.muted,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </div>
  );
}

/** A gate of `slots` dashed places, stacked vertically, with a label under it. */
export function Gate({ t, x, y, slots, tile = 84, gap = 22, label, appear = 1, color }: {
  t: Theme; x: number; y: number; slots: number; tile?: number; gap?: number; label?: string; appear?: number; color?: string;
}) {
  const tr = useTr();
  const c = color ?? t.status.progressing;
  const h = slots * tile + (slots - 1) * gap;
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: x - 26,
          top: y - 26,
          width: tile + 52,
          height: h + 52,
          borderRadius: 22,
          border: `1.5px solid ${edge(c, 40)}`,
          background: edge(c, 5),
          opacity: appear,
          scale: String(0.94 + 0.06 * appear),
        }}
      />
      {Array.from({ length: slots }, (_, s) => (
        <div
          key={s}
          style={{
            position: 'absolute',
            left: x,
            top: y + s * (tile + gap),
            width: tile,
            height: tile,
            borderRadius: tile * 0.22,
            border: `1.5px dashed ${edge(c)}`,
            opacity: appear * 0.7,
          }}
        />
      ))}
      {label ? (
        <div
          style={{
            position: 'absolute',
            left: x + tile / 2,
            top: y + h + 44,
            translate: '-50% 0',
            opacity: appear,
            fontFamily: t.font.mono,
            fontSize: 26,
            fontWeight: 600,
            color: ink(t, c),
            whiteSpace: 'nowrap',
          }}
        >
          {tr(label)}
        </div>
      ) : null}
    </>
  );
}

/** A large chevron showing flow direction between zones. */
export function Chevron({ t, x, y, appear = 1, dir = 'right' }: {
  t: Theme; x: number; y: number; appear?: number; dir?: 'right' | 'down';
}) {
  return (
    <svg
      style={{ position: 'absolute', left: x, top: y, overflow: 'visible', opacity: appear * 0.6, rotate: dir === 'down' ? '90deg' : '0deg' }}
      width={36}
      height={60}
      aria-hidden
    >
      <polyline points="4,4 32,30 4,56" fill="none" stroke={t.muted} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** One stop on a tile's path: from `at` seconds the tile springs to `pos` and shows `state`. */
export interface TileKey {
  at: number;
  pos: { x: number; y: number };
  state: TileState;
}

/** Where a tile is, and what state it shows, along its path of keys (sorted by `at`). */
export function tileAlong(frame: number, keys: readonly TileKey[]) {
  let x = keys[0].pos.x;
  let y = keys[0].pos.y;
  let state = keys[0].state;
  for (let k = 1; k < keys.length; k++) {
    const p = springIn(frame, keys[k].at, 0.7);
    x += (keys[k].pos.x - keys[k - 1].pos.x) * p;
    y += (keys[k].pos.y - keys[k - 1].pos.y) * p;
    if (p > 0.5) state = keys[k].state;
  }
  return { x, y, state };
}

/**
 * A pill centered at the top of the world saying what just changed: the first part names the
 * thing and sets the border color, the rest is its new value. Each part is [text, color].
 */
export function Badge({ t, frame, fromSec, toSec, parts, x = 640, y = 40 }: {
  t: Theme; frame: number; fromSec: number; toSec?: number; parts: readonly [string, string][]; x?: number; y?: number;
}) {
  const tr = useTr();
  const p = springIn(frame, fromSec) * (toSec === undefined ? 1 : 1 - springIn(frame, toSec, 0.4));
  if (p <= 0.01) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        translate: '-50% 0',
        opacity: p,
        scale: String(0.9 + 0.1 * p),
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        padding: '10px 22px',
        borderRadius: 999,
        border: `1.5px solid ${edge(parts[0][1], 45)}`,
        background: tint(t, parts[0][1], 6),
        fontFamily: t.font.mono,
        fontSize: 26,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {parts.map(([text, color], i) => (
        <span key={i} style={{ color: ink(t, color) }}>{tr(text)}</span>
      ))}
    </div>
  );
}
