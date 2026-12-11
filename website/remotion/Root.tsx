// Remotion CLI entry: every registered illustration in both themes, e.g. `lynq-flow-dark`.
// Render a poster:  npx remotion still remotion/index.ts lynq-flow-dark public/visuals/lynq-flow-dark.png --frame=<poster>
// (scripts/render-visuals.mjs does this for every entry).
import { Composition } from 'remotion';
import { PAPER_SIGN_UP_SECONDS, PaperSignUp } from './compositions/paper-sign-up';
import { durationInFrames, illustrations } from './registry';
import { FPS, HEIGHT, WIDTH } from './theme';

export function RemotionRoot() {
  return (
    <>
      {/* Paper videos ship as rendered files (npm run visuals:paper), not in the site's Player. */}
      <Composition id="paper-sign-up" component={PaperSignUp} durationInFrames={PAPER_SIGN_UP_SECONDS * FPS} fps={FPS} width={WIDTH} height={HEIGHT} />
      {Object.values(illustrations).flatMap(({ meta, component }) =>
        (['dark', 'light'] as const).map((themeName) => (
          <Composition
            key={`${meta.id}-${themeName}`}
            id={`${meta.id}-${themeName}`}
            component={component}
            durationInFrames={durationInFrames(meta)}
            fps={FPS}
            width={WIDTH}
            height={HEIGHT}
            defaultProps={{ themeName }}
          />
        )),
      )}
    </>
  );
}
