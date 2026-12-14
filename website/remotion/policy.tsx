// The policy videos (creation-, deletion- and conflict-policy): two lanes, one per value of a policy,
// that start the same and end differently. All open the same way: a manifest, the camera closes in
// on one word, it is boxed and the rest fades, whoever is behind it comes in with a line to it, and
// all of that splits into the two lanes. At the end the two policy values stand out.
import type { ReactNode } from 'react';
import { edge, pop, sec, springIn, tint, type Step } from './kit';
import type { Theme } from './theme';

/** When each part of the opening starts, in seconds. `owned`: the line has reached the word. */
export const OPEN = { zoom: 1.8, box: 2.6, fade: 3.5, actor: 4.5, line: 5.3, owned: 6.1, split: 8, lanes: 8.6 };

/** The center of the boxed word before the split, and of each lane after it. */
export const CENTER = { x: 640, y: 360 };
export const LANES = [190, 510] as const;
export const SIDE = 120;
export const FIELD_H = 92;

const FONT = 36;
const CH = FONT * 0.6;
const LINE_H = 48;

/** `lines[at]` is only what stands before the boxed `word`. */
export interface Manifest { lines: string[]; at: number; word: string }

function manifestBox({ lines, at, word }: Manifest) {
  const w = Math.max(...lines.map((l) => l.length), lines[at].length + word.length) * CH + 96;
  return {
    left: CENTER.x - (lines[at].length + word.length / 2) * CH - 48,
    top: CENTER.y - (at + 0.5) * LINE_H - 24,
    w,
    h: lines.length * LINE_H + 48,
  };
}

/** The camera: the manifest, the word, `actor` (the word and whoever is behind it), then `lanes`. */
export function openingSteps(manifest: Manifest, actor: Step['focus'], lanes: Step['focus']): Step[] {
  const m = manifestBox(manifest);
  return [
    { at: 0, say: '', focus: { x: m.left + m.w / 2, y: m.top + m.h / 2, scale: 1 } },
    { at: OPEN.zoom, say: '', focus: { ...CENTER, scale: 2 } },
    { at: OPEN.actor, say: '', focus: actor },
    { at: OPEN.split, say: '', focus: lanes },
  ];
}

/** Where a lane's content is: together at the center until the split. */
export const laneY = (frame: number, y: number) => CENTER.y + (y - CENTER.y) * springIn(frame, OPEN.split, 0.8);

/** The manifest around the word. The word itself is the lanes' `Field`. */
export function ManifestCard({ t, frame, manifest }: { t: Theme; frame: number; manifest: Manifest }) {
  const opacity = springIn(frame, 0.2) * (1 - springIn(frame, OPEN.fade, 0.6));
  if (opacity <= 0.01) return null;
  const m = manifestBox(manifest);
  return (
    <div style={{ position: 'absolute', left: m.left, top: m.top, width: m.w, height: m.h, boxSizing: 'border-box', padding: '24px 48px', opacity, borderRadius: 18, border: `1.5px solid ${t.border}`, background: t.surface, fontFamily: t.font.mono, fontSize: FONT, lineHeight: `${LINE_H}px`, whiteSpace: 'pre', color: t.muted }}>
      {manifest.lines.join('\n')}
    </div>
  );
}

/** The boxed word: gray until `owned`, then `color`. One manifest line high until the rest fades. */
export function Field({ t, frame, y, w, textLength, color, opacity = 1, scale = 1, children }: {
  t: Theme; frame: number; y: number; w: number; textLength: number; color: string; opacity?: number; scale?: number; children: ReactNode;
}) {
  const boxed = springIn(frame, OPEN.box, 0.4);
  const grow = springIn(frame, OPEN.fade, 0.6);
  const w0 = textLength * CH + 22;
  const width = w0 + (w - w0) * grow;
  const height = LINE_H + (FIELD_H - LINE_H) * grow;
  const c = `color-mix(in srgb, ${color} ${100 * springIn(frame, OPEN.owned, 0.3)}%, ${t.muted})`;
  return (
    <div
      style={{
        ...box(t, c), left: CENTER.x - width / 2, top: y - height / 2, width, height, borderRadius: 10 + 8 * grow, fontSize: FONT,
        opacity: springIn(frame, 0.2) * opacity, scale: String(scale * pop(frame, OPEN.owned)),
        ...(boxed < 1 && { background: edge(t.muted, 26 * boxed), borderColor: edge(t.muted, 85 * boxed) }),
      }}
    >
      {children}
    </div>
  );
}

/** The two lanes. */
export function Lanes({ t, frame, children }: { t: Theme; frame: number; children: (y: number, i: 0 | 1) => ReactNode }) {
  return (
    <>
      <div style={{ position: 'absolute', left: -400, right: -400, top: 350, height: 2, background: t.border, opacity: springIn(frame, OPEN.lanes) }} />
      {children(LANES[0], 0)}
      {children(LANES[1], 1)}
    </>
  );
}

/** A lane: the policy value as its name, and its content, which dims at `at` as the policy stands out. */
export function Lane({ t, frame, y, policy, value, at, children }: {
  t: Theme; frame: number; y: number; policy: string; value: string; at: number; children: ReactNode;
}) {
  const on = springIn(frame, at, 0.6);
  return (
    <>
      <Policy t={t} y={y - 106} policy={`${policy}: `} value={value} appear={springIn(frame, OPEN.lanes)} on={on} scale={pop(frame, at + 0.4)} />
      <div style={{ position: 'absolute', inset: 0, opacity: 1 - 0.5 * on }}>{children}</div>
    </>
  );
}

/** What stops a change in front of the field. */
export function Wall({ frame, x, y, at, color }: { frame: number; x: number; y: number; at: number; color: string }) {
  if (frame < sec(at)) return null;
  return <div style={{ position: 'absolute', left: x - 4, top: y - 60, width: 8, height: 120, borderRadius: 4, background: color, opacity: springIn(frame, at, 0.2) }} />;
}

/** A value on its way to the field, centered on (x, y). */
export function Chip({ t, x, y, color, opacity = 1, children }: { t: Theme; x: number; y: number; color: string; opacity?: number; children: ReactNode }) {
  return <div style={{ ...box(t, color), left: x - CHIP_W / 2, top: y - 28, width: CHIP_W, height: 56, borderRadius: 12, fontSize: 30, opacity }}>{children}</div>;
}
export const CHIP_W = 120;

/** The lane's name, which opens up into the policy it stands for (`on`, 0→1). */
function Policy({ t, y, policy, value, appear, on, scale }: { t: Theme; y: number; policy: string; value: string; appear: number; on: number; scale: number }) {
  const color = t.kind.form;
  return (
    <div
      style={{
        position: 'absolute', left: CENTER.x, top: y, translate: '-50% -50%', scale: String(scale), opacity: appear,
        display: 'flex', whiteSpace: 'pre', padding: '8px 24px', borderRadius: 16,
        background: edge(color, 18 * on), border: `2px solid ${edge(color, 85 * on)}`,
        fontFamily: t.font.mono, fontSize: 28 + 8 * on, fontWeight: 600,
        color: `color-mix(in srgb, ${t.fg} ${100 * on}%, ${t.muted})`,
      }}
    >
      <span style={{ overflow: 'hidden', width: `${policy.length * on}ch` }}>{policy}</span>
      {value}
    </div>
  );
}

const box = (t: Theme, color: string) =>
  ({
    position: 'absolute', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: tint(t, color, 26), border: `2px solid ${edge(color, 85)}`,
    fontFamily: t.font.mono, fontWeight: 600, color: t.fg, whiteSpace: 'pre',
  }) as const;

/** A hold on something, from x1 to x2. */
export function Line({ x1, x2, y, color, opacity = 1 }: { x1: number; x2: number; y: number; color: string; opacity?: number }) {
  return <div style={{ position: 'absolute', left: x1, top: y - 3, width: Math.max(0, x2 - x1), height: 6, borderRadius: 3, background: color, opacity }} />;
}

/** An actor, or a resource, centered on (x, y). */
export function Square({ t, x, y, color, appear, scale = 1, children }: { t: Theme; x: number; y: number; color: string; appear: number; scale?: number; children?: ReactNode }) {
  return <div style={{ ...box(t, color), left: x - SIDE / 2, top: y - SIDE / 2, width: SIDE, height: SIDE, borderRadius: 24, opacity: appear, scale: String((0.6 + 0.4 * appear) * scale), fontSize: FONT }}>{children}</div>;
}
