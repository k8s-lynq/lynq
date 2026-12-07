import { ExampleStage, ExampleWalkthrough, type ExampleStep } from './example-walkthrough';
import walkthroughs from '@/generated/render/example-walkthroughs.json';

export default { title: 'Examples/Scroll-linked topology', component: ExampleWalkthrough };

function exampleStory(example: keyof typeof walkthroughs, showStoryHeadings = true) {
  const steps = walkthroughs[example] as ExampleStep[];
  return {
    render: () => (
      <ExampleWalkthrough steps={steps}>
        {steps.map(({ id, title }, index) => (
          <section key={id} className="min-h-[60vh] py-4">
            <ExampleStage id={id} />
            <h2 className="text-xl font-semibold">{showStoryHeadings ? title : `Step ${index + 1}`}</h2>
          </section>
        ))}
      </ExampleWalkthrough>
    ),
  };
}

export const PreviewLifecycle = exampleStory('preview-environments');
export const BlueGreenDependencies = exampleStory('blue-green');
export const BlueGreenSelector = exampleStory('blue-green', false);
export const FilteredMySQLSource = exampleStory('feature-flags');
export const MultiTierDependencies = exampleStory('multi-tier');
export const CustomDomainVerification = exampleStory('custom-domains');
export const SandboxLifecycle = exampleStory('developer-sandboxes');
export const DatabaseDecommission = exampleStory('database-per-tenant');
