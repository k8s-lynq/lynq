import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import type { MDXComponents } from 'mdx/types';
import { Illustration } from '@/components/illustration';
import { Mermaid } from '@/components/mermaid';
import { AlertsTable, Captured, CapturedEvents, CliExample, ConditionsTable, CrdFields, DashboardShot, EventsTable, MetricsTable, RepoFile, TemplateFunctions } from '@/components/reference';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Steps,
    Step,
    Tabs,
    Tab,
    Accordions,
    Accordion,
    Illustration,
    Mermaid,
    MetricsTable,
    AlertsTable,
    CrdFields,
    EventsTable,
    ConditionsTable,
    TemplateFunctions,
    Captured,
    CapturedEvents,
    DashboardShot,
    CliExample,
    RepoFile,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
