'use client';

import { Player, type PlayerRef } from '@remotion/player';
import { Pause, Play, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { durationInFrames, illustrations, posterFrame } from '@/remotion/registry';
import { useT } from '@/components/i18n/locale';
import { PaperFont } from '@/components/illustration-fonts';
import { StringsProvider, type Strings } from '@/remotion/strings';
import { FPS, HEIGHT, WIDTH } from '@/remotion/theme';

const NONE: Strings = {};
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
export function useMounted() {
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
/** `strings`: the video's text in the page's locale (components/localized-illustration.tsx). */
export function Illustration({ id, inline = false, strings = NONE }: { id: string; inline?: boolean; strings?: Strings }) {
  const t = useT();
  const tr = (s: string) => strings[s] ?? s;
  const entry = illustrations[id];
  const themeName = useSiteTheme();
  const mounted = useMounted();
  const reduced = usePrefersReducedMotion();
  const attachedPlayer = useRef<PlayerRef | null>(null);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const attachPlayer = useCallback((ready: PlayerRef | null) => {
    // Remotion refreshes its imperative handle as it renders. The emitter itself is stable.
    if (!ready || attachedPlayer.current === ready) return;
    attachedPlayer.current = ready;
    setPlayer(ready);
  }, []);
  const box = useRef<HTMLElement>(null);
  const descId = useId();
  const wantsPlayback = useRef(true);
  const [scenario, setScenario] = useState(entry?.meta.scenarios?.[0]?.id);

  useEffect(() => {
    const el = box.current;
    if (!el || !player || !entry) return;
    if (reduced) {
      player.pause();
      player.seekTo(posterFrame(entry.meta, inline));
      return;
    }

    let frame: number | undefined;
    const syncPlayback = () => {
      frame = undefined;
      // Observe changes, but sample the latest layout rather than a possibly queued entry from
      // before scroll restoration. Player readiness and pageshow may arrive in either order.
      const { top, right, bottom, left } = el.getBoundingClientRect();
      const inView = bottom > 0 && right > 0 && top < window.innerHeight && left < window.innerWidth;
      const shouldPlay = !document.hidden && inView && wantsPlayback.current;
      if (shouldPlay === player.isPlaying()) return;
      if (shouldPlay) player.play();
      else player.pause();
    };
    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      // In a hidden tab requestAnimationFrame may stop, so pause synchronously.
      if (document.hidden) syncPlayback();
      else frame = requestAnimationFrame(syncPlayback);
    };

    const observer = new IntersectionObserver(schedule);
    observer.observe(el);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('pageshow', schedule);
    schedule();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('pageshow', schedule);
    };
  }, [entry, inline, player, reduced]);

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
    <figure ref={box} className="not-prose my-6" role="group" aria-label={tr(meta.title)} aria-describedby={descId}>
      {meta.scenarios ? (
        <div role="tablist" aria-label={t('{title} scenarios', { title: tr(meta.title) })} className="mb-2 flex flex-wrap gap-2">
          {meta.scenarios.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={scenario === s.id}
              onClick={() => {
                setScenario(s.id);
                player?.seekTo(0);
                if (!reduced) player?.play();
              }}
              className={`rounded-full border px-3 py-1 font-mono text-xs transition-colors ${
                scenario === s.id
                  ? 'border-lynq-primary bg-lynq-accent text-lynq-fg'
                  : 'border-lynq-border text-lynq-muted hover:text-lynq-fg'
              }`}
            >
              {tr(s.label)}
            </button>
          ))}
        </div>
      ) : null}
      <div className={inline ? undefined : 'overflow-hidden rounded-xl border border-lynq-border'} aria-hidden={inline || undefined}>
        {id === 'paper-sign-up' && <PaperFont />}
        {mounted ? <StringsProvider value={strings}><Player
          ref={attachPlayer}
          component={component}
          inputProps={{ themeName, scenario, transparent: inline }}
          durationInFrames={durationInFrames(meta, inline)}
          fps={FPS}
          compositionWidth={WIDTH}
          compositionHeight={HEIGHT}
          // Narrated videos start at the beginning when they scroll into view; with reduced motion the
          // most explanatory frame is shown instead, and the description is printed below.
          initialFrame={reduced ? posterFrame(meta, inline) : 0}
          style={{ width: '100%', lineHeight: 'normal', aspectRatio: `${WIDTH} / ${HEIGHT}` }}
          controls={!inline}
          loop
          clickToPlay={!inline}
          spaceKeyToPlayOrPause={!inline}
          showVolumeControls={false}
          // These scenes are silent. An unmuted imperative play() can wait indefinitely for the
          // browser to resume its AudioContext when scroll is restored without a user gesture.
          initiallyMuted
          numberOfSharedAudioTags={0}
          // Lynq is maintained by one individual, which the free Remotion license covers (remotion.dev/license).
          acknowledgeRemotionLicense
        /></StringsProvider> : <div style={{ width: '100%', aspectRatio: `${WIDTH} / ${HEIGHT}` }} />}
      </div>
      <figcaption className="mt-2 text-sm text-lynq-muted">
        <div className={inline ? 'flex items-start justify-between gap-4' : undefined}>
          <span>
            {!inline && <><span className="font-medium text-lynq-primary">{t('Illustration:')}</span>{' '}</>}
            {tr(inline ? meta.inlineCaption ?? meta.caption : meta.caption)}
          </span>
          {inline && player && (
            <InlineControls
              player={player}
              frames={durationInFrames(meta, inline)}
              onPlaybackIntent={(playing) => { wantsPlayback.current = playing; }}
            />
          )}
        </div>
        <span id={descId} className={reduced ? 'mt-1 block' : 'sr-only'}>
          {tr(inline ? meta.inlineAlt ?? meta.alt : meta.alt)}
        </span>
      </figcaption>
    </figure>
  );
}

function InlineControls({ player, frames, onPlaybackIntent }: {
  player: PlayerRef;
  frames: number;
  onPlaybackIntent: (playing: boolean) => void;
}) {
  const t = useT();
  const progressRef = useRef<HTMLInputElement>(null);
  const [playing, setPlaying] = useState(false);
  const buttonClass = 'grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-lynq-accent hover:text-lynq-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary';

  useEffect(() => {
    const progress = progressRef.current;
    if (!progress) return;
    const updateProgress = () => {
      progress.value = String(Math.round(player.getCurrentFrame() / (frames - 1) * 100));
    };
    const updatePlaying = () => setPlaying(player.isPlaying());
    player.addEventListener('play', updatePlaying);
    player.addEventListener('pause', updatePlaying);
    player.addEventListener('frameupdate', updateProgress);
    player.addEventListener('seeked', updateProgress);
    updatePlaying();
    updateProgress();
    return () => {
      player.removeEventListener('play', updatePlaying);
      player.removeEventListener('pause', updatePlaying);
      player.removeEventListener('frameupdate', updateProgress);
      player.removeEventListener('seeked', updateProgress);
    };
  }, [frames, player]);

  return (
    <details className="relative -mt-2 shrink-0">
      <summary aria-label={t('Playback controls')} className={`${buttonClass} [&::-webkit-details-marker]:hidden`}>
        <SlidersHorizontal size={16} aria-hidden />
      </summary>
      <div className="absolute right-0 top-full z-10 flex items-center gap-1 rounded-xl border border-lynq-border bg-lynq-surface px-1">
        <button
          type="button"
          className={buttonClass}
          aria-label={playing ? t('Pause illustration') : t('Play illustration')}
          onClick={() => {
            const play = !player.isPlaying();
            onPlaybackIntent(play);
            if (play) player.play();
            else player.pause();
          }}
        >
          {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        </button>
        <button
          type="button"
          className={buttonClass}
          aria-label={t('Replay illustration')}
          onClick={() => {
            onPlaybackIntent(true);
            player.seekTo(0);
            player.play();
          }}
        >
          <RotateCcw size={16} aria-hidden />
        </button>
        <input
          ref={progressRef}
          type="range"
          min={0}
          max={100}
          defaultValue={0}
          aria-label={t('Illustration progress (percent)')}
          onChange={(event) => player.seekTo(Math.round(event.currentTarget.valueAsNumber / 100 * (frames - 1)))}
          className="mr-2 h-11 w-24 cursor-pointer accent-lynq-primary focus-visible:outline-2 focus-visible:outline-lynq-primary"
        />
      </div>
    </details>
  );
}
