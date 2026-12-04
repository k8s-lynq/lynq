import { lynqOgImage } from '@/lib/og';
import { COMPARE_CARD } from '@/lib/og-metadata';

export const dynamic = 'force-static';

export function GET() {
  return lynqOgImage(COMPARE_CARD);
}
