// The text of a video in the page's locale, keyed by the English text. Outside the site (Remotion
// Studio, renders) there is no provider, so videos are English.
import { createContext, use } from 'react';

export type Strings = Record<string, string>;
const Context = createContext<Strings>({});
export const StringsProvider = Context.Provider;

/** `tr(text)`: the text in the page's locale. The kit's text parts call it; a composition does for text it draws itself. */
export function useTr() {
  const strings = use(Context);
  return <S extends string | undefined>(s: S): S => (s === undefined ? s : ((strings[s as string] ?? s) as S));
}
