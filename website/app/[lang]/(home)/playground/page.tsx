import { notFound } from 'next/navigation';
import { PlaygroundPage, playgroundMetadata } from '@/components/playground-page';
import { defaultLocale, isLocale } from '@/lib/i18n/config';

export async function generateMetadata({ params }: PageProps<'/[lang]/playground'>) {
  const { lang } = await params;
  return isLocale(lang) ? playgroundMetadata(lang) : {};
}

export default async function Page({ params }: PageProps<'/[lang]/playground'>) {
  const { lang } = await params;
  if (!isLocale(lang) || lang === defaultLocale) notFound();
  return <PlaygroundPage locale={lang} />;
}
