'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { createPlayback } from './card-playback';
import { animateCard } from './card-timelines';

/** Lets every `data-feature` inside `root` play. Returns what undoes it. */
export function playCards(root: HTMLElement) {
  const cards = new Map([...root.querySelectorAll<HTMLElement>('[data-feature]')].map((el) => [el.dataset.feature!, el]));
  const running = new Map<string, Animation[]>();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const hover = matchMedia('(hover: hover)');
  const finish = (id: string) => running.get(id)?.forEach((a) => a.finish());
  const playback = createPlayback({
    play(id) {
      if (reduced.matches) return Promise.resolve();
      const animations = animateCard(cards.get(id)!, id);
      running.set(id, animations);
      return Promise.allSettled(animations.map((a) => a.finished)).then(() => running.delete(id));
    },
    hurry: (id) => running.get(id)?.forEach((a) => a.updatePlaybackRate(4)),
  });

  const off = new AbortController();
  const { signal } = off;
  for (const [id, el] of cards) {
    el.addEventListener('pointerenter', (e) => e.pointerType !== 'touch' && playback.enter(id), { signal });
    el.addEventListener('pointerleave', () => playback.leave(id), { signal });
    el.addEventListener('focusin', (e) => (e.target as Element).matches(':focus-visible') && playback.focus(id), { signal });
  }
  reduced.addEventListener('change', () => reduced.matches && [...running.keys()].forEach(finish), { signal });

  const idOf = (e: IntersectionObserverEntry) => e.target.closest<HTMLElement>('[data-feature]')!.dataset.feature!;
  // Nobody sees a card that is off screen: go straight to its end.
  const gone = new IntersectionObserver((entries) => entries.forEach((e) => !e.isIntersecting && finish(idOf(e))));
  const shown = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (hover.matches) return;
    if (e.isIntersecting) playback.show(idOf(e));
    else playback.hide(idOf(e));
  }), { threshold: 0.6 });
  for (const el of cards.values()) {
    gone.observe(el);
    // The drawing, not the card: with its text, a card can be taller than a phone on its side.
    shown.observe(el.querySelector('[role="img"]')!);
  }
  return () => {
    off.abort();
    gone.disconnect();
    shown.disconnect();
    playback.stop();
    [...running.keys()].forEach(finish);
  };
}

/**
 * Plays the change of each card inside: when a mouse enters it, when its link gets keyboard focus,
 * and on a device without hover once, when it has scrolled into view. The cards themselves are
 * server-rendered in their finished state, so nothing is lost without any of these.
 */
export function CardPlayer({ children, className }: { children: ReactNode; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => playCards(root.current!), []);
  return <div ref={root} className={className}>{children}</div>;
}
