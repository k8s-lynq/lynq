import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { Card, Cards } from 'fumadocs-ui/components/card';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { ExampleStage, ExampleWalkthrough, type ExampleStep } from '@/components/examples/example-walkthrough';
import generatedWalkthroughs from '@/generated/render/example-walkthroughs.json';
import { getMDXComponents } from '@/components/mdx';
import { examplesSource } from '@/lib/source';
import { shareMetadata } from '@/lib/og-metadata';

export default async function ExamplePage(props: PageProps<'/examples/[[...slug]]'>) {
  const { slug } = await props.params;
  const page = examplesSource.getPage(slug);
  if (!page) notFound();
  const MDX = page.data.body;
  const isIndex = !slug || slug.length === 0;
  const walkthrough = slug?.length === 1 ? (generatedWalkthroughs as Record<string, ExampleStep[]>)[slug[0]] : undefined;
  const body = <DocsBody><MDX components={getMDXComponents({ a: createRelativeLink(examplesSource, page), ExampleStage })} /></DocsBody>;

  return (
    <DocsPage toc={page.data.toc} full={!!walkthrough} tableOfContentPopover={{ enabled: true }}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      {isIndex && (
        <DocsBody>
          <Cards>
            {examplesSource.getPages().filter((p) => p.slugs.length > 0).map((p) => (
              <Card key={p.url} href={p.url} title={p.data.title} description={p.data.description} />
            ))}
          </Cards>
        </DocsBody>
      )}
      {walkthrough ? <ExampleWalkthrough key={slug?.[0]} steps={walkthrough}>{body}</ExampleWalkthrough> : body}
    </DocsPage>
  );
}

export function generateStaticParams() {
  return examplesSource.generateParams();
}

export async function generateMetadata(props: PageProps<'/examples/[[...slug]]'>): Promise<Metadata> {
  const { slug } = await props.params;
  const page = examplesSource.getPage(slug);
  if (!page) notFound();
  return {
    title: page.data.title,
    description: page.data.description,
    alternates: { canonical: page.url },
    ...shareMetadata({ path: `/og${page.url}/image.png`, title: page.data.title, canonical: page.url }),
  };
}
