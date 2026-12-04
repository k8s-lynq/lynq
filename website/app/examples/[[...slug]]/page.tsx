import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { Card, Cards } from 'fumadocs-ui/components/card';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { getMDXComponents } from '@/components/mdx';
import { examplesSource } from '@/lib/source';
import { shareMetadata } from '@/lib/og-metadata';

export default async function ExamplePage(props: PageProps<'/examples/[[...slug]]'>) {
  const { slug } = await props.params;
  const page = examplesSource.getPage(slug);
  if (!page) notFound();
  const MDX = page.data.body;
  const isIndex = !slug || slug.length === 0;

  return (
    <DocsPage toc={page.data.toc}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        {isIndex ? (
          <Cards>
            {examplesSource
              .getPages()
              .filter((p) => p.slugs.length > 0)
              .map((p) => (
                <Card key={p.url} href={p.url} title={p.data.title} description={p.data.description} />
              ))}
          </Cards>
        ) : null}
        <MDX components={getMDXComponents({ a: createRelativeLink(examplesSource, page) })} />
      </DocsBody>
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
