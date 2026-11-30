import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import type { MDXComponents } from 'mdx/types';
import { Illustration } from '@/components/illustration';
import { Mermaid } from '@/components/mermaid';
import { AlertsTable, Captured, CliExample, ConditionsTable, CrdFields, EventsTable, MetricsTable, RepoFile, TemplateFunctions } from '@/components/reference';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Steps,
    Step,
    Tabs,
    Tab,
    Illustration,
    Mermaid,
    MetricsTable,
    AlertsTable,
    CrdFields,
    EventsTable,
    ConditionsTable,
    TemplateFunctions,
    Captured,
    CliExample,
    RepoFile,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
