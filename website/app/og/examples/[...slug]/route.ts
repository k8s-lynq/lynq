import { notFound } from 'next/navigation';
import { lynqOgImage } from '@/lib/og';
import { examplesSource } from '@/lib/source';

export const revalidate = false;

export async function GET(_req: Request, { params }: RouteContext<'/og/examples/[...slug]'>) {
  const { slug } = await params;
  if (slug.at(-1) !== 'image.png') notFound();
  const page = examplesSource.getPage(slug.slice(0, -1));
  if (!page) notFound();

  return lynqOgImage({ title: page.data.title, description: page.data.description, section: 'Examples' });
}

export function generateStaticParams() {
  return examplesSource.getPages().map((page) => ({ slug: [...page.slugs, 'image.png'] }));
}
