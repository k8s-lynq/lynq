// Remotion CLI entry: every registered illustration in both themes, e.g. `lynq-flow-dark`.
// Render a poster:  npx remotion still remotion/index.ts lynq-flow-dark public/visuals/lynq-flow-dark.png --frame=<poster>
// (scripts/render-visuals.mjs does this for every entry).
// Videos here are English. To see one translated, pass its strings (English text → translation):
//   npx remotion still remotion/index.ts lynq-loop-dark ko.png --frame=60 --props='{"strings":{"Your table has rows.":"…"}}'
// `node scripts/preview-videos.mjs ko` makes a contact sheet of every video in i18n/ko/video.json.
import { useEffect, useState } from 'react';
import { Composition, continueRender, delayRender } from 'remotion';
import { durationInFrames, illustrations, type IllustrationProps } from './registry';
import { StringsProvider, type Strings } from './strings';
import { FPS, HEIGHT, WIDTH } from './theme';

/**
 * The paper handwriting the site loads for a language (components/illustration-fonts), from Google Fonts,
 * e.g. `{ family: 'Gaegu', weight: 700 }`. Without it a CJK render falls back to a system font.
 */
type PaperFont = { family: string; weight: number };

function LoadFont({ font, text }: { font: PaperFont; text: string }) {
  const [handle] = useState(() => delayRender(`font ${font.family}`));
  useEffect(() => {
    const link = Object.assign(document.createElement('link'), {
      rel: 'stylesheet',
      href: `https://fonts.googleapis.com/css2?family=${font.family.replaceAll(' ', '+')}:wght@${font.weight}&display=block`,
    });
    link.onload = () => document.fonts.load(`${font.weight} 44px "${font.family}"`, text).then(() => continueRender(handle));
    document.head.append(link);
  }, [font, text, handle]);
  return <style>{`:root{--font-paper:'${font.family}'}`}</style>;
}

const entries = Object.values(illustrations).map(({ meta, component: Video }) => ({
  meta,
  component: ({ strings = {}, font, ...props }: IllustrationProps & { strings?: Strings; font?: PaperFont }) => (
    <StringsProvider value={strings}>
      {font ? <LoadFont font={font} text={Object.values(strings).join('')} /> : null}
      <Video {...props} />
    </StringsProvider>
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
