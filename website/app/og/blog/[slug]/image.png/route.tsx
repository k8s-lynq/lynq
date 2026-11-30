import { notFound } from 'next/navigation';
import { getPost, getPosts } from '@/lib/blog';
import { lynqOgImage } from '@/lib/og';

export const revalidate = false;

export async function GET(_req: Request, { params }: RouteContext<'/og/blog/[slug]/image.png'>) {
  const { slug } = await params;
  const post = getPost(slug);
  if (!post) notFound();
  return lynqOgImage({ title: post.title, description: post.description, section: 'Blog' });
}

export function generateStaticParams() {
  return getPosts().map((p) => ({ slug: p.slug }));
}
