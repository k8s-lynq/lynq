import type { Metadata } from 'next';
import { DocsBody } from 'fumadocs-ui/layouts/docs/page';
import { getMDXComponents } from '@/components/mdx';
import { getStandalone } from '@/lib/source';
import { alternates, setLocale } from '@/lib/i18n/server';

export async function generateMetadata({ params }: { params: Promise<{ lang?: string }> }): Promise<Metadata> {
  const roadmap = getStandalone(await setLocale(params), 'roadmap.mdx');
  return { title: roadmap.title, description: roadmap.description, alternates: alternates('/roadmap') };
}

export default async function RoadmapPage({ params }: { params: Promise<{ lang?: string }> }) {
  const roadmap = getStandalone(await setLocale(params), 'roadmap.mdx');
  const MDX = roadmap.body;
  return (
    <div id="nd-page" className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">{roadmap.title}</h1>
      <DocsBody className="mt-8">
        <MDX components={getMDXComponents()} />
      </DocsBody>
    </div>
  );
}
