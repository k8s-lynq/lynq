import { Illustration } from './illustration';

export default {
  title: 'Illustration',
  component: Illustration,
};

export const Framed = { args: { id: 'lynq-loop' } };

export const FramedRollout = { args: { id: 'rollout-maxskew' } };

export const Landing = { args: { id: 'lynq-loop', inline: true } };

export const LandingRollout = {
  name: 'Landing rollout with and without maxSkew',
  args: { id: 'rollout-maxskew', inline: true },
};

export const ViewportPlayback = {
  render: () => (
    <>
      <div className="h-screen" aria-hidden />
      <Illustration id="lynq-loop" inline />
      <div className="h-screen" aria-hidden />
    </>
  ),
};
