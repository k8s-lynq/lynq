import { lynqOgImage } from '@/lib/og';
import { HOME_CARD } from '@/lib/og-metadata';

export const dynamic = 'force-static';

export function GET() {
  return lynqOgImage(HOME_CARD);
}
