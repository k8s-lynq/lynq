import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import { Card } from 'fumadocs-ui/components/card';
import { href } from '@/lib/i18n/server';
import type { MDXComponents } from 'mdx/types';
import { Illustration } from '@/components/localized-illustration';
import { Mermaid } from '@/components/mermaid';
import { AlertsTable, Captured, CapturedEvents, CliExample, ConditionsTable, CrdFields, DashboardShot, EventsTable, MetricsTable, RepoFile, TemplateFunctions } from '@/components/reference';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    a: (props) => <defaultMdxComponents.a {...props} href={props.href && href(props.href)} />,
    Card: (props) => <Card {...props} href={props.href && href(props.href)} />,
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
