import { lynqOgImage } from '@/lib/og';
import { BLOG_CARD } from '@/lib/og-metadata';

export const dynamic = 'force-static';

export function GET() {
  return lynqOgImage(BLOG_CARD);
}
