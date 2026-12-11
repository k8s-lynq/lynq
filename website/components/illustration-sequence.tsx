'use client';

import { Player, type PlayerRef } from '@remotion/player';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { durationInFrames, illustrations, posterFrame } from '@/remotion/registry';
import { StringsProvider, type Strings } from '@/remotion/strings';
import { FPS, HEIGHT, WIDTH } from '@/remotion/theme';
import { useMounted, usePrefersReducedMotion, useSiteTheme } from '@/components/illustration';

export interface SequenceItem {
  /** A registered illustration id. */
  id: string;
  /** The tab label, one word. */
  tab: string;
  /** Shown beside the tabs: the scenario this video uses, so different numbers do not clash. */
  scenario: string;
  /** One sentence under the video: what it shows. */
  caption: string;
  /** The video's text in the page's locale (components/localized-illustration.tsx). */
  strings?: Strings;
}

const NONE: Strings = {};

const NARROW = '(max-width: 639px)';
function subscribeNarrow(onChange: () => void) {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
function useNarrow() {
  return useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);
}


/**
 * Several inline illustrations in one slot, played one after another. Each plays to its end, then
 * the next starts; the last hands back to the first. Tabs jump to a video, hovering pauses it, and
 * it plays only while on screen. Under prefers-reduced-motion nothing advances on its own: the
 * selected video shows its poster frame and its full description.
 */
export function IllustrationSequence({ items, label }: { items: SequenceItem[]; label: string }) {
  const themeName = useSiteTheme();
  const mounted = useMounted();
  const reduced = usePrefersReducedMotion();
  const narrow = useNarrow();
  const [active, setActive] = useState(0);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const attached = useRef<PlayerRef | null>(null);
  const attachPlayer = useCallback((ready: PlayerRef | null) => {
    if (!ready || attached.current === ready) return;
    attached.current = ready;
    setPlayer(ready);
  }, []);
  const box = useRef<HTMLElement>(null);
  const hovered = useRef(false);
  const progress = useRef<(HTMLSpanElement | null)[]>([]);
  const descId = useId();

  // A new video mounts a new Player; drop the old handle so no listener lands on it.
  const go = useCallback((i: number) => {
    attached.current = null;
    setPlayer(null);
    setActive(i);
  }, []);

  const item = items[active];
  const entry = illustrations[item.id];
  const frames = entry ? durationInFrames(entry.meta, true) : 1;
  const portrait = narrow ? entry?.meta.portrait : undefined;

  // Play while on screen, the tab is visible and the pointer is not resting on it.
  useEffect(() => {
    const el = box.current;
    if (!el || !player || !entry) return;
    if (reduced) {
      player.pause();
      player.seekTo(posterFrame(entry.meta, true));
      return;
    }
    let raf: number | undefined;
    const sync = () => {
      raf = undefined;
      const { top, bottom } = el.getBoundingClientRect();
      const shouldPlay = !document.hidden && bottom > 0 && top < window.innerHeight && !hovered.current;
      if (shouldPlay === player.isPlaying()) return;
      if (shouldPlay) player.play();
      else player.pause();
    };
    const schedule = () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
      if (document.hidden) sync();
      else raf = requestAnimationFrame(sync);
    };
    const observer = new IntersectionObserver(schedule);
    observer.observe(el);
    document.addEventListener('visibilitychange', schedule);
    el.addEventListener('mouseenter', onEnter);
    el.addEventListener('mouseleave', onLeave);
    function onEnter() {
      hovered.current = true;
      schedule();
    }
    function onLeave() {
      hovered.current = false;
      schedule();
    }
    schedule();
    return () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      el.removeEventListener('mouseenter', onEnter);
      el.removeEventListener('mouseleave', onLeave);
    };
  }, [entry, player, reduced]);

  // Fill the active tab as the video plays; move on when it ends.
  useEffect(() => {
    if (!player) return;
    const bar = progress.current[active];
    const update = () => {
      if (bar) bar.style.width = `${(player.getCurrentFrame() / (frames - 1)) * 100}%`;
    };
    const next = () => {
      if (!reduced) go((active + 1) % items.length);
    };
    player.addEventListener('frameupdate', update);
    player.addEventListener('seeked', update);
    player.addEventListener('ended', next);
    update();
    return () => {
      player.removeEventListener('frameupdate', update);
      player.removeEventListener('seeked', update);
      player.removeEventListener('ended', next);
    };
  }, [active, frames, go, items.length, player, reduced]);

  if (!entry) {
    return (
      <div role="alert" className="my-6 rounded-lg border border-status-failed p-4 text-sm">
        Unknown illustration <code>{item.id}</code>. Register it in <code>remotion/registry.ts</code>.
      </div>
    );
  }
  const { meta, component } = entry;

  return (
    <figure ref={box} className="not-prose my-6" role="group" aria-label={label} aria-describedby={descId}>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <div role="tablist" aria-label={label} className="flex gap-2">
        {items.map((it, i) => (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={i === active}
            onClick={() => {
              if (i !== active) go(i);
            }}
            className={`relative h-11 overflow-hidden rounded-full border px-5 font-mono text-sm transition-colors sm:h-9 ${
              i === active ? 'border-lynq-primary text-lynq-fg' : 'border-lynq-border text-lynq-muted hover:text-lynq-fg'
            }`}
          >
            {/* how far the video is: fills behind the label */}
            <span
              ref={(el) => {
                progress.current[i] = el;
              }}
              aria-hidden
              className="absolute inset-y-0 left-0 bg-lynq-primary/25"
              style={{ width: i === active ? undefined : '0%' }}
            />
            <span className="relative">{it.tab}</span>
          </button>
        ))}
      </div>
      <p className="font-mono text-sm text-lynq-muted">{item.scenario}</p>
      </div>
      <div
        aria-hidden
        className="relative overflow-hidden"
        style={{ aspectRatio: portrait ? `${portrait.width} / ${portrait.height}` : `${WIDTH} / ${HEIGHT}` }}
      >
        {mounted ? (
          <StringsProvider value={item.strings ?? NONE}><Player
            key={`${item.id}-${portrait ? 'portrait' : 'landscape'}`}
            ref={attachPlayer}
            component={component}
            inputProps={{ themeName, transparent: true, layout: portrait ? 'portrait' : undefined }}
            durationInFrames={frames}
            fps={FPS}
            compositionWidth={portrait?.width ?? WIDTH}
            compositionHeight={portrait?.height ?? HEIGHT}
            initialFrame={reduced ? posterFrame(meta, true) : 0}
            style={{ width: '100%', height: '100%', lineHeight: 'normal' }}
            controls={false}
            loop={false}
            clickToPlay={false}
            spaceKeyToPlayOrPause={false}
            showVolumeControls={false}
            initiallyMuted
            numberOfSharedAudioTags={0}
            // Lynq is maintained by one individual, which the free Remotion license covers (remotion.dev/license).
            acknowledgeRemotionLicense
          /></StringsProvider>
        ) : (
          <div style={{ width: '100%', height: '100%' }} />
        )}
      </div>
      <figcaption className="mt-2 text-sm text-lynq-muted">
        <span>{item.caption}</span>
        <span id={descId} className={reduced ? 'mt-1 block' : 'sr-only'}>
          {item.strings?.[meta.inlineAlt ?? meta.alt] ?? meta.inlineAlt ?? meta.alt}
        </span>
      </figcaption>
    </figure>
  );
}
