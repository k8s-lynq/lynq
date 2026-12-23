import { lynqOgImage } from '@/lib/og';
import { PLAYGROUND_CARD } from '@/lib/og-metadata';

export const dynamic = 'force-static';

export function GET() {
  return lynqOgImage(PLAYGROUND_CARD);
}
