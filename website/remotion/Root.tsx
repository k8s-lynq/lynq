// Remotion CLI entry: every registered illustration in both themes, e.g. `lynq-flow-dark`.
// Render a poster:  npx remotion still remotion/index.ts lynq-flow-dark public/visuals/lynq-flow-dark.png --frame=<poster>
// (scripts/render-visuals.mjs does this for every entry).
import { Composition } from 'remotion';
import { durationInFrames, illustrations } from './registry';
import { FPS, HEIGHT, WIDTH } from './theme';

export function RemotionRoot() {
  return (
    <>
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
