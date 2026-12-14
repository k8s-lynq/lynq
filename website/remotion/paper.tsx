// Paper cut-out kit: hand-drawn explainer videos on a white page (how to make one:
// .claude/skills/lynq-visuals/references/paper.md). Light only. The site loads the handwriting for the page's
// language (components/illustration-fonts); Remotion Studio uses a macOS system font; scripts/render-paper.mjs loads the CJK ones.
import type { ReactNode } from 'react';
import { interpolate, staticFile, useCurrentFrame } from 'remotion';
import { fit, sec, springIn } from './kit';
import { useTr } from './strings';
import { HEIGHT, WIDTH, theme, type Theme } from './theme';

// sans-serif, not cursive: macOS maps cursive to a brush font (GungSeo) for Korean.
const HAND = "var(--font-paper, 'Chalkboard SE'), 'Comic Sans MS', sans-serif";

/** Every loose piece of paper casts this. */
export const SHADOW = { filter: 'drop-shadow(2px 5px 4px rgb(0 0 0 / .22))' };

// ---------------------------------------------------------------- page

/** The white page and the line of narration under it. `say` is the script, in order. */
export function PaperScene({ say, children }: { say: readonly { at: number; say: string }[]; children: ReactNode }) {
  const t = theme('light');
  const frame = useCurrentFrame();
  const line = say.findLast((s) => frame >= sec(s.at)) ?? say[0];
  const text = useTr()(line.say);
  return (
    <div style={{ position: 'absolute', inset: 0, background: 'white' }}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} aria-hidden>{children}</svg>
      <div style={{ position: 'absolute', left: 40, right: 40, bottom: 34, textAlign: 'center', fontFamily: HAND, fontSize: fit(text, 44, WIDTH - 80, 0.5), fontWeight: 700, whiteSpace: 'nowrap', color: t.fg, opacity: line.at === 0 ? 1 : ramp(frame, line.at, 0.4) }}>{text}</div>
    </div>
  );
}

/** Stop motion: pieces move on every third frame, as if placed by hand. */
export const useStopFrame = () => Math.floor(useCurrentFrame() / 3) * 3;
export const ramp = (f: number, at: number, dur = 0.7) =>
  interpolate(f, [sec(at), sec(at + dur)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: (x) => 1 - (1 - x) ** 3 });

type Side = 'left' | 'right' | 'top' | 'bottom';
const OFFSTAGE: Record<Side, [number, number]> = { left: [-1300, 0], right: [1300, 0], top: [0, -800], bottom: [0, 800] };

/** One cut-out: slides in from a side, lies slightly crooked, slides out. */
export function Paper({ x, y, rot = 0, scale = 1, at = -1, from = 'top', out, to = 'bottom', children }: {
  x: number; y: number; rot?: number; scale?: number; at?: number; from?: Side; out?: number; to?: Side; children: ReactNode;
}) {
  const f = useStopFrame();
  const i = 1 - ramp(f, at);
  const o = out === undefined ? 0 : ramp(f, out, 0.9) ** 2;
  if (i === 1 || o === 1) return null;
  const dx = OFFSTAGE[from][0] * i + OFFSTAGE[to][0] * o;
  const dy = OFFSTAGE[from][1] * i + OFFSTAGE[to][1] * o;
  return (
    <g transform={`translate(${x + dx} ${y + dy}) rotate(${rot + 7 * i - 9 * o}) scale(${scale})`} style={SHADOW}>
      {children}
    </g>
  );
}

export const mix = (c: string, p: number) => `color-mix(in srgb, ${c} ${p}%, white)`;
export const ink = (t: Theme) => ({ stroke: t.fg, strokeWidth: 4, strokeLinejoin: 'round', strokeLinecap: 'round' }) as const;

/** Handwriting on a cut-out. `max`: the width it may take, so a long translation is written smaller. */
export function Word({ x = 0, y = 0, size = 30, max = Infinity, anchor = 'middle', fill, children }: { x?: number; y?: number; size?: number; max?: number; anchor?: 'start' | 'middle'; fill: string; children: string }) {
  const text = useTr()(children);
  return <text x={x} y={y} fontSize={fit(text, size, max, 0.5)} textAnchor={anchor} fill={fill} style={{ fontFamily: HAND, fontWeight: 700 }}>{text}</text>;
}

/** A marker line that draws itself at `at` and is erased at `until`. */
export function Stroke({ d, at, until = Infinity, color, width = 7, dur = 0.5 }: { d: string; at: number; until?: number; color: string; width?: number; dur?: number }) {
  const f = useStopFrame();
  const p = ramp(f, at, dur);
  if (p === 0 || f >= sec(until)) return null;
  return <path d={d} pathLength="1" strokeDasharray="1" strokeDashoffset={1 - p} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
}

// ---------------------------------------------------------------- objects

/** A workspace: the app in its own window. `half` is one that was never finished. */
export function Space({ t, name, color, half = false, v2 = false }: { t: Theme; name: string; color: string; half?: boolean; v2?: boolean }) {
  const bottom = half ? 'L104 2 70 22 36 -2 0 20-36 0-70 18-104 -2z' : 'V72h-208z';
  return (
    <>
      <path d={half ? 'M-116 -84h232v92l-40 30-40 -28-40 26-40 -24-40 20-32 -22z' : 'M-116 -84h232v168h-232z'} fill="white" />
      <path d={`M-104 -72h208${bottom}`} fill="white" {...ink(t)} />
      <path d="M-104 -72h208v44h-208z" fill={mix(color, v2 ? 85 : 50)} {...ink(t)} />
      <Word y={-40} size={30} max={190} fill={t.fg}>{name}</Word>
      {!half && (
        <>
          <path d="M-104 -28h62v100h-62z" fill={mix(color, 25)} {...ink(t)} />
          <path d="M-88 -4h30M-88 20h30M-88 44h30M-4 -2h86M-4 24h56M-4 50h76" {...ink(t)} />
          {[-2, 24, 50].map((y) => <circle key={y} cx="-22" cy={y} r="8" fill={mix(color, 75)} />)}
        </>
      )}
    </>
  );
}

/** The sign-up form. */
export function Form({ t, name, color }: { t: Theme; name: string; color: string }) {
  return (
    <>
      <path d="M-120 -92h240v184h-240z" fill="white" stroke={t.border} strokeWidth="2" />
      <Word y={-52} size={30} max={210} fill={t.fg}>Join us!</Word>
      <path d="M-96 -34h192v48h-192z" fill="white" {...ink(t)} />
      <Word y={2} size={32} max={170} fill={t.fg}>{name}</Word>
      <path d="M-96 28h192v46h-192z" fill={mix(color, 60)} {...ink(t)} />
      <Word y={61} size={30} max={170} fill={t.fg}>Sign up</Word>
    </>
  );
}

/** A labelled box: one part of a machine. */
export function Part({ t, color, children }: { t: Theme; color: string; children: string }) {
  return (
    <>
      <path d="M-92 -48h184v96h-184z" fill="white" />
      <path d="M-82 -38h164v76h-164z" fill={color} {...ink(t)} />
      <Word y={11} size={32} max={154} fill={t.fg}>{children}</Word>
    </>
  );
}

/** The Lynq card, 168 px square. */
export function LynqCard({ t }: { t: Theme }) {
  return (
    <>
      <path d="M-84 -84h168v168h-168z" fill="white" stroke={t.border} strokeWidth="2" />
      <image href={staticFile('logo-128.png')} x="-50" y="-70" width="100" height="100" />
      <Word y={66} size={36} fill={t.fg}>Lynq</Word>
    </>
  );
}

/** Someone from a company, with its name at their feet. */
export function Customer({ t, f, name, color, pose = 'point' }: { t: Theme; f: number; name: string; color: string; pose?: Pose }) {
  return (
    <>
      <Person frame={f} poses={[[0, pose]]} color={t.fg} paper="white" />
      <path d="M-68 48h136v48h-136z" fill={mix(color, 50)} stroke="white" strokeWidth="18" />
      <path d="M-68 48h136v48h-136z" fill={mix(color, 50)} {...ink(t)} />
      <Word y={83} size={32} fill={t.fg}>{name}</Word>
    </>
  );
}

// ---------------------------------------------------------------- people
// Plain hand-drawn stick figures: no face, no fill. The posture alone carries the mood. Joints are
// fixed per pose, so a figure can never bend oddly. The head's top is at y -142, the feet at y 60.

// Head x, y, tilt; then each arm as elbow x, y, hand x, y (left, right). Shoulders are at (0, -78).
const POSES = {
  stand: [0, -119, 0, -19, -50, -22, -14, 20, -50, 24, -14],
  think: [5, -116, 14, -27, -46, 12, -40, 31, -50, 14, -91],
  point: [3, -119, 5, -19, -50, -22, -14, 36, -68, 74, -84],
  cheer: [0, -121, -6, -30, -96, -42, -142, 32, -94, 46, -138],
  stress: [4, -108, 20, -44, -92, -17, -120, 48, -90, 26, -118],
};
export type Pose = keyof typeof POSES;

/** `poses`: [second it starts, pose], in order. `paper`: the color of the cut-out's edge and head. */
export function Person({ frame, poses, color, paper }: {
  frame: number; poses: readonly (readonly [number, Pose])[]; color: string; paper: string;
}) {
  const i = Math.max(0, poses.findLastIndex(([at]) => frame >= at * 30));
  const [at, pose] = poses[i];
  const from = POSES[poses[Math.max(0, i - 1)][1]];
  const p = i === 0 ? 1 : springIn(frame, at, 0.35);
  const [hx, hy, tilt, ...a] = POSES[pose].map((v, k) => from[k] + (v - from[k]) * p);
  // Neck to hip in one stroke, legs with a slight knee, arms with a soft elbow.
  const neck = `M${hx * 0.7} ${hy + 23}`;
  const arm = (k: number) => `M0 -78Q${a[k] * 1.12} ${a[k + 1]} ${a[k + 2]} ${a[k + 3]}`;
  const sharp = (k: number) => `M0 -78L${a[k]} ${a[k + 1]} ${a[k + 2]} ${a[k + 3]}`;
  const bent = pose === 'think' || pose === 'stress';
  const arms = bent ? sharp(0) + sharp(4) : arm(0) + arm(4);
  const body = `${neck}Q-2 -60 0 -14M0 -14Q-9 22 -20 60l-8 0M0 -14Q11 20 18 60l9 0${arms}`;
  const pen = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  const head = <ellipse rx="20" ry="23" transform={`translate(${hx} ${hy}) rotate(${tilt})`} fill={paper} />;
  return (
    <g>
      <g stroke={paper} strokeWidth="20"><path d={body} {...pen} />{head}</g>
      <g stroke={color} strokeWidth="5"><path d={body} {...pen} />{head}</g>
    </g>
  );
}
