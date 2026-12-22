/**
 * When a feature card (feature-cards.tsx) plays its change. No DOM here, so
 * scripts/check-card-playback.ts can test it.
 *
 * - One entry plays a card once. Leaving does not stop it: every play ends on the finished picture.
 * - A pointer that only crosses a card does not start it, and one that jitters at the edge does not
 *   start it again.
 * - Starting a card hurries the one still playing to its end, so they do not all move at once.
 */
export const INTENT_MS = 90;
export const REARM_MS = 300;

export interface Stage {
  /** Plays the card's change and resolves on its finished picture. */
  play(id: string): Promise<unknown>;
  /** Lets a playing card reach that picture sooner. */
  hurry(id: string): void;
}

export function createPlayback({ play, hurry }: Stage) {
  const playing = new Set<string>();
  /** Played in this visit of the pointer, which ends REARM_MS after it has left. */
  const spent = new Set<string>();
  const intent = new Map<string, ReturnType<typeof setTimeout>>();
  const rearm = new Map<string, ReturnType<typeof setTimeout>>();
  const seen = new Set<string>();
  let queue: string[] = [];

  const cancel = (timers: typeof intent, id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  const start = (id: string) => {
    if (playing.has(id)) return;
    playing.forEach(hurry);
    playing.add(id);
    void play(id).then(() => {
      playing.delete(id);
      next();
    });
  };
  const next = () => {
    const id = playing.size ? undefined : queue.shift();
    if (id === undefined) return;
    seen.add(id);
    start(id);
  };

  return {
    enter(id: string) {
      cancel(rearm, id);
      if (spent.has(id)) return;
      cancel(intent, id);
      intent.set(id, setTimeout(() => {
        spent.add(id);
        start(id);
      }, INTENT_MS));
    },
    leave(id: string) {
      cancel(intent, id);
      cancel(rearm, id);
      if (spent.has(id)) rearm.set(id, setTimeout(() => spent.delete(id), REARM_MS));
    },
    /** The card's link got keyboard focus. */
    focus: start,
    /** Without hover: the card came into view. Each plays once, one after another. */
    show(id: string) {
      if (seen.has(id) || queue.includes(id)) return;
      queue.push(id);
      next();
    },
    /** It left the view before its turn, so it can wait for the next time. */
    hide(id: string) {
      queue = queue.filter((q) => q !== id);
    },
    stop() {
      queue = [];
      for (const timers of [intent, rearm]) for (const id of [...timers.keys()]) cancel(timers, id);
    },
  };
}
