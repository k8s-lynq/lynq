import { notFound } from 'next/navigation';
import { PlaygroundPage, playgroundMetadata } from '@/components/playground-page';
import { defaultLocale, isLocale, locales } from '@/lib/i18n/config';

// Translated Playgrounds: /ko/playground, /ja/playground, … The default locale lives at /playground.
export const dynamicParams = false;
export function generateStaticParams() {
  return locales.filter((l) => l !== defaultLocale).map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: PageProps<'/[lang]/playground'>) {
  const { lang } = await params;
  return isLocale(lang) ? playgroundMetadata(lang) : {};
}

export default async function Page({ params }: PageProps<'/[lang]/playground'>) {
  const { lang } = await params;
  if (!isLocale(lang) || lang === defaultLocale) notFound();
  return <PlaygroundPage locale={lang} />;
}
