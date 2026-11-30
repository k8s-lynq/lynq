import { notFound } from 'next/navigation';
import { comparisonParams, getComparison } from '@/lib/compare';
import { lynqOgImage } from '@/lib/og';

export const revalidate = false;

export async function GET(_req: Request, { params }: RouteContext<'/og/compare/[slug]/image.png'>) {
  const { slug } = await params;
  const c = getComparison(slug);
  if (!c) notFound();
  return lynqOgImage({ title: c.page.title, description: c.page.description, section: 'Compare' });
}

export function generateStaticParams() {
  return comparisonParams();
}
