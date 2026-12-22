import { FeatureCards } from './feature-cards';

export default {
  title: 'Landing/Feature cards',
  component: FeatureCards,
  args: { t: (s: string) => s },
};

/** Hover a card, or focus its link, to play it. */
export const Default = {};

/** Without hover, each card plays once when it has scrolled into view. */
export const Mobile = { globals: { viewport: { value: 'mobile1', isRotated: false } } };
