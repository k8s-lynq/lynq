import { source } from '@/lib/source';
import { notFound } from 'next/navigation';
import { getPageImageUrl } from '@/lib/shared';
import { lynqOgImage } from '@/lib/og';

export const revalidate = false;

export async function GET(_req: Request, { params }: RouteContext<'/og/docs/[...slug]'>) {
  const { slug } = await params;
  const page = source.getPage(slug.slice(0, -1));
  if (!page) notFound();

  const section = page.slugs.length > 1 ? page.slugs[0][0].toUpperCase() + page.slugs[0].slice(1) : 'Docs';
  return lynqOgImage({ title: page.data.title, description: page.data.description, section });
}

export function generateStaticParams() {
  return source.getPages().map((page) => ({
    lang: page.locale,
    slug: getPageImageUrl(page).segments,
  }));
}
