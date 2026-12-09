'use client';

import { Player } from '@remotion/player';
import { usePrefersReducedMotion, useSiteTheme } from '@/components/illustration';
import { PlaygroundEngine, playgroundEngineMeta as meta } from '@/remotion/compositions/playground-engine';
import { FPS, HEIGHT, WIDTH } from '@/remotion/theme';

/**
 * The tour's first picture (remotion/compositions/playground-engine.tsx): what is simulated and
 * what is Lynq's real engine. It loops without controls; under reduced motion it holds its poster
 * frame. Decorative — the card's translated text says the same.
 */
export default function TourVisual() {
  const themeName = useSiteTheme();
  const reduced = usePrefersReducedMotion();
  return (
    <div aria-hidden>
      <Player
        component={PlaygroundEngine}
        inputProps={{ themeName }}
        durationInFrames={Math.round(meta.durationInSeconds * FPS)}
        fps={FPS}
        compositionWidth={WIDTH}
        compositionHeight={HEIGHT}
        initialFrame={reduced ? Math.round(meta.posterSeconds * FPS) : 0}
        autoPlay={!reduced}
        loop
        style={{ width: '100%', lineHeight: 'normal', aspectRatio: `${WIDTH} / ${HEIGHT}` }}
        // Lynq is maintained by one individual, which the free Remotion license covers (remotion.dev/license).
        acknowledgeRemotionLicense
      />
    </div>
  );
}
