import { createFromSource } from 'fumadocs-core/search/server';
import { defaultLocale, isLocale, locales } from '@/lib/i18n/config';
import { getDocs } from '@/lib/source';

export const revalidate = false;
export const dynamicParams = false;
export const generateStaticParams = () => locales.filter((l) => l !== defaultLocale).map((lang) => ({ lang }));

export async function GET(_req: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  return createFromSource(getDocs(isLocale(lang) ? lang : defaultLocale)).staticGET();
}
