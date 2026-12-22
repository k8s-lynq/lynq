import { getDocs, source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { getPageImageUrl, gitConfig, siteUrl } from '@/lib/shared';
import { shareMetadata } from '@/lib/og-metadata';
import { JsonLd } from '@/components/json-ld';
import { LocaleLinks } from '@/components/i18n/locale-links';
import { playgroundMessages } from '@/lib/i18n/playground';
import { breadcrumbs } from '@/lib/structured-data';
import { alternates, href, setLocale } from '@/lib/i18n/server';

type Props = { params: Promise<{ slug?: string[]; lang?: string }> };

export default async function Page(props: Props) {
  const params = await props.params;
  const locale = await setLocale(props.params);
  const docs = getDocs(locale);
  const page = docs.getPage(params.slug);
  const english = source.getPage(params.slug);
  if (!page || !english) notFound();

  const RelativeLink = createRelativeLink(docs, page);
  const MDX = page.data.body;
  const markdownUrl = `/llms.mdx${english.url}.md`;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full} footer={{ children: <LocaleLinks label={playgroundMessages[locale].page.language} className="mt-4" /> }}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'TechArticle',
          headline: page.data.title,
          description: page.data.description,
          url: `${siteUrl}${page.url}`,
          image: `${siteUrl}${getPageImageUrl(english).url}`,
        }}
      />
      <JsonLd data={breadcrumbs('Docs', { title: page.data.title, url: page.url })} />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/${gitConfig.contentRoot}/docs/${encodeURI(page.path)}`}
        />
      </div>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: (props) => <RelativeLink {...props} href={props.href && href(props.href)} />,
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  const locale = await setLocale(props.params);
  const page = getDocs(locale).getPage(params.slug);
  const english = source.getPage(params.slug);
  if (!page || !english) notFound();

  return {
    title: page.data.seoTitle ?? page.data.title,
    description: page.data.description,
    alternates: alternates(english.url),
    ...shareMetadata({ path: getPageImageUrl(english).url, title: page.data.title, canonical: english.url, locale }),
  };
}
