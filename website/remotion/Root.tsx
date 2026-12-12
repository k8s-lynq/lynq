// Remotion CLI entry: every registered illustration in both themes, e.g. `lynq-flow-dark`.
// Render a poster:  npx remotion still remotion/index.ts lynq-flow-dark public/visuals/lynq-flow-dark.png --frame=<poster>
// (scripts/render-visuals.mjs does this for every entry).
// Videos here are English. To see one translated, pass its strings (English text → translation):
//   npx remotion still remotion/index.ts lynq-loop-dark ko.png --frame=60 --props='{"strings":{"Your table has rows.":"…"}}'
// `node scripts/preview-videos.mjs ko` makes a contact sheet of every video in i18n/ko/video.json.
import { Composition } from 'remotion';
import { durationInFrames, illustrations, type IllustrationProps } from './registry';
import { StringsProvider, type Strings } from './strings';
import { FPS, HEIGHT, WIDTH } from './theme';

const entries = Object.values(illustrations).map(({ meta, component: Video }) => ({
  meta,
  component: ({ strings = {}, ...props }: IllustrationProps & { strings?: Strings }) => (
    <StringsProvider value={strings}><Video {...props} /></StringsProvider>
  ),
}));

export function RemotionRoot() {
  return (
    <>
      {entries.flatMap(({ meta, component }) =>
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
