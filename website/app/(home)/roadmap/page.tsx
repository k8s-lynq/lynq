import type { Metadata } from 'next';
import { DocsBody } from 'fumadocs-ui/layouts/docs/page';
import { getMDXComponents } from '@/components/mdx';
import { pages } from '@/lib/source';

const roadmap = pages.get('roadmap.mdx')!;

export const metadata: Metadata = {
  title: roadmap.title,
  description: roadmap.description,
  alternates: { canonical: '/roadmap' },
};

export default function RoadmapPage() {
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
