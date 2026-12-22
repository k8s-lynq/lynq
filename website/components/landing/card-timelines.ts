/**
 * The change each feature card plays, in ms. The cards are drawn finished; a cue takes the elements
 * marked data-cue="<name>" away from that picture and brings them back, so whatever happens they
 * end where the server drew them.
 */
interface Cue {
  cue: string;
  /** Styles on the way, by time. Before the first and after the last is the element's own style. */
  steps: [at: number, style: Keyframe][];
  end: number;
  /** Later start of the way back, for each further element with this cue. */
  each?: number;
}

const REWIND = 160;
const EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
/** Goes to `style` at once, stays there until `from`, and is back at `to`. */
const away = (cue: string, style: Keyframe, from: number, to: number, each = 0): Cue => ({ cue, steps: [[REWIND, style], [from, style]], end: to, each });
const HIDDEN = { opacity: 0 };
const SHOWN = { opacity: 1 };
/** A dot that runs along the link to the database, and ends at the break. */
const attempt = (cue: string, at: number): Cue => ({
  cue, end: at + 460,
  steps: [[at, { opacity: 0, transform: 'none' }], [at + 60, { opacity: 1, transform: 'none' }], [at + 340, { opacity: 1, transform: 'translateX(var(--run))' }], [at + 400, { opacity: 0, transform: 'translateX(var(--run))' }]],
});
/** Both attempts end at the break, which moves a little. */
const KNOCK: Cue = {
  cue: 'knock', end: 2400,
  steps: [[1340, { transform: 'none' }], [1430, { transform: 'scale(1.16)' }], [1600, { transform: 'none' }], [2140, { transform: 'none' }], [2230, { transform: 'scale(1.16)' }]],
};

export const TIMELINES: Record<string, Cue[]> = {
  upgrade: [
    away('plan-old', SHOWN, 460, 560),
    away('plan-new', HIDDEN, 620, 680, 110),
    { cue: 'caret', end: 900, steps: [[REWIND, { transform: 'translateX(1ch)' }], [460, { transform: 'translateX(1ch)' }], [560, { transform: 'translateX(-3ch)' }], [620, { transform: 'translateX(-3ch)' }]] },
    away('wire', { strokeDashoffset: 1 }, 960, 1360),
    away('slot', HIDDEN, 1340, 1500, 48),
    away('quota-old', SHOWN, 1700, 1860),
    away('quota-new', HIDDEN, 1860, 2060),
  ],
  release: [
    away('image', HIDDEN, 360, 560),
    away('path', { strokeDashoffset: 1 }, 560, 1160),
    away('layer', { opacity: 0, transform: 'translate3d(0, 0, 34px)' }, 1080, 1420, 140),
    // It arrives as an update in progress and turns red when its image cannot be pulled.
    away('starting', SHOWN, 1960, 2160, 140),
    away('reason', HIDDEN, 1960, 2160, 140),
  ],
  status: [
    away('others', { opacity: 1 }, 420, 900),
    away('path', { strokeDashoffset: 1 }, 760, 1240),
    away('fault', HIDDEN, 1200, 1380),
    away('fault-ring', { opacity: 0, transform: 'scale(0.5)' }, 1240, 1560),
    away('panel', { opacity: 0, transform: 'translateX(48px)' }, 1560, 2060),
  ],
  outage: [
    away('up', SHOWN, 420, 560),
    away('down', HIDDEN, 460, 600),
    away('break', { opacity: 0, transform: 'scale(0.5)' }, 420, 680),
    attempt('attempt-1', 1000),
    attempt('attempt-2', 1800),
    KNOCK,
  ],
  leave: [
    away('knob', { transform: 'translateX(17px)' }, 400, 600),
    away('on', SHOWN, 460, 600),
    away('resource', SHOWN, 860, 1260, 420),
  ],
};

/** Plays a card's timeline on its marked elements. */
export function animateCard(card: Element, id: string): Animation[] {
  return TIMELINES[id].flatMap(({ cue, steps, end, each = 0 }) =>
    [...card.querySelectorAll(`[data-cue~="${cue}"]`)].map((el, i) => {
      const late = i * each;
      const duration = end + late;
      // The hold is the last pair of steps; only its end moves with `late`.
      return el.animate(steps.map(([at, style], s) => ({ ...style, offset: (s === steps.length - 1 ? at + late : at) / duration, easing: s === steps.length - 1 ? EASE : 'linear' })), { duration });
    }));
}
