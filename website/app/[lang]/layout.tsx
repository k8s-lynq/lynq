import { notFound } from 'next/navigation';
import { Provider } from '@/components/provider';
import { defaultLocale, isLocale, locales } from '@/lib/i18n/config';
import { uiMessages } from '@/lib/i18n/messages';

// The translated site: /ko, /ko/docs/… . Every page below re-exports the English one in app/(en).
export const dynamicParams = false;
export const generateStaticParams = () => locales.filter((l) => l !== defaultLocale).map((lang) => ({ lang }));

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLocale(lang) || lang === defaultLocale) notFound();
  return <Provider locale={lang} messages={uiMessages(lang)}>{children}</Provider>;
}
