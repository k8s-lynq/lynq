import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import type { MDXComponents } from 'mdx/types';
import { Illustration } from '@/components/illustration';
import { Mermaid } from '@/components/mermaid';
import { AlertsTable, Captured, CrdFields, EventsTable, MetricsTable, RepoFile, TemplateFunctions } from '@/components/reference';
import { FormBuilder } from '@/components/tools/form-builder';
import { DependencyVisualizer } from '@/components/tools/dependency-visualizer';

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
    TemplateFunctions,
    Captured,
    RepoFile,
    FormBuilder,
    DependencyVisualizer,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
