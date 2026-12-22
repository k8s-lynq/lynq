import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { Card, Cards } from 'fumadocs-ui/components/card';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { ExampleStage, ExampleWalkthrough, type ExampleStep } from '@/components/examples/example-walkthrough';
import generatedWalkthroughs from '@/generated/render/example-walkthroughs.json';
import { getMDXComponents } from '@/components/mdx';
import { examplesSource, getExamples } from '@/lib/source';
import { JsonLd } from '@/components/json-ld';
import { LocaleLinks } from '@/components/i18n/locale-links';
import { playgroundMessages } from '@/lib/i18n/playground';
import { breadcrumbs } from '@/lib/structured-data';
import { alternates, href, setLocale, t, tOptional } from '@/lib/i18n/server';
import { shareMetadata } from '@/lib/og-metadata';

type Props = { params: Promise<{ slug?: string[]; lang?: string }> };

// A cue is mostly names and values, so only the ones with a translation change.
const inLocale = (step: ExampleStep): ExampleStep => ({
  ...step,
  title: t(step.title),
  cue: step.cue && { ...step.cue, lines: step.cue.lines.map(tOptional) },
  detail: step.detail && { ...step.detail, label: tOptional(step.detail.label) },
});

export default async function ExamplePage(props: Props) {
  const { slug } = await props.params;
  const locale = await setLocale(props.params);
  const source = getExamples(locale);
  const page = source.getPage(slug);
  if (!page) notFound();
  const RelativeLink = createRelativeLink(source, page);
  const MDX = page.data.body;
  const isIndex = !slug || slug.length === 0;
  const walkthrough = slug?.length === 1 ? (generatedWalkthroughs as Record<string, ExampleStep[]>)[slug[0]] : undefined;
  const body = <DocsBody><MDX components={getMDXComponents({ a: (props) => <RelativeLink {...props} href={props.href && href(props.href)} />, ExampleStage })} /></DocsBody>;

  return (
    <DocsPage toc={page.data.toc} full={!!walkthrough} tableOfContentPopover={{ enabled: true }} footer={{ children: <LocaleLinks label={playgroundMessages[locale].page.language} className="mt-4" /> }}>
      <JsonLd data={breadcrumbs('Examples', { title: page.data.title, url: page.url })} />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      {isIndex && (
        <DocsBody>
          <Cards>
            {source.getPages().filter((p) => p.slugs.length > 0).map((p) => (
              <Card key={p.url} href={p.url} title={p.data.title} description={p.data.description} />
            ))}
          </Cards>
        </DocsBody>
      )}
      {walkthrough ? <ExampleWalkthrough key={slug?.[0]} steps={walkthrough.map(inLocale)}>{body}</ExampleWalkthrough> : body}
    </DocsPage>
  );
}

export function generateStaticParams() {
  return examplesSource.generateParams();
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { slug } = await props.params;
  const locale = await setLocale(props.params);
  const page = getExamples(locale).getPage(slug);
  const english = examplesSource.getPage(slug);
  if (!page || !english) notFound();
  return {
    title: page.data.seoTitle ?? page.data.title,
    description: page.data.description,
    alternates: alternates(english.url),
    ...shareMetadata({ path: `/og${english.url}/image.png`, title: page.data.title, canonical: english.url, locale }),
  };
}
