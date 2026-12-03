'use client';

import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { durationInFrames, illustrations, posterFrame } from '@/remotion/registry';
import { FPS, HEIGHT, WIDTH } from '@/remotion/theme';

const REDUCED = '(prefers-reduced-motion: reduce)';
function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
// The site theme is the class next-themes puts on <html>. Reading it directly (instead of
// useTheme) re-renders after hydration, so a page loaded in light mode does not keep dark players.
function subscribeTheme(onChange: () => void) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => mo.disconnect();
}
export function useSiteTheme(): 'light' | 'dark' {
  return useSyncExternalStore(
    subscribeTheme,
    () => (document.documentElement.classList.contains('light') ? 'light' : 'dark'),
    () => 'dark',
  );
}

// The Player renders differently on the server (no Player environment), so it mounts on the
// client only; the server sends a box of the same size, so nothing shifts.
const noopSubscribe = () => () => {};
function useMounted() {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

/**
 * A Lynq concept illustration (Remotion, skeleton style). It plays only while on screen and
 * never autoplays under prefers-reduced-motion: then it shows its poster frame and the full
 * description, with the player controls available to play it on request.
 */
export function Illustration({ id }: { id: string }) {
  const entry = illustrations[id];
  const themeName = useSiteTheme();
  const mounted = useMounted();
  const reduced = usePrefersReducedMotion();
  const ref = useRef<PlayerRef>(null);
  const box = useRef<HTMLElement>(null);
  const descId = useId();
  const [scenario, setScenario] = useState(entry?.meta.scenarios?.[0]?.id);

  useEffect(() => {
    const el = box.current;
    if (!el || reduced) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) ref.current?.play();
        else ref.current?.pause();
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  if (!entry) {
    // scripts/check-content.mjs fails the build on unregistered ids; this only shows during dev.
    return (
      <div role="alert" className="my-6 rounded-lg border border-status-failed p-4 text-sm">
        Unknown illustration <code>{id}</code>. Register it in <code>remotion/registry.ts</code>.
      </div>
    );
  }
  const { meta, component } = entry;

  return (
    <figure ref={box} className="not-prose my-6" role="group" aria-label={meta.title} aria-describedby={descId}>
      {meta.scenarios ? (
        <div role="tablist" aria-label={`${meta.title} scenarios`} className="mb-2 flex flex-wrap gap-2">
          {meta.scenarios.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={scenario === s.id}
              onClick={() => {
                setScenario(s.id);
                ref.current?.seekTo(0);
                if (!reduced) ref.current?.play();
              }}
              className={`rounded-full border px-3 py-1 font-mono text-xs transition-colors ${
                scenario === s.id
                  ? 'border-lynq-primary bg-lynq-accent text-lynq-fg'
                  : 'border-lynq-border text-lynq-muted hover:text-lynq-fg'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="overflow-hidden rounded-xl border border-lynq-border">
        {mounted ? <Player
          ref={ref}
          component={component}
          inputProps={{ themeName, scenario }}
          durationInFrames={durationInFrames(meta)}
          fps={FPS}
          compositionWidth={WIDTH}
          compositionHeight={HEIGHT}
          // Narrated videos start at the beginning when they scroll into view; with reduced motion the
          // most explanatory frame is shown instead, and the description is printed below.
          initialFrame={reduced ? posterFrame(meta) : 0}
          style={{ width: '100%', aspectRatio: `${WIDTH} / ${HEIGHT}` }}
          controls
          loop
          clickToPlay
          spaceKeyToPlayOrPause
          showVolumeControls={false}
          // Lynq is maintained by one individual, which the free Remotion license covers (remotion.dev/license).
          acknowledgeRemotionLicense
        /> : <div style={{ width: '100%', aspectRatio: `${WIDTH} / ${HEIGHT}` }} />}
      </div>
      <figcaption className="mt-2 text-sm text-lynq-muted">
        <span className="font-medium text-lynq-primary">Illustration:</span> {meta.caption}
        <span id={descId} className={reduced ? 'mt-1 block' : 'sr-only'}>
          {meta.alt}
        </span>
      </figcaption>
    </figure>
  );
}
