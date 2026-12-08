import { IllustrationSequence } from './illustration-sequence';

export default {
  title: 'IllustrationSequence',
  component: IllustrationSequence,
};

/** The landing's maxSkew slot: why first, then how. */
export const LandingMaxSkew = {
  args: {
    label: 'maxSkew: why and how',
    items: [
      { id: 'rollout-contrast', tab: 'Why', scenario: '500 LynqNodes, maxSkew: 30', caption: 'Without a limit, one template change reaches every LynqNode at once.' },
      { id: 'rollout-maxskew', tab: 'How', scenario: '9 LynqNodes, maxSkew: 3', caption: 'Each LynqNode holds its slot until it is Ready.' },
    ],
  },
};
